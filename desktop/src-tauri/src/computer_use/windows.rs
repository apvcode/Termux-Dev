use super::{CapabilitiesInfo, RawCapture, WindowInfo};
use image::{DynamicImage, RgbaImage};
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Once;
use std::thread;
use std::time::Duration;
use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject,
    EnumDisplayMonitors, GetDC, GetDIBits, GetMonitorInfoW, ReleaseDC, SelectObject, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HDC, HMONITOR, MONITORINFO, SRCCOPY,
};
use windows_sys::Win32::System::Threading::{
    AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
    PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE,
    KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MAPVK_VK_TO_VSC,
    MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
    MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN,
    MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL, MOUSEINPUT, VK_APPS, VK_BACK,
    VK_CAPITAL, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE, VK_F1, VK_F10, VK_F11, VK_F12,
    VK_F2, VK_F3, VK_F4, VK_F5, VK_F6, VK_F7, VK_F8, VK_F9, VK_HOME, VK_INSERT, VK_LCONTROL,
    VK_LEFT, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU, VK_NEXT, VK_NUMLOCK, VK_OEM_1, VK_OEM_2,
    VK_OEM_3, VK_OEM_4, VK_OEM_5, VK_OEM_6, VK_OEM_7, VK_OEM_COMMA, VK_OEM_MINUS, VK_OEM_PERIOD,
    VK_OEM_PLUS, VK_PRIOR, VK_RCONTROL, VK_RETURN, VK_RIGHT, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
    VK_SNAPSHOT, VK_SPACE, VK_TAB, VK_UP,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, EnumWindows, GetCursorPos, GetForegroundWindow, GetSystemMetrics,
    GetWindowLongW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    IsIconic, IsWindow, IsWindowVisible, SetForegroundWindow, ShowWindow, GWL_EXSTYLE,
    SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_RESTORE,
    WS_EX_TOOLWINDOW,
};

#[link(name = "dwmapi")]
extern "system" {
    fn DwmGetWindowAttribute(
        hwnd: HWND,
        dw_attribute: u32,
        pv_attribute: *mut core::ffi::c_void,
        cb_attribute: u32,
    ) -> i32;
}

const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
const DWMWA_CLOAKED: u32 = 14;
const WHEEL_DELTA: f64 = 120.0;

static DPI_INIT: Once = Once::new();

fn ensure_dpi_awareness() {
    DPI_INIT.call_once(|| unsafe {
        // Ignore failure if the process DPI awareness context was already set by the host.
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    });
}

pub fn detect_capabilities() -> CapabilitiesInfo {
    ensure_dpi_awareness();
    CapabilitiesInfo {
        os: "windows".to_string(),
        display_server: "win32".to_string(),
        can_screenshot: true,
        can_list_windows: true,
        can_focus_window: true,
        can_control_input: true,
        screenshot_backend: "win32-gdi".to_string(),
        input_backend: "win32-sendinput".to_string(),
        missing_tools: vec![],
    }
}

fn find_window_by_query(query: &str, include_minimized: bool) -> Option<WindowInfo> {
    let q = query.to_lowercase();
    let wins = enum_windows_internal(include_minimized).ok()?;
    wins.into_iter().find(|w| {
        w.id == query
            || w.title.to_lowercase().contains(&q)
            || w.app.to_lowercase().contains(&q)
    })
}

struct MonitorCtx {
    monitors: Vec<(bool, RECT)>,
}

unsafe extern "system" fn enum_monitors_cb(
    hmon: HMONITOR,
    _hdc: HDC,
    _lprect: *mut RECT,
    lparam: LPARAM,
) -> BOOL {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let ctx = &mut *(lparam as *mut MonitorCtx);
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut info) != 0 {
            let is_primary = (info.dwFlags & 1) != 0; // MONITORINFOF_PRIMARY
            ctx.monitors.push((is_primary, info.rcMonitor));
        }
        1
    }));
    result.unwrap_or(1)
}

