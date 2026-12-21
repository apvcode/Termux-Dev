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
    // severe CPU/SHM scroll and panel-toggle lag, while leaving WEBKIT_FORCE_VBLANK_TIMER
    // unset avoids synthetic timer races that flash black frames on WebKitGTK 2.54.
    if has_nvidia && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    let dmabuf_disabled = std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    // Only force the synthetic vblank timer when DMA-BUF is disabled (SHM fallback).
    if dmabuf_disabled && std::env::var_os("WEBKIT_FORCE_VBLANK_TIMER").is_none() {
        std::env::set_var("WEBKIT_FORCE_VBLANK_TIMER", "1");
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    configure_linux_webkit_env();

    devx_desktop_lib::run();
}
