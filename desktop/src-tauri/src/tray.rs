use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, State, Wry,
};

pub struct TrayMenuState(Mutex<Option<(MenuItem<Wry>, MenuItem<Wry>)>>);

impl TrayMenuState {
    pub fn new() -> Self {
        Self(Mutex::new(None))
    }
}

pub fn tray_labels(lang: &str) -> (&'static str, &'static str) {
    let code = lang.trim().to_ascii_lowercase();
    let short = code.split(['-', '_', '.']).next().unwrap_or("en");
    match short {
        "ru" => ("Открыть DevX Desktop", "Выход"),
        "uk" => ("Відкрити DevX Desktop", "Вихід"),
        "de" => ("DevX Desktop öffnen", "Beenden"),
        "es" => ("Abrir DevX Desktop", "Salir"),
        "fr" => ("Ouvrir DevX Desktop", "Quitter"),
        "ja" => ("DevX Desktop を開く", "終了"),
        "pt" => ("Abrir DevX Desktop", "Sair"),
        "zh" => ("打开 DevX Desktop", "退出"),
        _ => ("Open DevX Desktop", "Quit"),
    }
}

fn system_lang() -> String {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Globalization::GetUserDefaultLocaleName;
        let mut buf = [0u16; 85];
        let len = unsafe { GetUserDefaultLocaleName(buf.as_mut_ptr(), buf.len() as i32) };
        if len > 1 {
            return String::from_utf16_lossy(&buf[..(len as usize - 1)]);
        }
    }
    for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(val) = std::env::var(key) {
            if !val.trim().is_empty() && val != "C" && val != "POSIX" {
                return val;
            }
        }
    }
    "en".to_string()
}

#[tauri::command]
pub fn set_tray_language(lang: String, state: State<'_, TrayMenuState>) {
    let (show_label, quit_label) = tray_labels(&lang);
    if let Ok(guard) = state.0.lock() {
        if let Some((show_item, quit_item)) = guard.as_ref() {
            let _ = show_item.set_text(show_label);
            let _ = quit_item.set_text(quit_label);
        }
    }
}

pub fn setup_tray(app: &tauri::AppHandle) -> bool {
    let (show_label, quit_label) = tray_labels(&system_lang());
    let Ok(show_item) = MenuItem::with_id(app, "show", show_label, true, None::<&str>) else {
        return false;
    };
    let Ok(quit_item) = MenuItem::with_id(app, "quit", quit_label, true, None::<&str>) else {
        return false;
    };
    let Ok(menu) = Menu::with_items(app, &[&show_item, &quit_item]) else {
        return false;
    };

    if let Some(state) = app.try_state::<TrayMenuState>() {
        if let Ok(mut guard) = state.0.lock() {
            *guard = Some((show_item.clone(), quit_item.clone()));
        }
    }

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("DevX Desktop")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            "quit" => {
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
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app).is_ok()
}
