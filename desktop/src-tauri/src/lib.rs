mod asr;
mod computer_use;
mod sidecar;
mod tray;
mod tts;

use asr::{
    asr_cancel_download, asr_cancel_listening, asr_delete_model, asr_download_model,
    asr_list_input_devices, asr_model_status, asr_start_listening, asr_stop_listening, AsrState,
};
use tts::{
    tts_cancel_download, tts_cancel_synthesis, tts_delete_model, tts_download_model,
    tts_model_status, tts_synthesize, TtsState,
};
use computer_use::{BridgeInfo, ComputerUseState, ScreenshotResult, WindowInfo};
use sidecar::{ensure_core_running, CoreConnectionInfo, CoreState};
use std::collections::{HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AppUpdateInfo {
    available: bool,
    current_version: String,
    version: Option<String>,
    notes: Option<String>,
    download_url: Option<String>,
    can_auto_install: bool,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AppUpdateProgress {
    downloaded: u64,
    total: Option<u64>,
    percent: Option<u8>,
}

fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let s = raw.trim();
    let s = s
        .strip_prefix("desktop-v")
        .or_else(|| s.strip_prefix('v'))
        .or_else(|| s.strip_prefix('V'))
        .unwrap_or(s);
    let core = s.split(|c| c == '-' || c == '+').next()?.trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().and_then(|p| p.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|p| p.parse::<u64>().ok()).unwrap_or(0);
    Some((major, minor, patch))
}

fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver_tuple(current), parse_semver_tuple(candidate)) {
        (Some(c), Some(n)) => n > c,
        _ => false,
    }
}

fn has_configured_updater(app: &tauri::AppHandle) -> bool {
    let has_pubkey = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if !has_pubkey {
        return false;
    }
    #[cfg(target_os = "linux")]
    {
        return std::env::var_os("APPIMAGE").is_some();
    }
    #[cfg(not(target_os = "linux"))]
    {
        true
    }
}

fn pick_desktop_asset_url(assets: &[serde_json::Value], fallback: Option<String>) -> Option<String> {
    let mut best: Option<(u8, String)> = None;
    for asset in assets {
        let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let url = asset
            .get("browser_download_url")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if name.is_empty() || url.is_empty() {
            continue;
        }
        let lower = name.to_lowercase();
        let score: u8 = if cfg!(target_os = "windows") {
            if lower.ends_with("-setup.exe") {
                3
            } else if lower.ends_with(".msi") {
                2
            } else if lower.ends_with(".exe") {
                1
            } else {
                0
            }
        } else if cfg!(target_os = "linux") {
            if lower.ends_with(".appimage") {
                3
            } else if lower.ends_with(".deb") {
                2
            } else {
                0
            }
        } else {
            0
        };
        if score > 0 && best.as_ref().map(|(s, _)| score > *s).unwrap_or(true) {
            best = Some((score, url.to_string()));
        }
    }
    best.map(|(_, u)| u).or(fallback)
}

#[tauri::command]
async fn check_app_update(app: tauri::AppHandle) -> Result<AppUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let can_auto = has_configured_updater(&app);

    if can_auto {
        use tauri_plugin_updater::UpdaterExt;
        if let Ok(updater) = app.updater() {
            match updater.check().await {
                Ok(Some(update)) => {
                    return Ok(AppUpdateInfo {
                        available: true,
                        current_version,
                        version: Some(update.version),
                        notes: update.body,
                        download_url: Some(
                            "https://github.com/apvcode/Termux-Dev/releases/latest".to_string(),
                        ),
                        can_auto_install: true,
                    });
                }
                Ok(None) => {
                    return Ok(AppUpdateInfo {
                        available: false,
                        current_version,
                        version: None,
                        notes: None,
                        download_url: None,
                        can_auto_install: true,
                    });
                }
                Err(_) => {
                    // Fall through to GitHub Releases API check below.
                }
            }
        }
    }

    let current_clone = current_version.clone();
    let fallback = tauri::async_runtime::spawn_blocking(move || -> Result<AppUpdateInfo, String> {
        let client = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(8))
            .user_agent(format!("DevX-Desktop/{}", current_clone))
            .build()
            .map_err(|e| e.to_string())?;
        let resp = client
            .get("https://api.github.com/repos/apvcode/Termux-Dev/releases?per_page=10")
            .header("Accept", "application/vnd.github+json")
            .send()
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("GitHub API HTTP {}", resp.status()));
        }
        let releases: Vec<serde_json::Value> = resp.json().map_err(|e| e.to_string())?;
        let chosen = releases
            .iter()
            .find(|r| {
                !r.get("draft").and_then(|v| v.as_bool()).unwrap_or(false)
                    && r.get("tag_name")
                        .and_then(|v| v.as_str())
                        .map(|t| t.starts_with("desktop-v"))
                        .unwrap_or(false)
            })
            .or_else(|| {
                releases.iter().find(|r| {
                    if r.get("draft").and_then(|v| v.as_bool()).unwrap_or(false) {
                        return false;
                    }
                    r.get("assets")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter().any(|a| {
                                let n = a
                                    .get("name")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_lowercase();
                                n.ends_with(".exe")
                                    || n.ends_with(".msi")
                                    || n.ends_with(".appimage")
                                    || n.ends_with(".deb")
                            })
                        })
                        .unwrap_or(false)
                })
            });

        let Some(rel) = chosen else {
            return Ok(AppUpdateInfo {
                available: false,
                current_version: current_clone,
                version: None,
                notes: None,
                download_url: None,
                can_auto_install: false,
            });
        };

        let tag = rel
            .get("tag_name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let clean_ver = tag
            .strip_prefix("desktop-v")
            .or_else(|| tag.strip_prefix('v'))
            .or_else(|| tag.strip_prefix('V'))
            .unwrap_or(tag)
            .to_string();
        let notes = rel
            .get("body")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let html_url = rel
            .get("html_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let assets = rel
            .get("assets")
            .and_then(|v| v.as_array())
            .map(|v| v.as_slice())
            .unwrap_or(&[]);
        let download_url = pick_desktop_asset_url(assets, html_url);
        let available = is_newer_version(&current_clone, &clean_ver);

        Ok(AppUpdateInfo {
            available,
            current_version: current_clone,
            version: if clean_ver.is_empty() {
                None
            } else {
                Some(clean_ver)
            },
            notes,
            download_url,
            can_auto_install: false,
        })
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(fallback)
}

#[tauri::command]
async fn install_app_update(app: tauri::AppHandle) -> Result<(), String> {
    if !has_configured_updater(&app) {
        return Err("Auto-install requires signed updater bundle".to_string());
    }
    use tauri_plugin_updater::UpdaterExt;
    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Err("No update available".to_string());
    };

    let downloaded = Arc::new(AtomicU64::new(0));
    let dl_for_cb = Arc::clone(&downloaded);
    let app_for_progress = app.clone();
    let app_for_install = app.clone();

    update
        .download_and_install(
            move |chunk_len, content_len| {
                let total_dl = dl_for_cb.fetch_add(chunk_len as u64, Ordering::Relaxed)
                    + chunk_len as u64;
                let percent = content_len.and_then(|t| {
                    if t > 0 {
                        Some(((total_dl.saturating_mul(100)) / t).min(100) as u8)
                    } else {
                        None
                    }
                });
                let _ = app_for_progress.emit(
                    "app://update-progress",
                    AppUpdateProgress {
                        downloaded: total_dl,
                        total: content_len,
                        percent,
                    },
                );
            },
            move || {
                let _ = app_for_install.emit("app://update-installing", ());
            },
        )
        .await
        .map_err(|e| e.to_string())?;

    app.restart();
}