pub fn capture_screen(window: Option<&str>, monitor: Option<i32>) -> Result<RawCapture, String> {
    ensure_dpi_awareness();
    let (mut x, mut y, mut w, mut h, mut label) = unsafe {
        (
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
            "screen".to_string(),
        )
    };

    if let Some(q) = window.filter(|s| !s.trim().is_empty()) {
        let win = find_window_by_query(q, false)
            .ok_or_else(|| format!("Window matching '{q}' not found."))?;
        if win.width <= 0 || win.height <= 0 {
            return Err(format!("Window '{q}' has invalid dimensions."));
        }
        x = win.x;
        y = win.y;
        w = win.width;
        h = win.height;
        label = format!("window:{}", win.title);
    } else if let Some(idx) = monitor {
        let mut mctx = MonitorCtx { monitors: Vec::new() };
        unsafe {
            EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                Some(enum_monitors_cb),
                &mut mctx as *mut MonitorCtx as LPARAM,
            );
        }
        mctx.monitors.sort_by_key(|(is_primary, r)| (!*is_primary, r.left, r.top));
        if idx >= 0 && (idx as usize) < mctx.monitors.len() {
            let r = mctx.monitors[idx as usize].1;
            x = r.left;
            y = r.top;
            w = r.right - r.left;
            h = r.bottom - r.top;
            label = format!("monitor:{idx}");
        }
    }

    if w <= 0 || h <= 0 {
        return Err("Invalid screen capture dimensions.".to_string());
    }

    let buf_len = (w as usize)
        .checked_mul(h as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "Screen capture buffer size overflow.".to_string())?;

    unsafe {
        let hdc_screen = GetDC(std::ptr::null_mut());
        if hdc_screen.is_null() {
            return Err("GetDC failed.".to_string());
        }
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        if hdc_mem.is_null() {
            ReleaseDC(std::ptr::null_mut(), hdc_screen);
            return Err("CreateCompatibleDC failed.".to_string());
        }
        let hbitmap = CreateCompatibleBitmap(hdc_screen, w, h);
        if hbitmap.is_null() {
            DeleteDC(hdc_mem);
            ReleaseDC(std::ptr::null_mut(), hdc_screen);
            return Err("CreateCompatibleBitmap failed.".to_string());
        }
        let old = SelectObject(hdc_mem, hbitmap as _);
        let ok = BitBlt(hdc_mem, 0, 0, w, h, hdc_screen, x, y, SRCCOPY | CAPTUREBLT);
        if ok == 0 {
            SelectObject(hdc_mem, old);
            DeleteObject(hbitmap as _);
            DeleteDC(hdc_mem);
            ReleaseDC(std::ptr::null_mut(), hdc_screen);
            return Err("BitBlt failed.".to_string());
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [std::mem::zeroed()],
        };

        let mut buf = vec![0u8; buf_len];
        let lines = GetDIBits(
            hdc_mem,
            hbitmap,
            0,
            h as u32,
            buf.as_mut_ptr() as *mut _,
            &mut bmi,
            DIB_RGB_COLORS,
        );

        SelectObject(hdc_mem, old);
        DeleteObject(hbitmap as _);
        DeleteDC(hdc_mem);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);

        if lines == 0 {
            return Err("GetDIBits failed.".to_string());
        }

        // Convert BGRA -> RGBA
        for px in buf.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }

        let rgba = RgbaImage::from_raw(w as u32, h as u32, buf)
            .ok_or_else(|| "Failed to construct RgbaImage.".to_string())?;
        Ok(RawCapture {
            image: DynamicImage::ImageRgba8(rgba),
            logical_width: w as u32,
            logical_height: h as u32,
            origin_x: x,
            origin_y: y,
            region_label: label,
        })
    }
}

struct EnumCtx {
    windows: Vec<WindowInfo>,
    foreground: HWND,
    self_pid: u32,
    include_minimized: bool,
}

