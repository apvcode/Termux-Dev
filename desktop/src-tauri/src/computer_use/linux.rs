use super::{CapabilitiesInfo, RawCapture, WindowInfo};
use image::DynamicImage;
use serde_json::Value;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

static TMP_SHOT_COUNTER: AtomicU64 = AtomicU64::new(0);
static CACHED_YDOTOOL_SOCKET: Mutex<Option<String>> = Mutex::new(None);
static CACHED_YDOTOOL_SCALE: Mutex<Option<(String, (f64, f64))>> = Mutex::new(None);

fn run_cmd_with_timeout(cmd: &mut Command, timeout: Duration) -> Result<Output, String> {
    use std::io::Read;

    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn command: {e}"))?;

    // Drain stdout and stderr concurrently so large outputs (like `grim -` PNGs > 64 KiB)
    // never fill the OS pipe buffer and deadlock `try_wait()`.
    let stdout_handle = child.stdout.take().map(|mut stdout| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = stdout.read_to_end(&mut buf);
            buf
        })
    });
    let stderr_handle = child.stderr.take().map(|mut stderr| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = stderr.read_to_end(&mut buf);
            buf
        })
    });

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(h) = stdout_handle {
                        let _ = h.join();
                    }
                    if let Some(h) = stderr_handle {
                        let _ = h.join();
                    }
                    return Err(format!("Command timed out after {} ms", timeout.as_millis()));
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                if let Some(h) = stdout_handle {
                    let _ = h.join();
                }
                if let Some(h) = stderr_handle {
                    let _ = h.join();
                }
                return Err(format!("Failed waiting for command: {e}"));
            }
        }
    };

    let stdout = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

fn monitor_signature() -> String {
    if !(is_hyprland() && has_bin("hyprctl")) {
        return String::new();
    }
    let mut cmd = Command::new("hyprctl");
    cmd.args(["-j", "monitors"]);
    let Ok(out) = run_cmd_with_timeout(&mut cmd, Duration::from_secs(2)) else {
        return String::new();
    };
    if !out.status.success() {
        return String::new();
    }
    String::from_utf8_lossy(&out.stdout).to_string()
}

fn resolve_ydotool_scale() -> (f64, f64) {
    if !(is_hyprland() && has_bin("hyprctl")) {
        return (1.0, 1.0);
    }
    let sig = monitor_signature();
    {
        let guard = CACHED_YDOTOOL_SCALE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((cached_sig, scale)) = guard.as_ref() {
            if cached_sig == &sig {
                return *scale;
            }
        }
    }
    let orig = get_cursor_pos();
    // Probe ydotool's actual coordinate multiplier (e.g. 2.0 on ydotool 1.x + Hyprland).
    let probe_x = 300;
    let probe_y = 200;
    let xarg = format!("-x{probe_x}");
    let yarg = format!("-y{probe_y}");
    if run_ydotool(&["mousemove", "--absolute", &xarg, &yarg]).is_err() {
        return (1.0, 1.0);
    }
    thread::sleep(Duration::from_millis(35));
    let scale = if let Some((ax, ay)) = get_cursor_pos() {
        if ax > 50 && ay > 50 {
            let sx = (ax as f64 / probe_x as f64).clamp(0.25, 16.0);
            let sy = (ay as f64 / probe_y as f64).clamp(0.25, 16.0);
            (sx, sy)
        } else {
            (1.0, 1.0)
        }
    } else {
        (1.0, 1.0)
    };
    // Restore original cursor position after probing so we don't trigger hover/focus jumps.
    if let Some((ox, oy)) = orig {
        let rx = ((ox as f64) / scale.0).round() as i32;
        let ry = ((oy as f64) / scale.1).round() as i32;
        let _ = run_ydotool(&["mousemove", "--absolute", &format!("-x{rx}"), &format!("-y{ry}")]);
    }
    let mut guard = CACHED_YDOTOOL_SCALE.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some((sig, scale));
    scale
}

fn scale_ydotool_coords(x: i32, y: i32) -> (i32, i32) {
    let (sx, sy) = resolve_ydotool_scale();
    let nx = ((x as f64) / sx).round() as i32;
    let ny = ((y as f64) / sy).round() as i32;
    (nx, ny)
}

fn has_bin(name: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(name);
        if let Ok(meta) = std::fs::metadata(&candidate) {
            if meta.is_file() && (meta.permissions().mode() & 0o111 != 0) {
                return true;
            }
        }
    }
    false
}

fn temp_shot_path() -> std::path::PathBuf {
    let seq = TMP_SHOT_COUNTER.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!("devx-shot-{}-{seq}.png", std::process::id()))
}

fn is_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty())
        || std::env::var("XDG_SESSION_TYPE")
            .map(|v| v.eq_ignore_ascii_case("wayland"))
            .unwrap_or(false)
}

fn is_hyprland() -> bool {
    std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some_and(|v| !v.is_empty())
}