const MAX_DROPPED_FILE_BYTES: u64 = 64 * 1024 * 1024; // 64 MB inline read cap
const MAX_DROPPED_CHUNK_BYTES: u64 = 4 * 1024 * 1024; // 4 MB streaming chunk cap
const MAX_DROPPED_FILES: usize = 256;

struct TrayActive(AtomicBool);

#[derive(Default)]
struct DroppedFiles(Mutex<VecDeque<PathBuf>>);

impl DroppedFiles {
    fn insert(&self, path: PathBuf) {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if guard.contains(&path) {
            return;
        }
        while guard.len() >= MAX_DROPPED_FILES {
            guard.pop_front();
        }
        guard.push_back(path);
    }

    fn contains(&self, path: &PathBuf) -> bool {
        let guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.contains(path)
    }

    fn remove(&self, path: &PathBuf) -> bool {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = guard.iter().position(|p| p == path) {
            guard.remove(pos);
            true
        } else {
            false
        }
    }
}

#[derive(Default)]
struct AllowedSavePaths(Mutex<HashSet<PathBuf>>);

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DroppedFileMeta {
    path: String,
    name: String,
    size: u64,
}

#[derive(Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PendingLaunchArgsPayload {
    open_cwds: Vec<String>,
    deep_links: Vec<String>,
}

#[derive(Default)]
struct PendingLaunchArgsInner {
    open_cwds: Vec<String>,
    deep_links: Vec<String>,
    frontend_ready: bool,
}

#[derive(Default)]
struct LaunchArgsState(Mutex<PendingLaunchArgsInner>);

#[tauri::command]
fn take_pending_launch_args(
    state: tauri::State<'_, LaunchArgsState>,
) -> PendingLaunchArgsPayload {
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    guard.frontend_ready = true;
    PendingLaunchArgsPayload {
        open_cwds: std::mem::take(&mut guard.open_cwds),
        deep_links: std::mem::take(&mut guard.deep_links),
    }
}

#[tauri::command]
async fn bootstrap_core(
    app: tauri::AppHandle,
) -> Result<CoreConnectionInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let core_state = app.state::<CoreState>();
        ensure_core_running(&app, &core_state)
    })
    .await
    .map_err(|e| format!("Core bootstrap task failed: {e}"))?
}

#[tauri::command]
fn computer_use_bridge_info(
    state: tauri::State<'_, ComputerUseState>,
) -> Result<BridgeInfo, String> {
    Ok(state.bridge_info())
}

#[tauri::command]
async fn computer_use_screenshot(
    state: tauri::State<'_, ComputerUseState>,
    window: Option<String>,
    monitor: Option<i32>,
    max_dim: Option<u32>,
    png: Option<bool>,
    grid: Option<bool>,
    grid_spacing: Option<u32>,
    cursor: Option<bool>,
) -> Result<ScreenshotResult, String> {
    let cu_state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        computer_use::capture_and_store_opts(
            &cu_state,
            window.as_deref(),
            monitor,
            max_dim,
            png.unwrap_or(false),
            grid.unwrap_or(false),
            grid_spacing.unwrap_or(100),
            cursor.unwrap_or(true),
        )
    })
    .await
    .map_err(|e| format!("Screenshot task failed: {e}"))?
}

#[tauri::command]
async fn computer_use_list_windows() -> Result<Vec<WindowInfo>, String> {
    tauri::async_runtime::spawn_blocking(computer_use::list_windows)
        .await
        .map_err(|e| format!("List windows task failed: {e}"))?
}

