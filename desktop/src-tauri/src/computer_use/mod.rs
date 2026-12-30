pub mod drawing;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "windows")]
mod windows;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageEncoder};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub const DEFAULT_MAX_DIM: u32 = 1280;
pub const DEFAULT_JPEG_QUALITY: u8 = 82;
const MAX_CONCURRENT_CONNS: usize = 16;
const MAX_REQUEST_LINE_BYTES: usize = 4096;
const MAX_HEADER_LINE_BYTES: usize = 8192;
const MAX_HEADER_COUNT: usize = 64;
const MAX_BODY_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub id: String,
    pub title: String,
    pub app: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub is_focused: bool,
    pub is_self: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CapabilitiesInfo {
    pub os: String,
    pub display_server: String,
    pub can_screenshot: bool,
    pub can_list_windows: bool,
    pub can_focus_window: bool,
    pub can_control_input: bool,
    pub screenshot_backend: String,
    pub input_backend: String,
    pub missing_tools: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotResult {
    pub data_url: String,
    pub mime: String,
    pub image_width: u32,
    pub image_height: u32,
    pub screen_width: u32,
    pub screen_height: u32,
    pub origin_x: i32,
    pub origin_y: i32,
    pub region_label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor_x: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor_y: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changed_pct: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeInfo {
    pub url: String,
    pub token: String,
    pub capabilities: CapabilitiesInfo,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiEventState {
    pub active: bool,
    pub paused: bool,
    pub pinned: bool,
    pub action: String,
    pub detail: String,
}

pub struct CapturedFrame {
    pub full_image: Arc<DynamicImage>,
    pub image_width: u32,
    pub image_height: u32,
    pub screen_width: u32,
    pub screen_height: u32,
    pub origin_x: i32,
    pub origin_y: i32,
}

pub struct RawCapture {
    pub image: DynamicImage,
    pub logical_width: u32,
    pub logical_height: u32,
    pub origin_x: i32,
    pub origin_y: i32,
    pub region_label: String,
}

struct InnerState {
    bridge_url: String,
    token: String,
    capabilities: CapabilitiesInfo,
    last_frame: Option<CapturedFrame>,
    active: bool,
    active_depth: usize,
    paused: bool,
    cancelled: bool,
    overlay_dismissed: bool,
    overlay_pinned: bool,
    last_action: String,
    last_detail: String,
}

#[derive(Clone)]
pub struct ComputerUseState {
    inner: Arc<Mutex<InnerState>>,
    cancel_flag: Arc<AtomicBool>,
}

struct ActiveActionGuard<'a> {
    state: &'a ComputerUseState,
    app: &'a AppHandle,
}

impl<'a> ActiveActionGuard<'a> {
    fn enter(state: &'a ComputerUseState, app: &'a AppHandle) -> Self {
        let mut guard = state.lock_inner();
        guard.active_depth = guard.active_depth.saturating_add(1);
        drop(guard);
        Self { state, app }
    }
}

impl<'a> Drop for ActiveActionGuard<'a> {
    fn drop(&mut self) {
        let payload = {
            let mut guard = self.state.lock_inner();
            guard.active_depth = guard.active_depth.saturating_sub(1);
            if guard.active_depth > 0 || !guard.active {
                return;
            }
            guard.active = false;
            if guard.paused || guard.cancelled {
                return;
            }
            UiEventState {
                active: false,
                paused: false,
                pinned: guard.overlay_pinned,
                action: "idle".to_string(),
                detail: guard.last_detail.clone(),
            }
        };
        let _ = self.app.emit("desktop://computer-use-state", payload);
    }
}

impl ComputerUseState {
    pub fn new() -> Self {
        let capabilities = platform_detect_capabilities();
        let token = generate_token().expect("Failed to generate Computer Use bridge token");
        Self {
            inner: Arc::new(Mutex::new(InnerState {
                bridge_url: String::new(),
                token,
                capabilities,
                last_frame: None,
                active: false,
                active_depth: 0,
                paused: false,
                cancelled: false,
                overlay_dismissed: false,
                overlay_pinned: false,
                last_action: String::new(),
                last_detail: String::new(),
            })),
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    fn lock_inner(&self) -> MutexGuard<'_, InnerState> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancel_flag.load(Ordering::Relaxed)
    }

    pub fn release_all(&self) {
        self.cancel_flag.store(true, Ordering::SeqCst);
        platform_release_all_buttons();
    }

    pub fn bridge_info(&self) -> BridgeInfo {
        let guard = self.lock_inner();
        BridgeInfo {
            url: guard.bridge_url.clone(),
            token: guard.token.clone(),
            capabilities: guard.capabilities.clone(),
        }
    }

    pub fn ui_state(&self) -> UiEventState {
        let guard = self.lock_inner();
        UiEventState {
            active: guard.active,
            paused: guard.paused,
            pinned: guard.overlay_pinned,
            action: guard.last_action.clone(),
            detail: guard.last_detail.clone(),
        }
    }

    pub fn pause(&self, app: Option<&AppHandle>) {
        self.cancel_flag.store(true, Ordering::SeqCst);
        let (payload, should_show) = {
            let mut guard = self.lock_inner();
            guard.paused = true;
            guard.cancelled = false;
            guard.active = false;
            guard.overlay_dismissed = false;
            guard.last_action = "paused".to_string();
            guard.last_detail = "Paused by user".to_string();
            (
                UiEventState {
                    active: false,
                    paused: true,
                    pinned: guard.overlay_pinned,
                    action: guard.last_action.clone(),
                    detail: guard.last_detail.clone(),
                },
                guard.overlay_pinned,
            )
        };
        platform_release_all_buttons();
        if let Some(a) = app {
            let _ = a.emit("desktop://computer-use-state", payload);
            if should_show {
                show_cu_overlay(a);
            }
        }
    }

    pub fn stop(&self, app: Option<&AppHandle>) {
        self.cancel_flag.store(true, Ordering::SeqCst);
        let payload = {
            let mut guard = self.lock_inner();
            guard.paused = true;
            guard.cancelled = true;
            guard.active = false;
            guard.overlay_dismissed = false;
            guard.overlay_pinned = false;
            guard.last_action = "stopped".to_string();
            guard.last_detail = "Stopped by user".to_string();
            UiEventState {
                active: false,
                paused: true,
                pinned: false,
                action: guard.last_action.clone(),
                detail: guard.last_detail.clone(),
            }
        };
        platform_release_all_buttons();
        if let Some(a) = app {
            let _ = a.emit("desktop://computer-use-state", payload);
            hide_cu_overlay(a);
        }
    }

    pub fn resume(&self, app: Option<&AppHandle>) {
        self.cancel_flag.store(false, Ordering::SeqCst);
        let payload = {
            let mut guard = self.lock_inner();
            guard.paused = false;
            guard.cancelled = false;
            guard.overlay_dismissed = false;
            guard.last_action = "resumed".to_string();
            guard.last_detail = "Ready".to_string();
            UiEventState {
                active: guard.active,
                paused: false,
                pinned: guard.overlay_pinned,
                action: guard.last_action.clone(),
                detail: guard.last_detail.clone(),
            }
        };
        if let Some(a) = app {
            let _ = a.emit("desktop://computer-use-state", payload);
        }
    }

    pub fn set_overlay_pinned(&self, app: &AppHandle, pinned: bool) -> UiEventState {
        let payload = {
            let mut guard = self.lock_inner();
            guard.overlay_pinned = pinned;
            if pinned {
                guard.overlay_dismissed = false;
            }
            UiEventState {
                active: guard.active,
                paused: guard.paused,
                pinned,
                action: guard.last_action.clone(),
                detail: guard.last_detail.clone(),
            }
        };
        let _ = app.emit("desktop://computer-use-state", payload.clone());
        if pinned {
            show_cu_overlay(app);
        } else {
            hide_cu_overlay(app);
        }
        payload
    }

    pub fn dismiss_overlay(&self, app: &AppHandle) {
        {
            let mut guard = self.lock_inner();
            guard.overlay_dismissed = true;
            guard.overlay_pinned = false;
        }
        hide_cu_overlay(app);
    }

    pub fn end_session_overlay(&self, app: &AppHandle) {
        {
            let mut guard = self.lock_inner();
            guard.overlay_dismissed = false;
            if guard.paused && !guard.cancelled {
                // Keep visible while explicitly paused by user.
                return;
            }
            guard.overlay_pinned = false;
        }
        hide_cu_overlay(app);
    }

    fn set_active_action(&self, app: &AppHandle, action: &str, detail: &str) {
        let (payload, should_show) = {
            let mut guard = self.lock_inner();
            if guard.paused || guard.cancelled {
                return;
            }
            guard.active = true;
            guard.last_action = action.to_string();
            guard.last_detail = detail.to_string();
            (
                UiEventState {
                    active: true,
                    paused: false,
                    pinned: guard.overlay_pinned,
                    action: guard.last_action.clone(),
                    detail: guard.last_detail.clone(),
                },
                guard.overlay_pinned && !guard.overlay_dismissed,
            )
        };
        let _ = app.emit("desktop://computer-use-state", payload);
        if should_show {
            show_cu_overlay(app);
        }
    }

    fn check_input_allowed(&self, app: &AppHandle) -> Result<(), String> {
        if platform_is_escape_pressed() {
            self.stop(Some(app));
            return Err("Computer Use paused: user pressed Escape.".to_string());
        }

        if self.is_cancelled() {
            return Err(
                "Computer Use is paused or stopped by the user. Wait for the user to resume."
                    .to_string(),
            );
        }

        let guard = self.lock_inner();
        if guard.cancelled || guard.paused {
            return Err(
                "Computer Use is paused or stopped by the user. Wait for the user to resume."
                    .to_string(),
            );
        }
        Ok(())
    }
}

fn generate_token() -> Result<String, String> {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut raw = [0u8; 32];
    #[cfg(unix)]
    {
        let mut f = std::fs::File::open("/dev/urandom")
            .map_err(|e| format!("Failed to open /dev/urandom: {e}"))?;
        f.read_exact(&mut raw)
            .map_err(|e| format!("Failed to read /dev/urandom: {e}"))?;
    }
    let mut hasher = Sha256::new();
    hasher.update(raw);
    #[cfg(windows)]
    {
        #[link(name = "bcrypt")]
        extern "system" {
            fn BCryptGenRandom(
                h_algorithm: *mut core::ffi::c_void,
                pb_buffer: *mut u8,
                cb_buffer: u32,
                dw_flags: u32,
            ) -> i32;
        }
        const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;
        let status = unsafe {
            BCryptGenRandom(
                core::ptr::null_mut(),
                raw.as_mut_ptr(),
                raw.len() as u32,
                BCRYPT_USE_SYSTEM_PREFERRED_RNG,
            )
        };
        if status != 0 {
            return Err(format!("BCryptGenRandom failed: 0x{status:08x}"));
        }
    }
    for i in 0u64..4 {
        let rs = RandomState::new();
        let mut h = rs.build_hasher();
        h.write_u64(i);
        hasher.update(h.finish().to_le_bytes());
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    hasher.update(nanos.to_le_bytes());
    hasher.update(std::process::id().to_le_bytes());
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn downscale_image(img: &DynamicImage, max_dim: u32) -> (DynamicImage, u32, u32) {
    let w = img.width();
    let h = img.height();
    let max_edge = w.max(h);
    if max_edge <= max_dim || max_dim == 0 || w == 0 || h == 0 {
        return (img.clone(), w, h);
    }
    let scale = max_dim as f64 / max_edge as f64;
    let nw = ((w as f64 * scale).round() as u32).max(1);
    let nh = ((h as f64 * scale).round() as u32).max(1);
    let resized = img.resize_exact(nw, nh, FilterType::Triangle);
    (resized, nw, nh)
}

pub fn map_to_screen(x: f64, y: f64, frame: &CapturedFrame) -> (i32, i32) {
    let iw = frame.image_width.max(1) as f64;
    let ih = frame.image_height.max(1) as f64;
    let sx = frame.origin_x as f64 + x * (frame.screen_width as f64 / iw);
    let sy = frame.origin_y as f64 + y * (frame.screen_height as f64 / ih);
    (sx.round() as i32, sy.round() as i32)
}

pub fn interpolate_path(points: &[(i32, i32)], step_px: f64) -> Vec<(i32, i32)> {
    if points.is_empty() {
        return vec![];
    }
    if points.len() == 1 {
        return vec![points[0]];
    }
    let step = step_px.max(1.0);
    let mut out = Vec::new();
    for pair in points.windows(2) {
        let (x0, y0) = (pair[0].0 as f64, pair[0].1 as f64);
        let (x1, y1) = (pair[1].0 as f64, pair[1].1 as f64);
        let dist = ((x1 - x0).powi(2) + (y1 - y0).powi(2)).sqrt();
        let steps = (dist / step).ceil().max(1.0) as usize;
        for i in 0..steps {
            let t = i as f64 / steps as f64;
            let px = (x0 + (x1 - x0) * t).round() as i32;
            let py = (y0 + (y1 - y0) * t).round() as i32;
            if out.last().copied() != Some((px, py)) {
                out.push((px, py));
            }
        }
    }
    let last = *points.last().unwrap();
    if out.last().copied() != Some(last) {
        out.push(last);
    }
    out
}

pub fn encode_jpeg_data_url(img: &DynamicImage, quality: u8) -> Result<String, String> {
    let rgb = img.to_rgb8();
    let mut buf = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(&mut buf, quality);
    encoder
        .encode_image(&rgb)
        .map_err(|e| format!("JPEG encode failed: {e}"))?;
    Ok(format!("data:image/jpeg;base64,{}", BASE64.encode(buf)))
}

pub fn encode_png_data_url(img: &DynamicImage) -> Result<String, String> {
    let rgba = img.to_rgba8();
    let mut buf = Vec::new();
    let encoder = PngEncoder::new(&mut buf);
    encoder
        .write_image(
            &rgba,
            rgba.width(),
            rgba.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| format!("PNG encode failed: {e}"))?;
    Ok(format!("data:image/png;base64,{}", BASE64.encode(buf)))
}

pub fn crop_zoom_region(
    frame: &CapturedFrame,
    x1: f64,
    y1: f64,
    x2: f64,
    y2: f64,
) -> Result<ScreenshotResult, String> {
    let iw = frame.image_width.max(1) as f64;
    let ih = frame.image_height.max(1) as f64;
    let full_w = frame.full_image.width();
    let full_h = frame.full_image.height();
    let scale_x = full_w as f64 / iw;
    let scale_y = full_h as f64 / ih;

    let min_x = x1.min(x2).max(0.0);
    let min_y = y1.min(y2).max(0.0);
    let max_x = x1.max(x2).min(iw);
    let max_y = y1.max(y2).min(ih);

    let cx = ((min_x * scale_x).floor() as u32).min(full_w.saturating_sub(1));
    let cy = ((min_y * scale_y).floor() as u32).min(full_h.saturating_sub(1));
    let cw = (((max_x - min_x) * scale_x).ceil() as u32)
        .max(16)
        .min(full_w.saturating_sub(cx));
    let ch = (((max_y - min_y) * scale_y).ceil() as u32)
        .max(16)
        .min(full_h.saturating_sub(cy));

    if cw == 0 || ch == 0 {
        return Err("Zoom region is empty.".to_string());
    }

    let cropped = frame.full_image.crop_imm(cx, cy, cw, ch);
    let max_edge = cropped.width().max(cropped.height());
    let output_img = if max_edge < 960 {
        let up = (960.0 / max_edge as f64).min(3.0);
        let nw = ((cropped.width() as f64 * up).round() as u32).max(1);
        let nh = ((cropped.height() as f64 * up).round() as u32).max(1);
        cropped.resize_exact(nw, nh, FilterType::Lanczos3)
    } else if max_edge > DEFAULT_MAX_DIM {
        let (d, _, _) = downscale_image(&cropped, DEFAULT_MAX_DIM);
        d
    } else {
        cropped
    };

    let logical_scale_x = frame.screen_width as f64 / full_w.max(1) as f64;
    let logical_scale_y = frame.screen_height as f64 / full_h.max(1) as f64;
    let logical_ox = frame.origin_x + (cx as f64 * logical_scale_x).round() as i32;
    let logical_oy = frame.origin_y + (cy as f64 * logical_scale_y).round() as i32;
    let logical_cw = ((cw as f64 * logical_scale_x).round() as u32).max(1);
    let logical_ch = ((ch as f64 * logical_scale_y).round() as u32).max(1);

    let data_url = encode_png_data_url(&output_img)?;
    Ok(ScreenshotResult {
        data_url,
        mime: "image/png".to_string(),
        image_width: output_img.width(),
        image_height: output_img.height(),
        screen_width: logical_cw,
        screen_height: logical_ch,
        origin_x: logical_ox,
        origin_y: logical_oy,
        region_label: format!(
            "zoom({},{})..({},{})",
            min_x.round(),
            min_y.round(),
            max_x.round(),
            max_y.round()
        ),
        cursor_x: None,
        cursor_y: None,
        changed_pct: None,
    })
}

pub fn capture_and_store(
    state: &ComputerUseState,
    window: Option<&str>,
    monitor: Option<i32>,
    max_dim: Option<u32>,
    prefer_png: bool,
) -> Result<ScreenshotResult, String> {
    capture_and_store_opts(state, window, monitor, max_dim, prefer_png, false, 100, true)
}

pub fn capture_and_store_opts(
    state: &ComputerUseState,
    window: Option<&str>,
    monitor: Option<i32>,
    max_dim: Option<u32>,
    prefer_png: bool,
    show_grid: bool,
    grid_spacing: u32,
    show_cursor: bool,
) -> Result<ScreenshotResult, String> {
    let raw = platform_capture_screen(window, monitor)?;
    let screen_width = raw.logical_width.max(1);
    let screen_height = raw.logical_height.max(1);
    let target_max = max_dim.unwrap_or(DEFAULT_MAX_DIM).clamp(320, 2560);
    let (mut scaled, image_width, image_height) = downscale_image(&raw.image, target_max);

    let cursor_screen = platform_get_cursor_pos();
    let (cursor_img_x, cursor_img_y) = if let Some((cx, cy)) = cursor_screen {
        let sx = (cx - raw.origin_x) as f64 * (image_width as f64 / screen_width as f64);
        let sy = (cy - raw.origin_y) as f64 * (image_height as f64 / screen_height as f64);
        (Some(sx.round() as i32), Some(sy.round() as i32))
    } else {
        (None, None)
    };

    if show_grid {
        drawing::draw_coordinate_grid(&mut scaled, grid_spacing);
    }
    if show_cursor {
        if let (Some(cx), Some(cy)) = (cursor_img_x, cursor_img_y) {
            drawing::draw_cursor_marker(&mut scaled, cx, cy);
        }
    }

    let (data_url, mime) = if prefer_png {
        (encode_png_data_url(&scaled)?, "image/png".to_string())
    } else {
        (
            encode_jpeg_data_url(&scaled, DEFAULT_JPEG_QUALITY)?,
            "image/jpeg".to_string(),
        )
    };

    let full_image = Arc::new(raw.image);
    let prev_full = {
        let guard = state.lock_inner();
        guard.last_frame.as_ref().and_then(|prev| {
            if prev.screen_width == screen_width && prev.screen_height == screen_height {
                Some(Arc::clone(&prev.full_image))
            } else {
                None
            }
        })
    };
    let changed_pct = prev_full
        .as_ref()
        .map(|prev| drawing::compute_frame_diff_pct(prev, &full_image));

    let frame = CapturedFrame {
        full_image,
        image_width,
        image_height,
        screen_width,
        screen_height,
        origin_x: raw.origin_x,
        origin_y: raw.origin_y,
    };

    {
        let mut guard = state.lock_inner();
        guard.last_frame = Some(frame);
    }

    Ok(ScreenshotResult {
        data_url,
        mime,
        image_width,
        image_height,
        screen_width,
        screen_height,
        origin_x: raw.origin_x,
        origin_y: raw.origin_y,
        region_label: raw.region_label,
        cursor_x: cursor_img_x,
        cursor_y: cursor_img_y,
        changed_pct,
    })
}

pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
    platform_list_windows()
}

pub fn start_bridge_server(app: AppHandle, state: ComputerUseState) -> Result<BridgeInfo, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind Computer Use bridge: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read bridge port: {e}"))?
        .port();
    let url = format!("http://127.0.0.1:{port}");
    {
        let mut guard = state.lock_inner();
        guard.bridge_url = url.clone();
    }
    let info = state.bridge_info();
    let token = info.token.clone();
    let active_conns = Arc::new(AtomicUsize::new(0));

    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let cur = active_conns.fetch_add(1, Ordering::Relaxed);
            if cur >= MAX_CONCURRENT_CONNS {
                active_conns.fetch_sub(1, Ordering::Relaxed);
                let _ = write_json_response(
                    &mut stream,
                    "503 Service Unavailable",
                    &json!({ "ok": false, "error": "Too many concurrent connections" }),
                );
                continue;
            }
            let app_clone = app.clone();
            let state_clone = state.clone();
            let token_clone = token.clone();
            let conns_clone = active_conns.clone();
            thread::spawn(move || {
                let _ = handle_http_connection(stream, &app_clone, &state_clone, &token_clone);
                conns_clone.fetch_sub(1, Ordering::Relaxed);
            });
        }
    });

    Ok(info)
}

