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

    let is_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some()
        || std::env::var("XDG_SESSION_TYPE")
            .map(|v| v.eq_ignore_ascii_case("wayland"))
            .unwrap_or(false);

    // WebKitGTK 2.54 + Wayland (Hyprland) DMA-BUF presents out-of-order / replayed
    // frame buffers, causing severe flicker and frame snapback. Disable DMA-BUF on
    // Wayland / NVIDIA while keeping WEBKIT_FORCE_VBLANK_TIMER=1 for smooth pacing.
    if (has_nvidia || is_wayland) && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    // WebKitGTK 2.54 DRM CRTC vblank polling can halve frame pacing (<30fps feel)
    // when displayLinkFired misses a deadline on high-refresh Wayland displays;
    // keep GPU Skia/DMA-BUF compositing intact and use the display refresh timer.
    if std::env::var_os("WEBKIT_FORCE_VBLANK_TIMER").is_none() {
        std::env::set_var("WEBKIT_FORCE_VBLANK_TIMER", "1");
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    configure_linux_webkit_env();

    devx_desktop_lib::run();
}