#[tauri::command]
fn computer_use_pause(app: tauri::AppHandle, state: tauri::State<'_, ComputerUseState>) -> Result<(), String> {
    state.pause(Some(&app));
    Ok(())
}

#[tauri::command]
fn computer_use_stop(app: tauri::AppHandle, state: tauri::State<'_, ComputerUseState>) -> Result<(), String> {
    state.stop(Some(&app));
    Ok(())
}

#[tauri::command]
fn computer_use_resume(app: tauri::AppHandle, state: tauri::State<'_, ComputerUseState>) -> Result<(), String> {
    state.resume(Some(&app));
    Ok(())
}

#[tauri::command]
fn computer_use_get_state(state: tauri::State<'_, ComputerUseState>) -> computer_use::UiEventState {
    state.ui_state()
}

#[tauri::command]
fn computer_use_dismiss_overlay(app: tauri::AppHandle, state: tauri::State<'_, ComputerUseState>) -> Result<(), String> {
    state.dismiss_overlay(&app);
    Ok(())
}

#[tauri::command]
fn computer_use_set_overlay_pinned(
    app: tauri::AppHandle,
    state: tauri::State<'_, ComputerUseState>,
    pinned: bool,
) -> Result<(), String> {
    state.set_overlay_pinned(&app, pinned);
    Ok(())
}

#[tauri::command]
fn computer_use_end_overlay(app: tauri::AppHandle, state: tauri::State<'_, ComputerUseState>) -> Result<(), String> {
    state.end_session_overlay(&app);
    Ok(())
}

#[tauri::command]
async fn read_dropped_file(
    path: String,
    dropped: tauri::State<'_, DroppedFiles>,
) -> Result<tauri::ipc::Response, String> {
    let canon = std::fs::canonicalize(&path).map_err(|e| format!("Invalid dropped path: {e}"))?;
    let allowed = dropped.remove(&canon);
    if !allowed {
        return Err("File was not dropped into the window".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let meta = std::fs::metadata(&canon).map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err("Not a file".to_string());
        }
        if meta.len() > MAX_DROPPED_FILE_BYTES {
            return Err(format!(
                "Dropped file exceeds maximum inline size ({} MB)",
                MAX_DROPPED_FILE_BYTES / (1024 * 1024)
            ));
        }
        let bytes = std::fs::read(&canon).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| format!("Read dropped file task failed: {e}"))?
}

#[tauri::command]
fn stat_dropped_file(
    path: String,
    dropped: tauri::State<'_, DroppedFiles>,
) -> Result<DroppedFileMeta, String> {
    let canon = std::fs::canonicalize(&path).map_err(|e| format!("Invalid dropped path: {e}"))?;
    let allowed = dropped.contains(&canon);
    if !allowed {
        return Err("File was not dropped into the window".to_string());
    }
    let meta = std::fs::metadata(&canon).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Not a file".to_string());
    }
    let name = canon
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let display_path = {
        let s = canon.to_string_lossy();
        #[cfg(windows)]
        {
            if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
                format!(r"\\{rest}")
            } else if let Some(rest) = s.strip_prefix(r"\\?\") {
                rest.to_string()
            } else {
                s.to_string()
            }
        }
        #[cfg(not(windows))]
        {
            s.to_string()
        }
    };
    Ok(DroppedFileMeta {
        path: display_path,
        name,
        size: meta.len(),
    })
}

#[derive(serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
enum ClipboardPayload {
    Text {
        text: String,
    },
    Image {
        mime: String,
        name: String,
        data_base64: String,
    },
    Files {
        paths: Vec<String>,
    },
    Empty,
}

#[cfg(target_os = "linux")]
fn run_clipboard_cmd(program: &str, args: &[&str], timeout_ms: u64, max_bytes: usize) -> Option<Vec<u8>> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        let mut buf = [0u8; 8192];
        loop {
            match stdout.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let remain = max_bytes.saturating_sub(out.len());
                    if remain == 0 {
                        break;
                    }
                    let take = n.min(remain);
                    out.extend_from_slice(&buf[..take]);
                    if out.len() >= max_bytes {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        out
    });

    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };

    let st = status?;
    if !st.success() {
        return None;
    }
    reader.join().ok()
}

