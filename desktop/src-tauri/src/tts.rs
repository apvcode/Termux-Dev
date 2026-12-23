use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const ARCHIVE_NAME: &str = "sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2";
const ARCHIVE_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2";
const ARCHIVE_BYTES: u64 = 128_774_318;
const ARCHIVE_SHA256: &str = "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427";
const DISK_BYTES: u64 = 146_000_000;

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RUNTIME_NAME: &str = "sherpa-onnx-v2.0.4-linux-x64-shared.tar.bz2";
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RUNTIME_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-linux-x64-shared.tar.bz2";
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RUNTIME_BYTES: u64 = 45_551_496;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RUNTIME_SHA256: &str = "941e4d2617bd6cc7a57c0b5db13d1066cecaf1972c500e885bbfd754d441f4d0";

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
}

impl TtsState {
    pub fn new() -> Self {
        Self {
            downloading: AtomicBool::new(false),
            download_cancel: Arc::new(AtomicBool::new(false)),
        }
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

fn find_tts_binary(app: &AppHandle) -> Option<(PathBuf, Option<PathBuf>)> {
    if let Ok(rdir) = runtime_dir(app) {
        let bin = rdir.join("bin").join("sherpa-onnx-offline-tts");
        if bin.is_file() {
            let lib = rdir.join("lib");
            return Some((bin, if lib.is_dir() { Some(lib) } else { None }));
        }
    }
    Some((PathBuf::from("sherpa-onnx-offline-tts"), None))
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn runtime_ready(app: &AppHandle) -> bool {
    runtime_dir(app)
        .map(|d| d.join("bin").join("sherpa-onnx-offline-tts").is_file())
        .unwrap_or(false)
}

#[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
fn runtime_ready(_app: &AppHandle) -> bool {
    true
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
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    let total_download = ARCHIVE_BYTES + RUNTIME_BYTES;
    #[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
    let total_download = ARCHIVE_BYTES;
    Ok(TtsModelStatus {
        ready: missing.is_empty(),
        downloading: state.downloading.load(Ordering::Relaxed),
        download_bytes: total_download,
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
pub fn tts_delete_model(app: AppHandle, state: tauri::State<'_, TtsState>) -> Result<(), String> {
    if state.downloading.load(Ordering::Relaxed) {
        return Err("Cannot delete model while downloading".to_string());
    }
    let dir = model_dir(&app)?;
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Failed to delete model: {e}"))?;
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
                        done: ARCHIVE_BYTES,
                        total: ARCHIVE_BYTES,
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

    let mut resp = client
        .get(url)
        .header("Accept-Encoding", "identity")
        .send()
        .map_err(|e| format!("Download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(expected_bytes);

    let mut out = File::create(&archive_part).map_err(|e| format!("Cannot create temp file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut done = 0u64;
    let mut last_emit = 0u64;

    loop {
        if cancel.load(Ordering::Relaxed) {
            drop(out);
            let _ = fs::remove_file(&archive_part);
            return Err("cancelled".to_string());
        }
        let n = resp.read(&mut buf).map_err(|e| format!("Read error: {e}"))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])
            .map_err(|e| format!("Write error: {e}"))?;
        hasher.update(&buf[..n]);
        done += n as u64;
        if done - last_emit >= 256 * 1024 || done == total {
            last_emit = done;
            let _ = app.emit(
                "tts://download-progress",
                DownloadProgressPayload {
                    file: name.to_string(),
                    done,
                    total,
                    phase: "downloading".to_string(),
                },
            );
        }
    }
    out.sync_all().map_err(|e| format!("Flush error: {e}"))?;
    drop(out);

    if done != expected_bytes {
        let _ = fs::remove_file(&archive_part);
        return Err(format!("Download incomplete ({done} / {expected_bytes} bytes)"));
    }
    let hash_hex: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if !hash_hex.eq_ignore_ascii_case(expected_sha256) {
        let _ = fs::remove_file(&archive_part);
        return Err(format!("SHA-256 mismatch ({hash_hex})"));
    }

    let _ = app.emit(
        "tts://download-progress",
        DownloadProgressPayload {
            file: name.to_string(),
            done: expected_bytes,
            total: expected_bytes,
            phase: "unpacking".to_string(),
        },
    );

    fs::create_dir_all(&unpack_dir).map_err(|e| format!("Cannot create unpack dir: {e}"))?;
    let status = Command::new("tar")
        .arg("-xjf")
        .arg(&archive_part)
        .arg("-C")
        .arg(&unpack_dir)
        .arg("--strip-components=1")
        .status()
        .map_err(|e| format!("tar failed: {e}"))?;
    if !status.success() {
        let _ = fs::remove_file(&archive_part);
        let _ = fs::remove_dir_all(&unpack_dir);
        return Err(format!("tar exited with status {status}"));
    }

    if !verify(&unpack_dir) {
        let _ = fs::remove_file(&archive_part);
        let _ = fs::remove_dir_all(&unpack_dir);
        return Err("Unpacked archive is missing required files".to_string());
    }

    if target_dir.exists() {
        let _ = fs::remove_dir_all(target_dir);
    }
    fs::rename(&unpack_dir, target_dir).map_err(|e| {
        let _ = fs::remove_dir_all(&unpack_dir);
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
            is_ready,
        )?;
    }

    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    if !runtime_ready(app) {
        let rdir = runtime_dir(app)?;
        download_and_unpack(
            app,
            cancel,
            &client,
            RUNTIME_URL,
            RUNTIME_NAME,
            RUNTIME_BYTES,
            RUNTIME_SHA256,
            &rdir,
            |d| d.join("bin").join("sherpa-onnx-offline-tts").is_file(),
        )?;
    }

    Ok(())
}

/// Synthesizes text to WAV via `sherpa-onnx-offline-tts` when available on PATH or next to the app.
#[tauri::command]
pub fn tts_synthesize(
    app: AppHandle,
    text: String,
    sid: Option<u32>,
    speed: Option<f32>,
    lang: Option<String>,
) -> Result<TtsSynthResult, String> {
    let dir = model_dir(&app)?;
    if !is_ready(&dir) {
        return Err("Local TTS model is not downloaded".to_string());
    }
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("Empty text".to_string());
    }

    let tmp_wav = std::env::temp_dir().join(format!(
        "devx_tts_{}.wav",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let spk = sid.unwrap_or(0).min(9);
    let spd = speed.unwrap_or(1.0).clamp(0.6, 1.8);
    let language = lang
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| detect_lang(trimmed).to_string());

    let (bin, lib_dir) = find_tts_binary(&app)
        .ok_or_else(|| "sherpa-onnx-offline-tts runtime not found".to_string())?;
    let mut cmd = Command::new(&bin);
    if let Some(lib) = lib_dir {
        cmd.env("LD_LIBRARY_PATH", &lib);
    }
    let output = cmd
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
        .arg(trimmed)
        .output()
        .map_err(|e| format!("sherpa-onnx-offline-tts not found: {e}"))?;

    if !output.status.success() {
        let _ = fs::remove_file(&tmp_wav);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("TTS failed: {}", stderr.trim()));
    }

    let wav_bytes = fs::read(&tmp_wav).map_err(|e| format!("Failed to read WAV: {e}"))?;
    let _ = fs::remove_file(&tmp_wav);

    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&wav_bytes);
    Ok(TtsSynthResult {
        wav_base64: b64,
        sample_rate: 44_100,
    })
}