unsafe extern "system" fn enum_windows_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let ctx = &mut *(lparam as *mut EnumCtx);
        let iconic = IsIconic(hwnd) != 0;
        if IsWindowVisible(hwnd) == 0 || (!ctx.include_minimized && iconic) {
            return 1;
        }
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        if (ex_style as u32 & WS_EX_TOOLWINDOW) != 0 {
            return 1;
        }
        let mut cloaked: u32 = 0;
        let hr_cloak = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut _,
            std::mem::size_of::<u32>() as u32,
        );
        if hr_cloak == 0 && cloaked != 0 {
            return 1;
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return 1;
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, buf.as_mut_ptr(), len + 1);
        if copied <= 0 {
            return 1;
        }
        let title = OsString::from_wide(&buf[..copied as usize])
            .to_string_lossy()
            .to_string();
        if title == "DevX Computer Use" {
            return 1;
        }
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let hr_bounds = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut RECT as *mut _,
            std::mem::size_of::<RECT>() as u32,
        );
        if hr_bounds != 0 && GetWindowRect(hwnd, &mut rect) == 0 {
            return 1;
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if !iconic && (width <= 10 || height <= 10) {
            return 1;
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut app = String::new();
        let hproc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if !hproc.is_null() {
            let mut pbuf = vec![0u16; 512];
            let mut plen: u32 = pbuf.len() as u32;
            if QueryFullProcessImageNameW(hproc, 0, pbuf.as_mut_ptr(), &mut plen) != 0 {
                let full = OsString::from_wide(&pbuf[..plen as usize])
                    .to_string_lossy()
                    .to_string();
                app = std::path::Path::new(&full)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or(full);
            }
            CloseHandle(hproc);
        }

        ctx.windows.push(WindowInfo {
            id: format!("{}", hwnd as isize),
            is_focused: hwnd == ctx.foreground,
            is_self: pid == ctx.self_pid,
            title,
            app,
            x: rect.left,
            y: rect.top,
            width,
            height,
            workspace: None,
        });
        1
    }));
    result.unwrap_or(1)
}

fn enum_windows_internal(include_minimized: bool) -> Result<Vec<WindowInfo>, String> {
    let mut ctx = EnumCtx {
        windows: Vec::new(),
        foreground: unsafe { GetForegroundWindow() },
        self_pid: std::process::id(),
        include_minimized,
    };
    unsafe {
        EnumWindows(Some(enum_windows_cb), &mut ctx as *mut EnumCtx as LPARAM);
    }
    Ok(ctx.windows)
}

pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
    enum_windows_internal(false)
}

pub fn focus_window(id: Option<&str>, title: Option<&str>) -> Result<(), String> {
    let target_id = if let Some(w_id) = id.filter(|s| !s.is_empty()) {
        w_id.to_string()
    } else if let Some(t) = title.filter(|s| !s.is_empty()) {
        find_window_by_query(t, true)
            .map(|w| w.id)
            .ok_or_else(|| format!("Window matching '{t}' not found."))?
    } else {
        return Err("Provide window_id or title.".to_string());
    };
    let hwnd: HWND = target_id
        .parse::<isize>()
        .map_err(|_| format!("Invalid window handle: {target_id}"))? as HWND;
    unsafe {
        if IsWindow(hwnd) == 0 {
            return Err(format!("Window handle {target_id} is no longer valid."));
        }
        if IsIconic(hwnd) != 0 {
            ShowWindow(hwnd, SW_RESTORE);
            thread::sleep(Duration::from_millis(40));
        }
        if SetForegroundWindow(hwnd) == 0 || GetForegroundWindow() != hwnd {
            let fg = GetForegroundWindow();
            let fg_tid = if !fg.is_null() {
                GetWindowThreadProcessId(fg, std::ptr::null_mut())
            } else {
                0
            };
            let target_tid = GetWindowThreadProcessId(hwnd, std::ptr::null_mut());
            let cur_tid = GetCurrentThreadId();
            if fg_tid != 0 && fg_tid != cur_tid {
                AttachThreadInput(cur_tid, fg_tid, 1);
            }
            if target_tid != 0 && target_tid != cur_tid && target_tid != fg_tid {
                AttachThreadInput(cur_tid, target_tid, 1);
            }
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            if target_tid != 0 && target_tid != cur_tid && target_tid != fg_tid {
                AttachThreadInput(cur_tid, target_tid, 0);
            }
            if fg_tid != 0 && fg_tid != cur_tid {
                AttachThreadInput(cur_tid, fg_tid, 0);
            }
            if GetForegroundWindow() != hwnd {
                return Err(format!(
                    "Windows denied focusing window {target_id} (it may be elevated or blocked by foreground lock)."
                ));
            }
        }
    }
    Ok(())
}

fn to_abs_virtual(x: i32, y: i32) -> (i32, i32) {
    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = (GetSystemMetrics(SM_CXVIRTUALSCREEN) - 1).max(1);
        let vh = (GetSystemMetrics(SM_CYVIRTUALSCREEN) - 1).max(1);
        let nx = (((x - vx) as f64) * 65535.0 / (vw as f64)).round() as i32;
        let ny = (((y - vy) as f64) * 65535.0 / (vh as f64)).round() as i32;
        (nx.clamp(0, 65535), ny.clamp(0, 65535))
    }
}