#[cfg(target_os = "linux")]
fn percent_decode_file_uri(line: &str) -> Option<PathBuf> {
    let raw = line.trim();
    if raw.is_empty() || raw.starts_with('#') {
        return None;
    }
    let after_scheme = raw.strip_prefix("file://")?;
    let path_part = if let Some(rest) = after_scheme.strip_prefix("localhost/") {
        format!("/{rest}")
    } else if after_scheme.starts_with('/') {
        after_scheme.to_string()
    } else {
        return None;
    };
    let bytes = path_part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h1 = (bytes[i + 1] as char).to_digit(16);
            let h2 = (bytes[i + 2] as char).to_digit(16);
            if let (Some(a), Some(b)) = (h1, h2) {
                out.push(((a << 4) | b) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    let decoded = String::from_utf8(out).ok()?;
    let path = PathBuf::from(decoded);
    if path.is_file() {
        Some(path)
    } else {
        None
    }
}

#[cfg(target_os = "linux")]
fn read_linux_clipboard_blocking() -> ClipboardPayload {
    use base64::Engine;

    const MAX_TYPES_BYTES: usize = 64 * 1024;
    const MAX_URI_BYTES: usize = 256 * 1024;
    const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;
    const MAX_TEXT_BYTES: usize = 4 * 1024 * 1024;

    let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();

    let read_types = || -> Vec<String> {
        let raw = if wayland {
            run_clipboard_cmd("wl-paste", &["--list-types"], 1000, MAX_TYPES_BYTES)
        } else {
            run_clipboard_cmd(
                "xclip",
                &["-selection", "clipboard", "-o", "-t", "TARGETS"],
                1000,
                MAX_TYPES_BYTES,
            )
        };
        raw.map(|b| {
            String::from_utf8_lossy(&b)
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
    };

    let read_mime = |mime: &str, timeout_ms: u64, max_bytes: usize, no_newline: bool| -> Option<Vec<u8>> {
        if wayland {
            if no_newline {
                run_clipboard_cmd("wl-paste", &["--no-newline", "--type", mime], timeout_ms, max_bytes)
            } else {
                run_clipboard_cmd("wl-paste", &["--type", mime], timeout_ms, max_bytes)
            }
        } else {
            run_clipboard_cmd(
                "xclip",
                &["-selection", "clipboard", "-o", "-t", mime],
                timeout_ms,
                max_bytes,
            )
        }
    };

    let types = read_types();

    // 1. Files (`text/uri-list`)
    if types.iter().any(|t| t.eq_ignore_ascii_case("text/uri-list")) {
        if let Some(bytes) = read_mime("text/uri-list", 1000, MAX_URI_BYTES, true) {
            let text = String::from_utf8_lossy(&bytes);
            let paths: Vec<String> = text
                .lines()
                .filter_map(percent_decode_file_uri)
                .map(|p| p.to_string_lossy().to_string())
                .collect();
            if !paths.is_empty() {
                return ClipboardPayload::Files { paths };
            }
        }
    }

    // 2. Images
    for (mime, ext) in [
        ("image/png", "png"),
        ("image/webp", "webp"),
        ("image/jpeg", "jpg"),
        ("image/gif", "gif"),
    ] {
        if types.iter().any(|t| t.eq_ignore_ascii_case(mime)) {
            if let Some(bytes) = read_mime(mime, 2500, MAX_IMAGE_BYTES, false) {
                if !bytes.is_empty() {
                    let data_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                    return ClipboardPayload::Image {
                        mime: mime.to_string(),
                        name: format!("clipboard.{ext}"),
                        data_base64,
                    };
                }
            }
        }
    }

    // 3. Text
    let preferred_text = [
        "text/plain;charset=utf-8",
        "text/plain",
        "UTF8_STRING",
        "STRING",
        "TEXT",
    ];
    let text_mime = preferred_text
        .iter()
        .find(|cand| types.iter().any(|t| t.eq_ignore_ascii_case(cand)))
        .map(|s| s.to_string())
        .or_else(|| {
            types
                .iter()
                .find(|t| {
                    let low = t.to_ascii_lowercase();
                    low.starts_with("text/") && low != "text/uri-list"
                })
                .cloned()
        });

    if let Some(mime) = text_mime {
        if let Some(bytes) = read_mime(&mime, 1000, MAX_TEXT_BYTES, true) {
            let text = String::from_utf8_lossy(&bytes).to_string();
            if !text.is_empty() {
                return ClipboardPayload::Text { text };
            }
        }
    } else if types.is_empty() {
        let fallback = if wayland {
            run_clipboard_cmd("wl-paste", &["--no-newline"], 1000, MAX_TEXT_BYTES)
        } else {
            run_clipboard_cmd("xclip", &["-selection", "clipboard", "-o"], 1000, MAX_TEXT_BYTES)
        };
        if let Some(bytes) = fallback {
            let text = String::from_utf8_lossy(&bytes).to_string();
            if !text.is_empty() {
                return ClipboardPayload::Text { text };
            }
        }
    }

    ClipboardPayload::Empty
}

#[tauri::command]
async fn read_linux_clipboard(
    dropped: tauri::State<'_, DroppedFiles>,
) -> Result<ClipboardPayload, String> {
    #[cfg(target_os = "linux")]
    {
        let payload = tauri::async_runtime::spawn_blocking(read_linux_clipboard_blocking)
            .await
            .map_err(|e| e.to_string())?;
        if let ClipboardPayload::Files { paths } = payload {
            let mut canonical = Vec::new();
            for p in paths {
                if let Ok(canon) = std::fs::canonicalize(&p) {
                    if canon.is_file() {
                        dropped.insert(canon.clone());
                        canonical.push(canon.to_string_lossy().to_string());
                    }
                }
            }
            return Ok(ClipboardPayload::Files { paths: canonical });
        }
        Ok(payload)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = dropped;
        Ok(ClipboardPayload::Empty)
    }
}

#[tauri::command]
fn read_dropped_file_chunk(
    path: String,
    offset: u64,
    length: u64,
    dropped: tauri::State<'_, DroppedFiles>,
) -> Result<tauri::ipc::Response, String> {
    use std::io::{Read, Seek, SeekFrom};

    let canon = std::fs::canonicalize(&path).map_err(|e| format!("Invalid dropped path: {e}"))?;
    let allowed = dropped.contains(&canon);
    if !allowed {
        return Err("File was not dropped into the window".to_string());
    }
    let capped = length.min(MAX_DROPPED_CHUNK_BYTES) as usize;
    if capped == 0 {
        return Ok(tauri::ipc::Response::new(Vec::new()));
    }
    let mut file = std::fs::File::open(&canon).map_err(|e| e.to_string())?;
    file.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; capped];
    let mut total_read = 0usize;
    while total_read < capped {
        match file.read(&mut buf[total_read..]) {
            Ok(0) => break,
            Ok(n) => total_read += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    buf.truncate(total_read);
    Ok(tauri::ipc::Response::new(buf))
}

#[tauri::command]
fn release_dropped_file(
    path: String,
    dropped: tauri::State<'_, DroppedFiles>,
) -> Result<(), String> {
    if let Ok(canon) = std::fs::canonicalize(&path) {
        dropped.remove(&canon);
    } else {
        dropped.remove(&PathBuf::from(&path));
    }
    Ok(())
}

#[tauri::command]
async fn pick_save_path(
    window: tauri::WebviewWindow,
    default_name: String,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
    allowed_save: tauri::State<'_, AllowedSavePaths>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_parent(&window);
        if !default_name.trim().is_empty() {
            dialog = dialog.set_file_name(&default_name);
        }
        if let Some(exts) = extensions {
            let cleaned: Vec<String> = exts
                .into_iter()
                .map(|e| e.trim().trim_start_matches('.').to_string())
                .filter(|e| !e.is_empty())
                .collect();
            if !cleaned.is_empty() {
                let ext_refs: Vec<&str> = cleaned.iter().map(|s| s.as_str()).collect();
                let label = filter_name
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Files");
                dialog = dialog.add_filter(label, &ext_refs);
            }
        }
        dialog.save_file()
    })
    .await
    .map_err(|e| format!("Save dialog failed: {e}"))?;

    if let Some(path) = picked {
        let path_str = path.to_string_lossy().to_string();
        let mut guard = allowed_save.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(path);
        Ok(Some(path_str))
    } else {
        Ok(None)
    }
}

#[tauri::command]
async fn pick_open_path(
    window: tauri::WebviewWindow,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_parent(&window);
        if let Some(exts) = extensions {
            let cleaned: Vec<String> = exts
                .into_iter()
                .map(|e| e.trim().trim_start_matches('.').to_string())
                .filter(|e| !e.is_empty())
                .collect();
            if !cleaned.is_empty() {
                let ext_refs: Vec<&str> = cleaned.iter().map(|s| s.as_str()).collect();
                let label = filter_name
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Files");
                dialog = dialog.add_filter(label, &ext_refs);
            }
        }
        dialog.pick_file()
    })
    .await
    .map_err(|e| format!("Open dialog failed: {e}"))?;

    Ok(picked.map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
async fn write_saved_file(
    path: String,
    data_base64: String,
    allowed_save: tauri::State<'_, AllowedSavePaths>,
) -> Result<(), String> {
    use base64::Engine as _;
    use std::io::Write;

    let target = PathBuf::from(&path);
    let allowed = {
        let mut guard = allowed_save.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(&target)
    };
    if !allowed {
        return Err("Save path was not selected via the native save dialog".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let data = base64::engine::general_purpose::STANDARD
            .decode(data_base64)
            .map_err(|e| format!("Invalid base64 payload: {e}"))?;

        let parent = target
            .parent()
            .ok_or_else(|| "Invalid save destination path".to_string())?;
        let base_name = target
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "file".to_string());
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let tmp_path = parent.join(format!(".{base_name}.devx-tmp-{}-{nonce}", std::process::id()));

        let write_res = (|| -> Result<(), String> {
            let mut tmp_file = std::fs::File::create(&tmp_path).map_err(|e| e.to_string())?;
            tmp_file.write_all(&data).map_err(|e| e.to_string())?;
            tmp_file.sync_all().map_err(|e| e.to_string())?;
            drop(tmp_file);
            rename_with_retry(&tmp_path, &target).map_err(|e| e.to_string())?;
            Ok(())
        })();

        if write_res.is_err() {
            let _ = std::fs::remove_file(&tmp_path);
        }
        write_res
    })
    .await
    .map_err(|e| format!("Save file task failed: {e}"))?
}

pub(crate) fn rename_with_retry(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut last_err = None;
    for attempt in 0..8 {
        match std::fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) => {
                #[cfg(windows)]
                {
                    let retryable = matches!(
                        e.raw_os_error(),
                        Some(5) | Some(32) | Some(33) // ACCESS_DENIED, SHARING_VIOLATION, LOCK_VIOLATION
                    ) || e.kind() == std::io::ErrorKind::PermissionDenied;
                    if retryable && attempt < 7 {
                        std::thread::sleep(std::time::Duration::from_millis(40 * (attempt + 1)));
                        last_err = Some(e);
                        continue;
                    }
                }
                let _ = attempt;
                return Err(e);
            }
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::new(std::io::ErrorKind::Other, "rename failed")))
}

