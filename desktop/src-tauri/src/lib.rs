mod sidecar;
mod tray;

use sidecar::{ensure_core_running, CoreConnectionInfo, CoreState};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;

struct TrayActive(AtomicBool);

#[tauri::command]
fn bootstrap_core(
    app: tauri::AppHandle,
    state: tauri::State<'_, CoreState>,
) -> Result<CoreConnectionInfo, String> {
    ensure_core_running(&app, &state)
}

#[tauri::command]
fn read_dropped_file(path: String) -> Result<tauri::ipc::Response, String> {
    let p = std::path::Path::new(&path);
    let meta = std::fs::metadata(p).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Not a file".to_string());
    }
    let bytes = std::fs::read(p).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

fn dispatch_cli_args(app: &tauri::AppHandle, args: &[String]) {
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == "--open-cwd" {
            if let Some(cwd) = iter.next() {
                let _ = app.emit("desktop://open-cwd", cwd.clone());
            }
        } else if let Some(cwd) = arg.strip_prefix("--open-cwd=") {
            let _ = app.emit("desktop://open-cwd", cwd.to_string());
        } else if arg.starts_with("devx://") {
            let _ = app.emit("desktop://deep-link", arg.clone());
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg_attr(debug_assertions, allow(unused_mut))]
    let mut builder = tauri::Builder::default()
        .manage(CoreState::new())
        .manage(TrayActive(AtomicBool::new(false)))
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

    #[cfg(not(debug_assertions))]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .setup(|app| {
            let has_tray = tray::setup_tray(app.handle());
            app.state::<TrayActive>().0.store(has_tray, Ordering::Relaxed);

            let args: Vec<String> = std::env::args().collect();
            dispatch_cli_args(app.handle(), &args);

            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    let _ = handle.emit("desktop://deep-link", url.to_string());
                }
                if let Some(win) = handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let has_tray = window.app_handle().state::<TrayActive>().0.load(Ordering::Relaxed);
                if has_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else if let Some(state) = window.app_handle().try_state::<CoreState>() {
                    state.stop_child();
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
        })
        .invoke_handler(tauri::generate_handler![bootstrap_core, read_dropped_file])
        .run(tauri::generate_context!())
        .expect("error while running DevX Desktop");
}
