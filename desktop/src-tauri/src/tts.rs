use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const ARCHIVE_NAME: &str = "sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2";
const ARCHIVE_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2";
const ARCHIVE_BYTES: u64 = 128_774_318;
const ARCHIVE_SHA256: &str = "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427";

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RUNTIME_NAME: &str = "sherpa-onnx-v2.0.4-linux-x64-shared.tar.bz2";
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RUNTIME_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-linux-x64-shared.tar.bz2";
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RUNTIME_BYTES: u64 = 45_551_496;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RUNTIME_SHA256: &str = "941e4d2617bd6cc7a57c0b5db13d1066cecaf1972c500e885bbfd754d441f4d0";

#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
const RUNTIME_NAME: &str = "sherpa-onnx-v2.0.4-win-x64-shared-MT-Release.tar.bz2";
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
const RUNTIME_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MT-Release.tar.bz2";
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
const RUNTIME_BYTES: u64 = 33_731_595;
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
const RUNTIME_SHA256: &str = "111d4a471e049b65137bef589837f4fdcab4d4732cc4e4a7f2412f16063d41bc";

#[cfg(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "windows", target_arch = "x86_64")
))]
const DISK_BYTES: u64 = 270_000_000;
#[cfg(not(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "windows", target_arch = "x86_64")
)))]
const DISK_BYTES: u64 = 146_000_000;

const SYNTH_TIMEOUT: Duration = Duration::from_secs(45);

const REQUIRED_FILES: [&str; 7] = [
    "duration_predictor.int8.onnx",
    "text_encoder.int8.onnx",
    "vector_estimator.int8.onnx",
    "vocoder.int8.onnx",
    "tts.json",
    "unicode_indexer.bin",
    "voice.bin",
];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TtsModelStatus {
    pub ready: bool,
    pub downloading: bool,
    pub download_bytes: u64,
    pub disk_bytes: u64,
    pub dir: String,
    pub missing: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgressPayload {
    file: String,
    done: u64,
    total: u64,
    phase: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TtsSynthResult {
    pub wav_base64: String,
    pub sample_rate: u32,
}

pub struct TtsState {
    downloading: AtomicBool,
    download_cancel: Arc<AtomicBool>,
    synth_epoch: Arc<AtomicU64>,
    synth_cancel: Arc<AtomicBool>,
    active_child: Arc<Mutex<Option<std::process::Child>>>,
}

impl TtsState {
    pub fn new() -> Self {
        Self {
            downloading: AtomicBool::new(false),
            download_cancel: Arc::new(AtomicBool::new(false)),
            synth_epoch: Arc::new(AtomicU64::new(0)),
            synth_cancel: Arc::new(AtomicBool::new(false)),
            active_child: Arc::new(Mutex::new(None)),
        }
    }

    pub fn kill_active_child(&self) {
        self.synth_cancel.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.active_child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn total_download_bytes() -> u64 {
    #[cfg(any(
        all(target_os = "linux", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "x86_64")
    ))]
    {
        ARCHIVE_BYTES + RUNTIME_BYTES
    }
    #[cfg(not(any(
        all(target_os = "linux", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "x86_64")
    )))]
    {
        ARCHIVE_BYTES
    }
}

fn model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir failed: {e}"))?;
    Ok(base.join("models").join("supertonic3"))
}

fn runtime_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir failed: {e}"))?;
    Ok(base.join("models").join("supertonic3-runtime"))
}

fn find_in_path(name: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&paths) {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        {
            let exe = dir.join(format!("{name}.exe"));
            if exe.is_file() {
                return Some(exe);
            }
        }
    }
    None
}

fn find_tts_binary(app: &AppHandle) -> Option<(PathBuf, Option<PathBuf>)> {
    let exe_name = if cfg!(windows) {
        "sherpa-onnx-offline-tts.exe"
    } else {
        "sherpa-onnx-offline-tts"
    };
    if let Ok(rdir) = runtime_dir(app) {
        let bin = rdir.join("bin").join(exe_name);
        if bin.is_file() {
            let lib = rdir.join("lib");
            return Some((bin, if lib.is_dir() { Some(lib) } else { None }));
        }
    }
    find_in_path("sherpa-onnx-offline-tts").map(|p| (p, None))
}

fn runtime_ready(app: &AppHandle) -> bool {
    find_tts_binary(app).is_some()
}