#[cfg(windows)]
fn shell_execute_open(verb: &str, target: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let verb_w: Vec<u16> = std::ffi::OsStr::new(verb)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let target_w: Vec<u16> = std::ffi::OsStr::new(target)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let res = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb_w.as_ptr(),
            target_w.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    } as isize;
    if res <= 32 {
        return Err(format!("ShellExecuteW failed (code {res})"));
    }
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.contains('\r') || trimmed.contains('\n') {
        return Err("Invalid URL".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("Only http:// and https:// URLs are allowed".to_string());
    }
    #[cfg(windows)]
    {
        return shell_execute_open("open", trimmed);
    }
    #[cfg(target_os = "macos")]
    {
        let mut child = std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut child = std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        return Ok(());
    }
}

#[tauri::command]
fn open_folder_path(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Folder path is required".to_string());
    }
    let p = std::path::Path::new(trimmed);
    if !p.is_absolute() {
        return Err("Folder path must be absolute".to_string());
    }
    if !p.is_dir() {
        return Err(format!("Folder does not exist: {trimmed}"));
    }
    #[cfg(windows)]
    {
        let normalized = p
            .canonicalize()
            .unwrap_or_else(|_| p.to_path_buf())
            .to_string_lossy()
            .to_string();
        let clean = if let Some(rest) = normalized.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{rest}")
        } else {
            normalized.strip_prefix(r"\\?\").unwrap_or(&normalized).to_string()
        }
        .replace('/', "\\");
        return shell_execute_open("explore", &clean);
    }
    #[cfg(target_os = "macos")]
    {
        let mut child = std::process::Command::new("open")
            .arg(p)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut child = std::process::Command::new("xdg-open")
            .arg(p)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        return Ok(());
    }
}