pub fn detect_capabilities() -> CapabilitiesInfo {
    let wayland = is_wayland();
    let hypr = is_hyprland();
    let has_grim = has_bin("grim");
    let has_spectacle = has_bin("spectacle");
    let has_gnome_sc = has_bin("gnome-screenshot");
    let has_import = has_bin("import");
    let has_scrot = has_bin("scrot");
    let has_ydotool = has_bin("ydotool");
    let has_dotool = has_bin("dotool");
    let has_wtype = has_bin("wtype");
    let has_xdotool = has_bin("xdotool");
    let has_hyprctl = has_bin("hyprctl");
    let has_wmctrl = has_bin("wmctrl");

    let display_server = if hypr {
        "wayland-hyprland".to_string()
    } else if wayland {
        "wayland".to_string()
    } else if std::env::var_os("DISPLAY").is_some() {
        "x11".to_string()
    } else {
        "unknown".to_string()
    };

    let screenshot_backend = if wayland && has_grim {
        "grim"
    } else if has_import {
        "import"
    } else if has_scrot {
        "scrot"
    } else if has_spectacle {
        "spectacle"
    } else if has_gnome_sc {
        "gnome-screenshot"
    } else {
        "none"
    };

    let input_backend = if wayland {
        if has_ydotool {
            "ydotool"
        } else if has_dotool {
            "dotool"
        } else if has_wtype {
            "wtype"
        } else if has_xdotool {
            "xdotool"
        } else {
            "none"
        }
    } else if has_xdotool {
        "xdotool"
    } else if has_ydotool {
        "ydotool"
    } else {
        "none"
    };

    let mut missing = Vec::new();
    if screenshot_backend == "none" {
        missing.push(if wayland { "grim" } else { "scrot" }.to_string());
    }
    if input_backend == "none" {
        missing.push(if wayland { "ydotool" } else { "xdotool" }.to_string());
    }
    if wayland && !has_bin("wl-copy") {
        missing.push("wl-clipboard".to_string());
    }

    let has_uinput_access = std::fs::OpenOptions::new()
        .write(true)
        .open("/dev/uinput")
        .is_ok();
    let ydotool_ready = has_bin("ydotool") && (resolve_ydotool_socket().is_some() || has_uinput_access);
    let can_control_input = match input_backend {
        "ydotool" => ydotool_ready,
        "xdotool" | "dotool" | "wtype" => true,
        _ => false,
    };

    CapabilitiesInfo {
        os: "linux".to_string(),
        display_server,
        can_screenshot: screenshot_backend != "none",
        can_list_windows: (hypr && has_hyprctl) || has_wmctrl,
        can_focus_window: (hypr && has_hyprctl) || has_wmctrl || has_xdotool,
        can_control_input,
        screenshot_backend: screenshot_backend.to_string(),
        input_backend: input_backend.to_string(),
        missing_tools: missing,
    }
}

fn find_window_by_query(query: &str) -> Option<WindowInfo> {
    let q = query.to_lowercase();
    let wins = list_windows().ok()?;
    wins.into_iter().find(|w| {
        w.id.to_lowercase() == q
            || w.title.to_lowercase().contains(&q)
            || w.app.to_lowercase().contains(&q)
    })
}