fn send_mouse(dx: i32, dy: i32, mouse_data: u32, flags: u32) -> Result<(), String> {
    let input = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx,
                dy,
                mouseData: mouse_data,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let sent = unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) };
    if sent != 1 {
        return Err("SendInput (mouse) failed.".to_string());
    }
    Ok(())
}

fn button_flags(button: &str) -> (u32, u32) {
    match button {
        "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
    }
}

struct VkReleaseGuard(Vec<u16>);
impl Drop for VkReleaseGuard {
    fn drop(&mut self) {
        for &vk in self.0.iter().rev() {
            let _ = send_vk(vk, true);
        }
    }
}

struct MouseReleaseGuard(u32);
impl Drop for MouseReleaseGuard {
    fn drop(&mut self) {
        let _ = send_mouse(0, 0, 0, self.0);
    }
}

pub fn release_all_buttons() {
    let _ = send_mouse(
        0,
        0,
        0,
        MOUSEEVENTF_LEFTUP | MOUSEEVENTF_RIGHTUP | MOUSEEVENTF_MIDDLEUP,
    );
    for vk in [
        VK_CONTROL,
        VK_LCONTROL,
        VK_RCONTROL,
        VK_SHIFT,
        VK_LSHIFT,
        VK_RSHIFT,
        VK_MENU,
        VK_LMENU,
        VK_RMENU,
        VK_LWIN,
        VK_RWIN,
    ] {
        let _ = send_vk(vk, true);
    }
}

pub fn mouse_move_rel(dx: i32, dy: i32) -> Result<(), String> {
    if dx == 0 && dy == 0 {
        return Ok(());
    }
    send_mouse(dx, dy, 0, MOUSEEVENTF_MOVE)
}

pub fn key_hold(keys: &[String], hold_ms: u64, cancel_flag: &AtomicBool) -> Result<(), String> {
    if keys.is_empty() {
        return Err("key_hold requires at least 1 key.".to_string());
    }
    let ms = hold_ms.clamp(20, 10_000);
    let mut vks = Vec::with_capacity(keys.len());
    for k in keys {
        let vk = vk_for_name(k).ok_or_else(|| format!("Unknown key name: '{k}'"))?;
        vks.push(vk);
    }
    let _guard = VkReleaseGuard(vks.clone());
    for &vk in &vks {
        send_vk(vk, false)?;
    }
    let holds_escape = vks.contains(&VK_ESCAPE);
    let mut elapsed = 0u64;
    let mut cancelled = false;
    while elapsed < ms {
        if (!holds_escape && is_escape_pressed()) || cancel_flag.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        let chunk = (ms - elapsed).min(25);
        thread::sleep(Duration::from_millis(chunk));
        elapsed += chunk;
    }
    drop(_guard);
    if cancelled {
        return Err("Computer Use paused or cancelled.".to_string());
    }
    Ok(())
}

pub fn mouse_move(x: i32, y: i32) -> Result<(), String> {
    let (ax, ay) = to_abs_virtual(x, y);
    send_mouse(
        ax,
        ay,
        0,
        MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
    )
}

pub fn mouse_click(x: i32, y: i32, button: &str, clicks: u32) -> Result<(), String> {
    mouse_move(x, y)?;
    let (down, up) = button_flags(button);
    for i in 0..clicks {
        send_mouse(0, 0, 0, down)?;
        send_mouse(0, 0, 0, up)?;
        if i + 1 < clicks {
            thread::sleep(Duration::from_millis(60));
        }
    }
    Ok(())
}