#[tauri::command]
fn send_desktop_notification(title: String, body: String) -> Result<(), String> {
    let safe_title: String = title.trim().chars().take(120).collect();
    let safe_body: String = body.trim().chars().take(240).collect();
    if safe_title.is_empty() && safe_body.is_empty() {
        return Ok(());
    }
    let final_title = if safe_title.is_empty() {
        "DevX Desktop".to_string()
    } else {
        safe_title
    };

    std::thread::spawn(move || {
        #[cfg(target_os = "linux")]
        {
            let icon = dirs::data_dir()
                .or_else(|| dirs::home_dir().map(|h| h.join(".local/share")))
                .map(|d| d.join("icons/hicolor/256x256/apps/devx-desktop.png"))
                .filter(|p| p.exists())
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| "devx-desktop".to_string());
            let _ = std::process::Command::new("notify-send")
                .args([
                    "--app-name=DevX Desktop",
                    &format!("--icon={icon}"),
                    "--hint=string:desktop-entry:devx-desktop",
                    "--",
                    &final_title,
                    &safe_body,
                ])
                .output();
        }
        #[cfg(target_os = "macos")]
        {
            let _ = std::process::Command::new("osascript")
                .args([
                    "-e",
                    "on run argv",
                    "-e",
                    "display notification (item 2 of argv) with title (item 1 of argv)",
                    "-e",
                    "end run",
                    "--",
                    &final_title,
                    &safe_body,
                ])
                .output();
        }
        #[cfg(target_os = "windows")]
        {
            let script = r#"
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text id="1"/><text id="2"/></binding></visual></toast>')
$nodes = $xml.GetElementsByTagName('text')
$nodes.Item(0).AppendChild($xml.CreateTextNode($env:DEVX_NOTIFY_TITLE)) | Out-Null
$nodes.Item(1).AppendChild($xml.CreateTextNode($env:DEVX_NOTIFY_BODY)) | Out-Null
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('dev.apvcode.devx.desktop').Show($toast)
"#;
            use std::os::windows::process::CommandExt;
            let _ = std::process::Command::new("powershell")
                .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", script])
                .env("DEVX_NOTIFY_TITLE", &final_title)
                .env("DEVX_NOTIFY_BODY", &safe_body)
                .creation_flags(0x08000000)
                .output();
        }
    });

    Ok(())
}

fn queue_or_emit_open_cwd(app: &tauri::AppHandle, cwd: String) {
    let emit_now = {
        let state = app.state::<LaunchArgsState>();
        let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
        if guard.frontend_ready {
            true
        } else {
            guard.open_cwds.push(cwd.clone());
            false
        }
    };
    if emit_now {
        let _ = app.emit("desktop://open-cwd", cwd);
    }
}

fn queue_or_emit_deep_link(app: &tauri::AppHandle, url: String) {
    let emit_now = {
        let state = app.state::<LaunchArgsState>();
        let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
        if guard.frontend_ready {
            true
        } else {
            guard.deep_links.push(url.clone());
            false
        }
    };
    if emit_now {
        let _ = app.emit("desktop://deep-link", url);
    }
}

fn dispatch_cli_args(app: &tauri::AppHandle, args: &[String]) {
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == "--open-cwd" {
            if let Some(cwd) = iter.next() {
                queue_or_emit_open_cwd(app, cwd.clone());
            }
        } else if let Some(cwd) = arg.strip_prefix("--open-cwd=") {
            queue_or_emit_open_cwd(app, cwd.to_string());
        } else if arg.starts_with("devx://") {
            queue_or_emit_deep_link(app, arg.clone());
        }
    }
}

#[cfg(target_os = "linux")]
fn write_if_changed(path: &std::path::Path, bytes: &[u8]) {
    if let Ok(existing) = std::fs::read(path) {
        if existing.as_slice() == bytes {
            return;
        }
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, bytes);
}

#[cfg(target_os = "linux")]
fn ensure_hicolor_index_theme(hicolor: &std::path::Path) {
    let dest = hicolor.join("index.theme");
    if dest.exists() {
        return;
    }
    let sys_theme = std::path::Path::new("/usr/share/icons/hicolor/index.theme");
    if let Ok(bytes) = std::fs::read(sys_theme) {
        write_if_changed(&dest, &bytes);
        return;
    }
    let fallback = b"[Icon Theme]\nName=Hicolor\nComment=Fallback icon theme\nHidden=true\nDirectories=32x32/apps,128x128/apps,256x256/apps,512x512/apps\n\n[32x32/apps]\nSize=32\nContext=Applications\nType=Fixed\n\n[128x128/apps]\nSize=128\nContext=Applications\nType=Fixed\n\n[256x256/apps]\nSize=256\nContext=Applications\nType=Fixed\n\n[512x512/apps]\nSize=512\nContext=Applications\nType=Fixed\n";
    write_if_changed(&dest, fallback);
}

