import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconDownload,
  IconMicrophone,
  IconPlayerStop,
  IconX,
} from '@tabler/icons-react';
import {
  asrCancelDownload,
  asrCancelListening,
  asrDownloadModel,
  asrModelStatus,
  asrStartListening,
  asrStopListening,
  type AsrCancelledEvent,
  type AsrDoneEvent,
  type AsrDownloadProgress,
  type AsrErrorEvent,
  type AsrUpdateEvent,
  createAsrSessionId,
  formatBytesMb,
  getLocalAsrEnabled,
  getLocalAsrLang,
  getVoiceWaveStyle,
  isTauriRuntime,
  tauriListen,
  type VoiceWaveStyle,
} from '../api/localAsr';
import { tr, useAppLang } from '../i18n';
import { VoiceWaveStage } from './VoiceWaveStage';

function joinBaseAndSpeech(base: string, speech: string): string {
  const b = base.trimEnd();
  const s = speech.trim();
  if (!b) return s;
  if (!s) return base;
  return `${b} ${s}`;
}

export interface VoiceDictationState {
  supported: boolean;
  enabled: boolean;
  waveStyle: VoiceWaveStyle;
  modelReady: boolean;
  listening: boolean;
  finishing: boolean;
  settling: boolean;
  level: number;
  baseText: string;
  confirmed: string;
  pending: string;
  detectedLang: string;
  elapsedSec: number;
  downloading: boolean;
  downloadProgress: AsrDownloadProgress | null;
  setupOpen: boolean;
  setSetupOpen: (open: boolean) => void;
  start: () => void;
  stop: () => void;
  stopAndSend: (onSendNow: () => void) => void;
  cancel: () => void;
  downloadModel: () => void;
  cancelDownload: () => void;
}

