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
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;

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
fn bootstrap_core(
    app: tauri::AppHandle,
    state: tauri::State<'_, CoreState>,
) -> Result<CoreConnectionInfo, String> {
    ensure_core_running(&app, &state)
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
fn computer_use_end_overlay(app: tauri::AppHandle, state: tauri::State<'_, ComputerUseState>) -> Result<(), String> {
    state.end_session_overlay(&app);
    Ok(())
}

#[tauri::command]
fn read_dropped_file(
    path: String,
    dropped: tauri::State<'_, DroppedFiles>,
) -> Result<tauri::ipc::Response, String> {
    let canon = std::fs::canonicalize(&path).map_err(|e| format!("Invalid dropped path: {e}"))?;
    let allowed = dropped.remove(&canon);
    if !allowed {
        return Err("File was not dropped into the window".to_string());
    }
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
    Ok(DroppedFileMeta {
        path: canon.to_string_lossy().to_string(),
        name,
        size: meta.len(),
    })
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
    default_name: String,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
    allowed_save: tauri::State<'_, AllowedSavePaths>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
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
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new();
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
fn write_saved_file(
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
        std::fs::rename(&tmp_path, &target).map_err(|e| e.to_string())?;
        Ok(())
    })();

    if write_res.is_err() {
        let _ = std::fs::remove_file(&tmp_path);
    }
    write_res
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
            let _ = std::process::Command::new("powershell")
                .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", script])
                .env("DEVX_NOTIFY_TITLE", &final_title)
                .env("DEVX_NOTIFY_BODY", &safe_body)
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
                        action: "bridge_error".to_string(),
                        detail: err,
                    },
                );
            }

            let args: Vec<String> = std::env::args().collect();
            dispatch_cli_args(app.handle(), &args);

            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    queue_or_emit_deep_link(&handle, url.to_string());
                }
                if let Some(win) = handle.get_webview_window("main") {
                    let _ = win.show();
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
            computer_use_end_overlay,
            read_dropped_file,
            stat_dropped_file,
            read_dropped_file_chunk,
            release_dropped_file,
            pick_save_path,
            pick_open_path,
            write_saved_file,
            take_pending_launch_args,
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
                let state = app_handle.state::<ComputerUseState>();
                state.release_all();
            }
        });
}