fn missing_files(dir: &Path) -> Vec<String> {
    REQUIRED_FILES
        .iter()
        .filter(|name| {
            let p = dir.join(name);
            !p.is_file() || fs::metadata(&p).map(|m| m.len() == 0).unwrap_or(true)
        })
        .map(|s| (*s).to_string())
        .collect()
}

fn is_ready(dir: &Path) -> bool {
    missing_files(dir).is_empty()
}

fn detect_lang(text: &str) -> &'static str {
    if text.chars().any(|c| ('\u{0400}'..='\u{04FF}').contains(&c)) {
        "ru"
    } else {
        "en"
    }
}

#[tauri::command]
pub fn tts_model_status(
    app: AppHandle,
    state: tauri::State<'_, TtsState>,
) -> Result<TtsModelStatus, String> {
    let dir = model_dir(&app)?;
    let mut missing = missing_files(&dir);
    if !runtime_ready(&app) {
        missing.push("sherpa-onnx-offline-tts".to_string());
    }
    Ok(TtsModelStatus {
        ready: missing.is_empty(),
        downloading: state.downloading.load(Ordering::Relaxed),
        download_bytes: total_download_bytes(),
        disk_bytes: DISK_BYTES,
        dir: dir.to_string_lossy().to_string(),
        missing,
    })
}

