use crate::sidecar::CoreState;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};

pub fn setup_tray(app: &tauri::AppHandle) -> bool {
    let Ok(show_item) = MenuItem::with_id(app, "show", "Открыть DevX Desktop", true, None::<&str>) else {
        return false;
    };
    let Ok(quit_item) = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>) else {
        return false;
    };
    let Ok(menu) = Menu::with_items(app, &[&show_item, &quit_item]) else {
        return false;
    };

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("DevX Desktop")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "quit" => {
                if let Some(state) = app.try_state::<CoreState>() {
                    state.stop_child();
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app).is_ok()
}