fn write_json_response(stream: &mut TcpStream, status: &str, body: &Value) -> std::io::Result<()> {
    let text = serde_json::to_string(body).unwrap_or_else(|_| "{\"ok\":false}".to_string());
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        text.len(),
        text
    );
    stream.write_all(resp.as_bytes())?;
    stream.flush()
}

fn read_bounded_line(reader: &mut BufReader<TcpStream>, max_bytes: usize) -> std::io::Result<Option<String>> {
    let mut buf = Vec::with_capacity(128);
    let mut total = 0usize;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return if total == 0 {
                Ok(None)
            } else {
                Ok(Some(String::from_utf8_lossy(&buf).to_string()))
            };
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            let take = pos + 1;
            if total + take > max_bytes {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Line too long",
                ));
            }
            buf.extend_from_slice(&available[..take]);
            reader.consume(take);
            return Ok(Some(String::from_utf8_lossy(&buf).to_string()));
        } else {
            let len = available.len();
            if total + len > max_bytes {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Line too long",
                ));
            }
            buf.extend_from_slice(available);
            total += len;
            reader.consume(len);
        }
    }
}

fn is_loopback_host(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() {
        return true;
    }
    let name = if let Some(rest) = h.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        h.split(':').next().unwrap_or("")
    };
    matches!(name, "127.0.0.1" | "localhost" | "::1")
}