#[cfg(target_os = "linux")]
fn ensure_linux_desktop_icon(app: &tauri::AppHandle) {
    use std::path::PathBuf;

    if let Some(win) = app.get_webview_window("main") {
        if let Some(icon) = app.default_window_icon().cloned() {
            let _ = win.set_icon(icon);
        }
    }

    let Some(data_dir) = std::env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(dirs::data_dir)
        .or_else(|| dirs::home_dir().map(|h| h.join(".local/share")))
    else {
        return;
    };

    let icon_32: &[u8] = include_bytes!("../icons/32x32.png");
    let icon_128: &[u8] = include_bytes!("../icons/128x128.png");
    let icon_256: &[u8] = include_bytes!("../icons/128x128@2x.png");
    let icon_512: &[u8] = include_bytes!("../icons/icon.png");

    let hicolor = data_dir.join("icons/hicolor");
    ensure_hicolor_index_theme(&hicolor);
    for (size_dir, bytes) in [
        ("32x32", icon_32),
        ("128x128", icon_128),
        ("256x256", icon_256),
        ("512x512", icon_512),
    ] {
        let apps_dir = hicolor.join(size_dir).join("apps");
        write_if_changed(&apps_dir.join("devx-desktop.png"), bytes);
        write_if_changed(&apps_dir.join("dev.apvcode.devx.desktop.png"), bytes);
    }

    let pixmaps = data_dir.join("pixmaps");
    write_if_changed(&pixmaps.join("devx-desktop.png"), icon_256);
    write_if_changed(&pixmaps.join("dev.apvcode.devx.desktop.png"), icon_256);

    let icon_path = hicolor
        .join("256x256/apps/devx-desktop.png")
        .to_string_lossy()
        .to_string();

    let is_appimage = std::env::var_os("APPIMAGE")
        .filter(|v| !v.is_empty())
        .is_some();
    let has_system_desktop = [
        "/usr/share/applications/devx-desktop.desktop",
        "/usr/share/applications/DevX Desktop.desktop",
        "/usr/share/applications/dev.apvcode.devx.desktop.desktop",
    ]
    .iter()
    .any(|p| std::path::Path::new(p).exists());

    let apps_dir = data_dir.join("applications");
    if is_appimage || !has_system_desktop {
        let exec_path = std::env::var_os("APPIMAGE")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| std::env::current_exe().ok())
            .map(|p| p.to_string_lossy().replace('"', "\\\""))
            .unwrap_or_else(|| "devx-desktop".to_string());

        let primary_desktop = format!(
            "[Desktop Entry]\nType=Application\nName=DevX Desktop\nComment=DevX AI coding agent and chat workspace\nExec=\"{exec_path}\" %u\nIcon={icon_path}\nTerminal=false\nCategories=Development;Utility;\nStartupWMClass=devx-desktop\nMimeType=x-scheme-handler/devx;\n"
        );
        write_if_changed(&apps_dir.join("devx-desktop.desktop"), primary_desktop.as_bytes());

        let alias_desktop = format!(
            "[Desktop Entry]\nType=Application\nName=DevX Desktop\nComment=DevX AI coding agent and chat workspace\nExec=\"{exec_path}\" %u\nIcon={icon_path}\nTerminal=false\nNoDisplay=true\nCategories=Development;Utility;\nStartupWMClass=dev.apvcode.devx.desktop\nMimeType=x-scheme-handler/devx;\n"
        );
        write_if_changed(
            &apps_dir.join("dev.apvcode.devx.desktop.desktop"),
            alias_desktop.as_bytes(),
        );
    }

    let hicolor_clone = hicolor.clone();
    let apps_clone = apps_dir.clone();
    std::thread::spawn(move || {
        let _ = std::process::Command::new("gtk-update-icon-cache")
            .args(["-f", "-t"])
            .arg(&hicolor_clone)
            .output();
        if is_appimage || !has_system_desktop {
            let _ = std::process::Command::new("update-desktop-database")
                .arg(&apps_clone)
                .output();
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg_attr(debug_assertions, allow(unused_mut))]
    let mut builder = tauri::Builder::default()
        .manage(CoreState::new())
        .manage(AsrState::new())
        .manage(TtsState::new())
        .manage(ComputerUseState::new())
        .manage(tray::TrayMenuState::new())
        .manage(TrayActive(AtomicBool::new(false)))
        .manage(DroppedFiles::default())
        .manage(AllowedSavePaths::default())
        .manage(LaunchArgsState::default())
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
            dispatch_cli_args(app, &argv);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ));

    let context = tauri::generate_context!();

    #[cfg(not(debug_assertions))]
    {
        let has_updater_pubkey = context
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|v| v.get("pubkey"))
            .and_then(|v| v.as_str())
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if has_updater_pubkey {
            builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
        } else {
            eprintln!("[updater] disabled: plugins.updater.pubkey is empty");
        }
    }

    builder
        .setup(|app| {
            #[cfg(target_os = "linux")]
            ensure_linux_desktop_icon(app.handle());

            #[cfg(windows)]
            {
                let _ = app.deep_link().register_all();
            }

            #[cfg(windows)]
            {
                use std::os::windows::ffi::OsStrExt;
                use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
                let aumid: Vec<u16> = std::ffi::OsStr::new("dev.apvcode.devx.desktop")
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();
                unsafe {
                    let _ = SetCurrentProcessExplicitAppUserModelID(aumid.as_ptr());
                }
            }

            let has_tray = tray::setup_tray(app.handle());
            app.state::<TrayActive>().0.store(has_tray, Ordering::Relaxed);

            let cu_state = app.state::<ComputerUseState>().inner().clone();
            if let Err(err) = computer_use::start_bridge_server(app.handle().clone(), cu_state) {
                eprintln!("[computer-use] bridge server failed: {err}");
                let _ = app.emit(
                    "desktop://computer-use-state",
                    computer_use::UiEventState {
                        active: false,
                        paused: true,
                        pinned: false,
                        action: "bridge_error".to_string(),
                        detail: err,
                    },
                );
            }

            let args: Vec<String> = std::env::args().collect();
            let start_minimized = args.iter().any(|a| a == "--minimized");
            if start_minimized {
                if let Some(win) = app.get_webview_window("main") {
                    if has_tray {
                        let _ = win.hide();
                    } else {
                        let _ = win.minimize();
                    }
                }
            }
            dispatch_cli_args(app.handle(), &args);

            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    queue_or_emit_deep_link(&handle, url.to_string());
                }
                if let Some(win) = handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let has_tray = window.app_handle().state::<TrayActive>().0.load(Ordering::Relaxed);
                    if has_tray {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                WindowEvent::DragDrop(drag_event) => match drag_event {
                    tauri::DragDropEvent::Enter { .. } | tauri::DragDropEvent::Over { .. } => {
                        let _ = window.emit("desktop://drag-enter", ());
                    }
                    tauri::DragDropEvent::Leave => {
                        let _ = window.emit("desktop://drag-leave", ());
                    }
                    tauri::DragDropEvent::Drop { paths, .. } => {
                        let _ = window.emit("desktop://drag-leave", ());
                        let dropped = window.app_handle().state::<DroppedFiles>();
                        for p in paths {
                            if let Ok(canon) = std::fs::canonicalize(p) {
                                dropped.insert(canon);
                            }
                        }
                        let list: Vec<String> = paths
                            .iter()
                            .map(|p| p.to_string_lossy().to_string())
                            .collect();
                        if !list.is_empty() {
                            let _ = window.emit("desktop://file-drop", list);
                        }
                    }
                    _ => {}
                },
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap_core,
            computer_use_bridge_info,
            computer_use_screenshot,
            computer_use_list_windows,
            computer_use_pause,
            computer_use_stop,
            computer_use_resume,
            computer_use_get_state,
            computer_use_dismiss_overlay,
            computer_use_set_overlay_pinned,
            computer_use_end_overlay,
            read_dropped_file,
            stat_dropped_file,
            read_dropped_file_chunk,
            release_dropped_file,
            read_linux_clipboard,
            pick_save_path,
            pick_open_path,
            write_saved_file,
            take_pending_launch_args,
            open_external_url,
            open_folder_path,
            check_app_update,
            install_app_update,
            send_desktop_notification,
            asr_model_status,
            asr_download_model,
            asr_cancel_download,
            asr_delete_model,
            asr_start_listening,
            asr_stop_listening,
            asr_cancel_listening,
            asr_list_input_devices,
            tts_model_status,
            tts_download_model,
            tts_cancel_download,
            tts_cancel_synthesis,
            tts_delete_model,
            tts_synthesize,
            tray::set_tray_language
        ])
        .build(context)
        .expect("error while building DevX Desktop")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let asr = app_handle.state::<AsrState>();
                asr.stop_all();
                let tts = app_handle.state::<TtsState>();
                tts.kill_active_child();
                let state = app_handle.state::<ComputerUseState>();
                state.release_all();
                let core = app_handle.state::<CoreState>();
                core.stop_core();
            }
        });
}

