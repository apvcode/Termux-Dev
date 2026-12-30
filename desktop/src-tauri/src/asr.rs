use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use flate2::read::GzDecoder;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
#[cfg(target_os = "linux")]
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "linux")]
use std::sync::atomic::AtomicU64;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const SOURCE: &str = "https://github.com/dkaraush/tinyasr";
const COMMIT: &str = "d3834d1";

struct ModelSpec {
    name: &'static str,
    gz_bytes: u64,
    raw_bytes: u64,
    sha256: &'static str,
}

const RECOGNIZER: ModelSpec = ModelSpec {
    name: "en-ru-uk.tzf",
    gz_bytes: 33_400_935,
    raw_bytes: 38_257_705,
    sha256: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
};

const VAD: ModelSpec = ModelSpec {
    name: "silero_vad.onnx",
    gz_bytes: 1_936_861,
    raw_bytes: 2_204_103,
    sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
};

const MODEL_FILES: [&ModelSpec; 2] = [&RECOGNIZER, &VAD];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrModelStatus {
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
struct AsrUpdatePayload {
    session_id: String,
    state: String,
    confirmed: String,
    pending: String,
    text: String,
    language: String,
    level: f32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AsrDonePayload {
    session_id: String,
    text: String,
    language: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AsrCancelledPayload {
    session_id: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AsrErrorPayload {
    session_id: String,
    message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrInputDevice {
    pub id: String,
    pub label: String,
    pub is_default: bool,
    pub muted: bool,
}

#[cfg(target_os = "linux")]
static PW_NODE_COUNTER: AtomicU64 = AtomicU64::new(1);

struct ActiveSession {
    session_id: String,
    stop_flag: Arc<AtomicBool>,
    cancel_flag: Arc<AtomicBool>,
    handle: Option<thread::JoinHandle<()>>,
}

pub struct AsrState {
    models: Mutex<Option<Arc<tinyasr::Models>>>,
    downloading: AtomicBool,
    download_cancel: Arc<AtomicBool>,
    session: Mutex<Option<ActiveSession>>,
}

impl AsrState {
    pub fn new() -> Self {
        Self {
            models: Mutex::new(None),
            downloading: AtomicBool::new(false),
            download_cancel: Arc::new(AtomicBool::new(false)),
            session: Mutex::new(None),
        }
    }

    pub fn stop_all(&self) {
        self.download_cancel.store(true, Ordering::SeqCst);
        stop_active_session(self, true, None);
    }
}

fn model_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .ok()
        .or_else(|| dirs::data_local_dir().map(|d| d.join("devx-desktop")))
        .unwrap_or_else(|| PathBuf::from("."))
        .join("models")
        .join("tinyasr")
}

fn is_file_ready(dir: &Path, spec: &ModelSpec) -> bool {
    fs::metadata(dir.join(spec.name))
        .map(|m| m.is_file() && m.len() == spec.raw_bytes)
        .unwrap_or(false)
}

fn compute_status(app: &AppHandle, state: &AsrState) -> AsrModelStatus {
    let dir = model_dir(app);
    let missing: Vec<String> = MODEL_FILES
        .iter()
        .filter(|s| !is_file_ready(&dir, s))
        .map(|s| s.name.to_string())
        .collect();
    AsrModelStatus {
        ready: missing.is_empty(),
        downloading: state.downloading.load(Ordering::Relaxed),
        download_bytes: MODEL_FILES.iter().map(|s| s.gz_bytes).sum(),
        disk_bytes: MODEL_FILES.iter().map(|s| s.raw_bytes).sum(),
        dir: dir.to_string_lossy().to_string(),
        missing,
    }
}

fn format_words(words: &[tinyasr::Word]) -> String {
    append_words("", words)
}

fn append_words(base: &str, words: &[tinyasr::Word]) -> String {
    let mut out = String::from(base);
    for w in words {
        if w.text.is_empty() {
            continue;
        }
        let is_line = w.text.starts_with('\n');
        if !out.is_empty() && !w.join && !is_line && !out.ends_with('\n') {
            out.push(' ');
        }
        out.push_str(&w.text);
    }
    out.trim().to_string()
}

fn join_confirmed_pending(confirmed: &str, pending: &str) -> String {
    let c = confirmed.trim();
    let p = pending.trim();
    if c.is_empty() {
        p.to_string()
    } else if p.is_empty() {
        c.to_string()
    } else {
        format!("{c} {p}")
    }
}

fn load_models(dir: &Path, state: &AsrState) -> Result<Arc<tinyasr::Models>, String> {
    if let Ok(guard) = state.models.lock() {
        if let Some(m) = guard.as_ref() {
            return Ok(Arc::clone(m));
        }
    }

    let asr_bytes = fs::read(dir.join(RECOGNIZER.name))
        .map_err(|e| format!("Failed to read recognizer model: {e}"))?;
    let vad_bytes =
        fs::read(dir.join(VAD.name)).map_err(|e| format!("Failed to read VAD model: {e}"))?;

    let mut models = tinyasr::Models::load(tinyasr::Files {
        asr: &asr_bytes,
        vad: &vad_bytes,
    })
    .map_err(|e| format!("Failed to load tinyasr models: {e}"))?;

    let threads = thread::available_parallelism()
        .map(|n| n.get().clamp(1, 4))
        .unwrap_or(2);
    models.set_threads(threads);

    let arc = Arc::new(models);
    if let Ok(mut guard) = state.models.lock() {
        *guard = Some(Arc::clone(&arc));
    }
    Ok(arc)
}

#[tauri::command]
pub fn asr_model_status(
    app: AppHandle,
    state: tauri::State<'_, AsrState>,
) -> Result<AsrModelStatus, String> {
    Ok(compute_status(&app, &state))
}

struct DownloadingResetGuard<'a>(&'a AtomicBool);

impl Drop for DownloadingResetGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn asr_download_model(
    app: AppHandle,
    state: tauri::State<'_, AsrState>,
) -> Result<AsrModelStatus, String> {
    if state.downloading.swap(true, Ordering::SeqCst) {
        return Err("Download already in progress".to_string());
    }
    let _downloading_guard = DownloadingResetGuard(&state.downloading);
    state.download_cancel.store(false, Ordering::SeqCst);

    let dir = model_dir(&app);
    let cancel = Arc::clone(&state.download_cancel);
    let app_handle = app.clone();

    let res = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        fs::create_dir_all(&dir).map_err(|e| format!("Cannot create model directory: {e}"))?;

        let total_all: u64 = MODEL_FILES.iter().map(|s| s.gz_bytes).sum();
        let mut completed_before: u64 = 0;

        for spec in MODEL_FILES {
            if is_file_ready(&dir, spec) {
                completed_before += spec.gz_bytes;
                continue;
            }
            if cancel.load(Ordering::Relaxed) {
                return Err("cancelled".to_string());
            }

            let url = format!("{SOURCE}/raw/{COMMIT}/models/{}.gz", spec.name);
            let part_gz = dir.join(format!("{}.gz.part", spec.name));
            let part_raw = dir.join(format!("{}.part", spec.name));
            let final_raw = dir.join(spec.name);

            let _ = fs::remove_file(&part_gz);
            let _ = fs::remove_file(&part_raw);

            let client = reqwest::blocking::Client::builder()
                .connect_timeout(Duration::from_secs(20))
                .timeout(Duration::from_secs(300))
                .build()
                .map_err(|e| format!("HTTP client error: {e}"))?;

            let mut resp = client
                .get(&url)
                .header("Accept-Encoding", "identity")
                .send()
                .map_err(|e| format!("Network error: {e}"))?;

            if !resp.status().is_success() {
                return Err(format!("HTTP {}", resp.status().as_u16()));
            }

            let mut out = File::create(&part_gz).map_err(|e| format!("Disk error: {e}"))?;
            let mut hasher = Sha256::new();
            let mut buf = [0u8; 64 * 1024];
            let mut done_file: u64 = 0;
            let mut last_emit = Instant::now();

            loop {
                if cancel.load(Ordering::Relaxed) {
                    let _ = fs::remove_file(&part_gz);
                    return Err("cancelled".to_string());
                }
                let n = resp
                    .read(&mut buf)
                    .map_err(|e| format!("Download interrupted: {e}"))?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n])
                    .map_err(|e| format!("Disk write error: {e}"))?;
                hasher.update(&buf[..n]);
                done_file += n as u64;

                if last_emit.elapsed() >= Duration::from_millis(80) {
                    let _ = app_handle.emit(
                        "asr://download-progress",
                        DownloadProgressPayload {
                            file: spec.name.to_string(),
                            done: completed_before + done_file,
                            total: total_all,
                            phase: "downloading".to_string(),
                        },
                    );
                    last_emit = Instant::now();
                }
            }
            out.sync_all().ok();
            drop(out);

            if done_file != spec.gz_bytes {
                let _ = fs::remove_file(&part_gz);
                return Err(format!(
                    "Incomplete download for {}: {} of {} bytes",
                    spec.name, done_file, spec.gz_bytes
                ));
            }

            let digest: String = hasher
                .finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            if !digest.eq_ignore_ascii_case(spec.sha256) {
                let _ = fs::remove_file(&part_gz);
                return Err(format!("Checksum mismatch for {}", spec.name));
            }

            let _ = app_handle.emit(
                "asr://download-progress",
                DownloadProgressPayload {
                    file: spec.name.to_string(),
                    done: completed_before + done_file,
                    total: total_all,
                    phase: "unpacking".to_string(),
                },
            );

            {
                let mut cancel_hit = false;
                let mut mismatch: Option<(u64, u64)> = None;
                {
                    let gz_file = File::open(&part_gz).map_err(|e| format!("Open error: {e}"))?;
                    let mut decoder = GzDecoder::new(BufReader::with_capacity(64 * 1024, gz_file));
                    let mut raw_out =
                        File::create(&part_raw).map_err(|e| format!("Unpack error: {e}"))?;
                    let mut ubuf = [0u8; 256 * 1024];
                    let mut unpacked: u64 = 0;
                    loop {
                        if cancel.load(Ordering::Relaxed) {
                            cancel_hit = true;
                            break;
                        }
                        let n = decoder
                            .read(&mut ubuf)
                            .map_err(|e| format!("Corrupt gzip for {}: {e}", spec.name))?;
                        if n == 0 {
                            break;
                        }
                        raw_out
                            .write_all(&ubuf[..n])
                            .map_err(|e| format!("Disk write error: {e}"))?;
                        unpacked += n as u64;
                    }
                    if !cancel_hit {
                        raw_out.sync_all().ok();
                        if unpacked != spec.raw_bytes {
                            mismatch = Some((unpacked, spec.raw_bytes));
                        }
                    }
                }
                if cancel_hit {
                    let _ = fs::remove_file(&part_gz);
                    let _ = fs::remove_file(&part_raw);
                    return Err("cancelled".to_string());
                }
                if let Some((unpacked, expected)) = mismatch {
                    let _ = fs::remove_file(&part_gz);
                    let _ = fs::remove_file(&part_raw);
                    return Err(format!(
                        "Unpacked size mismatch for {}: {} vs {}",
                        spec.name, unpacked, expected
                    ));
                }
            }

            crate::rename_with_retry(&part_raw, &final_raw)
                .map_err(|e| format!("Cannot finalize {}: {e}", spec.name))?;
            let _ = fs::remove_file(&part_gz);
            completed_before += spec.gz_bytes;
        }

        let _ = app_handle.emit(
            "asr://download-progress",
            DownloadProgressPayload {
                file: String::new(),
                done: total_all,
                total: total_all,
                phase: "ready".to_string(),
            },
        );
        Ok(())
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;

    drop(_downloading_guard);
    res?;
    Ok(compute_status(&app, &state))
}

#[tauri::command]
pub fn asr_cancel_download(state: tauri::State<'_, AsrState>) {
    state.download_cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn asr_delete_model(
    app: AppHandle,
    state: tauri::State<'_, AsrState>,
) -> Result<AsrModelStatus, String> {
    if state.downloading.load(Ordering::SeqCst) {
        return Err("Cannot delete model while download is in progress".to_string());
    }
    stop_active_session(&state, true, None);
    if let Ok(mut guard) = state.models.lock() {
        *guard = None;
    }
    let dir = model_dir(&app);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Failed to remove models: {e}"))?;
    }
    Ok(compute_status(&app, &state))
}

fn stop_active_session(state: &AsrState, cancel: bool, only_session_id: Option<&str>) {
    let prev = state.session.lock().ok().and_then(|mut g| {
        if let Some(target_sid) = only_session_id {
            if g.as_ref().is_some_and(|s| s.session_id != target_sid) {
                return None;
            }
        }
        g.take()
    });
    if let Some(mut s) = prev {
        if cancel {
            s.cancel_flag.store(true, Ordering::SeqCst);
        }
        s.stop_flag.store(true, Ordering::SeqCst);
        if let Some(handle) = s.handle.take() {
            let _ = handle.join();
        }
    }
}

/// Conservative automatic gain stage for low-gain desktop USB mics so conversational speech hits
/// Silero VAD reliably without amplifying low-level room noise into false triggers.
struct DesktopAgc {
    gain: f32,
}

impl DesktopAgc {
    fn new() -> Self {
        Self { gain: 1.5 }
    }

    fn process(&mut self, samples: &mut [f32]) -> (f32, f32) {
        if samples.is_empty() {
            return (0.0, 0.0);
        }
        let mut sq = 0.0f32;
        let mut peak = 0.0f32;
        for &s in samples.iter() {
            let a = s.abs();
            if a > peak {
                peak = a;
            }
            sq += s * s;
        }
        let raw_rms = (sq / samples.len() as f32).sqrt();

        // Keep genuine near-silence quiet so Silero VAD doesn't hallucinate on noise floor.
        let target_gain = if raw_rms < 0.0014 {
            1.25f32.min(self.gain)
        } else {
            let desired = (0.10 / raw_rms).clamp(1.0, 12.0);
            let peak_cap = 0.90 / peak.max(1e-5);
            desired.min(peak_cap).max(1.0)
        };

        let alpha = if target_gain < self.gain { 0.48 } else { 0.14 };
        self.gain += (target_gain - self.gain) * alpha;

        let mut agc_sq = 0.0f32;
        for s in samples.iter_mut() {
            let v = (*s * self.gain).clamp(-0.98, 0.98);
            *s = v;
            agc_sq += v * v;
        }
        let agc_rms = (agc_sq / samples.len() as f32).sqrt();
        (raw_rms, agc_rms)
    }
}

#[cfg(target_os = "linux")]
fn list_pipewire_sources() -> (Vec<AsrInputDevice>, String) {
    let default_name = Command::new("pactl")
        .args(["get-default-source"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    let out = match Command::new("pactl").args(["list", "sources"]).output() {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).to_string(),
        _ => return (Vec::new(), default_name),
    };

    let mut devices = Vec::new();
    let mut name = String::new();
    let mut desc = String::new();
    let mut muted = false;
    let mut is_monitor = false;
    let mut in_block = false;

    let flush = |devices: &mut Vec<AsrInputDevice>,
                 name: &mut String,
                 desc: &mut String,
                 muted: &mut bool,
                 is_monitor: &mut bool,
                 default_name: &str| {
        if !name.is_empty() && !*is_monitor && !name.ends_with(".monitor") {
            let label = if desc.is_empty() {
                name.clone()
            } else {
                desc.clone()
            };
            devices.push(AsrInputDevice {
                is_default: !default_name.is_empty() && name == default_name,
                id: std::mem::take(name),
                label,
                muted: *muted,
            });
        } else {
            name.clear();
        }
        desc.clear();
        *muted = false;
        *is_monitor = false;
    };

    for raw_line in out.lines() {
        let line = raw_line.trim();
        if line.starts_with("Source #") {
            if in_block {
                flush(
                    &mut devices,
                    &mut name,
                    &mut desc,
                    &mut muted,
                    &mut is_monitor,
                    &default_name,
                );
            }
            in_block = true;
            continue;
        }
        if !in_block {
            continue;
        }
        if let Some(v) = line.strip_prefix("Name:") {
            name = v.trim().to_string();
        } else if let Some(v) = line.strip_prefix("Description:") {
            desc = v.trim().to_string();
        } else if let Some(v) = line.strip_prefix("Mute:") {
            muted = v.trim().eq_ignore_ascii_case("yes");
        } else if let Some(v) = line.strip_prefix("Monitor of Sink:") {
            let mv = v.trim();
            if !mv.is_empty() && mv != "n/a" {
                is_monitor = true;
            }
        }
    }
    if in_block {
        flush(
            &mut devices,
            &mut name,
            &mut desc,
            &mut muted,
            &mut is_monitor,
            &default_name,
        );
    }

    (devices, default_name)
}

#[cfg(target_os = "linux")]
fn pick_pipewire_source(requested: Option<&str>) -> Option<String> {
    let (sources, default_name) = list_pipewire_sources();
    if sources.is_empty() {
        return None;
    }
    if let Some(req) = requested.map(str::trim).filter(|s| !s.is_empty() && *s != "auto") {
        if let Some(found) = sources.iter().find(|s| s.id == req) {
            return Some(found.id.clone());
        }
    }
    // Prefer system default when it is not muted.
    if !default_name.is_empty() {
        if let Some(def) = sources.iter().find(|s| s.id == default_name && !s.muted) {
            return Some(def.id.clone());
        }
    }
    // Otherwise prefer an unmuted physical ALSA input microphone (bypasses muted virtual filters like EasyEffects).
    if let Some(hw) = sources
        .iter()
        .find(|s| !s.muted && s.id.starts_with("alsa_input."))
    {
        return Some(hw.id.clone());
    }
    if let Some(any_unmuted) = sources.iter().find(|s| !s.muted) {
        return Some(any_unmuted.id.clone());
    }
    Some(sources[0].id.clone())
}

#[cfg(target_os = "linux")]
struct PipeWireStreamGuard {
    stop_reader: Arc<AtomicBool>,
    child: Child,
    reader: Option<thread::JoinHandle<()>>,
}

#[cfg(target_os = "linux")]
impl Drop for PipeWireStreamGuard {
    fn drop(&mut self) {
        self.stop_reader.store(true, Ordering::SeqCst);
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(h) = self.reader.take() {
            let _ = h.join();
        }
    }
}

#[allow(dead_code)]
enum CaptureGuard {
    #[cfg(target_os = "linux")]
    PipeWire(PipeWireStreamGuard),
    Cpal(cpal::Stream),
}

#[cfg(target_os = "linux")]
fn try_open_pipewire_stream(
    requested_device: Option<&str>,
) -> Option<(CaptureGuard, u32, mpsc::Receiver<Vec<f32>>)> {
    let target = pick_pipewire_source(requested_device)?;
    let out_ports_raw = Command::new("pw-link").arg("-o").output().ok()?;
    if !out_ports_raw.status.success() {
        return None;
    }
    let src_prefix = format!("{target}:");
    let src_ports: Vec<String> = String::from_utf8_lossy(&out_ports_raw.stdout)
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with(&src_prefix))
        .map(ToString::to_string)
        .collect();
    if src_ports.is_empty() {
        return None;
    }

    let node_id = PW_NODE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let node_name = format!("devx-asr-{}-{node_id}", std::process::id());

    let mut child = Command::new("pw-record")
        .arg("-P")
        .arg("node.autoconnect=false")
        .arg("-P")
        .arg(format!("node.name={node_name}"))
        .arg("-P")
        .arg("application.name=DevXDesktop")
        .arg("-P")
        .arg("media.role=Communication")
        .arg("--raw")
        .arg("--rate=16000")
        .arg("--channels=1")
        .arg("--format=f32")
        .arg("-")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    // Wait briefly for PipeWire input port of our isolated node to register, then explicitly link it.
    let dst_prefix = format!("{node_name}:");
    let mut dst_port: Option<String> = None;
    for _ in 0..30 {
        if let Ok(Some(_)) = child.try_wait() {
            return None;
        }
        if let Ok(in_out) = Command::new("pw-link").arg("-i").output() {
            if in_out.status.success() {
                if let Some(found) = String::from_utf8_lossy(&in_out.stdout)
                    .lines()
                    .map(str::trim)
                    .find(|l| l.starts_with(&dst_prefix))
                {
                    dst_port = Some(found.to_string());
                    break;
                }
            }
        }
        thread::sleep(Duration::from_millis(20));
    }

    let Some(dst_port) = dst_port else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };

    let mut linked_any = false;
    for sp in &src_ports {
        if Command::new("pw-link")
            .args([sp.as_str(), dst_port.as_str()])
            .status()
            .is_ok_and(|s| s.success())
        {
            linked_any = true;
        }
    }
    if !linked_any {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }

    let mut stdout = match child.stdout.take() {
        Some(s) => s,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
    };

    let (tx, rx) = mpsc::channel::<Vec<f32>>();
    let stop_reader = Arc::new(AtomicBool::new(false));
    let stop_flag = Arc::clone(&stop_reader);

    let reader = thread::Builder::new()
        .name("devx-pw-reader".to_string())
        .spawn(move || {
            // 640 f32 samples = 40 ms @ 16 kHz (one tinyasr frame)
            const FRAME_BYTES: usize = 640 * 4;
            let mut buf = [0u8; FRAME_BYTES];
            let mut leftover = Vec::<u8>::with_capacity(4);
            while !stop_flag.load(Ordering::Relaxed) {
                match stdout.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let mut combined;
                        let bytes: &[u8] = if leftover.is_empty() {
                            &buf[..n]
                        } else {
                            combined = Vec::with_capacity(leftover.len() + n);
                            combined.extend_from_slice(&leftover);
                            combined.extend_from_slice(&buf[..n]);
                            leftover.clear();
                            &combined
                        };
                        let aligned = (bytes.len() / 4) * 4;
                        if aligned < bytes.len() {
                            leftover.extend_from_slice(&bytes[aligned..]);
                        }
                        if aligned > 0 {
                            let mut samples = Vec::with_capacity(aligned / 4);
                            for ch in bytes[..aligned].chunks_exact(4) {
                                samples.push(
                                    f32::from_le_bytes([ch[0], ch[1], ch[2], ch[3]])
                                        .clamp(-1.0, 1.0),
                                );
                            }
                            if tx.send(samples).is_err() {
                                break;
                            }
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
        })
        .ok()?;

    Some((
        CaptureGuard::PipeWire(PipeWireStreamGuard {
            stop_reader,
            child,
            reader: Some(reader),
        }),
        tinyasr::SAMPLE_RATE,
        rx,
    ))
}

#[cfg(target_os = "linux")]
fn pipewire_capture_available() -> bool {
    let ok = |bin: &str| {
        Command::new(bin)
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    };
    ok("pw-record") && ok("pw-link")
}

#[tauri::command]
pub async fn asr_list_input_devices() -> Vec<AsrInputDevice> {
    tauri::async_runtime::spawn_blocking(list_input_devices_blocking)
        .await
        .unwrap_or_default()
}

fn list_input_devices_blocking() -> Vec<AsrInputDevice> {
    #[cfg(target_os = "linux")]
    if pipewire_capture_available() {
        let (devs, _) = list_pipewire_sources();
        if !devs.is_empty() {
            return devs;
        }
    }
    let host = cpal::default_host();
    let default_name = host
        .default_input_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default();
    let mut out = Vec::new();
    if let Ok(devs) = host.input_devices() {
        for d in devs {
            if let Ok(name) = d.name() {
                out.push(AsrInputDevice {
                    is_default: !default_name.is_empty() && name == default_name,
                    id: name.clone(),
                    label: name,
                    muted: false,
                });
            }
        }
    }
    out
}

struct StreamResampler {
    in_rate: u32,
    out_rate: u32,
    pos: f64,
    prev: f32,
    has_prev: bool,
}

impl StreamResampler {
    fn new(in_rate: u32, out_rate: u32) -> Self {
        Self {
            in_rate,
            out_rate,
            pos: 0.0,
            prev: 0.0,
            has_prev: false,
        }
    }

    fn feed(&mut self, mono: &[f32], out: &mut Vec<f32>) {
        if mono.is_empty() {
            return;
        }
        if self.in_rate == self.out_rate {
            out.extend_from_slice(mono);
            return;
        }
        let step = self.in_rate as f64 / self.out_rate as f64;
        if !self.has_prev {
            self.prev = mono[0];
            self.has_prev = true;
        }
        let len = mono.len() as f64;
        while self.pos < len {
            let i0 = self.pos.floor() as isize;
            let frac = (self.pos - i0 as f64) as f32;
            let s0 = if i0 < 0 {
                self.prev
            } else {
                mono[i0 as usize]
            };
            let s1 = if i0 + 1 < mono.len() as isize {
                mono[(i0 + 1) as usize]
            } else {
                *mono.last().unwrap()
            };
            out.push(s0 + (s1 - s0) * frac);
            self.pos += step;
        }
        self.pos -= len;
        self.prev = *mono.last().unwrap();
    }
}

fn downmix_to_mono<T: cpal::Sample>(
    data: &[T],
    channels: usize,
    to_f32: impl Fn(T) -> f32,
    out: &mut Vec<f32>,
) {
    out.clear();
    if channels <= 1 {
        out.extend(data.iter().copied().map(to_f32));
        return;
    }
    let inv = 1.0 / channels as f32;
    for frame in data.chunks_exact(channels) {
        let mut sum = 0.0f32;
        for &s in frame {
            sum += to_f32(s);
        }
        out.push(sum * inv);
    }
}

#[tauri::command]
pub async fn asr_start_listening(
    app: AppHandle,
    langs: Vec<String>,
    start_lang: Option<String>,
    session_id: String,
    device_id: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let state = app.state::<AsrState>();
        stop_active_session(&state, true, None);

        let dir = model_dir(&app);
        if !MODEL_FILES.iter().all(|s| is_file_ready(&dir, s)) {
            return Err("Local speech model is not downloaded".to_string());
        }

        let models = load_models(&dir, &state)?;
        let stop_flag = Arc::new(AtomicBool::new(false));
        let cancel_flag = Arc::new(AtomicBool::new(false));
        let stop_worker = Arc::clone(&stop_flag);
        let cancel_worker = Arc::clone(&cancel_flag);
        let app_worker = app.clone();
        let sid_worker = session_id.clone();
        let requested_dev = device_id;

        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), String>>(1);

        let handle = thread::Builder::new()
        .name("devx-local-asr".to_string())
        .spawn(move || {
            let open_cpal_stream = || -> Result<(CaptureGuard, u32, mpsc::Receiver<Vec<f32>>), String> {
                let host = cpal::default_host();
                let req = requested_dev
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != "auto");

                let device = if let Some(target_name) = req {
                    host.input_devices()
                        .ok()
                        .and_then(|mut ds| {
                            ds.find(|d| d.name().ok().as_deref() == Some(target_name))
                        })
                        .or_else(|| {
                            eprintln!(
                                "[asr] Requested input device '{target_name}' not found in cpal backend; falling back to default input device"
                            );
                            host.default_input_device()
                        })
                } else {
                    host.default_input_device()
                }
                .ok_or_else(|| "No microphone device found".to_string())?;

                let config = device
                    .default_input_config()
                    .map_err(|e| format!("Microphone config error: {e}"))?;

                let sample_rate = config.sample_rate().0;
                let channels = config.channels() as usize;
                let sample_format = config.sample_format();
                let stream_config: cpal::StreamConfig = config.into();

                let (tx, rx) = mpsc::channel::<Vec<f32>>();
                let err_app = app_worker.clone();
                let err_sid = sid_worker.clone();
                let err_fn = move |err: cpal::StreamError| {
                    let _ = err_app.emit(
                        "asr://error",
                        AsrErrorPayload {
                            session_id: err_sid.clone(),
                            message: format!("Microphone error: {err}"),
                        },
                    );
                };

                let tx_cb = tx;
                let stream = match sample_format {
                    cpal::SampleFormat::F32 => device
                        .build_input_stream(
                            &stream_config,
                            move |data: &[f32], _| {
                                let mut mono = Vec::with_capacity(data.len() / channels.max(1));
                                downmix_to_mono(data, channels, |v| v.clamp(-1.0, 1.0), &mut mono);
                                let _ = tx_cb.send(mono);
                            },
                            err_fn,
                            None,
                        )
                        .map_err(|e| format!("Cannot open microphone: {e}"))?,
                    cpal::SampleFormat::I16 => device
                        .build_input_stream(
                            &stream_config,
                            move |data: &[i16], _| {
                                let mut mono = Vec::with_capacity(data.len() / channels.max(1));
                                downmix_to_mono(
                                    data,
                                    channels,
                                    |v| (v as f32 / 32768.0).clamp(-1.0, 1.0),
                                    &mut mono,
                                );
                                let _ = tx_cb.send(mono);
                            },
                            err_fn,
                            None,
                        )
                        .map_err(|e| format!("Cannot open microphone: {e}"))?,
                    cpal::SampleFormat::I32 => device
                        .build_input_stream(
                            &stream_config,
                            move |data: &[i32], _| {
                                let mut mono = Vec::with_capacity(data.len() / channels.max(1));
                                downmix_to_mono(
                                    data,
                                    channels,
                                    |v| (v as f32 / 2147483648.0).clamp(-1.0, 1.0),
                                    &mut mono,
                                );
                                let _ = tx_cb.send(mono);
                            },
                            err_fn,
                            None,
                        )
                        .map_err(|e| format!("Cannot open microphone: {e}"))?,
                    cpal::SampleFormat::U16 => device
                        .build_input_stream(
                            &stream_config,
                            move |data: &[u16], _| {
                                let mut mono = Vec::with_capacity(data.len() / channels.max(1));
                                downmix_to_mono(
                                    data,
                                    channels,
                                    |v| ((v as f32 - 32768.0) / 32768.0).clamp(-1.0, 1.0),
                                    &mut mono,
                                );
                                let _ = tx_cb.send(mono);
                            },
                            err_fn,
                            None,
                        )
                        .map_err(|e| format!("Cannot open microphone: {e}"))?,
                    other => {
                        return Err(format!("Unsupported microphone format: {other:?}"));
                    }
                };

                stream
                    .play()
                    .map_err(|e| format!("Cannot start microphone: {e}"))?;
                Ok((CaptureGuard::Cpal(stream), sample_rate, rx))
            };

            let open_stream = || -> Result<(CaptureGuard, u32, mpsc::Receiver<Vec<f32>>), String> {
                #[cfg(target_os = "linux")]
                if let Some(pw) = try_open_pipewire_stream(requested_dev.as_deref()) {
                    return Ok(pw);
                }
                open_cpal_stream()
            };

            let (stream, sample_rate, rx) = match open_stream() {
                Ok(v) => {
                    let _ = ready_tx.send(Ok(()));
                    v
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                    return;
                }
            };
            let _keep_stream_alive = stream;
            let lang_refs: Vec<&str> = langs.iter().map(|s| s.as_str()).collect();
            let mut opt = tinyasr::Options::default();
            if let Some(sl) = start_lang {
                opt.start_lang = sl;
            }
            let mut session = tinyasr::Session::new(&models, &lang_refs, opt);
            let chunk_samples = ((models.chunk_ms().max(160) as usize) * 16).max(2560);

            let mut confirmed = String::new();
            let mut pending = String::new();
            let mut detected_lang = String::new();

            let _ = app_worker.emit(
                "asr://update",
                AsrUpdatePayload {
                    session_id: sid_worker.clone(),
                    state: "listening".to_string(),
                    confirmed: String::new(),
                    pending: String::new(),
                    text: String::new(),
                    language: String::new(),
                    level: 0.0,
                },
            );

            let mut resampler = StreamResampler::new(sample_rate, tinyasr::SAMPLE_RATE);
            let mut agc = DesktopAgc::new();
            let mut pcm_16k: Vec<f32> = Vec::with_capacity(chunk_samples * 2);
            let mut last_level = 0.0f32;
            let mut last_level_emit: Option<Instant> = None;

            let apply_events = |events: Vec<tinyasr::Event>,
                                confirmed: &mut String,
                                pending: &mut String,
                                detected_lang: &mut String| {
                for ev in events {
                    match ev {
                        tinyasr::Event::Commit(words) => {
                            *confirmed = append_words(confirmed, &words);
                            pending.clear();
                        }
                        tinyasr::Event::Replace(words) => {
                            *confirmed = format_words(&words);
                            pending.clear();
                        }
                        tinyasr::Event::Partial { open, tail } => {
                            let mut combined = open;
                            combined.extend(tail);
                            *pending = format_words(&combined);
                        }
                        tinyasr::Event::Language(code) => {
                            if !code.is_empty() {
                                *detected_lang = code;
                            }
                        }
                        tinyasr::Event::Eou { .. } => {}
                    }
                }
            };

            loop {
                if cancel_worker.load(Ordering::Relaxed) {
                    let _ = app_worker.emit(
                        "asr://cancelled",
                        AsrCancelledPayload {
                            session_id: sid_worker.clone(),
                        },
                    );
                    return;
                }

                let drained: Vec<Vec<f32>> = match rx.recv_timeout(Duration::from_millis(45)) {
                    Ok(first) => {
                        let mut list = vec![first];
                        while let Ok(more) = rx.try_recv() {
                            list.push(more);
                        }
                        list
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if stop_worker.load(Ordering::Relaxed) {
                            break;
                        }
                        continue;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                };

                let prev_len = pcm_16k.len();
                let mut count = 0usize;
                for buf in drained {
                    count += buf.len();
                    resampler.feed(&buf, &mut pcm_16k);
                }

                if pcm_16k.len() > prev_len {
                    let (raw_rms, agc_rms) = agc.process(&mut pcm_16k[prev_len..]);
                    last_level = if raw_rms < 0.0011 {
                        0.0
                    } else {
                        (agc_rms * 4.8).clamp(0.0, 1.0)
                    };
                } else if count > 0 {
                    last_level *= 0.85;
                }

                let mut changed = false;
                while pcm_16k.len() >= chunk_samples {
                    let chunk: Vec<f32> = pcm_16k.drain(..chunk_samples).collect();
                    let events = session.push(&chunk);
                    if !events.is_empty() {
                        apply_events(events, &mut confirmed, &mut pending, &mut detected_lang);
                        changed = true;
                    }
                }

                let level_due = count > 0
                    && last_level_emit
                        .map(|t| t.elapsed() >= Duration::from_millis(100))
                        .unwrap_or(true);
                if changed || level_due {
                    let _ = app_worker.emit(
                        "asr://update",
                        AsrUpdatePayload {
                            session_id: sid_worker.clone(),
                            state: "listening".to_string(),
                            confirmed: confirmed.clone(),
                            pending: pending.clone(),
                            text: join_confirmed_pending(&confirmed, &pending),
                            language: detected_lang.clone(),
                            level: last_level,
                        },
                    );
                    last_level_emit = Some(Instant::now());
                }

                if stop_worker.load(Ordering::Relaxed) {
                    break;
                }
            }

            if cancel_worker.load(Ordering::Relaxed) {
                let _ = app_worker.emit(
                    "asr://cancelled",
                    AsrCancelledPayload {
                        session_id: sid_worker.clone(),
                    },
                );
                return;
            }

            let _ = app_worker.emit(
                "asr://update",
                AsrUpdatePayload {
                    session_id: sid_worker.clone(),
                    state: "finishing".to_string(),
                    confirmed: confirmed.clone(),
                    pending: pending.clone(),
                    text: join_confirmed_pending(&confirmed, &pending),
                    language: detected_lang.clone(),
                    level: 0.0,
                },
            );

            if !pcm_16k.is_empty() {
                let events = session.push(&pcm_16k);
                apply_events(events, &mut confirmed, &mut pending, &mut detected_lang);
            }
            let final_events = session.finish();
            apply_events(final_events, &mut confirmed, &mut pending, &mut detected_lang);

            let final_text = join_confirmed_pending(&confirmed, &pending);
            let _ = app_worker.emit(
                "asr://done",
                AsrDonePayload {
                    session_id: sid_worker,
                    text: final_text,
                    language: detected_lang,
                },
            );
        })
        .map_err(|e| format!("Cannot spawn ASR thread: {e}"))?;

        match ready_rx.recv() {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                let _ = handle.join();
                return Err(e);
            }
            Err(_) => {
                let _ = handle.join();
                return Err("ASR thread exited unexpectedly".to_string());
            }
        }

        if let Ok(mut guard) = state.session.lock() {
            *guard = Some(ActiveSession {
                session_id,
                stop_flag,
                cancel_flag,
                handle: Some(handle),
            });
        }

        Ok(())
    })
    .await
    .map_err(|e| format!("ASR start task failed: {e}"))?
}

#[tauri::command]
pub fn asr_stop_listening(state: tauri::State<'_, AsrState>, session_id: Option<String>) {
    if let Ok(guard) = state.session.lock() {
        if let Some(s) = guard.as_ref() {
            if session_id.as_deref().is_some_and(|sid| sid != s.session_id) {
                return;
            }
            s.stop_flag.store(true, Ordering::SeqCst);
        }
    }
}

#[tauri::command]
pub async fn asr_cancel_listening(
    state: tauri::State<'_, AsrState>,
    session_id: Option<String>,
) -> Result<(), String> {
    let prev = state.session.lock().ok().and_then(|mut g| {
        if let Some(target_sid) = session_id.as_deref() {
            if g.as_ref().is_some_and(|s| s.session_id != target_sid) {
                return None;
            }
        }
        g.take()
    });
    if let Some(mut s) = prev {
        s.cancel_flag.store(true, Ordering::SeqCst);
        s.stop_flag.store(true, Ordering::SeqCst);
        if let Some(handle) = s.handle.take() {
            let _ = tauri::async_runtime::spawn_blocking(move || {
                let _ = handle.join();
            })
            .await;
        }
    }
    Ok(())
}