fn handle_http_connection(
    mut stream: TcpStream,
    app: &AppHandle,
    state: &ComputerUseState,
    expected_token: &str,
) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let mut reader = BufReader::new(stream.try_clone()?);
    let request_line = match read_bounded_line(&mut reader, MAX_REQUEST_LINE_BYTES) {
        Ok(Some(l)) => l,
        Ok(None) => return Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::InvalidData => {
            return write_json_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                &json!({ "ok": false, "error": "Request line too long" }),
            );
        }
        Err(_) => return Ok(()),
    };
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");

    let mut content_length: Option<usize> = None;
    let mut auth_header = String::new();
    let mut host_header = String::new();
    let mut header_count = 0usize;
    loop {
        let line = match read_bounded_line(&mut reader, MAX_HEADER_LINE_BYTES) {
            Ok(Some(l)) => l,
            Ok(None) => break,
            Err(e) if e.kind() == std::io::ErrorKind::InvalidData => {
                return write_json_response(
                    &mut stream,
                    "431 Request Header Fields Too Large",
                    &json!({ "ok": false, "error": "Header too long" }),
                );
            }
            Err(_) => return Ok(()),
        };
        if line == "\r\n" || line == "\n" {
            break;
        }
        header_count += 1;
        if header_count > MAX_HEADER_COUNT {
            return write_json_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                &json!({ "ok": false, "error": "Too many headers" }),
            );
        }
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let vt = v.trim();
            if kl == "content-length" {
                if content_length.is_some() {
                    return write_json_response(
                        &mut stream,
                        "400 Bad Request",
                        &json!({ "ok": false, "error": "Duplicate Content-Length header" }),
                    );
                }
                if vt.is_empty() || !vt.bytes().all(|b| b.is_ascii_digit()) {
                    return write_json_response(
                        &mut stream,
                        "400 Bad Request",
                        &json!({ "ok": false, "error": "Invalid Content-Length header" }),
                    );
                }
                let parsed = match vt.parse::<usize>() {
                    Ok(n) => n,
                    Err(_) => {
                        return write_json_response(
                            &mut stream,
                            "400 Bad Request",
                            &json!({ "ok": false, "error": "Invalid Content-Length header" }),
                        );
                    }
                };
                content_length = Some(parsed);
            } else if kl == "transfer-encoding" {
                return write_json_response(
                    &mut stream,
                    "400 Bad Request",
                    &json!({ "ok": false, "error": "Transfer-Encoding is not supported" }),
                );
            } else if kl == "authorization" {
                auth_header = vt.to_string();
            } else if kl == "host" {
                host_header = vt.to_string();
            }
        }
    }

    if !is_loopback_host(&host_header) {
        return write_json_response(
            &mut stream,
            "403 Forbidden",
            &json!({ "ok": false, "error": "Forbidden Host header" }),
        );
    }

    if method == "GET" && path == "/healthz" {
        return write_json_response(&mut stream, "200 OK", &json!({ "ok": true }));
    }

    let expected_auth = format!("Bearer {expected_token}");
    if !constant_time_eq(&auth_header, &expected_auth) {
        return write_json_response(
            &mut stream,
            "401 Unauthorized",
            &json!({ "ok": false, "error": "Unauthorized" }),
        );
    }

    if method != "POST" || path != "/rpc" {
        return write_json_response(
            &mut stream,
            "404 Not Found",
            &json!({ "ok": false, "error": "Not found" }),
        );
    }

    let body_len = content_length.unwrap_or(0);
    if body_len > MAX_BODY_BYTES {
        return write_json_response(
            &mut stream,
            "413 Payload Too Large",
            &json!({ "ok": false, "error": "Payload too large" }),
        );
    }

    let mut body_bytes = vec![0u8; body_len];
    if body_len > 0 {
        reader.read_exact(&mut body_bytes)?;
    }

    let payload: Value = match serde_json::from_slice(&body_bytes) {
        Ok(v) => v,
        Err(e) => {
            return write_json_response(
                &mut stream,
                "400 Bad Request",
                &json!({ "ok": false, "error": format!("Invalid JSON: {e}") }),
            );
        }
    };

    let action = payload.get("action").and_then(|v| v.as_str()).unwrap_or("");
    let params = payload.get("params").cloned().unwrap_or_else(|| json!({}));

    let resp = match dispatch_action(app, state, action, &params) {
        Ok(result) => json!({ "ok": true, "result": result }),
        Err(err) => json!({ "ok": false, "error": err }),
    };
    write_json_response(&mut stream, "200 OK", &resp)
}