#[tauri::command]
pub fn tts_cancel_download(state: tauri::State<'_, TtsState>) {
    state.download_cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub fn tts_cancel_synthesis(state: tauri::State<'_, TtsState>) {
    state.synth_epoch.fetch_add(1, Ordering::SeqCst);
    state.kill_active_child();
}

#[tauri::command]
pub fn tts_delete_model(app: AppHandle, state: tauri::State<'_, TtsState>) -> Result<(), String> {
    if state.downloading.load(Ordering::Relaxed) {
        return Err("Cannot delete model while downloading".to_string());
    }
    state.synth_epoch.fetch_add(1, Ordering::SeqCst);
    state.kill_active_child();
    let dir = model_dir(&app)?;
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Failed to delete model: {e}"))?;
    }
    let rdir = runtime_dir(&app)?;
    if rdir.exists() {
        fs::remove_dir_all(&rdir).map_err(|e| format!("Failed to delete runtime: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn tts_download_model(app: AppHandle, state: tauri::State<'_, TtsState>) -> Result<(), String> {
    if state
        .downloading
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    state.download_cancel.store(false, Ordering::Relaxed);
    let cancel = Arc::clone(&state.download_cancel);
    let app_handle = app.clone();
    let total = total_download_bytes();

    thread::spawn(move || {
        let res = download_model_blocking(&app_handle, &cancel);
        let st = app_handle.state::<TtsState>();
        st.downloading.store(false, Ordering::SeqCst);
        match res {
            Ok(()) => {
                let _ = app_handle.emit(
                    "tts://download-progress",
                    DownloadProgressPayload {
                        file: ARCHIVE_NAME.to_string(),
                        done: total,
                        total,
                        phase: "ready".to_string(),
                    },
                );
            }
            Err(err) => {
                let _ = app_handle.emit("tts://download-error", err);
            }
        }
    });

    Ok(())
}

fn download_and_unpack(
    app: &AppHandle,
    cancel: &AtomicBool,
    client: &reqwest::blocking::Client,
    url: &str,
    name: &str,
    expected_bytes: u64,
    expected_sha256: &str,
    target_dir: &Path,
    overall_offset: u64,
    overall_total: u64,
    verify: impl Fn(&Path) -> bool,
) -> Result<(), String> {
    let parent = target_dir
        .parent()
        .ok_or_else(|| "Invalid target directory".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("Cannot create directory: {e}"))?;

    let archive_part = parent.join(format!("{name}.part"));
    let unpack_dir = parent.join(format!("{name}.unpack"));
    let _ = fs::remove_file(&archive_part);
    let _ = fs::remove_dir_all(&unpack_dir);

    let cleanup = || {
        let _ = fs::remove_file(&archive_part);
        let _ = fs::remove_dir_all(&unpack_dir);
    };

    let mut resp = client
        .get(url)
        .header("Accept-Encoding", "identity")
        .send()
        .map_err(|e| format!("Download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let file_total = resp.content_length().unwrap_or(expected_bytes);

    let mut out = File::create(&archive_part).map_err(|e| format!("Cannot create temp file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut done = 0u64;
    let mut last_emit = 0u64;

    loop {
        if cancel.load(Ordering::Relaxed) {
            drop(out);
            cleanup();
            return Err("cancelled".to_string());
        }
        let n = resp.read(&mut buf).map_err(|e| {
            let _ = fs::remove_file(&archive_part);
            format!("Read error: {e}")
        })?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(|e| {
            let _ = fs::remove_file(&archive_part);
            format!("Write error: {e}")
        })?;
        hasher.update(&buf[..n]);
        done += n as u64;
        if done - last_emit >= 256 * 1024 || done == file_total {
            last_emit = done;
            let _ = app.emit(
                "tts://download-progress",
                DownloadProgressPayload {
                    file: name.to_string(),
                    done: (overall_offset + done).min(overall_total),
                    total: overall_total,
                    phase: "downloading".to_string(),
                },
            );
        }
    }
    out.sync_all().map_err(|e| {
        let _ = fs::remove_file(&archive_part);
        format!("Flush error: {e}")
    })?;
    drop(out);

    if done != expected_bytes {
        cleanup();
        return Err(format!("Download incomplete ({done} / {expected_bytes} bytes)"));
    }
    let hash_hex: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if !hash_hex.eq_ignore_ascii_case(expected_sha256) {
        cleanup();
        return Err(format!("SHA-256 mismatch ({hash_hex})"));
    }
    if cancel.load(Ordering::Relaxed) {
        cleanup();
        return Err("cancelled".to_string());
    }

    let _ = app.emit(
        "tts://download-progress",
        DownloadProgressPayload {
            file: name.to_string(),
            done: (overall_offset + expected_bytes).min(overall_total),
            total: overall_total,
            phase: "unpacking".to_string(),
        },
    );

    fs::create_dir_all(&unpack_dir).map_err(|e| {
        cleanup();
        format!("Cannot create unpack dir: {e}")
    })?;
    let unpack_res: Result<(), String> = (|| {
        let archive_file = File::open(&archive_part)
            .map_err(|e| format!("Cannot open downloaded archive: {e}"))?;
        let bz = bzip2_rs::DecoderReader::new(std::io::BufReader::new(archive_file));
        let mut archive = tar::Archive::new(bz);
        let entries = archive
            .entries()
            .map_err(|e| format!("Cannot read tar.bz2 archive: {e}"))?;
        for entry_res in entries {
            if cancel.load(Ordering::Relaxed) {
                return Err("cancelled".to_string());
            }
            let mut entry = entry_res.map_err(|e| format!("Corrupt archive entry: {e}"))?;
            let raw_path = entry
                .path()
                .map_err(|e| format!("Invalid path in archive: {e}"))?;
            // Equivalent to `tar --strip-components=1` while blocking path traversal.
            let mut comps = raw_path.components();
            if comps.next().is_none() {
                continue;
            }
            let mut rel = PathBuf::new();
            for c in comps {
                if let std::path::Component::Normal(part) = c {
                    rel.push(part);
                }
            }
            if rel.as_os_str().is_empty() {
                continue;
            }
            let out_path = unpack_dir.join(&rel);
            if entry.header().entry_type().is_dir() {
                fs::create_dir_all(&out_path)
                    .map_err(|e| format!("Cannot create dir {}: {e}", out_path.display()))?;
            } else if entry.header().entry_type().is_file() {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| {
                        format!("Cannot create parent dir {}: {e}", parent.display())
                    })?;
                }
                entry
                    .unpack(&out_path)
                    .map_err(|e| format!("Cannot unpack {}: {e}", out_path.display()))?;
            }
        }
        Ok(())
    })();
    if let Err(err) = unpack_res {
        cleanup();
        return Err(err);
    }
    if cancel.load(Ordering::Relaxed) {
        cleanup();
        return Err("cancelled".to_string());
    }

    if !verify(&unpack_dir) {
        cleanup();
        return Err("Unpacked archive is missing required files".to_string());
    }

    if target_dir.exists() {
        let _ = fs::remove_dir_all(target_dir);
    }
    crate::rename_with_retry(&unpack_dir, target_dir).map_err(|e| {
        cleanup();
        format!("Cannot move unpacked files into place: {e}")
    })?;
    let _ = fs::remove_file(&archive_part);
    Ok(())
}

fn download_model_blocking(app: &AppHandle, cancel: &AtomicBool) -> Result<(), String> {
    let client = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let target_dir = model_dir(app)?;
    let overall_total = total_download_bytes();
    if !is_ready(&target_dir) {
        download_and_unpack(
            app,
            cancel,
            &client,
            ARCHIVE_URL,
            ARCHIVE_NAME,
            ARCHIVE_BYTES,
            ARCHIVE_SHA256,
            &target_dir,
            0,
            overall_total,
            is_ready,
        )?;
    }

    #[cfg(any(
        all(target_os = "linux", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "x86_64")
    ))]
    if !runtime_ready(app) {
        let rdir = runtime_dir(app)?;
        let exe_name = if cfg!(windows) {
            "sherpa-onnx-offline-tts.exe"
        } else {
            "sherpa-onnx-offline-tts"
        };
        download_and_unpack(
            app,
            cancel,
            &client,
            RUNTIME_URL,
            RUNTIME_NAME,
            RUNTIME_BYTES,
            RUNTIME_SHA256,
            &rdir,
            ARCHIVE_BYTES,
            overall_total,
            |d| d.join("bin").join(exe_name).is_file(),
        )?;
    }

    Ok(())
}

#[cfg(not(windows))]
fn build_ld_library_path(lib: &Path) -> std::ffi::OsString {
    match std::env::var_os("LD_LIBRARY_PATH") {
        Some(existing) if !existing.is_empty() => {
            let mut joined = lib.as_os_str().to_os_string();
            joined.push(":");
            joined.push(existing);
            joined
        }
        _ => lib.as_os_str().to_os_string(),
    }
}

/// Synthesizes text to WAV via `sherpa-onnx-offline-tts` without blocking the main thread.
/// Supports cancellation via `tts_cancel_synthesis` and enforces a timeout.
#[tauri::command]
pub async fn tts_synthesize(
    app: AppHandle,
    state: tauri::State<'_, TtsState>,
    text: String,
    sid: Option<u32>,
    speed: Option<f32>,
    lang: Option<String>,
) -> Result<TtsSynthResult, String> {
    let dir = model_dir(&app)?;
    if !is_ready(&dir) {
        return Err("Local TTS model is not downloaded".to_string());
    }
    let trimmed = text.trim().to_string();
    if trimmed.is_empty() {
        return Err("Empty text".to_string());
    }

    let (bin, lib_dir) = find_tts_binary(&app)
        .ok_or_else(|| "sherpa-onnx-offline-tts runtime not found".to_string())?;

    // Cancel any previous in-flight synthesis before starting a new one.
    let my_epoch = state.synth_epoch.fetch_add(1, Ordering::SeqCst) + 1;
    state.kill_active_child();
    state.synth_cancel.store(false, Ordering::SeqCst);

    let synth_epoch = Arc::clone(&state.synth_epoch);
    let synth_cancel = Arc::clone(&state.synth_cancel);
    let active_child = Arc::clone(&state.active_child);

    let spk = sid.unwrap_or(0).min(9);
    let spd = speed.unwrap_or(1.0).clamp(0.6, 1.8);
    let language = lang
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| detect_lang(&trimmed).to_string());

    tauri::async_runtime::spawn_blocking(move || {
        if synth_epoch.load(Ordering::SeqCst) != my_epoch || synth_cancel.load(Ordering::SeqCst) {
            return Err("cancelled".to_string());
        }

        let tmp_wav = std::env::temp_dir().join(format!(
            "devx_tts_{}_{}.wav",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _tmp_guard = TempFileGuard(tmp_wav.clone());

        let mut cmd = Command::new(&bin);
        if let Some(lib) = lib_dir {
            #[cfg(windows)]
            {
                let mut paths = vec![lib];
                if let Some(existing) = std::env::var_os("PATH") {
                    paths.extend(std::env::split_paths(&existing));
                }
                if let Ok(joined) = std::env::join_paths(paths) {
                    cmd.env("PATH", joined);
                }
            }
            #[cfg(not(windows))]
            {
                cmd.env("LD_LIBRARY_PATH", build_ld_library_path(&lib));
            }
        }
        #[cfg(windows)]
        {
            // Ensure Windows 10 1903+ / 11 passes UTF-8 Cyrillic text and %APPDATA% paths
            // cleanly into sherpa-onnx-offline-tts.exe's ANSI main(argc, argv).
            let manifest_path = PathBuf::from(format!("{}.manifest", bin.display()));
            if !manifest_path.exists() {
                let manifest = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly manifestVersion="1.0" xmlns="urn:schemas-microsoft-com:asm.v1">
  <application>
    <windowsSettings>
      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
    </windowsSettings>
  </application>
</assembly>
"#;
                let _ = fs::write(&manifest_path, manifest);
            }
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd
            .arg(format!(
                "--supertonic-duration-predictor={}",
                dir.join("duration_predictor.int8.onnx").display()
            ))
            .arg(format!(
                "--supertonic-text-encoder={}",
                dir.join("text_encoder.int8.onnx").display()
            ))
            .arg(format!(
                "--supertonic-vector-estimator={}",
                dir.join("vector_estimator.int8.onnx").display()
            ))
            .arg(format!(
                "--supertonic-vocoder={}",
                dir.join("vocoder.int8.onnx").display()
            ))
            .arg(format!("--supertonic-tts-json={}", dir.join("tts.json").display()))
            .arg(format!(
                "--supertonic-unicode-indexer={}",
                dir.join("unicode_indexer.bin").display()
            ))
            .arg(format!("--supertonic-voice-style={}", dir.join("voice.bin").display()))
            .arg(format!("--sid={spk}"))
            .arg(format!("--speed={spd:.2}"))
            .arg(format!("--lang={language}"))
            .arg("--num-threads=4")
            .arg(format!("--output-filename={}", tmp_wav.display()))
            .arg(if trimmed.starts_with('-') {
                format!(" {trimmed}")
            } else {
                trimmed.clone()
            })
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("sherpa-onnx-offline-tts not found: {e}"))?;

        // Drain stderr on a background thread to prevent pipe buffer deadlocks on Windows.
        let stderr_handle = child.stderr.take().map(|mut pipe| {
            thread::spawn(move || {
                let mut buf = String::new();
                let _ = pipe.read_to_string(&mut buf);
                buf
            })
        });

        {
            let mut guard = active_child.lock().unwrap_or_else(|e| e.into_inner());
            if synth_epoch.load(Ordering::SeqCst) != my_epoch || synth_cancel.load(Ordering::SeqCst) {
                let mut c = child;
                let _ = c.kill();
                let _ = c.wait();
                return Err("cancelled".to_string());
            }
            *guard = Some(child);
        }

        let start = Instant::now();
        let status = loop {
            if synth_epoch.load(Ordering::SeqCst) != my_epoch || synth_cancel.load(Ordering::SeqCst) {
                let mut guard = active_child.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(mut c) = guard.take() {
                    let _ = c.kill();
                    let _ = c.wait();
                }
                return Err("cancelled".to_string());
            }
            if start.elapsed() > SYNTH_TIMEOUT {
                let mut guard = active_child.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(mut c) = guard.take() {
                    let _ = c.kill();
                    let _ = c.wait();
                }
                return Err("TTS synthesis timed out".to_string());
            }
            let polled = {
                let mut guard = active_child.lock().unwrap_or_else(|e| e.into_inner());
                match guard.as_mut() {
                    Some(c) => match c.try_wait() {
                        Ok(Some(st)) => {
                            let taken = guard.take();
                            Ok(Some((st, taken)))
                        }
                        Ok(None) => Ok(None),
                        Err(e) => {
                            let _ = guard.take();
                            Err(format!("Failed waiting for TTS: {e}"))
                        }
                    },
                    None => return Err("cancelled".to_string()),
                }
            }?;
            if let Some((st, taken)) = polled {
                break (st, taken);
            }
            thread::sleep(Duration::from_millis(40));
        };

        let (exit_status, _taken_child) = status;
        let stderr_buf = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();
        if !exit_status.success() {
            return Err(format!("TTS failed: {}", stderr_buf.trim()));
        }

        let wav_bytes = fs::read(&tmp_wav).map_err(|e| format!("Failed to read WAV: {e}"))?;
        use base64::Engine;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&wav_bytes);
        Ok(TtsSynthResult {
            wav_base64: b64,
            sample_rate: 44_100,
        })
    })
    .await
    .map_err(|e| format!("TTS task failed: {e}"))?
}