fn hyprland_monitors() -> Vec<(i32, i32, i32, i32)> {
    let mut cmd = Command::new("hyprctl");
    cmd.args(["-j", "monitors"]);
    let Ok(out) = run_cmd_with_timeout(&mut cmd, Duration::from_secs(3)) else {
        return vec![];
    };
    if !out.status.success() {
        return vec![];
    }
    let Ok(val) = serde_json::from_slice::<Value>(&out.stdout) else {
        return vec![];
    };
    val.as_array()
        .map(|arr| {
            arr.iter()
                .map(|m| {
                    let x = m.get("x").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                    let y = m.get("y").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                    let scale = m.get("scale").and_then(|v| v.as_f64()).unwrap_or(1.0);
                    let safe_scale = if scale > 0.0 && scale.is_finite() { scale } else { 1.0 };
                    let raw_w = m.get("width").and_then(|v| v.as_f64()).unwrap_or(1920.0);
                    let raw_h = m.get("height").and_then(|v| v.as_f64()).unwrap_or(1080.0);
                    let transform = m.get("transform").and_then(|v| v.as_i64()).unwrap_or(0);
                    // Hyprland transforms 1, 3, 5, 7 swap width and height (90/270 deg rotations).
                    let (eff_w, eff_h) = if matches!(transform, 1 | 3 | 5 | 7) {
                        (raw_h, raw_w)
                    } else {
                        (raw_w, raw_h)
                    };
                    let w = (eff_w / safe_scale).round().max(1.0) as i32;
                    let h = (eff_h / safe_scale).round().max(1.0) as i32;
                    (x, y, w, h)
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn capture_screen(window: Option<&str>, monitor: Option<i32>) -> Result<RawCapture, String> {
    let mut geometry: Option<(i32, i32, i32, i32, String)> = None;
    let mut logical_bounds: Option<(i32, i32, u32, u32)> = None;

    if let Some(win_query) = window.filter(|s| !s.trim().is_empty()) {
        let win = find_window_by_query(win_query)
            .ok_or_else(|| format!("Window matching '{win_query}' not found."))?;
        if win.width <= 0 || win.height <= 0 {
            return Err(format!("Window '{win_query}' has invalid dimensions."));
        }
        geometry = Some((
            win.x,
            win.y,
            win.width,
            win.height,
            format!("window:{}", win.title),
        ));
        logical_bounds = Some((win.x, win.y, win.width as u32, win.height as u32));
    } else if let Some(mon_idx) = monitor {
        if is_hyprland() && has_bin("hyprctl") {
            let mons = hyprland_monitors();
            if let Some(&(x, y, w, h)) = mons.get(mon_idx.max(0) as usize) {
                geometry = Some((x, y, w, h, format!("monitor:{mon_idx}")));
                logical_bounds = Some((x, y, w.max(1) as u32, h.max(1) as u32));
            }
        }
    } else if is_hyprland() && has_bin("hyprctl") {
        let mons = hyprland_monitors();
        if !mons.is_empty() {
            let min_x = mons.iter().map(|m| m.0).min().unwrap_or(0);
            let min_y = mons.iter().map(|m| m.1).min().unwrap_or(0);
            let max_x = mons.iter().map(|m| m.0 + m.2).max().unwrap_or(1920);
            let max_y = mons.iter().map(|m| m.1 + m.3).max().unwrap_or(1080);
            let w = (max_x - min_x).max(1) as u32;
            let h = (max_y - min_y).max(1) as u32;
            logical_bounds = Some((min_x, min_y, w, h));
        }
    }

    let (origin_x, origin_y, region_label) = geometry
        .as_ref()
        .map(|(x, y, _, _, label)| (*x, *y, label.clone()))
        .unwrap_or_else(|| {
            if let Some((lx, ly, _, _)) = logical_bounds {
                (lx, ly, "screen".to_string())
            } else {
                (0, 0, "screen".to_string())
            }
        });

    let png_bytes: Vec<u8> = if is_wayland() && has_bin("grim") {
        let mut cmd = Command::new("grim");
        if let Some((x, y, w, h, _)) = geometry {
            cmd.args(["-g", &format!("{x},{y} {w}x{h}")]);
        }
        cmd.arg("-");
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(10))
            .map_err(|e| format!("Failed to run grim: {e}"))?;
        if !out.status.success() {
            return Err(format!(
                "grim failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        out.stdout
    } else if has_bin("import") {
        let mut cmd = Command::new("import");
        cmd.args(["-window", "root"]);
        if let Some((x, y, w, h, _)) = geometry {
            cmd.args(["-crop", &format!("{w}x{h}+{x}+{y}")]);
        }
        cmd.arg("png:-");
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(10))
            .map_err(|e| format!("Failed to run ImageMagick import: {e}"))?;
        if !out.status.success() {
            return Err(format!(
                "import failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        out.stdout
    } else if has_bin("scrot") {
        let tmp = temp_shot_path();
        let mut cmd = Command::new("scrot");
        cmd.args(["-o", "-z"]);
        cmd.arg(&tmp);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(10))
            .map_err(|e| format!("Failed to run scrot: {e}"))?;
        if !out.status.success() {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!(
                "scrot failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        let data = std::fs::read(&tmp);
        let _ = std::fs::remove_file(&tmp);
        data.map_err(|e| format!("Failed to read scrot output: {e}"))?
    } else if has_bin("spectacle") {
        let mut cmd = Command::new("spectacle");
        cmd.args(["-b", "-n", "-o", "/dev/stdout"]);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(10))
            .map_err(|e| format!("Failed to run spectacle: {e}"))?;
        if !out.status.success() {
            return Err(format!(
                "spectacle failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        out.stdout
    } else if has_bin("gnome-screenshot") {
        let tmp = temp_shot_path();
        let mut cmd = Command::new("gnome-screenshot");
        cmd.arg("-f").arg(&tmp);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(10))
            .map_err(|e| format!("Failed to run gnome-screenshot: {e}"))?;
        if !out.status.success() {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!(
                "gnome-screenshot failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        let data = std::fs::read(&tmp);
        let _ = std::fs::remove_file(&tmp);
        data.map_err(|e| format!("Failed to read gnome-screenshot output: {e}"))?
    } else {
        return Err(
            "No screenshot tool found. Install 'grim' (Wayland) or 'scrot'/'imagemagick' (X11)."
                .to_string(),
        );
    };

    let mut image: DynamicImage =
        image::load_from_memory(&png_bytes).map_err(|e| format!("Decode screenshot failed: {e}"))?;

    // If a window crop was requested on a fallback backend that captured full screen, crop here.
    if let Some((x, y, w, h, _)) = geometry {
        if !(is_wayland() && has_bin("grim")) && !has_bin("import") {
            let cx = x.max(0) as u32;
            let cy = y.max(0) as u32;
            if cx < image.width() && cy < image.height() {
                let cw = (w.max(1) as u32).min(image.width() - cx);
                let ch = (h.max(1) as u32).min(image.height() - cy);
                image = image.crop_imm(cx, cy, cw, ch);
            }
        }
    }

    let (logical_width, logical_height) = logical_bounds
        .map(|(_, _, lw, lh)| (lw, lh))
        .unwrap_or_else(|| (image.width(), image.height()));

    Ok(RawCapture {
        image,
        logical_width,
        logical_height,
        origin_x,
        origin_y,
        region_label,
    })
}

pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
    let self_pid = std::process::id() as i64;

    if is_hyprland() && has_bin("hyprctl") {
        let mut cmd = Command::new("hyprctl");
        cmd.args(["-j", "clients"]);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(3))
            .map_err(|e| format!("Failed to run hyprctl: {e}"))?;
        if out.status.success() {
            let mut active_cmd = Command::new("hyprctl");
            active_cmd.args(["-j", "activewindow"]);
            let active_addr = run_cmd_with_timeout(&mut active_cmd, Duration::from_secs(3))
                .ok()
                .and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok())
                .and_then(|v| v.get("address").and_then(|a| a.as_str()).map(|s| s.to_string()))
                .unwrap_or_default();

            if let Ok(Value::Array(arr)) = serde_json::from_slice::<Value>(&out.stdout) {
                let mut wins = Vec::new();
                for c in arr {
                    let mapped = c.get("mapped").and_then(|v| v.as_bool()).unwrap_or(true);
                    if !mapped {
                        continue;
                    }
                    let id = c
                        .get("address")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let title = c
                        .get("title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let app = c
                        .get("class")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let pid = c.get("pid").and_then(|v| v.as_i64()).unwrap_or(-1);
                    let at = c.get("at").and_then(|v| v.as_array());
                    let size = c.get("size").and_then(|v| v.as_array());
                    let x = at.and_then(|a| a.first()).and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                    let y = at.and_then(|a| a.get(1)).and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                    let width = size
                        .and_then(|a| a.first())
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0) as i32;
                    let height = size
                        .and_then(|a| a.get(1))
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0) as i32;
                    let app_lower = app.to_lowercase();
                    let is_self = pid == self_pid
                        || app_lower.contains("devx-desktop")
                        || app_lower.contains("dev.apvcode.devx.desktop");
                    let workspace = c
                        .get("workspace")
                        .and_then(|w| w.get("name").and_then(|n| n.as_str()))
                        .map(|s| s.to_string());
                    wins.push(WindowInfo {
                        is_focused: !active_addr.is_empty() && id == active_addr,
                        id,
                        title,
                        app,
                        x,
                        y,
                        width,
                        height,
                        is_self,
                        workspace,
                    });
                }
                return Ok(wins);
            }
        }
    }

    if has_bin("wmctrl") {
        let mut cmd = Command::new("wmctrl");
        cmd.args(["-lGp"]);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(3))
            .map_err(|e| format!("Failed to run wmctrl: {e}"))?;
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let mut wins = Vec::new();
            for line in stdout.lines() {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() < 8 {
                    continue;
                }
                let id = parts[0].to_string();
                let pid = parts[2].parse::<i64>().unwrap_or(-1);
                let x = parts[3].parse::<i32>().unwrap_or(0);
                let y = parts[4].parse::<i32>().unwrap_or(0);
                let width = parts[5].parse::<i32>().unwrap_or(0);
                let height = parts[6].parse::<i32>().unwrap_or(0);
                let title = parts[8..].join(" ");
                let is_self = pid == self_pid;
                wins.push(WindowInfo {
                    id,
                    title,
                    app: String::new(),
                    x,
                    y,
                    width,
                    height,
                    is_focused: false,
                    is_self,
                    workspace: None,
                });
            }
            return Ok(wins);
        }
    }

    Err("No window listing tool found (need hyprctl or wmctrl).".to_string())
}

pub fn focus_window(id: Option<&str>, title: Option<&str>) -> Result<(), String> {
    let target = if let Some(w_id) = id.filter(|s| !s.is_empty()) {
        w_id.to_string()
    } else if let Some(t) = title.filter(|s| !s.is_empty()) {
        find_window_by_query(t)
            .map(|w| w.id)
            .ok_or_else(|| format!("Window matching '{t}' not found."))?
    } else {
        return Err("Provide window_id or title.".to_string());
    };

    if is_hyprland() && has_bin("hyprctl") {
        let addr = target.strip_prefix("address:").unwrap_or(&target).trim();
        if addr.is_empty() || !addr.chars().all(|c| c.is_ascii_hexdigit() || c == 'x' || c == 'X') {
            return Err(format!("Invalid Hyprland window address: '{addr}'"));
        }

        // Hyprland 0.56+ uses Lua dispatchers via `hyprctl eval`.
        let lua = format!("return hl.dispatch(hl.dsp.focus({{ window = \"address:{addr}\" }}))");
        let mut eval_cmd = Command::new("hyprctl");
        eval_cmd.args(["eval", &lua]);
        let eval_err = match run_cmd_with_timeout(&mut eval_cmd, Duration::from_secs(3)) {
            Ok(out) => {
                let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if out.status.success() && (stdout.is_empty() || stdout.eq_ignore_ascii_case("ok")) {
                    return Ok(());
                }
                if !stdout.is_empty() {
                    stdout
                } else {
                    String::from_utf8_lossy(&out.stderr).trim().to_string()
                }
            }
            Err(e) => format!("Failed to run hyprctl eval: {e}"),
        };

        // Fallback for older Hyprland releases.
        let mut cmd = Command::new("hyprctl");
        cmd.args(["dispatch", "focuswindow", &format!("address:{addr}")]);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(3))
            .map_err(|e| format!("Failed to run hyprctl: {e}"))?;
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if out.status.success() && (stdout.is_empty() || stdout.eq_ignore_ascii_case("ok")) {
            return Ok(());
        }
        let legacy_err = if !stdout.is_empty() {
            stdout
        } else {
            String::from_utf8_lossy(&out.stderr).trim().to_string()
        };
        return Err(format!("hyprctl focuswindow failed: {eval_err} | fallback: {legacy_err}"));
    }
    if has_bin("wmctrl") {
        let mut cmd = Command::new("wmctrl");
        cmd.args(["-i", "-a", "--", &target]);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(3))
            .map_err(|e| format!("Failed to run wmctrl: {e}"))?;
        if out.status.success() {
            return Ok(());
        }
    }
    if has_bin("xdotool") {
        let mut cmd = Command::new("xdotool");
        cmd.args(["windowactivate", "--", &target]);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(3))
            .map_err(|e| format!("Failed to run xdotool: {e}"))?;
        if out.status.success() {
            return Ok(());
        }
    }
    Err("Failed to focus window (need hyprctl, wmctrl, or xdotool).".to_string())
}

fn resolve_ydotool_socket() -> Option<String> {
    let mut guard = CACHED_YDOTOOL_SOCKET.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(cached) = guard.as_ref() {
        if std::path::Path::new(cached).exists() {
            return Some(cached.clone());
        }
        *guard = None;
    }
    let found = (|| {
        if let Ok(sock) = std::env::var("YDOTOOL_SOCKET") {
            if !sock.trim().is_empty() && std::path::Path::new(&sock).exists() {
                return Some(sock);
            }
        }
        if let Ok(xdg) = std::env::var("XDG_RUNTIME_DIR") {
            let candidate = std::path::Path::new(&xdg).join(".ydotool_socket");
            if candidate.exists() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
        let fallback = std::path::Path::new("/tmp/.ydotool_socket");
        if fallback.exists() {
            return Some(fallback.to_string_lossy().to_string());
        }
        None
    })();
    if found.is_some() {
        *guard = found.clone();
    }
    found
}

fn run_ydotool(args: &[&str]) -> Result<(), String> {
    let mut cmd = Command::new("ydotool");
    if let Some(sock) = resolve_ydotool_socket() {
        cmd.env("YDOTOOL_SOCKET", sock);
    }
    cmd.args(args);
    let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(5))
        .map_err(|e| format!("Failed to run ydotool: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!(
            "ydotool failed ({stderr}) — ensure ydotoold is running and user has /dev/uinput access"
        ));
    }
    Ok(())
}

fn run_xdotool(args: &[&str]) -> Result<(), String> {
    let mut cmd = Command::new("xdotool");
    cmd.args(args);
    let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(5))
        .map_err(|e| format!("Failed to run xdotool: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("xdotool failed: {stderr}"));
    }
    Ok(())
}

fn button_ydotool_codes(button: &str) -> (&'static str, &'static str, &'static str) {
    // (click, down, up)
    match button {
        "right" => ("0xC1", "0x41", "0x81"),
        "middle" => ("0xC2", "0x42", "0x82"),
        _ => ("0xC0", "0x40", "0x80"),
    }
}

fn button_xdotool_num(button: &str) -> &'static str {
    match button {
        "right" => "3",
        "middle" => "2",
        _ => "1",
    }
}

pub fn mouse_move_rel(dx: i32, dy: i32) -> Result<(), String> {
    if dx == 0 && dy == 0 {
        return Ok(());
    }
    if is_wayland() && has_bin("ydotool") {
        let xarg = format!("-x{dx}");
        let yarg = format!("-y{dy}");
        run_ydotool(&["mousemove", "--", &xarg, &yarg])
    } else if has_bin("xdotool") {
        let xs = dx.to_string();
        let ys = dy.to_string();
        run_xdotool(&["mousemove_relative", "--", &xs, &ys])
    } else {
        Err("No input tool found (install ydotool for Wayland or xdotool for X11).".to_string())
    }
}

struct YdotoolKeyReleaseGuard(Vec<u32>);
impl Drop for YdotoolKeyReleaseGuard {
    fn drop(&mut self) {
        if self.0.is_empty() {
            return;
        }
        let up: Vec<String> = self.0.iter().rev().map(|c| format!("{c}:0")).collect();
        let up_refs: Vec<&str> = std::iter::once("key")
            .chain(up.iter().map(|s| s.as_str()))
            .collect();
        let _ = run_ydotool(&up_refs);
    }
}

struct XdotoolKeyReleaseGuard(Vec<String>);
impl Drop for XdotoolKeyReleaseGuard {
    fn drop(&mut self) {
        for mk in self.0.iter().rev() {
            let _ = run_xdotool(&["keyup", "--", mk]);
        }
    }
}

fn map_xdotool_key(k: &str) -> String {
    match k.to_lowercase().as_str() {
        "enter" | "return" => "Return".to_string(),
        "esc" | "escape" => "Escape".to_string(),
        "tab" => "Tab".to_string(),
        "backspace" => "BackSpace".to_string(),
        "delete" | "del" => "Delete".to_string(),
        "insert" => "Insert".to_string(),
        "space" | " " => "space".to_string(),
        "ctrl" | "control" | "lctrl" => "Control_L".to_string(),
        "rctrl" => "Control_R".to_string(),
        "alt" | "lalt" => "Alt_L".to_string(),
        "ralt" => "Alt_R".to_string(),
        "shift" | "lshift" => "Shift_L".to_string(),
        "rshift" => "Shift_R".to_string(),
        "super" | "meta" | "win" | "cmd" => "Super_L".to_string(),
        "rsuper" => "Super_R".to_string(),
        "capslock" | "caps_lock" => "Caps_Lock".to_string(),
        "numlock" | "num_lock" => "Num_Lock".to_string(),
        "printscreen" | "print_screen" | "prtsc" => "Print".to_string(),
        "menu" => "Menu".to_string(),
        "up" => "Up".to_string(),
        "down" => "Down".to_string(),
        "left" => "Left".to_string(),
        "right" => "Right".to_string(),
        "home" => "Home".to_string(),
        "end" => "End".to_string(),
        "pageup" | "page_up" => "Prior".to_string(),
        "pagedown" | "page_down" => "Next".to_string(),
        "-" | "minus" => "minus".to_string(),
        "=" | "equal" => "equal".to_string(),
        "[" => "bracketleft".to_string(),
        "]" => "bracketright".to_string(),
        ";" => "semicolon".to_string(),
        "'" => "apostrophe".to_string(),
        "`" => "grave".to_string(),
        "\\" => "backslash".to_string(),
        "," | "comma" => "comma".to_string(),
        "." | "period" => "period".to_string(),
        "/" | "slash" => "slash".to_string(),
        other => other.to_string(),
    }
}

fn sleep_interruptible(ms: u64, cancel_flag: &AtomicBool) -> bool {
    let mut elapsed = 0u64;
    while elapsed < ms {
        if cancel_flag.load(Ordering::Relaxed) {
            return true;
        }
        let chunk = (ms - elapsed).min(25);
        thread::sleep(Duration::from_millis(chunk));
        elapsed += chunk;
    }
    cancel_flag.load(Ordering::Relaxed)
}

pub fn key_hold(keys: &[String], hold_ms: u64, cancel_flag: &AtomicBool) -> Result<(), String> {
    if keys.is_empty() {
        return Err("key_hold requires at least 1 key.".to_string());
    }
    let ms = hold_ms.clamp(20, 10_000);
    if is_wayland() && has_bin("ydotool") {
        let mut codes: Vec<u32> = Vec::with_capacity(keys.len());
        for k in keys {
            let c = linux_evdev_keycode(k)
                .ok_or_else(|| format!("Unknown key name for ydotool: '{k}'"))?;
            codes.push(c);
        }
        let down: Vec<String> = codes.iter().map(|c| format!("{c}:1")).collect();
        let down_refs: Vec<&str> = std::iter::once("key")
            .chain(down.iter().map(|s| s.as_str()))
            .collect();
        let _guard = YdotoolKeyReleaseGuard(codes.clone());
        run_ydotool(&down_refs)?;
        let cancelled = sleep_interruptible(ms, cancel_flag);
        drop(_guard);
        if cancelled {
            return Err("Computer Use cancelled.".to_string());
        }
        return Ok(());
    }
    if has_bin("xdotool") {
        let mapped: Vec<String> = keys.iter().map(|k| map_xdotool_key(k)).collect();
        let _guard = XdotoolKeyReleaseGuard(mapped.clone());
        for mk in &mapped {
            run_xdotool(&["keydown", "--", mk])?;
        }
        let cancelled = sleep_interruptible(ms, cancel_flag);
        drop(_guard);
        if cancelled {
            return Err("Computer Use cancelled.".to_string());
        }
        return Ok(());
    }
    Err("No keyboard input tool found (install ydotool or xdotool).".to_string())
}

pub fn mouse_move(x: i32, y: i32) -> Result<(), String> {
    if is_wayland() && has_bin("ydotool") {
        let (sx, sy) = scale_ydotool_coords(x, y);
        let xarg = format!("-x{sx}");
        let yarg = format!("-y{sy}");
        run_ydotool(&["mousemove", "--absolute", &xarg, &yarg])
    } else if has_bin("xdotool") {
        let xs = x.to_string();
        let ys = y.to_string();
        run_xdotool(&["mousemove", "--sync", &xs, &ys])
    } else if has_bin("ydotool") {
        let (sx, sy) = scale_ydotool_coords(x, y);
        let xarg = format!("-x{sx}");
        let yarg = format!("-y{sy}");
        run_ydotool(&["mousemove", "--absolute", &xarg, &yarg])
    } else {
        Err("No input tool found (install ydotool for Wayland or xdotool for X11).".to_string())
    }
}

pub fn mouse_click(_x: i32, _y: i32, button: &str, clicks: u32) -> Result<(), String> {
    if is_wayland() && has_bin("ydotool") {
        let (click_code, _, _) = button_ydotool_codes(button);
        for i in 0..clicks {
            run_ydotool(&["click", click_code])?;
            if i + 1 < clicks {
                thread::sleep(Duration::from_millis(60));
            }
        }
        Ok(())
    } else if has_bin("xdotool") {
        let btn = button_xdotool_num(button);
        let rep = clicks.to_string();
        run_xdotool(&["click", "--repeat", &rep, "--delay", "60", btn])
    } else {
        Err("No input tool found (install ydotool or xdotool).".to_string())
    }
}

pub fn release_all_buttons() {
    if is_wayland() && has_bin("ydotool") {
        let _ = run_ydotool(&["click", "0x80", "0x81", "0x82"]);
        let _ = run_ydotool(&[
            "key",
            "29:0", "97:0",  // LCtrl, RCtrl
            "42:0", "54:0",  // LShift, RShift
            "56:0", "100:0", // LAlt, RAlt
            "125:0", "126:0", // LSuper, RSuper
        ]);
    } else if has_bin("xdotool") {
        let _ = run_xdotool(&["mouseup", "1"]);
        let _ = run_xdotool(&["mouseup", "2"]);
        let _ = run_xdotool(&["mouseup", "3"]);
        for k in [
            "Control_L", "Control_R", "Shift_L", "Shift_R", "Alt_L", "Alt_R", "Super_L", "Super_R",
        ] {
            let _ = run_xdotool(&["keyup", "--", k]);
        }
    }
}

struct YdotoolReleaseGuard(&'static str);
impl Drop for YdotoolReleaseGuard {
    fn drop(&mut self) {
        let _ = run_ydotool(&["click", self.0]);
    }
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
    if cancel_flag.load(Ordering::Relaxed) {
        return Err("Computer Use cancelled.".to_string());
    }
    if is_wayland() && has_bin("ydotool") {
        // Ensure scale calibration finishes BEFORE holding mouse button down.
        let _ = resolve_ydotool_scale();
        let (_, down_code, up_code) = button_ydotool_codes(button);
        run_ydotool(&["click", down_code])?;
        let _release_guard = YdotoolReleaseGuard(up_code);
        let mut last_err = None;
        let mut last_pt = points[0];
        let total = points.len();
        for (idx, &(px, py)) in points.iter().enumerate().skip(1) {
            if cancel_flag.load(Ordering::Relaxed) {
                last_err = Some("Computer Use cancelled.".to_string());
                break;
            }
            let is_last = idx + 1 == total;
            if !is_last && (px - last_pt.0).abs() < 2 && (py - last_pt.1).abs() < 2 {
                continue;
            }
            last_pt = (px, py);
            let (sx, sy) = scale_ydotool_coords(px, py);
            let xarg = format!("-x{sx}");
            let yarg = format!("-y{sy}");
            if let Err(e) = run_ydotool(&["mousemove", "--absolute", &xarg, &yarg]) {
                last_err = Some(e);
                break;
            }
            if step_ms > 0 && sleep_interruptible(step_ms, cancel_flag) {
                last_err = Some("Computer Use cancelled.".to_string());
                break;
            }
        }
        drop(_release_guard);
        if let Some(e) = last_err {
            return Err(e);
        }
        Ok(())
    } else if has_bin("xdotool") {
        let btn = button_xdotool_num(button);
        let mut child = Command::new("xdotool")
            .arg("-")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to spawn xdotool stream: {e}"))?;
        let mut cancelled = false;
        if let Some(mut stdin) = child.stdin.take() {
            if writeln!(stdin, "mousedown {btn}").is_ok() {
                let _ = stdin.flush();
                for &(px, py) in points.iter().skip(1) {
                    if cancel_flag.load(Ordering::Relaxed) {
                        cancelled = true;
                        break;
                    }
                    if writeln!(stdin, "mousemove {px} {py}").is_err() {
                        break;
                    }
                    let _ = stdin.flush();
                    if step_ms > 0 && sleep_interruptible(step_ms, cancel_flag) {
                        cancelled = true;
                        break;
                    }
                }
                let _ = writeln!(stdin, "mouseup {btn}");
                let _ = stdin.flush();
            }
        }
        let status = child.wait().map_err(|e| format!("xdotool stream failed: {e}"))?;
        if cancelled {
            return Err("Computer Use cancelled.".to_string());
        }
        if !status.success() {
            return Err("xdotool stream exited with non-zero status".to_string());
        }
        Ok(())
    } else {
        Err("No input tool found (install ydotool or xdotool).".to_string())
    }
}

pub fn scroll(dx: i32, dy: i32) -> Result<(), String> {
    if dx == 0 && dy == 0 {
        return Ok(());
    }
    if is_wayland() && has_bin("ydotool") {
        let scale_step = |d: i32, negate: bool| -> i32 {
            if d == 0 {
                return 0;
            }
            let signed = if negate { -d } else { d };
            let raw = signed / 100;
            if raw == 0 {
                if signed > 0 { 1 } else { -1 }
            } else {
                raw.clamp(-20, 20)
            }
        };
        let steps_y = scale_step(dy, true);
        let steps_x = scale_step(dx, false);
        let xarg = format!("-x{steps_x}");
        let yarg = format!("-y{steps_y}");
        run_ydotool(&["mousemove", "--wheel", &xarg, &yarg])
    } else if has_bin("xdotool") {
        let vy = (dy.abs() / 60).max(if dy != 0 { 1 } else { 0 }).min(20);
        let vx = (dx.abs() / 60).max(if dx != 0 { 1 } else { 0 }).min(20);
        if dy > 0 {
            for _ in 0..vy {
                run_xdotool(&["click", "5"])?;
            }
        } else if dy < 0 {
            for _ in 0..vy {
                run_xdotool(&["click", "4"])?;
            }
        }
        if dx > 0 {
            for _ in 0..vx {
                run_xdotool(&["click", "7"])?;
            }
        } else if dx < 0 {
            for _ in 0..vx {
                run_xdotool(&["click", "6"])?;
            }
        }
        Ok(())
    } else {
        Err("No input tool found (install ydotool or xdotool).".to_string())
    }
}

fn copy_with_cmd(cmd_name: &str, args: &[&str], text: &str) -> Result<(), String> {
    let mut child = Command::new(cmd_name)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to spawn {cmd_name}: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("Failed to write to {cmd_name}: {e}"))?;
    }
    let start = Instant::now();
    let timeout = Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return Err(format!("{cmd_name} exited with non-zero status"));
                }
                return Ok(());
            }
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("{cmd_name} timed out"));
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Failed waiting for {cmd_name}: {e}"));
            }
        }
    }
}