pub fn smooth_move_points(from: (i32, i32), to: (i32, i32)) -> Vec<(i32, i32)> {
    let dx = (to.0 - from.0) as f64;
    let dy = (to.1 - from.1) as f64;
    let dist = (dx * dx + dy * dy).sqrt();
    if dist < 4.0 {
        return vec![to];
    }
    // Scale step count by distance: snappy for short moves, smooth for long glides.
    let steps = ((dist / 42.0).round() as usize).clamp(6, 22);
    let mut pts = Vec::with_capacity(steps);
    for i in 1..=steps {
        let t = i as f64 / steps as f64;
        // Ease-out cubic: starts fast, settles gently onto the target.
        let eased = 1.0 - (1.0 - t).powi(3);
        let px = (from.0 as f64 + dx * eased).round() as i32;
        let py = (from.1 as f64 + dy * eased).round() as i32;
        if pts.last().copied() != Some((px, py)) {
            pts.push((px, py));
        }
    }
    if pts.last().copied() != Some(to) {
        pts.push(to);
    }
    pts
}

fn split_key_combo(raw_key: &str, extra_modifiers: &[String]) -> (String, Vec<String>) {
    let mut mods: Vec<String> = extra_modifiers.to_vec();
    let trimmed = raw_key.trim();
    if trimmed.contains('+') && trimmed != "+" {
        let parts: Vec<&str> = trimmed
            .split('+')
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .collect();
        if parts.len() >= 2 {
            for p in &parts[..parts.len() - 1] {
                if !mods.iter().any(|existing| existing.eq_ignore_ascii_case(p)) {
                    mods.push((*p).to_string());
                }
            }
            return (parts[parts.len() - 1].to_string(), mods);
        }
    }
    (trimmed.to_string(), mods)
}

fn format_key_combo_badge(key: &str, modifiers: &[String]) -> String {
    let nice_mod = |m: &str| match m.to_lowercase().as_str() {
        "ctrl" | "control" | "lctrl" => "Ctrl".to_string(),
        "alt" | "lalt" => "Alt".to_string(),
        "shift" | "lshift" => "Shift".to_string(),
        "super" | "meta" | "win" | "cmd" => "Super".to_string(),
        other => other.to_string(),
    };
    let nice_key = match key.to_lowercase().as_str() {
        "return" | "enter" => "Enter ↵".to_string(),
        "escape" | "esc" => "Esc".to_string(),
        "backspace" => "Backspace ⌫".to_string(),
        "tab" => "Tab ⇥".to_string(),
        "space" | " " => "Space".to_string(),
        "up" => "↑".to_string(),
        "down" => "↓".to_string(),
        "left" => "←".to_string(),
        "right" => "→".to_string(),
        other if other.len() == 1 => other.to_uppercase(),
        other => other.to_string(),
    };
    if modifiers.is_empty() {
        nice_key
    } else {
        let mods: Vec<String> = modifiers.iter().map(|m| nice_mod(m)).collect();
        format!("{} + {nice_key}", mods.join(" + "))
    }
}

fn smooth_mouse_move(
    target_x: i32,
    target_y: i32,
    app: &AppHandle,
    state: &ComputerUseState,
) -> Result<(), String> {
    if let Some(start) = platform_get_cursor_pos() {
        let pts = smooth_move_points(start, (target_x, target_y));
        let step_ms = if pts.len() <= 8 { 8 } else { 9 };
        for (idx, &(px, py)) in pts.iter().enumerate() {
            if platform_is_escape_pressed() {
                state.stop(Some(app));
                return Err("Computer Use paused: user pressed Escape.".to_string());
            }
            if state.cancel_flag.load(Ordering::Relaxed) {
                return Err("Computer Use paused or cancelled.".to_string());
            }
            platform_mouse_move(px, py)?;
            if idx + 1 < pts.len() {
                thread::sleep(Duration::from_millis(step_ms));
            }
        }
        return Ok(());
    }
    if state.cancel_flag.load(Ordering::Relaxed) {
        return Err("Computer Use paused or cancelled.".to_string());
    }
    platform_mouse_move(target_x, target_y)
}

fn sleep_chunked(ms: u64, app: &AppHandle, state: &ComputerUseState) -> Result<(), String> {
    let mut elapsed = 0u64;
    while elapsed < ms {
        if platform_is_escape_pressed() {
            state.stop(Some(app));
            return Err("Computer Use paused: user pressed Escape.".to_string());
        }
        if state.is_cancelled() {
            return Err("Computer Use paused or cancelled.".to_string());
        }
        let chunk = (ms - elapsed).min(25);
        thread::sleep(Duration::from_millis(chunk));
        elapsed += chunk;
    }
    Ok(())
}

fn resolve_coords(state: &ComputerUseState, x: f64, y: f64) -> Result<(i32, i32), String> {
    let guard = state.lock_inner();
    if let Some(frame) = guard.last_frame.as_ref() {
        Ok(map_to_screen(x, y, frame))
    } else {
        Ok((x.round() as i32, y.round() as i32))
    }
}