#[cfg(test)]
mod updater_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_semver_tuples() {
        assert_eq!(parse_semver_tuple("desktop-v3.0.0"), Some((3, 0, 0)));
        assert_eq!(parse_semver_tuple("v2.10.1-beta.1"), Some((2, 10, 1)));
        assert_eq!(parse_semver_tuple("3.0"), Some((3, 0, 0)));
        assert_eq!(parse_semver_tuple("abc"), None);
    }

    #[test]
    fn compares_versions_numerically() {
        assert!(is_newer_version("2.9.0", "2.10.0"));
        assert!(!is_newer_version("3.0.0", "3.0.0"));
        assert!(!is_newer_version("3.0.0", "2.9.9"));
        assert!(is_newer_version("3.0.0", "desktop-v3.0.1"));
    }

    #[test]
    fn picks_preferred_asset_and_falls_back() {
        let assets = vec![
            json!({ "name": "DevX-Desktop_3.0.0_amd64.deb", "browser_download_url": "https://example.invalid/app.deb" }),
            json!({ "name": "DevX-Desktop_3.0.0_amd64.AppImage", "browser_download_url": "https://example.invalid/app.AppImage" }),
            json!({ "name": "DevX-Desktop_3.0.0_x64.exe", "browser_download_url": "https://example.invalid/raw.exe" }),
            json!({ "name": "DevX-Desktop_3.0.0_x64.msi", "browser_download_url": "https://example.invalid/app.msi" }),
            json!({ "name": "DevX-Desktop_3.0.0_x64-setup.exe", "browser_download_url": "https://example.invalid/setup.exe" }),
        ];

        #[cfg(target_os = "linux")]
        assert_eq!(
            pick_desktop_asset_url(&assets, Some("https://fallback".into())),
            Some("https://example.invalid/app.AppImage".into())
        );
        #[cfg(target_os = "windows")]
        assert_eq!(
            pick_desktop_asset_url(&assets, Some("https://fallback".into())),
            Some("https://example.invalid/setup.exe".into())
        );
        assert_eq!(
            pick_desktop_asset_url(&[], Some("https://fallback".into())),
            Some("https://fallback".into())
        );
    }
}
