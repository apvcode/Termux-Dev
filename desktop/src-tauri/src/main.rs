#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
fn configure_linux_webkit_env() {
    use std::path::Path;

    let software_render = std::env::args().any(|a| a == "--software-render");
    if software_render {
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
        if std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
            std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        }
        if std::env::var_os("GSK_RENDERER").is_none() {
            std::env::set_var("GSK_RENDERER", "cairo");
        }
        return;
    }

    let has_nvidia = Path::new("/proc/driver/nvidia/version").exists()
        || Path::new("/sys/module/nvidia").exists()
        || Path::new("/dev/nvidia0").exists();

    // Disable DMA-BUF on NVIDIA where explicit-sync/driver issues cause corruption.
    // On AMD/Intel Wayland (e.g. Hyprland + RX 7600), keeping DMA-BUF enabled avoids
    // severe CPU/SHM scroll and panel-toggle lag. Explicitly setting both
    // WEBKIT_FORCE_VBLANK_TIMER=0 and WEBKIT_USE_SKIA_FOR_COMPOSITION=0 avoids
    // WebKitGTK 2.54 Skia/DMA-BUF swapchain glitches (black flashes & replayed frames).
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", if has_nvidia { "1" } else { "0" });
    }

    let dmabuf_disabled = std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    if std::env::var_os("WEBKIT_FORCE_VBLANK_TIMER").is_none() {
        std::env::set_var("WEBKIT_FORCE_VBLANK_TIMER", if dmabuf_disabled { "1" } else { "0" });
    }

    if !dmabuf_disabled && std::env::var_os("WEBKIT_USE_SKIA_FOR_COMPOSITION").is_none() {
        std::env::set_var("WEBKIT_USE_SKIA_FOR_COMPOSITION", "0");
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    configure_linux_webkit_env();

    devx_desktop_lib::run();
}