fn dispatch_action(
    app: &AppHandle,
    state: &ComputerUseState,
    action: &str,
    params: &Value,
) -> Result<Value, String> {
    let _active_guard = ActiveActionGuard::enter(state, app);
    match action {
        "capabilities" => Ok(json!(platform_detect_capabilities())),
        "status" => {
            let guard = state.lock_inner();
            Ok(json!({
                "active": guard.active,
                "paused": guard.paused,
                "cancelled": guard.cancelled,
                "lastAction": guard.last_action,
                "lastDetail": guard.last_detail,
                "capabilities": guard.capabilities,
            }))
        }
        "pause" => {
            state.pause(Some(app));
            Ok(json!({ "ok": true, "paused": true }))
        }
        "stop" => {
            state.stop(Some(app));
            Ok(json!({ "ok": true, "stopped": true }))
        }
        "resume" => {
            state.resume(Some(app));
            Ok(json!({ "ok": true, "resumed": true }))
        }
        "list_windows" => {
            let wins = platform_list_windows()?;
            Ok(json!({ "windows": wins }))
        }
        "screenshot" => {
            let window = params.get("window").and_then(|v| v.as_str());
            let monitor = params.get("monitor").and_then(|v| v.as_i64()).map(|n| n as i32);
            let max_dim = params.get("maxDim").and_then(|v| v.as_u64()).map(|n| n as u32);
            let prefer_png = params.get("png").and_then(|v| v.as_bool()).unwrap_or(false);
            let show_grid = params.get("grid").and_then(|v| v.as_bool()).unwrap_or(false);
            let grid_spacing = params
                .get("gridSpacing")
                .and_then(|v| v.as_u64())
                .unwrap_or(100) as u32;
            let show_cursor = params.get("cursor").and_then(|v| v.as_bool()).unwrap_or(true);
            let res = capture_and_store_opts(
                state,
                window,
                monitor,
                max_dim,
                prefer_png,
                show_grid,
                grid_spacing,
                show_cursor,
            )?;
            Ok(json!(res))
        }
        "zoom" => {
            let x1 = params.get("x1").and_then(|v| v.as_f64()).ok_or("Missing x1")?;
            let y1 = params.get("y1").and_then(|v| v.as_f64()).ok_or("Missing y1")?;
            let x2 = params.get("x2").and_then(|v| v.as_f64()).ok_or("Missing x2")?;
            let y2 = params.get("y2").and_then(|v| v.as_f64()).ok_or("Missing y2")?;
            let frame_snapshot = {
                let guard = state.lock_inner();
                let frame = guard
                    .last_frame
                    .as_ref()
                    .ok_or("No screenshot cached yet. Call computer_screenshot first.")?;
                CapturedFrame {
                    full_image: Arc::clone(&frame.full_image),
                    image_width: frame.image_width,
                    image_height: frame.image_height,
                    screen_width: frame.screen_width,
                    screen_height: frame.screen_height,
                    origin_x: frame.origin_x,
                    origin_y: frame.origin_y,
                }
            };
            let zoomed = crop_zoom_region(&frame_snapshot, x1, y1, x2, y2)?;
            Ok(json!(zoomed))
        }
        "focus_window" => {
            state.check_input_allowed(app)?;
            let id = params
                .get("window_id")
                .or_else(|| params.get("id"))
                .and_then(|v| v.as_str());
            let title = params.get("title").and_then(|v| v.as_str());
            state.set_active_action(
                app,
                "focus_window",
                title.or(id).unwrap_or("window"),
            );
            platform_focus_window(id, title)?;
            Ok(json!({ "ok": true }))
        }
        "mouse_move" => {
            state.check_input_allowed(app)?;
            let x = params.get("x").and_then(|v| v.as_f64()).ok_or("Missing x")?;
            let y = params.get("y").and_then(|v| v.as_f64()).ok_or("Missing y")?;
            let (sx, sy) = resolve_coords(state, x, y)?;
            state.set_active_action(app, "mouse_move", &format!("Курсор → ({sx}, {sy})"));
            smooth_mouse_move(sx, sy, app, state)?;
            Ok(json!({ "ok": true, "x": sx, "y": sy }))
        }
        "mouse_move_rel" => {
            state.check_input_allowed(app)?;
            let dx = params.get("dx").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
            let dy = params.get("dy").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
            let steps = params
                .get("steps")
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .clamp(1, 20) as i32;
            state.set_active_action(app, "mouse_move_rel", &format!("Камера Δ({dx}, {dy})"));
            let mut rem_x = dx;
            let mut rem_y = dy;
            for i in 0..steps {
                if platform_is_escape_pressed() {
                    state.stop(Some(app));
                    return Err("Computer Use paused: user pressed Escape.".to_string());
                }
                if state.is_cancelled() {
                    return Err("Computer Use paused or cancelled.".to_string());
                }
                let left = steps - i;
                let sx = rem_x / left;
                let sy = rem_y / left;
                rem_x -= sx;
                rem_y -= sy;
                platform_mouse_move_rel(sx, sy)?;
                if i + 1 < steps {
                    thread::sleep(Duration::from_millis(12));
                }
            }
            Ok(json!({ "ok": true, "dx": dx, "dy": dy, "steps": steps }))
        }
        "key_hold" => {
            state.check_input_allowed(app)?;
            let raw_keys: Vec<String> = if let Some(arr) = params.get("keys").and_then(|v| v.as_array()) {
                arr.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect()
            } else if let Some(single) = params.get("key").and_then(|v| v.as_str()) {
                vec![single.to_string()]
            } else {
                return Err("key_hold requires 'keys' array.".to_string());
            };
            let mut keys: Vec<String> = Vec::new();
            for rk in raw_keys {
                let (primary, mods) = split_key_combo(&rk, &[]);
                for m in mods {
                    if !keys.iter().any(|existing| existing.eq_ignore_ascii_case(&m)) {
                        keys.push(m);
                    }
                }
                if !primary.is_empty() && !keys.iter().any(|existing| existing.eq_ignore_ascii_case(&primary)) {
                    keys.push(primary);
                }
            }
            if keys.is_empty() {
                return Err("key_hold requires at least 1 key.".to_string());
            }
            let ms = params
                .get("ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(300)
                .clamp(20, 10_000);
            let label = keys
                .iter()
                .map(|k| format_key_combo_badge(k, &[]))
                .collect::<Vec<_>>()
                .join(" + ");
            state.set_active_action(app, "key_hold", &format!("Удержание: {label} ({ms} мс)"));
            if let Err(e) = platform_key_hold(&keys, ms, &state.cancel_flag) {
                if platform_is_escape_pressed() || (e.contains("paused or cancelled") && !state.is_cancelled()) {
                    state.stop(Some(app));
                }
                return Err(e);
            }
            Ok(json!({ "ok": true, "keys": keys, "ms": ms }))
        }
        "mouse_click" => {
            state.check_input_allowed(app)?;
            let x = params.get("x").and_then(|v| v.as_f64()).ok_or("Missing x")?;
            let y = params.get("y").and_then(|v| v.as_f64()).ok_or("Missing y")?;
            let button = params.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let clicks = params.get("clicks").and_then(|v| v.as_u64()).unwrap_or(1).clamp(1, 3) as u32;
            let (sx, sy) = resolve_coords(state, x, y)?;
            let btn_label = match button {
                "right" => "ПКМ",
                "middle" => "СКМ",
                _ if clicks == 2 => "Двойной клик",
                _ => "Клик",
            };
            state.set_active_action(app, "click", &format!("{btn_label} ({sx}, {sy})"));
            smooth_mouse_move(sx, sy, app, state)?;
            platform_mouse_click(sx, sy, button, clicks)?;
            Ok(json!({ "ok": true, "x": sx, "y": sy, "button": button, "clicks": clicks }))
        }
        "mouse_drag" => {
            state.check_input_allowed(app)?;
            let fx = params.get("from_x").and_then(|v| v.as_f64()).ok_or("Missing from_x")?;
            let fy = params.get("from_y").and_then(|v| v.as_f64()).ok_or("Missing from_y")?;
            let tx = params.get("to_x").and_then(|v| v.as_f64()).ok_or("Missing to_x")?;
            let ty = params.get("to_y").and_then(|v| v.as_f64()).ok_or("Missing to_y")?;
            let button = params.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let duration_ms = params
                .get("duration_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(280)
                .clamp(40, 4000);
            let p1 = resolve_coords(state, fx, fy)?;
            let p2 = resolve_coords(state, tx, ty)?;
            let pts = interpolate_path(&[p1, p2], 8.0);
            let step_ms = (duration_ms / pts.len().max(1) as u64).max(2);
            state.set_active_action(
                app,
                "drag",
                &format!("Перетаскивание ({}, {}) → ({}, {})", p1.0, p1.1, p2.0, p2.1),
            );
            smooth_mouse_move(p1.0, p1.1, app, state)?;
            if let Err(e) = platform_draw_path(&pts, button, step_ms, &state.cancel_flag) {
                if platform_is_escape_pressed() || (e.contains("paused or cancelled") && !state.is_cancelled()) {
                    state.stop(Some(app));
                }
                return Err(e);
            }
            Ok(json!({ "ok": true, "points": pts.len() }))
        }
        "draw_path" => {
            state.check_input_allowed(app)?;
            let raw_pts = params
                .get("points")
                .and_then(|v| v.as_array())
                .ok_or("Missing points array")?;
            if raw_pts.len() < 2 {
                return Err("draw_path requires at least 2 points.".to_string());
            }
            let button = params.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let smooth = params.get("smooth").and_then(|v| v.as_bool()).unwrap_or(true);
            let closed = params.get("closed").and_then(|v| v.as_bool()).unwrap_or(false);
            let step_ms = params
                .get("step_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(4)
                .clamp(0, 100);
            let mut screen_pts = Vec::with_capacity(raw_pts.len());
            for item in raw_pts {
                if let Some(arr) = item.as_array() {
                    if arr.len() >= 2 {
                        let x = arr[0].as_f64().ok_or("Invalid point x")?;
                        let y = arr[1].as_f64().ok_or("Invalid point y")?;
                        let (sx, sy) = resolve_coords(state, x, y)?;
                        screen_pts.push((sx as f64, sy as f64));
                    }
                }
            }
            if screen_pts.len() < 2 {
                return Err("draw_path requires at least 2 valid [x, y] points.".to_string());
            }
            let interp = if smooth {
                drawing::centripetal_catmull_rom(&screen_pts, closed, 8.0)
            } else {
                drawing::linear_subdivide(&screen_pts, closed, 10.0)
            };
            state.set_active_action(
                app,
                "draw_path",
                &format!("Рисование: {} точек", interp.len()),
            );
            if let Some(first) = interp.first() {
                smooth_mouse_move(first.0, first.1, app, state)?;
            }
            if let Err(e) = platform_draw_path(&interp, button, step_ms, &state.cancel_flag) {
                if platform_is_escape_pressed() || (e.contains("paused or cancelled") && !state.is_cancelled()) {
                    state.stop(Some(app));
                }
                return Err(e);
            }
            Ok(json!({ "ok": true, "interpolatedPoints": interp.len() }))
        }
        "draw_strokes" => {
            state.check_input_allowed(app)?;
            let strokes = params
                .get("strokes")
                .and_then(|v| v.as_array())
                .ok_or("Missing strokes array")?;
            if strokes.is_empty() {
                return Err("draw_strokes requires at least 1 stroke.".to_string());
            }
            let default_button = params.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let step_ms = params
                .get("step_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(2)
                .clamp(0, 50);
            let mut total_pts = 0usize;
            for (idx, stroke) in strokes.iter().enumerate() {
                state.check_input_allowed(app)?;
                let button = stroke.get("button").and_then(|v| v.as_str()).unwrap_or(default_button);
                let closed = stroke.get("closed").and_then(|v| v.as_bool()).unwrap_or(false);
                let smooth = stroke.get("smooth").and_then(|v| v.as_bool()).unwrap_or(true);
                let img_pts: Vec<(f64, f64)> = if stroke.get("type").is_some() || stroke.get("shape").is_some() {
                    drawing::primitive_to_points(stroke)?
                } else if let Some(arr) = stroke.get("points").and_then(|v| v.as_array()) {
                    arr.iter()
                        .filter_map(|p| {
                            let a = p.as_array()?;
                            if a.len() >= 2 {
                                Some((a[0].as_f64()?, a[1].as_f64()?))
                            } else {
                                None
                            }
                        })
                        .collect()
                } else {
                    return Err(format!("Stroke #{idx} needs 'points' or primitive 'type'."));
                };
                if img_pts.len() < 2 {
                    continue;
                }
                let mut screen_pts = Vec::with_capacity(img_pts.len());
                for (ix, iy) in img_pts {
                    let (sx, sy) = resolve_coords(state, ix, iy)?;
                    screen_pts.push((sx as f64, sy as f64));
                }
                let is_primitive = stroke.get("type").is_some() || stroke.get("shape").is_some();
                let interp = if smooth && !is_primitive {
                    drawing::centripetal_catmull_rom(&screen_pts, closed, 8.0)
                } else {
                    drawing::linear_subdivide(&screen_pts, closed, 10.0)
                };
                state.set_active_action(
                    app,
                    "draw_strokes",
                    &format!("Штрих {}/{}", idx + 1, strokes.len()),
                );
                if let Some(first) = interp.first() {
                    platform_mouse_move(first.0, first.1)?;
                }
                if let Err(e) = platform_draw_path(&interp, button, step_ms, &state.cancel_flag) {
                if platform_is_escape_pressed() || (e.contains("paused or cancelled") && !state.is_cancelled()) {
                    state.stop(Some(app));
                }
                return Err(e);
            }
                total_pts += interp.len();
                thread::sleep(Duration::from_millis(25));
            }
            Ok(json!({ "ok": true, "strokes": strokes.len(), "totalPoints": total_pts }))
        }
        "draw_svg" => {
            state.check_input_allowed(app)?;
            let paths: Vec<String> = if let Some(d) = params.get("path").and_then(|v| v.as_str()) {
                vec![d.to_string()]
            } else if let Some(arr) = params.get("paths").and_then(|v| v.as_array()) {
                arr.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect()
            } else {
                return Err("draw_svg requires 'path' or 'paths' array of SVG path strings.".to_string());
            };
            if paths.is_empty() {
                return Err("No SVG paths provided.".to_string());
            }
            let view_box = params.get("viewBox").and_then(|v| v.as_array()).and_then(|a| {
                if a.len() == 4 {
                    Some([a[0].as_f64()?, a[1].as_f64()?, a[2].as_f64()?, a[3].as_f64()?])
                } else {
                    None
                }
            });
            let canvas = params.get("canvas").and_then(|v| v.as_array()).and_then(|a| {
                if a.len() == 4 {
                    Some([a[0].as_f64()?, a[1].as_f64()?, a[2].as_f64()?, a[3].as_f64()?])
                } else {
                    None
                }
            }).ok_or("draw_svg requires 'canvas': [x1, y1, x2, y2] in screenshot coordinates.")?;
            let button = params.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let step_ms = params
                .get("step_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(2)
                .clamp(0, 50);

            let mut all_strokes = Vec::new();
            for d in &paths {
                all_strokes.extend(drawing::parse_svg_path_strokes(d));
            }
            if all_strokes.is_empty() {
                return Err("SVG path data produced no drawable strokes.".to_string());
            }
            let mapped = drawing::map_strokes_to_canvas(all_strokes, view_box, canvas);
            let count = mapped.len();
            let mut total_pts = 0usize;
            for (idx, stroke) in mapped.iter().enumerate() {
                state.check_input_allowed(app)?;
                if stroke.len() < 2 {
                    continue;
                }
                let mut screen_pts = Vec::with_capacity(stroke.len());
                for &(ix, iy) in stroke {
                    let (sx, sy) = resolve_coords(state, ix, iy)?;
                    screen_pts.push((sx as f64, sy as f64));
                }
                let interp = drawing::linear_subdivide(&screen_pts, false, 10.0);
                state.set_active_action(
                    app,
                    "draw_svg",
                    &format!("SVG штрих {}/{}", idx + 1, count),
                );
                if let Some(first) = interp.first() {
                    platform_mouse_move(first.0, first.1)?;
                }
                if let Err(e) = platform_draw_path(&interp, button, step_ms, &state.cancel_flag) {
                if platform_is_escape_pressed() || (e.contains("paused or cancelled") && !state.is_cancelled()) {
                    state.stop(Some(app));
                }
                return Err(e);
            }
                total_pts += interp.len();
                thread::sleep(Duration::from_millis(25));
            }
            Ok(json!({ "ok": true, "strokes": count, "totalPoints": total_pts }))
        }
        "batch_actions" => {
            let actions = params
                .get("actions")
                .and_then(|v| v.as_array())
                .ok_or("Missing actions array")?;
            if actions.is_empty() {
                return Err("batch_actions requires at least 1 action.".to_string());
            }
            if actions.len() > 20 {
                return Err("batch_actions supports at most 20 actions per call.".to_string());
            }
            let mut results = Vec::with_capacity(actions.len());
            for (idx, item) in actions.iter().enumerate() {
                state.check_input_allowed(app)?;
                let sub_action = item
                    .get("action")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| format!("Action #{idx} missing 'action' name."))?;
                if !matches!(
                    sub_action,
                    "focus_window"
                        | "mouse_move"
                        | "mouse_move_rel"
                        | "mouse_click"
                        | "mouse_drag"
                        | "draw_path"
                        | "draw_strokes"
                        | "draw_svg"
                        | "scroll"
                        | "type_text"
                        | "key_press"
                        | "key_hold"
                        | "wait"
                ) {
                    return Err(format!("Action '{sub_action}' is not allowed inside batch_actions."));
                }
                let sub_params = match item.get("params") {
                    Some(v) if v.is_object() => v.clone(),
                    _ => item.clone(),
                };
                match dispatch_action(app, state, sub_action, &sub_params) {
                    Ok(val) => results.push(json!({ "index": idx, "action": sub_action, "ok": true, "result": val })),
                    Err(err) => {
                        return Err(format!(
                            "batch_actions stopped at step #{idx} ({sub_action}) after {} ok step(s): {err}",
                            results.len()
                        ));
                    }
                }
                thread::sleep(Duration::from_millis(60));
            }
            Ok(json!({ "ok": true, "executed": results.len(), "results": results }))
        }
        "scroll" => {
            state.check_input_allowed(app)?;
            let dx = params.get("delta_x").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
            let dy = params.get("delta_y").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
            let opt_x = params.get("x").and_then(|v| v.as_f64());
            let opt_y = params.get("y").and_then(|v| v.as_f64());
            if let (Some(x), Some(y)) = (opt_x, opt_y) {
                let (sx, sy) = resolve_coords(state, x, y)?;
                smooth_mouse_move(sx, sy, app, state)?;
            }
            let dir = if dy > 0 {
                "Скролл ↓"
            } else if dy < 0 {
                "Скролл ↑"
            } else if dx > 0 {
                "Скролл →"
            } else {
                "Скролл ←"
            };
            state.set_active_action(app, "scroll", dir);
            platform_scroll(dx, dy)?;
            Ok(json!({ "ok": true, "deltaX": dx, "deltaY": dy }))
        }
        "type_text" => {
            state.check_input_allowed(app)?;
            let text = params.get("text").and_then(|v| v.as_str()).ok_or("Missing text")?;
            let press_enter = params
                .get("press_enter")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let preview: String = text.chars().take(36).collect();
            let detail = if press_enter {
                format!("⌨ «{preview}» + Enter ↵")
            } else {
                format!("⌨ «{preview}»")
            };
            state.set_active_action(app, "type", &detail);
            if let Err(e) = platform_type_text(text, &state.cancel_flag) {
                if platform_is_escape_pressed() || (e.contains("paused or cancelled") && !state.is_cancelled()) {
                    state.stop(Some(app));
                }
                return Err(e);
            }
            if press_enter {
                platform_key_press("Return", &[])?;
            }
            Ok(json!({ "ok": true, "chars": text.chars().count() }))
        }
        "key_press" => {
            state.check_input_allowed(app)?;
            let raw_key = params.get("key").and_then(|v| v.as_str()).ok_or("Missing key")?;
            let raw_modifiers: Vec<String> = params
                .get("modifiers")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            let (key, modifiers) = split_key_combo(raw_key, &raw_modifiers);
            let badge = format_key_combo_badge(&key, &modifiers);
            state.set_active_action(app, "key", &format!("Клавиши: {badge}"));
            platform_key_press(&key, &modifiers)?;
            Ok(json!({ "ok": true, "key": badge }))
        }
        "wait" => {
            let ms = params.get("ms").and_then(|v| v.as_u64()).unwrap_or(500).clamp(50, 10_000);
            sleep_chunked(ms, app, state)?;
            Ok(json!({ "ok": true, "waitedMs": ms }))
        }
        other => Err(format!("Unknown computer_use action: {other}")),
    }
}

// ───────────────────────── Platform dispatch ─────────────────────────

#[cfg(target_os = "linux")]
fn platform_detect_capabilities() -> CapabilitiesInfo {
    linux::detect_capabilities()
}
#[cfg(target_os = "windows")]
fn platform_detect_capabilities() -> CapabilitiesInfo {
    windows::detect_capabilities()
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_detect_capabilities() -> CapabilitiesInfo {
    CapabilitiesInfo {
        os: std::env::consts::OS.to_string(),
        display_server: "unsupported".to_string(),
        ..Default::default()
    }
}

#[cfg(target_os = "linux")]
fn platform_capture_screen(window: Option<&str>, monitor: Option<i32>) -> Result<RawCapture, String> {
    linux::capture_screen(window, monitor)
}
#[cfg(target_os = "windows")]
fn platform_capture_screen(window: Option<&str>, monitor: Option<i32>) -> Result<RawCapture, String> {
    windows::capture_screen(window, monitor)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_capture_screen(_window: Option<&str>, _monitor: Option<i32>) -> Result<RawCapture, String> {
    Err("Screen capture is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_list_windows() -> Result<Vec<WindowInfo>, String> {
    linux::list_windows()
}
#[cfg(target_os = "windows")]
fn platform_list_windows() -> Result<Vec<WindowInfo>, String> {
    windows::list_windows()
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_list_windows() -> Result<Vec<WindowInfo>, String> {
    Err("Window listing is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_focus_window(id: Option<&str>, title: Option<&str>) -> Result<(), String> {
    linux::focus_window(id, title)
}
#[cfg(target_os = "windows")]
fn platform_focus_window(id: Option<&str>, title: Option<&str>) -> Result<(), String> {
    windows::focus_window(id, title)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_focus_window(_id: Option<&str>, _title: Option<&str>) -> Result<(), String> {
    Err("Window focus is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_mouse_move_rel(dx: i32, dy: i32) -> Result<(), String> {
    linux::mouse_move_rel(dx, dy)
}
#[cfg(target_os = "windows")]
fn platform_mouse_move_rel(dx: i32, dy: i32) -> Result<(), String> {
    windows::mouse_move_rel(dx, dy)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_mouse_move_rel(_dx: i32, _dy: i32) -> Result<(), String> {
    Err("Relative mouse input is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_key_hold(keys: &[String], ms: u64, cancel_flag: &AtomicBool) -> Result<(), String> {
    linux::key_hold(keys, ms, cancel_flag)
}
#[cfg(target_os = "windows")]
fn platform_key_hold(keys: &[String], ms: u64, cancel_flag: &AtomicBool) -> Result<(), String> {
    windows::key_hold(keys, ms, cancel_flag)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_key_hold(_keys: &[String], _ms: u64, _cancel_flag: &AtomicBool) -> Result<(), String> {
    Err("Key hold is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_mouse_move(x: i32, y: i32) -> Result<(), String> {
    linux::mouse_move(x, y)
}
#[cfg(target_os = "windows")]
fn platform_mouse_move(x: i32, y: i32) -> Result<(), String> {
    windows::mouse_move(x, y)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_mouse_move(_x: i32, _y: i32) -> Result<(), String> {
    Err("Input control is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_mouse_click(x: i32, y: i32, button: &str, clicks: u32) -> Result<(), String> {
    linux::mouse_click(x, y, button, clicks)
}
#[cfg(target_os = "windows")]
fn platform_mouse_click(x: i32, y: i32, button: &str, clicks: u32) -> Result<(), String> {
    windows::mouse_click(x, y, button, clicks)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_mouse_click(_x: i32, _y: i32, _button: &str, _clicks: u32) -> Result<(), String> {
    Err("Input control is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_draw_path(
    points: &[(i32, i32)],
    button: &str,
    step_ms: u64,
    cancel_flag: &AtomicBool,
) -> Result<(), String> {
    linux::draw_path(points, button, step_ms, cancel_flag)
}
#[cfg(target_os = "windows")]
fn platform_draw_path(
    points: &[(i32, i32)],
    button: &str,
    step_ms: u64,
    cancel_flag: &AtomicBool,
) -> Result<(), String> {
    windows::draw_path(points, button, step_ms, cancel_flag)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_draw_path(
    _points: &[(i32, i32)],
    _button: &str,
    _step_ms: u64,
    _cancel_flag: &AtomicBool,
) -> Result<(), String> {
    Err("Input control is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_scroll(dx: i32, dy: i32) -> Result<(), String> {
    linux::scroll(dx, dy)
}
#[cfg(target_os = "windows")]
fn platform_scroll(dx: i32, dy: i32) -> Result<(), String> {
    windows::scroll(dx, dy)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_scroll(_dx: i32, _dy: i32) -> Result<(), String> {
    Err("Input control is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_type_text(text: &str, cancel_flag: &AtomicBool) -> Result<(), String> {
    linux::type_text(text, cancel_flag)
}
#[cfg(target_os = "windows")]
fn platform_type_text(text: &str, cancel_flag: &AtomicBool) -> Result<(), String> {
    windows::type_text(text, cancel_flag)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_type_text(_text: &str, _cancel_flag: &AtomicBool) -> Result<(), String> {
    Err("Input control is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_key_press(key: &str, modifiers: &[String]) -> Result<(), String> {
    linux::key_press(key, modifiers)
}
#[cfg(target_os = "windows")]
fn platform_key_press(key: &str, modifiers: &[String]) -> Result<(), String> {
    windows::key_press(key, modifiers)
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_key_press(_key: &str, _modifiers: &[String]) -> Result<(), String> {
    Err("Input control is not yet implemented on this OS.".to_string())
}

#[cfg(target_os = "linux")]
fn platform_get_cursor_pos() -> Option<(i32, i32)> {
    linux::get_cursor_pos()
}
#[cfg(target_os = "windows")]
fn platform_get_cursor_pos() -> Option<(i32, i32)> {
    windows::get_cursor_pos()
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_get_cursor_pos() -> Option<(i32, i32)> {
    None
}

#[cfg(target_os = "linux")]
fn platform_release_all_buttons() {
    linux::release_all_buttons();
}
#[cfg(target_os = "windows")]
fn platform_release_all_buttons() {
    windows::release_all_buttons();
}
#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn platform_release_all_buttons() {}

#[cfg(target_os = "windows")]
fn platform_is_escape_pressed() -> bool {
    windows::is_escape_pressed()
}
#[cfg(not(target_os = "windows"))]
fn platform_is_escape_pressed() -> bool {
    false
}

#[cfg(target_os = "linux")]
fn register_hyprland_overlay_rules(w: i32, h: i32, x: i32, y: i32) {
    if std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_none() {
        return;
    }
    let lua = format!(
        "hl.window_rule({{ match = {{ title = \"^(DevX Computer Use)$\" }}, float = true, pin = true, size = {{ \"{w}\", \"{h}\" }}, move = {{ \"{x}\", \"{y}\" }}, no_shadow = true, no_blur = true }})"
    );
    let eval_ok = std::process::Command::new("hyprctl")
        .args(["eval", &lua])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !eval_ok {
        let batch = format!(
            "keyword windowrulev2 float,title:^(DevX Computer Use)$ ; \
             keyword windowrulev2 pin,title:^(DevX Computer Use)$ ; \
             keyword windowrulev2 size {w} {h},title:^(DevX Computer Use)$ ; \
             keyword windowrulev2 move {x} {y},title:^(DevX Computer Use)$"
        );
        let _ = std::process::Command::new("hyprctl")
            .args(["--batch", &batch])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
}

#[cfg(target_os = "linux")]
fn apply_hyprland_overlay_rules(w: i32, h: i32, x: i32, y: i32) {
    if std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_none() {
        return;
    }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(100));
        let Ok(out) = std::process::Command::new("hyprctl")
            .args(["clients", "-j"])
            .output()
        else {
            return;
        };
        let Ok(clients) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
            return;
        };
        let Some(arr) = clients.as_array() else {
            return;
        };
        let Some(win) = arr
            .iter()
            .find(|c| c.get("title").and_then(|v| v.as_str()) == Some("DevX Computer Use"))
        else {
            return;
        };
        let Some(addr) = win.get("address").and_then(|v| v.as_str()) else {
            return;
        };
        let floating = win.get("floating").and_then(|v| v.as_bool()).unwrap_or(false);
        let pinned = win.get("pinned").and_then(|v| v.as_bool()).unwrap_or(false);

        let mut lua_parts = Vec::new();
        if !floating {
            lua_parts.push(format!("hl.dispatch(\"setfloating\", \"address:{addr}\")"));
        }
        lua_parts.push(format!(
            "hl.dispatch(\"resizewindowpixel\", \"exact {w} {h},address:{addr}\")"
        ));
        lua_parts.push(format!(
            "hl.dispatch(\"movewindowpixel\", \"exact {x} {y},address:{addr}\")"
        ));
        if !pinned {
            lua_parts.push(format!("hl.dispatch(\"pin\", \"address:{addr}\")"));
        }
        let lua = lua_parts.join(" ; ");
        let eval_ok = std::process::Command::new("hyprctl")
            .args(["eval", &lua])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !eval_ok {
            let mut batch_parts = Vec::new();
            if !floating {
                batch_parts.push(format!("dispatch setfloating address:{addr}"));
            }
            batch_parts.push(format!("dispatch resizewindowpixel exact {w} {h},address:{addr}"));
            batch_parts.push(format!("dispatch movewindowpixel exact {x} {y},address:{addr}"));
            if !pinned {
                batch_parts.push(format!("dispatch pin address:{addr}"));
            }
            let batch = batch_parts.join(" ; ");
            let _ = std::process::Command::new("hyprctl")
                .args(["--batch", &batch])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
    });
}

pub fn show_cu_overlay(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
        const OVERLAY_LABEL: &str = "cu-overlay";
        const OVERLAY_W: f64 = 320.0;
        const OVERLAY_H: f64 = 38.0;

        let compute_pos = || -> Option<(i32, i32, i32, i32)> {
            let mon = handle.primary_monitor().ok().flatten()?;
            let scale = mon.scale_factor().max(0.5);
            let mon_pos = mon.position();
            let mon_size = mon.size();
            let w_px = OVERLAY_W * scale;
            let x = mon_pos.x as f64 + (mon_size.width as f64 - w_px) / 2.0;
            #[cfg(target_os = "linux")]
            let top_offset = 46.0;
            #[cfg(not(target_os = "linux"))]
            let top_offset = 16.0;
            let y = mon_pos.y as f64 + top_offset * scale;
            let lx = (x / scale).round() as i32;
            let ly = (y / scale).round() as i32;
            Some((x.round() as i32, y.round() as i32, lx, ly))
        };

        let pos = compute_pos();
        #[cfg(target_os = "linux")]
        if let Some((_, _, lx, ly)) = pos {
            register_hyprland_overlay_rules(OVERLAY_W.round() as i32, OVERLAY_H.round() as i32, lx, ly);
        }

        if let Some(win) = handle.get_webview_window(OVERLAY_LABEL) {
            if win.is_visible().unwrap_or(false) {
                return;
            }
            let _ = win.set_always_on_top(true);
            let _ = win.set_visible_on_all_workspaces(true);
            let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize {
                width: OVERLAY_W,
                height: OVERLAY_H,
            }));
            if let Some((x, y, lx, ly)) = pos {
                let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition { x, y }));
                #[cfg(target_os = "linux")]
                apply_hyprland_overlay_rules(OVERLAY_W.round() as i32, OVERLAY_H.round() as i32, lx, ly);
            }
            let _ = win.show();
            return;
        }

        #[cfg(target_os = "linux")]
        let use_transparent = false;
        #[cfg(not(target_os = "linux"))]
        let use_transparent = true;

        let builder = WebviewWindowBuilder::new(
            &handle,
            OVERLAY_LABEL,
            WebviewUrl::App("index.html?cu-overlay=1".into()),
        )
        .title("DevX Computer Use")
        .inner_size(OVERLAY_W, OVERLAY_H)
        .min_inner_size(240.0, 34.0)
        .max_inner_size(400.0, 42.0)
        .decorations(false)
        .transparent(use_transparent)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .resizable(cfg!(target_os = "linux"))
        .shadow(false)
        .focused(false)
        .visible(false);

        match builder.build() {
            Ok(win) => {
                if let Some((x, y, _, _)) = pos {
                    let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition { x, y }));
                }
                let _ = win.set_always_on_top(true);
                let _ = win.set_visible_on_all_workspaces(true);
                let _ = win.show();
                #[cfg(target_os = "linux")]
                if let Some((_, _, lx, ly)) = pos {
                    apply_hyprland_overlay_rules(OVERLAY_W.round() as i32, OVERLAY_H.round() as i32, lx, ly);
                }
            }
            Err(err) => {
                eprintln!("[computer-use] failed to create overlay window: {err}");
            }
        }
    });
}

pub fn hide_cu_overlay(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        use tauri::Manager;
        if let Some(win) = handle.get_webview_window("cu-overlay") {
            let _ = win.hide();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    #[test]
    fn downscale_preserves_aspect_ratio() {
        let img = DynamicImage::ImageRgba8(RgbaImage::new(2560, 1440));
        let (scaled, w, h) = downscale_image(&img, 1280);
        assert_eq!(w, 1280);
        assert_eq!(h, 720);
        assert_eq!(scaled.width(), 1280);
        assert_eq!(scaled.height(), 720);
    }

    #[test]
    fn map_to_screen_scales_and_offsets() {
        let frame = CapturedFrame {
            full_image: Arc::new(DynamicImage::ImageRgba8(RgbaImage::new(1920, 1080))),
            image_width: 960,
            image_height: 540,
            screen_width: 1920,
            screen_height: 1080,
            origin_x: 100,
            origin_y: 50,
        };
        assert_eq!(map_to_screen(0.0, 0.0, &frame), (100, 50));
        assert_eq!(map_to_screen(480.0, 270.0, &frame), (1060, 590));
        assert_eq!(map_to_screen(960.0, 540.0, &frame), (2020, 1130));
    }

    #[test]
    fn interpolate_path_linear() {
        let lin = interpolate_path(&[(0, 0), (100, 0)], 10.0);
        assert_eq!(lin.first().copied(), Some((0, 0)));
        assert_eq!(lin.last().copied(), Some((100, 0)));
        assert!(lin.len() >= 10);
    }

    #[test]
    fn smooth_move_points_eases_to_target() {
        let pts = smooth_move_points((0, 0), (400, 200));
        assert!(pts.len() >= 6 && pts.len() <= 22);
        assert_eq!(pts.last().copied(), Some((400, 200)));
        assert_eq!(smooth_move_points((10, 10), (11, 11)), vec![(11, 11)]);
    }

    #[test]
    fn split_key_combo_parses_chords() {
        let (k, m) = split_key_combo("Alt+Tab", &[]);
        assert_eq!(k, "Tab");
        assert_eq!(m, vec!["Alt".to_string()]);

        let (k2, m2) = split_key_combo("Ctrl+Shift+T", &["ctrl".to_string()]);
        assert_eq!(k2, "T");
        assert_eq!(m2, vec!["ctrl".to_string(), "Shift".to_string()]);

        let (k3, m3) = split_key_combo("+", &[]);
        assert_eq!(k3, "+");
        assert!(m3.is_empty());

        let (k4, m4) = split_key_combo("Return", &[]);
        assert_eq!(k4, "Return");
        assert!(m4.is_empty());
    }

    #[test]
    fn format_key_combo_badge_readable() {
        assert_eq!(format_key_combo_badge("t", &["ctrl".to_string()]), "Ctrl + T");
        assert_eq!(format_key_combo_badge("return", &[]), "Enter ↵");
        assert_eq!(format_key_combo_badge("l", &["ctrl".to_string()]), "Ctrl + L");
    }

    #[test]
    fn crop_zoom_returns_png_data_url() {
        let mut raw = RgbaImage::new(2000, 1000);
        for p in raw.pixels_mut() {
            *p = Rgba([20, 120, 220, 255]);
        }
        let frame = CapturedFrame {
            full_image: Arc::new(DynamicImage::ImageRgba8(raw)),
            image_width: 1000,
            image_height: 500,
            screen_width: 2000,
            screen_height: 1000,
            origin_x: 0,
            origin_y: 0,
        };
        let res = crop_zoom_region(&frame, 100.0, 50.0, 300.0, 150.0).unwrap();
        assert!(res.data_url.starts_with("data:image/png;base64,"));
        assert_eq!(res.screen_width, 400);
        assert_eq!(res.screen_height, 200);
        assert_eq!(res.origin_x, 200);
        assert_eq!(res.origin_y, 100);
    }
}
