use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreConnectionInfo {
    pub ws_url: String,
    pub token: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServeJson {
    version: u32,
    port: u16,
    ws_url: String,
    token: String,
}

pub struct CoreState {
    child: Mutex<Option<Child>>,
    #[cfg(windows)]
    job: Mutex<Option<isize>>,
}

impl CoreState {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
            #[cfg(windows)]
            job: Mutex::new(None),
        }
    }

    #[cfg(windows)]
    fn attach_job_object(&self, child: &Child) {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };

        if let Ok(mut jguard) = self.job.lock() {
            if jguard.is_none() {
                let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
                if !handle.is_null() {
                    let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION =
                        unsafe { std::mem::zeroed() };
                    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                    unsafe {
                        SetInformationJobObject(
                            handle,
                            JobObjectExtendedLimitInformation,
                            &info as *const _ as *const _,
                            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                        );
                    }
                    *jguard = Some(handle as isize);
                }
            }
            if let Some(job_raw) = *jguard {
                let job = job_raw as windows_sys::Win32::Foundation::HANDLE;
                let proc_handle = child.as_raw_handle() as windows_sys::Win32::Foundation::HANDLE;
                unsafe {
                    AssignProcessToJobObject(job, proc_handle);
                }
            }
        }
    }

    pub fn stop_core(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    let pid = child.id().to_string();
                    let killed = Command::new("taskkill")
                        .args(["/PID", &pid, "/T", "/F"])
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .creation_flags(0x08000000)
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false);
                    if !killed {
                        let _ = child.kill();
                    }
                }
                #[cfg(not(windows))]
                {
                    let pgid = format!("-{}", child.id());
                    let _ = Command::new("kill")
                        .args(["-TERM", &pgid])
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status();
                    let _ = child.try_wait();
                    std::thread::sleep(Duration::from_millis(120));
                    let _ = Command::new("kill")
                        .args(["-KILL", &pgid])
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status();
                    let _ = child.kill();
                }
                let _ = child.wait();
            }
        }
    }
}

impl Drop for CoreState {
    fn drop(&mut self) {
        self.stop_core();
    }
}

fn devx_dir() -> Result<PathBuf, String> {
    if let Ok(custom) = std::env::var("DEVX_HOME") {
        if !custom.trim().is_empty() {
            return Ok(PathBuf::from(custom));
        }
    }
    let home = dirs::home_dir().ok_or_else(|| "Cannot determine home directory".to_string())?;
    Ok(home.join(".devx"))
}

fn read_serve_json() -> Option<ServeJson> {
    let path = devx_dir().ok()?.join("serve.json");
    let raw = fs::read_to_string(path).ok()?;
    let parsed: ServeJson = serde_json::from_str(&raw).ok()?;
    if parsed.version != 1 || parsed.port == 0 || parsed.token.is_empty() {
        return None;
    }
    Some(parsed)
}

fn probe_healthz(info: &ServeJson) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], info.port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let req = format!(
        "GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nConnection: close\r\n\r\n",
        info.port, info.token
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut resp = String::new();
    if stream.read_to_string(&mut resp).is_err() {
        return false;
    }
    resp.starts_with("HTTP/1.1 200") && resp.contains("\"ok\":true")
}

fn strip_windows_verbatim(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    p
}

fn find_sidecar_paths(app: &tauri::AppHandle) -> Option<(PathBuf, PathBuf, Option<PathBuf>)> {
    let resource_dir = strip_windows_verbatim(app.path().resource_dir().ok()?);
    let core_dir = resource_dir.join("resources").join("core");
    let serve_mjs = strip_windows_verbatim(core_dir.join("serve.mjs"));
    let worker_mjs = strip_windows_verbatim(core_dir.join("worker.mjs"));
    if !serve_mjs.exists() {
        return None;
    }

    let exe_dir = strip_windows_verbatim(std::env::current_exe().ok()?.parent()?.to_path_buf());
    let bin_name = if cfg!(windows) { "node.exe" } else { "node" };
    let bundled_node = exe_dir.join(bin_name);
    let node_bin = if bundled_node.exists() {
        bundled_node
    } else {
        PathBuf::from(bin_name)
    };

    Some((node_bin, serve_mjs, worker_mjs.exists().then_some(worker_mjs)))
}

#[cfg(debug_assertions)]
fn find_dev_core_entry() -> Option<(PathBuf, PathBuf)> {
    // When running from desktop/src-tauri via `tauri dev`, fall back to ../../bin/devx.js
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir.parent()?.parent()?;
    let devx_js = repo_root.join("bin").join("devx.js");
    if devx_js.exists() {
        let bin_name = if cfg!(windows) { "node.exe" } else { "node" };
        return Some((PathBuf::from(bin_name), devx_js));
    }
    None
}

#[cfg(not(debug_assertions))]
fn find_dev_core_entry() -> Option<(PathBuf, PathBuf)> {
    None
}

pub fn ensure_core_running(app: &tauri::AppHandle, state: &CoreState) -> Result<CoreConnectionInfo, String> {
    if let Some(info) = read_serve_json() {
        if probe_healthz(&info) {
            return Ok(CoreConnectionInfo {
                ws_url: info.ws_url,
                token: info.token,
            });
        }
    }

    {
        let mut guard = state.child.lock().map_err(|_| "Core mutex poisoned".to_string())?;
        let needs_spawn = match guard.as_mut() {
            Some(c) => matches!(c.try_wait(), Ok(Some(_)) | Err(_)),
            None => true,
        };

        if needs_spawn {
            let mut cmd = if let Some((node_bin, serve_mjs, worker_mjs)) = find_sidecar_paths(app) {
                let mut c = Command::new(node_bin);
                c.arg(serve_mjs).arg("--managed");
                #[cfg(debug_assertions)]
                {
                    c.arg("--dev-origin").arg("http://127.0.0.1:1420");
                }
                if let Some(worker) = worker_mjs {
                    c.env("DEVX_WORKER_ENTRY", worker);
                }
                c
            } else if let Some((node_bin, devx_js)) = find_dev_core_entry() {
                let mut c = Command::new(node_bin);
                c.arg(devx_js)
                    .arg("serve")
                    .arg("--managed")
                    .arg("--dev-origin")
                    .arg("http://127.0.0.1:1420");
                c
            } else {
                return Err("Core sidecar bundle (serve.mjs) not found".to_string());
            };

            cmd.env("DEVX_DESKTOP", "1")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());

            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                extern "C" {
                    fn setsid() -> std::ffi::c_int;
                }
                unsafe {
                    cmd.pre_exec(|| {
                        let _ = setsid();
                        Ok(())
                    });
                }
            }

            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x08000000;
                const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;
                cmd.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
            }

            let child = cmd.spawn().map_err(|e| format!("Failed to start devx serve: {e}"))?;
            #[cfg(windows)]
            state.attach_job_object(&child);
            *guard = Some(child);
        }
    }

    #[cfg(windows)]
    let startup_timeout = Duration::from_secs(25);
    #[cfg(not(windows))]
    let startup_timeout = Duration::from_secs(8);
    let deadline = Instant::now() + startup_timeout;
    while Instant::now() < deadline {
        if let Some(info) = read_serve_json() {
            if probe_healthz(&info) {
                return Ok(CoreConnectionInfo {
                    ws_url: info.ws_url,
                    token: info.token,
                });
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }

    Err("Timed out waiting for devx serve to become ready".to_string())
}