fn is_safe_plain_text_clipboard_types(types_output: &str) -> bool {
    let mut has_plain = false;
    for line in types_output.lines() {
        let tl = line.trim().to_ascii_lowercase();
        if tl.starts_with("image/") || tl == "text/html" || tl == "text/uri-list" {
            return false;
        }
        if tl == "text/plain" || tl == "text/plain;charset=utf-8" || tl == "utf8_string" {
            has_plain = true;
        }
    }
    has_plain
}

pub fn type_text(text: &str, cancel_flag: &AtomicBool) -> Result<(), String> {
    if cancel_flag.load(Ordering::Relaxed) {
        return Err("Computer Use cancelled.".to_string());
    }
    if is_wayland() && has_bin("wtype") {
        let mut cmd = Command::new("wtype");
        cmd.arg("--").arg(text);
        if let Ok(out) = run_cmd_with_timeout(&mut cmd, Duration::from_secs(5)) {
            if out.status.success() {
                return Ok(());
            }
        }
    }

    // Clipboard paste preserves Cyrillic and arbitrary Unicode reliably.
    if is_wayland() && has_bin("wl-copy") && has_bin("ydotool") {
        // Only snapshot clipboard if it is plain UTF-8 text so rich/binary contents are never corrupted.
        let mut types_cmd = Command::new("wl-paste");
        types_cmd.arg("--list-types");
        let is_plain_text = run_cmd_with_timeout(&mut types_cmd, Duration::from_secs(2))
            .ok()
            .filter(|o| o.status.success())
            .map(|o| is_safe_plain_text_clipboard_types(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or(false);
        let old_clip = if is_plain_text {
            let mut paste_cmd = Command::new("wl-paste");
            paste_cmd.args(["-n", "--type", "text/plain"]);
            run_cmd_with_timeout(&mut paste_cmd, Duration::from_secs(2))
                .ok()
                .filter(|o| o.status.success())
                .and_then(|o| String::from_utf8(o.stdout).ok())
        } else {
            None
        };
        copy_with_cmd("wl-copy", &[], text)?;
        if sleep_interruptible(50, cancel_flag) {
            if let Some(prev) = old_clip {
                let _ = copy_with_cmd("wl-copy", &[], &prev);
            }
            return Err("Computer Use cancelled.".to_string());
        }
        key_press("v", &["ctrl".to_string()])?;
        if let Some(prev) = old_clip {
            let _ = sleep_interruptible(220, cancel_flag);
            let _ = copy_with_cmd("wl-copy", &[], &prev);
        }
        return Ok(());
    }

    if !is_wayland() && has_bin("xclip") && has_bin("xdotool") {
        let mut types_cmd = Command::new("xclip");
        types_cmd.args(["-selection", "clipboard", "-o", "-t", "TARGETS"]);
        let is_plain_text = run_cmd_with_timeout(&mut types_cmd, Duration::from_secs(2))
            .ok()
            .filter(|o| o.status.success())
            .map(|o| is_safe_plain_text_clipboard_types(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or(false);
        let old_clip = if is_plain_text {
            let mut paste_cmd = Command::new("xclip");
            paste_cmd.args(["-selection", "clipboard", "-o", "-t", "UTF8_STRING"]);
            run_cmd_with_timeout(&mut paste_cmd, Duration::from_secs(2))
                .ok()
                .filter(|o| o.status.success())
                .and_then(|o| String::from_utf8(o.stdout).ok())
        } else {
            None
        };
        copy_with_cmd("xclip", &["-selection", "clipboard"], text)?;
        if sleep_interruptible(40, cancel_flag) {
            if let Some(prev) = old_clip {
                let _ = copy_with_cmd("xclip", &["-selection", "clipboard"], &prev);
            }
            return Err("Computer Use cancelled.".to_string());
        }
        key_press("v", &["ctrl".to_string()])?;
        if let Some(prev) = old_clip {
            let _ = sleep_interruptible(220, cancel_flag);
            let _ = copy_with_cmd("xclip", &["-selection", "clipboard"], &prev);
        }
        return Ok(());
    }

    if is_wayland() && has_bin("ydotool") {
        return run_ydotool(&["type", "--", text]);
    }
    if has_bin("xdotool") {
        return run_xdotool(&["type", "--clearmodifiers", "--", text]);
    }
    Err("No text input tool found (install wtype, wl-clipboard+ydotool, or xdotool).".to_string())
}

fn linux_evdev_keycode(key: &str) -> Option<u32> {
    match key.to_lowercase().as_str() {
        "escape" | "esc" => Some(1),
        "1" => Some(2),
        "2" => Some(3),
        "3" => Some(4),
        "4" => Some(5),
        "5" => Some(6),
        "6" => Some(7),
        "7" => Some(8),
        "8" => Some(9),
        "9" => Some(10),
        "0" => Some(11),
        "-" | "minus" => Some(12),
        "=" | "equal" => Some(13),
        "backspace" => Some(14),
        "tab" => Some(15),
        "q" => Some(16),
        "w" => Some(17),
        "e" => Some(18),
        "r" => Some(19),
        "t" => Some(20),
        "y" => Some(21),
        "u" => Some(22),
        "i" => Some(23),
        "o" => Some(24),
        "p" => Some(25),
        "[" => Some(26),
        "]" => Some(27),
        "enter" | "return" => Some(28),
        "ctrl" | "control" | "lctrl" => Some(29),
        "a" => Some(30),
        "s" => Some(31),
        "d" => Some(32),
        "f" => Some(33),
        "g" => Some(34),
        "h" => Some(35),
        "j" => Some(36),
        "k" => Some(37),
        "l" => Some(38),
        ";" => Some(39),
        "'" => Some(40),
        "`" => Some(41),
        "shift" | "lshift" => Some(42),
        "\\" => Some(43),
        "z" => Some(44),
        "x" => Some(45),
        "c" => Some(46),
        "v" => Some(47),
        "b" => Some(48),
        "n" => Some(49),
        "m" => Some(50),
        "," | "comma" => Some(51),
        "." | "period" => Some(52),
        "/" | "slash" => Some(53),
        "rshift" => Some(54),
        "alt" | "lalt" => Some(56),
        "space" | " " => Some(57),
        "capslock" | "caps_lock" => Some(58),
        "f1" => Some(59),
        "f2" => Some(60),
        "f3" => Some(61),
        "f4" => Some(62),
        "f5" => Some(63),
        "f6" => Some(64),
        "f7" => Some(65),
        "f8" => Some(66),
        "f9" => Some(67),
        "f10" => Some(68),
        "numlock" | "num_lock" => Some(69),
        "f11" => Some(87),
        "f12" => Some(88),
        "rctrl" => Some(97),
        "printscreen" | "print_screen" | "prtsc" => Some(99),
        "ralt" => Some(100),
        "home" => Some(102),
        "up" => Some(103),
        "pageup" | "page_up" => Some(104),
        "left" => Some(105),
        "right" => Some(106),
        "end" => Some(107),
        "down" => Some(108),
        "pagedown" | "page_down" => Some(109),
        "insert" => Some(110),
        "delete" | "del" => Some(111),
        "super" | "meta" | "win" | "cmd" => Some(125),
        "rsuper" => Some(126),
        "menu" => Some(127),
        _ => None,
    }
}

pub fn key_press(key: &str, modifiers: &[String]) -> Result<(), String> {
    if is_wayland() && has_bin("ydotool") {
        let mut codes: Vec<u32> = Vec::new();
        for m in modifiers {
            let c = linux_evdev_keycode(m)
                .ok_or_else(|| format!("Unknown modifier key name for ydotool: '{m}'"))?;
            codes.push(c);
        }
        let main_code = linux_evdev_keycode(key)
            .ok_or_else(|| format!("Unknown key name for ydotool: '{key}'"))?;
        let mut seq: Vec<String> = Vec::new();
        for c in &codes {
            seq.push(format!("{c}:1"));
        }
        seq.push(format!("{main_code}:1"));
        seq.push(format!("{main_code}:0"));
        for c in codes.iter().rev() {
            seq.push(format!("{c}:0"));
        }
        let refs: Vec<&str> = std::iter::once("key")
            .chain(seq.iter().map(|s| s.as_str()))
            .collect();
        return run_ydotool(&refs);
    }

    if has_bin("xdotool") {
        let mut parts: Vec<String> = modifiers
            .iter()
            .map(|m| match m.to_lowercase().as_str() {
                "ctrl" | "control" | "lctrl" | "rctrl" => "ctrl".to_string(),
                "alt" | "lalt" | "ralt" => "alt".to_string(),
                "shift" | "lshift" | "rshift" => "shift".to_string(),
                "super" | "meta" | "win" | "cmd" | "rsuper" => "super".to_string(),
                other => other.to_string(),
            })
            .collect();
        let xkey = map_xdotool_key(key);
        parts.push(xkey);
        let combo = parts.join("+");
        return run_xdotool(&["key", "--clearmodifiers", &combo]);
    }

    Err("No keyboard input tool found (install ydotool or xdotool).".to_string())
}

pub fn get_cursor_pos() -> Option<(i32, i32)> {
    if is_hyprland() && has_bin("hyprctl") {
        let mut cmd = Command::new("hyprctl");
        cmd.arg("cursorpos");
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(2)).ok()?;
        if out.status.success() {
            let s = String::from_utf8_lossy(&out.stdout);
            if let Some((xs, ys)) = s.trim().split_once(',') {
                let x = xs.trim().parse::<i32>().ok()?;
                let y = ys.trim().parse::<i32>().ok()?;
                return Some((x, y));
            }
        }
    }
    if has_bin("xdotool") {
        let mut cmd = Command::new("xdotool");
        cmd.args(["getmouselocation", "--shell"]);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(2)).ok()?;
        if out.status.success() {
            let s = String::from_utf8_lossy(&out.stdout);
            let mut x = None;
            let mut y = None;
            for line in s.lines() {
                if let Some(v) = line.strip_prefix("X=") {
                    x = v.trim().parse::<i32>().ok();
                } else if let Some(v) = line.strip_prefix("Y=") {
                    y = v.trim().parse::<i32>().ok();
                }
            }
            if let (Some(xv), Some(yv)) = (x, y) {
                return Some((xv, yv));
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_cmd_with_timeout_handles_large_stdout_without_deadlock() {
        let mut cmd = Command::new("head");
        cmd.args(["-c", "524288", "/dev/zero"]);
        let out = run_cmd_with_timeout(&mut cmd, Duration::from_secs(3))
            .expect("should not time out on output > 64 KiB");
        assert!(out.status.success());
        assert_eq!(out.stdout.len(), 524288);
    }
}