pub fn draw_path(
    points: &[(i32, i32)],
    button: &str,
    step_ms: u64,
    cancel_flag: &AtomicBool,
) -> Result<(), String> {
    if points.is_empty() {
        return Ok(());
    }
    let (down, up) = button_flags(button);
    mouse_move(points[0].0, points[0].1)?;
    send_mouse(0, 0, 0, down)?;
    let _release = MouseReleaseGuard(up);
    let mut err: Option<String> = None;
    for &(px, py) in points.iter().skip(1) {
        if is_escape_pressed() || cancel_flag.load(Ordering::Relaxed) {
            err = Some("Computer Use paused or cancelled.".to_string());
            break;
        }
        if let Err(e) = mouse_move(px, py) {
            err = Some(e);
            break;
        }
        if step_ms > 0 {
            let mut elapsed = 0u64;
            while elapsed < step_ms {
                if is_escape_pressed() || cancel_flag.load(Ordering::Relaxed) {
                    err = Some("Computer Use paused or cancelled.".to_string());
                    break;
                }
                let chunk = (step_ms - elapsed).min(25);
                thread::sleep(Duration::from_millis(chunk));
                elapsed += chunk;
            }
            if err.is_some() {
                break;
            }
        }
    }
    drop(_release);
    if let Some(e) = err {
        return Err(e);
    }
    Ok(())
}

fn scale_wheel_delta(delta: i32) -> i32 {
    if delta == 0 {
        return 0;
    }
    let scaled = ((delta as f64 / 100.0) * WHEEL_DELTA).round() as i32;
    if scaled == 0 {
        if delta > 0 {
            WHEEL_DELTA as i32
        } else {
            -(WHEEL_DELTA as i32)
        }
    } else {
        scaled.clamp(-2400, 2400)
    }
}

pub fn scroll(dx: i32, dy: i32) -> Result<(), String> {
    if dy != 0 {
        // Positive delta_y scrolls down (negative Win32 wheel delta).
        let wheel_y = -scale_wheel_delta(dy);
        send_mouse(0, 0, wheel_y as u32, MOUSEEVENTF_WHEEL)?;
    }
    if dx != 0 {
        let wheel_x = scale_wheel_delta(dx);
        send_mouse(0, 0, wheel_x as u32, MOUSEEVENTF_HWHEEL)?;
    }
    Ok(())
}