export function useVoiceDictation({
  value,
  onChange,
  onNotify,
}: {
  value: string;
  onChange: (next: string) => void;
  onNotify?: (msg: string) => void;
}): VoiceDictationState {
  const lang = useAppLang();
  const supported = isTauriRuntime();
  const [enabled, setEnabled] = useState<boolean>(() => getLocalAsrEnabled());
  const [waveStyle, setWaveStyle] = useState<VoiceWaveStyle>(() => getVoiceWaveStyle());
  const [modelReady, setModelReady] = useState<boolean>(false);
  const [listening, setListening] = useState<boolean>(false);
  const [finishing, setFinishing] = useState<boolean>(false);
  const [settling, setSettling] = useState<boolean>(false);
  const [level, setLevel] = useState<number>(0);
  const [confirmed, setConfirmed] = useState<string>('');
  const [pending, setPending] = useState<string>('');
  const [detectedLang, setDetectedLang] = useState<string>('');
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [downloadProgress, setDownloadProgress] = useState<AsrDownloadProgress | null>(null);
  const [setupOpen, setSetupOpen] = useState<boolean>(false);

  const sessionIdRef = useRef<string | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const autoSendCbRef = useRef<(() => void) | null>(null);
  const startAtRef = useRef<number>(0);
  const baseTextRef = useRef<string>('');
  const valueRef = useRef<string>(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const refreshStatus = useCallback(async () => {
    setEnabled(getLocalAsrEnabled());
    setWaveStyle(getVoiceWaveStyle());
    if (!supported) return;
    try {
      const st = await asrModelStatus();
      setModelReady(st.ready);
      setDownloading(st.downloading);
    } catch {}
  }, [supported]);

  useEffect(() => {
    void refreshStatus();
    const onPref = () => void refreshStatus();
    window.addEventListener('devx:local-asr-pref-changed', onPref);
    return () => window.removeEventListener('devx:local-asr-pref-changed', onPref);
  }, [refreshStatus]);

  useEffect(() => {
    if (!supported) return;
    let active = true;
    const unlisteners: Array<() => void> = [];

    void (async () => {
      const u1 = await tauriListen<AsrUpdateEvent>('asr://update', (ev) => {
        if (!active || !sessionIdRef.current || ev.sessionId !== sessionIdRef.current) return;
        if (settleTimerRef.current !== null) {
          window.clearTimeout(settleTimerRef.current);
          settleTimerRef.current = null;
        }
        setSettling(false);
        setLevel(ev.level || 0);
        setConfirmed(ev.confirmed || '');
        setPending(ev.pending || '');
        if (ev.language) setDetectedLang(ev.language);
        if (ev.state === 'finishing') {
          setFinishing(true);
        } else {
          setListening(true);
          setFinishing(false);
        }
        if (ev.text) {
          onChangeRef.current(joinBaseAndSpeech(baseTextRef.current, ev.text));
        }
      });
      const u2 = await tauriListen<AsrDoneEvent>('asr://done', (ev) => {
        if (!active || !sessionIdRef.current || ev.sessionId !== sessionIdRef.current) return;
        sessionIdRef.current = null;
        const sendCb = autoSendCbRef.current;
        autoSendCbRef.current = null;
        let finalText = valueRef.current;
        if (ev.text) {
          finalText = joinBaseAndSpeech(baseTextRef.current, ev.text);
          onChangeRef.current(finalText);
          setConfirmed(ev.text);
          setPending('');
        }
        setListening(false);
        setFinishing(false);
        setLevel(0);
        if (settleTimerRef.current !== null) {
          window.clearTimeout(settleTimerRef.current);
          settleTimerRef.current = null;
        }
        if (sendCb) {
          // On Send Now, dismiss the stage cleanly right away so the composer doesn't linger empty for 380ms.
          setSettling(false);
          setConfirmed('');
          setPending('');
          window.requestAnimationFrame(() => sendCb());
        } else {
          setSettling(true);
          settleTimerRef.current = window.setTimeout(() => {
            settleTimerRef.current = null;
            if (!active) return;
            setSettling(false);
            setConfirmed('');
            setPending('');
          }, 220);
        }
      });
      const u3 = await tauriListen<AsrCancelledEvent>('asr://cancelled', (ev) => {
        if (!active || !sessionIdRef.current || ev?.sessionId !== sessionIdRef.current) return;
        sessionIdRef.current = null;
        if (settleTimerRef.current !== null) {
          window.clearTimeout(settleTimerRef.current);
          settleTimerRef.current = null;
        }
        setListening(false);
        setFinishing(false);
        setSettling(false);
        setLevel(0);
        setConfirmed('');
        setPending('');
      });
      const u4 = await tauriListen<AsrErrorEvent>('asr://error', (ev) => {
        if (!active || !sessionIdRef.current || ev.sessionId !== sessionIdRef.current) return;
        sessionIdRef.current = null;
        if (settleTimerRef.current !== null) {
          window.clearTimeout(settleTimerRef.current);
          settleTimerRef.current = null;
        }
        setListening(false);
        setFinishing(false);
        setSettling(false);
        setLevel(0);
        onNotifyRef.current?.(ev.message || tr(lang, 'Ошибка голосового ввода'));
      });
      const u5 = await tauriListen<AsrDownloadProgress>('asr://download-progress', (ev) => {
        if (!active) return;
        setDownloadProgress(ev);
        if (ev.phase === 'ready') {
          setDownloading(false);
          setModelReady(true);
          setSetupOpen(false);
        }
      });

      if (!active) {
        u1();
        u2();
        u3();
        u4();
        u5();
      } else {
        unlisteners.push(u1, u2, u3, u4, u5);
      }
    })();

    return () => {
      active = false;
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      unlisteners.forEach((fn) => fn());
    };
  }, [supported, lang]);

  useEffect(() => {
    if (!listening || finishing) return;
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startAtRef.current) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [listening, finishing]);

  useEffect(() => {
    if (!listening) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        const sid = sessionIdRef.current ?? undefined;
        sessionIdRef.current = null;
        void asrCancelListening(sid);
        onChangeRef.current(baseTextRef.current);
        setListening(false);
        setFinishing(false);
        setSettling(false);
        setLevel(0);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening]);

  const start = useCallback(() => {
    if (!supported || listening || finishing) return;
    if (!modelReady) {
      setSetupOpen((v) => !v);
      return;
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    const sid = createAsrSessionId();
    sessionIdRef.current = sid;
    setSetupOpen(false);
    setSettling(false);
    baseTextRef.current = valueRef.current;
    startAtRef.current = Date.now();
    setElapsedSec(0);
    setConfirmed('');
    setPending('');
    setDetectedLang('');
    setLevel(0);
    setListening(true);
    void asrStartListening(getLocalAsrLang(), lang, sid).catch((err: any) => {
      if (sessionIdRef.current === sid) sessionIdRef.current = null;
      setListening(false);
      onNotifyRef.current?.(err?.message ?? tr(lang, 'Не удалось запустить микрофон'));
    });
  }, [supported, listening, finishing, modelReady, lang]);

  const stop = useCallback(() => {
    if (!listening || finishing) return;
    autoSendCbRef.current = null;
    setFinishing(true);
    void asrStopListening(sessionIdRef.current ?? undefined);
  }, [listening, finishing]);

  const stopAndSend = useCallback((onSendNow: () => void) => {
    if (!listening || finishing) return;
    autoSendCbRef.current = onSendNow;
    setFinishing(true);
    void asrStopListening(sessionIdRef.current ?? undefined);
  }, [listening, finishing]);

  const cancel = useCallback(() => {
    if (!listening && !finishing && !settling) return;
    autoSendCbRef.current = null;
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    const sid = sessionIdRef.current ?? undefined;
    sessionIdRef.current = null;
    void asrCancelListening(sid);
    onChangeRef.current(baseTextRef.current);
    setListening(false);
    setFinishing(false);
    setSettling(false);
    setLevel(0);
    setConfirmed('');
    setPending('');
  }, [listening, finishing, settling]);

  const downloadModel = useCallback(() => {
    if (!supported || downloading) return;
    setDownloading(true);
    setDownloadProgress({ file: 'en-ru-uk.tzf', done: 0, total: 35_337_796, phase: 'downloading' });
    void asrDownloadModel()
      .then((st) => {
        setModelReady(st.ready);
        setDownloading(false);
        setSetupOpen(false);
        window.dispatchEvent(new CustomEvent('devx:local-asr-pref-changed'));
      })
      .catch((err: any) => {
        setDownloading(false);
        setDownloadProgress(null);
        const msg = String(err?.message ?? err ?? '');
        if (!msg.includes('cancelled')) {
          onNotifyRef.current?.(msg || tr(lang, 'Не удалось скачать модель речи'));
        }
      });
  }, [supported, downloading, lang]);

  const cancelDownload = useCallback(() => {
    void asrCancelDownload();
    setDownloading(false);
    setDownloadProgress(null);
  }, []);

  return {
    supported,
    enabled,
    waveStyle,
    modelReady,
    listening,
    finishing,
    settling,
    level,
    baseText: baseTextRef.current,
    confirmed,
    pending,
    detectedLang,
    elapsedSec,
    downloading,
    downloadProgress,
    setupOpen,
    setSetupOpen,
    start,
    stop,
    stopAndSend,
    cancel,
    downloadModel,
    cancelDownload,
  };
}

export function VoiceComposerOverlay({ voice }: { voice: VoiceDictationState }) {
  const lang = useAppLang();
  const stageActive = voice.listening || voice.finishing || voice.settling;
  const [mounted, setMounted] = useState(stageActive);
  const [openVisual, setOpenVisual] = useState(stageActive);

  useEffect(() => {
    if (stageActive) {
      setMounted(true);
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setOpenVisual(true));
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }
    setOpenVisual(false);
    const timer = window.setTimeout(() => setMounted(false), 380);
    return () => window.clearTimeout(timer);
  }, [stageActive]);

  if (voice.setupOpen && !stageActive && !mounted) {
    const pct =
      voice.downloadProgress && voice.downloadProgress.total > 0
        ? Math.min(100, Math.round((voice.downloadProgress.done / voice.downloadProgress.total) * 100))
        : 0;
    return (
      <div className="devx-voice-setup-card">
        <div className="devx-voice-setup-head">
          <div className="devx-voice-setup-title">
            <IconMicrophone size={15} stroke={2} />
            <span>{tr(lang, 'Распознавание речи на устройстве')}</span>
          </div>
          <button
            type="button"
            className="devx-voice-mini-btn"
            onClick={() => voice.setSetupOpen(false)}
            title={tr(lang, 'Закрыть')}
          >
            <IconX size={14} />
          </button>
        </div>
        <div className="devx-voice-setup-desc">
          {tr(
            lang,
            'Модель tinyasr (ru, uk, en · ~35 МБ) работает полностью локально без сети и ключей.',
          )}
        </div>
        {voice.downloading ? (
          <div className="devx-voice-dl-wrap">
            <div className="devx-voice-dl-bar">
              <div className="devx-voice-dl-fill" style={{ width: `${pct}%` }} />
            </div>
            <div className="devx-voice-dl-meta">
              <span>
                {voice.downloadProgress?.phase === 'unpacking'
                  ? tr(lang, 'Распаковка модели…')
                  : `${pct}% · ${formatBytesMb(voice.downloadProgress?.done ?? 0)} / ${formatBytesMb(voice.downloadProgress?.total ?? 35_337_796)}`}
              </span>
              <button
                type="button"
                className="devx-voice-link-btn"
                onClick={voice.cancelDownload}
              >
                {tr(lang, 'Отмена')}
              </button>
            </div>
          </div>
        ) : (
          <div className="devx-voice-setup-actions">
            <button
              type="button"
              className="devx-voice-dl-btn"
              onClick={voice.downloadModel}
            >
              <IconDownload size={14} stroke={2} />
              <span>{tr(lang, 'Скачать модель (35.3 МБ)')}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  if (!mounted) return null;

  const phase = !stageActive
    ? 'settling'
    : voice.finishing
      ? 'finishing'
      : voice.settling
        ? 'settling'
        : 'listening';
  const liveText = [voice.confirmed, voice.pending].filter(Boolean).join(' ');

  return (
    <div className="devx-voice-stage-wrap" data-open={openVisual ? 'true' : 'false'}>
      <VoiceWaveStage
        variant={voice.waveStyle}
        phase={phase}
        level={voice.level}
        baseText={voice.baseText}
        liveText={liveText}
        detectedLang={voice.detectedLang}
        elapsedSec={voice.elapsedSec}
        onCancel={voice.cancel}
        clipMode="composer"
      />
    </div>
  );
}

export function VoiceMicButton({
  voice,
  disabled,
}: {
  voice: VoiceDictationState;
  disabled?: boolean;
}) {
  const lang = useAppLang();
  if (!voice.supported || !voice.enabled) return null;

  const active = voice.listening || voice.finishing;

  return (
    <button
      type="button"
      className={`devx-circle-icon devx-mic-btn${active ? ' listening' : ''}${voice.setupOpen ? ' active' : ''}`}
      disabled={disabled || voice.finishing}
      style={
        active
          ? ({ '--mic-level': String(voice.level) } as React.CSSProperties)
          : undefined
      }
      onClick={() => {
        if (active) voice.stop();
        else voice.start();
      }}
      title={
        active
          ? tr(lang, 'Остановить диктовку')
          : voice.modelReady
            ? tr(lang, 'Голосовой ввод (на устройстве)')
            : tr(lang, 'Настроить голосовой ввод')
      }
      aria-pressed={active}
    >
      {active ? <IconPlayerStop size={16} /> : <IconMicrophone size={18} stroke={1.8} />}
    </button>
  );
}

export function ComposerActionCluster({
  voice,
  hasContent,
  running,
  disabled,
  sendPulse,
  onSend,
  onStop,
  stopDisabled,
  sendTitle,
  stopTitle,
}: {
  voice: VoiceDictationState;
  hasContent: boolean;
  running: boolean;
  disabled?: boolean;
  sendPulse?: boolean;
  onSend: () => void;
  onStop?: () => void;
  stopDisabled?: boolean;
  sendTitle?: string;
  stopTitle?: string;
}) {
  const lang = useAppLang();
  const latestOnSendRef = useRef(onSend);
  latestOnSendRef.current = onSend;
  const voiceAvailable = voice.supported && voice.enabled;
  const listening = voice.listening || voice.finishing;
  const showGhostMic = voiceAvailable && !running && !listening && hasContent;
  const showPrimaryMic = voiceAvailable && !running && !listening && !hasContent;

  return (
    <div className="devx-action-cluster">
      {voiceAvailable && (
        <div className={`devx-mic-ghost-slot${showGhostMic ? ' open' : ''}`} aria-hidden={!showGhostMic}>
          <button
            type="button"
            className={`devx-circle-icon devx-mic-ghost-btn${voice.setupOpen ? ' active' : ''}`}
            tabIndex={showGhostMic ? 0 : -1}
            disabled={disabled || !showGhostMic}
            onClick={() => voice.start()}
            title={
              voice.modelReady
                ? tr(lang, 'Голосовой ввод (на устройстве)')
                : tr(lang, 'Настроить голосовой ввод')
            }
          >
            <IconMicrophone size={18} stroke={1.8} />
          </button>
        </div>
      )}

      {running ? (
        <button
          type="button"
          className={`devx-circle-send stop${sendPulse ? ' launching' : ''}`}
          disabled={stopDisabled}
          onClick={onStop}
          title={stopTitle || tr(lang, 'Остановить')}
        >
          <span key="stop" className="devx-action-icon-swap">
            <IconPlayerStop size={16} />
          </span>
        </button>
      ) : listening ? (
        <>
          <button
            type="button"
            className={`devx-circle-send stop devx-mic-primary-listening${voice.finishing ? ' thinking' : ''}`}
            disabled={voice.finishing}
            style={{ '--mic-level': String(voice.level) } as React.CSSProperties}
            onClick={() => voice.stop()}
            title={voice.finishing ? tr(lang, 'Обработка…') : tr(lang, 'Остановить запись')}
          >
            {voice.finishing ? (
              <span key="mic-think" className="devx-action-icon-swap">
                <span className="devx-voice-thinking-dots">
                  <span />
                  <span />
                  <span />
                </span>
              </span>
            ) : (
              <span key="mic-stop" className="devx-action-icon-swap">
                <IconPlayerStop size={16} />
              </span>
            )}
          </button>
          <button
            type="button"
            className={`devx-circle-send${sendPulse ? ' launching' : ''}`}
            disabled={disabled || voice.finishing}
            onClick={() => voice.stopAndSend(() => latestOnSendRef.current())}
            title={tr(lang, 'Сразу отправить')}
          >
            <span key="mic-send-now" className="devx-action-icon-swap">
              <IconArrowUp size={18} stroke={2.2} />
            </span>
          </button>
        </>
      ) : showPrimaryMic ? (
        <button
          type="button"
          className={`devx-circle-send devx-circle-mic-primary${voice.setupOpen ? ' active' : ''}`}
          disabled={disabled}
          onClick={() => voice.start()}
          title={
            voice.modelReady
              ? tr(lang, 'Голосовой ввод (на устройстве)')
              : tr(lang, 'Настроить голосовой ввод')
          }
        >
          <span key="mic" className="devx-action-icon-swap">
            <IconMicrophone size={18} stroke={1.9} />
          </span>
        </button>
      ) : (
        <button
          type="button"
          className={`devx-circle-send${sendPulse ? ' launching' : ''}`}
          disabled={disabled || !hasContent}
          onClick={onSend}
          title={sendTitle || tr(lang, 'Отправить')}
        >
          <span key="send" className="devx-action-icon-swap">
            <IconArrowUp size={18} stroke={2.2} />
          </span>
        </button>
      )}
    </div>
  );
}