fn make_unicode_key_input(code_unit: u16, up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: 0,
                wScan: code_unit,
                dwFlags: if up {
                    KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
                } else {
                    KEYEVENTF_UNICODE
                },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn is_extended_vk(vk: u16) -> bool {
    matches!(
        vk,
        VK_LEFT
            | VK_RIGHT
            | VK_UP
            | VK_DOWN
            | VK_HOME
            | VK_END
            | VK_PRIOR
            | VK_NEXT
            | VK_INSERT
            | VK_DELETE
            | VK_RCONTROL
            | VK_RMENU
            | VK_LWIN
            | VK_RWIN
    )
}

fn make_vk_input(vk: u16, up: bool) -> INPUT {
    let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) as u16 };
    let mut flags = if up { KEYEVENTF_KEYUP } else { 0 };
    if is_extended_vk(vk) {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

pub fn type_text(text: &str, cancel_flag: &AtomicBool) -> Result<(), String> {
    const BATCH_MAX_EVENTS: usize = 64;
    let mut events: Vec<INPUT> = Vec::with_capacity(BATCH_MAX_EVENTS);
    let mut buf = [0u16; 2];

    let flush = |batch: &mut Vec<INPUT>| -> Result<(), String> {
        if batch.is_empty() {
            return Ok(());
        }
        let sent = unsafe {
            SendInput(
                batch.len() as u32,
                batch.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            )
        };
        let expected = batch.len() as u32;
        batch.clear();
        if sent != expected {
            return Err("SendInput (unicode text) failed.".to_string());
        }
        Ok(())
    };

    for ch in text.chars() {
        if is_escape_pressed() || cancel_flag.load(Ordering::Relaxed) {
            events.clear();
            return Err("Computer Use paused or cancelled.".to_string());
        }
        if ch == '\r' {
            continue;
        }
        if ch == '\n' {
            events.push(make_vk_input(VK_RETURN, false));
            events.push(make_vk_input(VK_RETURN, true));
        } else {
            let encoded = ch.encode_utf16(&mut buf);
            for &u in encoded.iter() {
                events.push(make_unicode_key_input(u, false));
            }
            for &u in encoded.iter() {
                events.push(make_unicode_key_input(u, true));
            }
        }
        if events.len() >= BATCH_MAX_EVENTS {
            flush(&mut events)?;
        }
    }
    flush(&mut events)
}

fn vk_for_name(name: &str) -> Option<u16> {
    let lower = name.to_lowercase();
    if lower.len() == 1 {
        let c = lower.chars().next()?;
        if c.is_ascii_alphabetic() {
            return Some(c.to_ascii_uppercase() as u16);
        }
        if c.is_ascii_digit() {
            return Some(c as u16);
        }
    }
    match lower.as_str() {
        "enter" | "return" => Some(VK_RETURN),
        "escape" | "esc" => Some(VK_ESCAPE),
        "tab" => Some(VK_TAB),
        "backspace" | "bs" => Some(VK_BACK),
        "delete" | "del" => Some(VK_DELETE),
        "insert" => Some(VK_INSERT),
        "space" | " " => Some(VK_SPACE),
        "left" | "arrowleft" => Some(VK_LEFT),
        "right" | "arrowright" => Some(VK_RIGHT),
        "up" | "arrowup" => Some(VK_UP),
        "down" | "arrowdown" => Some(VK_DOWN),
        "home" => Some(VK_HOME),
        "end" => Some(VK_END),
        "pageup" | "page_up" | "prior" => Some(VK_PRIOR),
        "pagedown" | "page_down" | "next" => Some(VK_NEXT),
        "capslock" | "caps_lock" => Some(VK_CAPITAL),
        "numlock" | "num_lock" => Some(VK_NUMLOCK),
        "printscreen" | "print_screen" | "prtsc" => Some(VK_SNAPSHOT),
        "menu" | "apps" => Some(VK_APPS),
        "ctrl" | "control" | "lctrl" => Some(VK_LCONTROL),
        "rctrl" => Some(VK_RCONTROL),
        "alt" | "lalt" => Some(VK_LMENU),
        "ralt" => Some(VK_RMENU),
        "shift" | "lshift" => Some(VK_LSHIFT),
        "rshift" => Some(VK_RSHIFT),
        "super" | "meta" | "win" | "cmd" => Some(VK_LWIN),
        "rsuper" => Some(VK_RWIN),
        "-" | "minus" => Some(VK_OEM_MINUS),
        "=" | "equal" | "+" | "plus" => Some(VK_OEM_PLUS),
        "[" => Some(VK_OEM_4),
        "]" => Some(VK_OEM_6),
        ";" => Some(VK_OEM_1),
        "'" => Some(VK_OEM_7),
        "`" => Some(VK_OEM_3),
        "\\" => Some(VK_OEM_5),
        "," | "comma" => Some(VK_OEM_COMMA),
        "." | "period" => Some(VK_OEM_PERIOD),
        "/" | "slash" => Some(VK_OEM_2),
        "f1" => Some(VK_F1),
        "f2" => Some(VK_F2),
        "f3" => Some(VK_F3),
        "f4" => Some(VK_F4),
        "f5" => Some(VK_F5),
        "f6" => Some(VK_F6),
        "f7" => Some(VK_F7),
        "f8" => Some(VK_F8),
        "f9" => Some(VK_F9),
        "f10" => Some(VK_F10),
        "f11" => Some(VK_F11),
        "f12" => Some(VK_F12),
        _ => None,
    }
}

fn send_vk(vk: u16, up: bool) -> Result<(), String> {
    let input = make_vk_input(vk, up);
    let sent = unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) };
    if sent != 1 {
        return Err("SendInput (key) failed.".to_string());
    }
    Ok(())
}

pub fn key_press(key: &str, modifiers: &[String]) -> Result<(), String> {
    let mut mod_vks = Vec::new();
    for m in modifiers {
        let vk = vk_for_name(m)
            .ok_or_else(|| format!("Unknown modifier key name: '{m}'"))?;
        mod_vks.push(vk);
    }
    let main_vk = vk_for_name(key).ok_or_else(|| format!("Unknown key name: '{key}'"))?;
    let _mod_guard = VkReleaseGuard(mod_vks.clone());
    for &vk in &mod_vks {
        send_vk(vk, false)?;
    }
    send_vk(main_vk, false)?;
    send_vk(main_vk, true)?;
    drop(_mod_guard);
    Ok(())
}

pub fn get_cursor_pos() -> Option<(i32, i32)> {
    let mut pt = POINT { x: 0, y: 0 };
    let ok = unsafe { GetCursorPos(&mut pt) };
    if ok != 0 {
        Some((pt.x, pt.y))
    } else {
        None
    }
}

pub fn is_escape_pressed() -> bool {
    unsafe { (GetAsyncKeyState(VK_ESCAPE as i32) as u16 & 0x8000) != 0 }
}
