import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconCheck,
  IconDownload,
  IconMicrophone,
  IconPlayerPlay,
  IconPlayerStop,
  IconTrash,
} from '@tabler/icons-react';
import {
  asrCancelDownload,
  asrCancelListening,
  asrDeleteModel,
  asrDownloadModel,
  asrListInputDevices,
  asrModelStatus,
  asrStartListening,
  asrStopListening,
  type AsrCancelledEvent,
  type AsrDoneEvent,
  type AsrDownloadProgress,
  type AsrErrorEvent,
  type AsrInputDevice,
  type AsrModelStatus,
  type AsrUpdateEvent,
  createAsrSessionId,
  formatBytesMb,
  getLocalAsrDevice,
  getLocalAsrEnabled,
  getLocalAsrLang,
  getVoiceWaveStyle,
  isTauriRuntime,
  LOCAL_ASR_LANGUAGES,
  type LocalAsrLang,
  setLocalAsrDevice,
  setLocalAsrEnabled,
  setLocalAsrLang,
  setVoiceWaveStyle,
  tauriListen,
  type VoiceWaveStyle,
} from '../../api/localAsr';
import { VoiceWaveDemoCard, VoiceWaveStage } from '../../components/VoiceWaveStage';
import {
  getLocalTtsVoiceId,
  getTtsEngine,
  getTtsSpeed,
  playWavBase64,
  setLocalTtsVoiceId,
  setTtsEngine,
  setTtsSpeed,
  stopTtsPlayback,
  ttsCancelDownload,
  ttsCancelSynthesis,
  ttsDeleteModel,
  ttsDownloadModel,
  type TtsDownloadProgress,
  type TtsEngine,
  ttsModelStatus,
  type TtsModelStatus,
  ttsSynthesize,
} from '../../api/localTts';
import { tr, useAppLang } from '../../i18n';
import { AndroidSwitch, PillButton } from './SettingsPrimitives';

export function VoiceSettingsSection({
  onNotice,
  onError,
}: {
  onNotice: (msg: string | null) => void;
  onError: (msg: string | null) => void;
}) {
  const lang = useAppLang();
  const supported = isTauriRuntime();

  const [enabled, setEnabled] = useState<boolean>(() => getLocalAsrEnabled());
  const [waveStyle, setWaveStyleState] = useState<VoiceWaveStyle>(() => getVoiceWaveStyle());
  const [asrLang, setAsrLang] = useState<LocalAsrLang>(() => getLocalAsrLang());
  const [asrDevice, setAsrDeviceState] = useState<string>(() => getLocalAsrDevice());
  const [inputDevices, setInputDevices] = useState<AsrInputDevice[]>([]);
  const [status, setStatus] = useState<AsrModelStatus | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<AsrDownloadProgress | null>(null);

  const [ttsEngine, setTtsEngineState] = useState<TtsEngine>(() => getTtsEngine());
  const [ttsVoiceId, setTtsVoiceIdState] = useState<number>(() => getLocalTtsVoiceId());
  const [ttsSpeed, setTtsSpeedState] = useState<number>(() => getTtsSpeed());
  const [ttsStatus, setTtsStatus] = useState<TtsModelStatus | null>(null);
  const [ttsDownloading, setTtsDownloading] = useState(false);
  const [ttsProgress, setTtsProgress] = useState<TtsDownloadProgress | null>(null);
  const [ttsTesting, setTtsTesting] = useState(false);

  const demoClockAnchor = useMemo(() => performance.now(), []);
  const testStartRef = useRef<number>(0);
  const testSessionIdRef = useRef<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [testFinishing, setTestFinishing] = useState(false);
  const [testLevel, setTestLevel] = useState(0);
  const [testText, setTestText] = useState('');
  const [testPending, setTestPending] = useState('');
  const [testLang, setTestLang] = useState('');
  const [testElapsedSec, setTestElapsedSec] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const [st, devs, tst] = await Promise.all([
        asrModelStatus(),
        asrListInputDevices(),
        ttsModelStatus().catch(() => null),
      ]);
      setStatus(st);
      setDownloading(st.downloading);
      setInputDevices(devs);
      if (tst) {
        setTtsStatus(tst);
        setTtsDownloading(tst.downloading);
      }
    } catch {}
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!supported) return;
    let active = true;
    const unlisteners: Array<() => void> = [];

    void (async () => {
      const u1 = await tauriListen<AsrDownloadProgress>('asr://download-progress', (ev) => {
        if (!active) return;
        setProgress(ev);
        if (ev.phase === 'ready') {
          setDownloading(false);
          void refresh();
        }
      });
      const uTtsProg = await tauriListen<TtsDownloadProgress>('tts://download-progress', (ev) => {
        if (!active) return;
        setTtsProgress(ev);
        if (ev.phase === 'ready') {
          setTtsDownloading(false);
          void refresh();
        }
      });
      const uTtsErr = await tauriListen<string>('tts://download-error', (msg) => {
        if (!active) return;
        setTtsDownloading(false);
        setTtsProgress(null);
        if (msg !== 'cancelled') onError(msg);
      });
      const u2 = await tauriListen<AsrUpdateEvent>('asr://update', (ev) => {
        if (!active || !testSessionIdRef.current || ev.sessionId !== testSessionIdRef.current) return;
        setTestLevel(ev.level || 0);
        setTestText(ev.confirmed || '');
        setTestPending(ev.pending || '');
        if (ev.language) setTestLang(ev.language);
        setTestFinishing(ev.state === 'finishing');
      });
      const u3 = await tauriListen<AsrDoneEvent>('asr://done', (ev) => {
        if (!active || !testSessionIdRef.current || ev.sessionId !== testSessionIdRef.current) return;
        testSessionIdRef.current = null;
        setTesting(false);
        setTestFinishing(false);
        setTestLevel(0);
        setTestText(ev.text || '');
        setTestPending('');
        if (ev.language) setTestLang(ev.language);
      });
      const u4 = await tauriListen<AsrCancelledEvent>('asr://cancelled', (ev) => {
        if (!active || !testSessionIdRef.current || ev?.sessionId !== testSessionIdRef.current) return;
        testSessionIdRef.current = null;
        setTesting(false);
        setTestFinishing(false);
        setTestLevel(0);
      });
      const u5 = await tauriListen<AsrErrorEvent>('asr://error', (ev) => {
        if (!active || !testSessionIdRef.current || ev.sessionId !== testSessionIdRef.current) return;
        testSessionIdRef.current = null;
        setTesting(false);
        setTestFinishing(false);
        setTestLevel(0);
        onError(ev.message || tr(lang, 'Ошибка голосового ввода'));
      });
      if (!active) {
        u1();
        uTtsProg();
        uTtsErr();
        u2();
        u3();
        u4();
        u5();
      } else {
        unlisteners.push(u1, uTtsProg, uTtsErr, u2, u3, u4, u5);
      }
    })();

    return () => {
      active = false;
      unlisteners.forEach((fn) => fn());
      if (testSessionIdRef.current) {
        const sid = testSessionIdRef.current;
        testSessionIdRef.current = null;
        void asrCancelListening(sid);
      }
    };
  }, [supported, refresh, onError, lang]);

  useEffect(() => {
    if (!testing || testFinishing) return;
    const id = window.setInterval(() => {
      setTestElapsedSec(Math.floor((Date.now() - testStartRef.current) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [testing, testFinishing]);

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    setProgress({ file: 'en-ru-uk.tzf', done: 0, total: 35_337_796, phase: 'downloading' });
    try {
      const st = await asrDownloadModel();
      setStatus(st);
      setDownloading(false);
      window.dispatchEvent(new CustomEvent('devx:local-asr-pref-changed'));
      onNotice(tr(lang, 'Модель распознавания речи скачана и готова.'));
    } catch (err: any) {
      setDownloading(false);
      setProgress(null);
      const msg = String(err?.message ?? err ?? '');
      if (!msg.includes('cancelled')) {
        onError(msg || tr(lang, 'Ошибка загрузки модели'));
      }
    }
  };

  const handleDelete = async () => {
    try {
      const st = await asrDeleteModel();
      setStatus(st);
      setTestText('');
      setTestPending('');
      window.dispatchEvent(new CustomEvent('devx:local-asr-pref-changed'));
      onNotice(tr(lang, 'Модель удалена с диска.'));
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Не удалось удалить модель'));
    }
  };

  const toggleTest = async () => {
    if (testing) {
      setTestFinishing(true);
      await asrStopListening(testSessionIdRef.current ?? undefined);
      return;
    }
    const sid = createAsrSessionId();
    testSessionIdRef.current = sid;
    testStartRef.current = Date.now();
    setTestElapsedSec(0);
    setTestText('');
    setTestPending('');
    setTestLang('');
    setTestFinishing(false);
    setTesting(true);
    try {
      await asrStartListening(asrLang, lang, sid);
    } catch (err: any) {
      if (testSessionIdRef.current === sid) testSessionIdRef.current = null;
      setTesting(false);
      setTestFinishing(false);
      onError(err?.message ?? tr(lang, 'Не удалось запустить микрофон'));
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  const ttsPct =
    ttsProgress && ttsProgress.total > 0
      ? Math.min(100, Math.round((ttsProgress.done / ttsProgress.total) * 100))
      : 0;

  const handleTtsDownload = async () => {
    try {
      setTtsDownloading(true);
      setTtsProgress({
        file: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2',
        done: 0,
        total: ttsStatus?.downloadBytes ?? 174_325_814,
        phase: 'downloading',
      });
      await ttsDownloadModel();
    } catch (err: any) {
      setTtsDownloading(false);
      setTtsProgress(null);
      onError(err?.message ?? tr(lang, 'Не удалось скачать модель озвучки'));
    }
  };

  const handleTtsDelete = async () => {
    try {
      ttsEpochRef.current += 1;
      stopTtsPlayback();
      void ttsCancelSynthesis().catch(() => {});
      setTtsTesting(false);
      await ttsDeleteModel();
      await refresh();
      onNotice(tr(lang, 'Модель озвучки удалена'));
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Не удалось удалить модель'));
    }
  };

  const ttsEpochRef = useRef(0);

  useEffect(() => {
    return () => {
      ttsEpochRef.current += 1;
      stopTtsPlayback();
      void ttsCancelSynthesis().catch(() => {});
    };
  }, []);

  const handleTtsTest = async () => {
    if (ttsTesting) {
      ttsEpochRef.current += 1;
      stopTtsPlayback();
      void ttsCancelSynthesis().catch(() => {});
      setTtsTesting(false);
      return;
    }
    if (ttsEngine === 'local' && !ttsStatus?.ready) {
      onError(tr(lang, 'Сначала скачайте модель озвучки'));
      return;
    }
    const sample = tr(
      lang,
      'Привет! Это локальная нейросеть для озвучки текста прямо в DVX. Работает полностью офлайн.',
    );
    const epoch = ++ttsEpochRef.current;
    setTtsTesting(true);
    try {
      if (ttsEngine === 'local' && ttsStatus?.ready) {
        const res = await ttsSynthesize(sample, { sid: ttsVoiceId, speed: ttsSpeed });
        if (ttsEpochRef.current !== epoch) return;
        await playWavBase64(res.wavBase64);
      } else if ('speechSynthesis' in window) {
        await new Promise<void>((resolve) => {
          const u = new SpeechSynthesisUtterance(sample);
          u.rate = ttsSpeed;
          u.onend = () => resolve();
          u.onerror = () => resolve();
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(u);
        });
      }
    } catch (err: any) {
      if (ttsEpochRef.current === epoch) {
        const msg = String(err?.message ?? err ?? '');
        if (!msg.includes('cancelled')) {
          onError(msg || tr(lang, 'Не удалось воспроизвести тестовую фразу'));
        }
      }
    } finally {
      if (ttsEpochRef.current === epoch) {
        setTtsTesting(false);
      }
    }
  };

  return (
    <div className="devx-settings-stack" style={{ gap: 14 }}>
      <h2 className="devx-settings-page-title">{tr(lang, 'Голос и речь')}</h2>

      <div className="devx-android-group">
        <div className="devx-android-static-row">
          <div>
            <div className="devx-android-row-title">{tr(lang, 'Кнопка микрофона в чате и агенте')}</div>
            <div className="devx-session-meta">
              {tr(lang, 'Распознавание выполняется на устройстве через tinyasr — без сети и ключей')}
            </div>
          </div>
          <AndroidSwitch
            checked={enabled}
            onChange={(next) => {
              setEnabled(next);
              setLocalAsrEnabled(next);
            }}
            label={tr(lang, 'Кнопка микрофона')}
          />
        </div>
      </div>

      <div className="devx-android-sec-label">{tr(lang, 'Анимация при записи')}</div>
      <div className="devx-voice-ab-grid">
        <VoiceWaveDemoCard
          variant="ascii"
          label="A"
          title={tr(lang, 'Символьная волна (ASCII)')}
          subtitle={tr(lang, 'Живая волна из глифов с подбросом слов в поток частиц')}
          selected={waveStyle === 'ascii'}
          clockAnchorMs={demoClockAnchor}
          onSelect={() => {
            setWaveStyleState('ascii');
            setVoiceWaveStyle('ascii');
          }}
        />
        <VoiceWaveDemoCard
          variant="dots"
          label="B"
          title={tr(lang, 'Точечная матрица')}
          subtitle={tr(lang, 'Световая матрица точек с плавным перелётом слов')}
          selected={waveStyle === 'dots'}
          clockAnchorMs={demoClockAnchor}
          onSelect={() => {
            setWaveStyleState('dots');
            setVoiceWaveStyle('dots');
          }}
        />
      </div>

      <div className="devx-android-sec-label">{tr(lang, 'Модель на устройстве')}</div>
      <div className="devx-android-group">
        <div className="devx-android-static-row">
          <div>
            <div className="devx-android-row-title">
              tinyasr (en-ru-uk.tzf + Silero VAD)
            </div>
            <div className="devx-session-meta">
              {status?.ready
                ? tr(lang, 'Готова к работе · {0} на диске', formatBytesMb(status.diskBytes))
                : tr(
                    lang,
                    'Не скачана · загрузка {0}, на диске {1}',
                    formatBytesMb(status?.downloadBytes ?? 35_337_796),
                    formatBytesMb(status?.diskBytes ?? 40_461_808),
                  )}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {!supported ? (
              <span className="devx-android-row-val">{tr(lang, 'Только в приложении')}</span>
            ) : downloading ? (
              <PillButton onClick={() => void asrCancelDownload()}>
                {tr(lang, 'Отмена')}
              </PillButton>
            ) : status?.ready ? (
              <PillButton onClick={() => void handleDelete()}>
                <IconTrash size={14} />
                <span>{tr(lang, 'Удалить')}</span>
              </PillButton>
            ) : (
              <PillButton variant="primary" onClick={() => void handleDownload()}>
                <IconDownload size={14} />
                <span>{tr(lang, 'Скачать')}</span>
              </PillButton>
            )}
          </div>
        </div>

        {downloading && (
          <>
            <div className="devx-android-divider" />
            <div style={{ padding: '12px 18px' }}>
              <div className="devx-voice-dl-bar">
                <div className="devx-voice-dl-fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="devx-session-meta" style={{ marginTop: 6 }}>
                {progress?.phase === 'unpacking'
                  ? tr(lang, 'Распаковка и проверка SHA-256…')
                  : `${pct}% · ${formatBytesMb(progress?.done ?? 0)} / ${formatBytesMb(progress?.total ?? 35_337_796)}`}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="devx-android-sec-label">{tr(lang, 'Язык распознавания')}</div>
      <div className="devx-android-group">
        {LOCAL_ASR_LANGUAGES.map((item, idx) => (
          <div key={item.id}>
            {idx > 0 && <div className="devx-android-divider" />}
            <button
              type="button"
              className="devx-android-row"
              onClick={() => {
                setAsrLang(item.id);
                setLocalAsrLang(item.id);
              }}
            >
              <span className="devx-android-row-title">{tr(lang, item.label)}</span>
              <span className="devx-android-row-right">
                {asrLang === item.id && <IconCheck size={16} />}
              </span>
            </button>
          </div>
        ))}
      </div>

      {supported && inputDevices.length > 0 && (
        <>
          <div className="devx-android-sec-label">{tr(lang, 'Микрофон')}</div>
          <div className="devx-android-group">
            <button
              type="button"
              className="devx-android-row"
              onClick={() => {
                setAsrDeviceState('auto');
                setLocalAsrDevice('auto');
              }}
            >
              <div>
                <div className="devx-android-row-title">{tr(lang, 'Авто (рекомендуется)')}</div>
                <div className="devx-session-meta">
                  {tr(lang, 'Автоматически выбирает активный незаглушённый микрофон')}
                </div>
              </div>
              <span className="devx-android-row-right">
                {asrDevice === 'auto' && <IconCheck size={16} />}
              </span>
            </button>
            {inputDevices.map((dev) => (
              <div key={dev.id}>
                <div className="devx-android-divider" />
                <button
                  type="button"
                  className="devx-android-row"
                  onClick={() => {
                    setAsrDeviceState(dev.id);
                    setLocalAsrDevice(dev.id);
                  }}
                >
                  <div>
                    <div className="devx-android-row-title">{dev.label}</div>
                    {(dev.muted || dev.isDefault) && (
                      <div className="devx-session-meta">
                        {dev.muted
                          ? tr(lang, 'Заглушён в системе')
                          : tr(lang, 'Устройство по умолчанию')}
                      </div>
                    )}
                  </div>
                  <span className="devx-android-row-right">
                    {asrDevice === dev.id && <IconCheck size={16} />}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {supported && status?.ready && (
        <>
          <div className="devx-android-sec-label">{tr(lang, 'Проверка микрофона')}</div>
          <div className="devx-android-group" style={{ padding: 14 }}>
            <div className="devx-voice-demo-box test">
              <VoiceWaveStage
                variant={waveStyle}
                phase={testFinishing ? 'finishing' : testing ? 'listening' : 'idle'}
                level={testLevel}
                baseText=""
                liveText={[testText, testPending].filter(Boolean).join(' ')}
                detectedLang={testLang}
                elapsedSec={testElapsedSec}
                clipMode="box"
                idlePlaceholder={tr(lang, 'Нажмите кнопку микрофона справа и произнесите фразу')}
              />
              <button
                type="button"
                className={`devx-voice-demo-btn interactive${testing ? ' active' : ''}`}
                disabled={testFinishing}
                onClick={() => void toggleTest()}
                title={testing ? tr(lang, 'Остановить') : tr(lang, 'Проверить запись')}
              >
                {testFinishing ? (
                  <span className="devx-voice-thinking-dots">
                    <span />
                    <span />
                    <span />
                  </span>
                ) : testing ? (
                  <IconPlayerStop size={15} />
                ) : (
                  <IconMicrophone size={16} stroke={1.85} />
                )}
              </button>
            </div>
          </div>
        </>
      )}

      <div className="devx-android-sec-label">{tr(lang, 'Озвучка ответов (TTS)')}</div>
      <div className="devx-android-group">
        <div style={{ padding: '12px 16px' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 6,
              padding: 4,
              borderRadius: 12,
              background: 'var(--devx-bg, rgba(255,255,255,0.04))',
              border: '1px solid var(--devx-outline, rgba(255,255,255,0.08))',
            }}
          >
            {(
              [
                ['system', tr(lang, 'Система')],
                ['local', tr(lang, 'Нейросеть · Supertonic 3')],
              ] as const
            ).map(([id, label]) => {
              const active = ttsEngine === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    ttsEpochRef.current += 1;
                    stopTtsPlayback();
                    void ttsCancelSynthesis().catch(() => {});
                    setTtsTesting(false);
                    setTtsEngineState(id);
                    setTtsEngine(id);
                  }}
                  style={{
                    height: 34,
                    borderRadius: 9,
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: 13,
                    fontWeight: active ? 600 : 500,
                    background: active ? 'var(--devx-text, #f5f5f5)' : 'transparent',
                    color: active ? 'var(--devx-bg, #111)' : 'var(--devx-text-secondary, #a3a3a3)',
                    transition: 'background 0.15s ease, color 0.15s ease',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {ttsEngine === 'local' && (
          <>
            <div className="devx-android-divider" />
            <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div className="devx-android-row-title">Supertonic 3 INT8</div>
                  <div className="devx-session-meta">
                    {ttsStatus?.ready
                      ? tr(lang, 'Готова · {0} на диске · офлайн', formatBytesMb(ttsStatus.diskBytes))
                      : tr(
                          lang,
                          '31 язык · 10 голосов · {0}',
                          formatBytesMb(ttsStatus?.downloadBytes ?? 174_325_814),
                        )}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  {!supported ? (
                    <span className="devx-android-row-val">{tr(lang, 'Только в приложении')}</span>
                  ) : ttsDownloading ? (
                    <PillButton onClick={() => void ttsCancelDownload()}>
                      {tr(lang, 'Отмена')}
                    </PillButton>
                  ) : ttsStatus?.ready ? (
                    <PillButton onClick={() => void handleTtsDelete()}>
                      <IconTrash size={14} />
                      <span>{tr(lang, 'Удалить')}</span>
                    </PillButton>
                  ) : (
                    <PillButton variant="primary" onClick={() => void handleTtsDownload()}>
                      <IconDownload size={14} />
                      <span>{tr(lang, 'Скачать')}</span>
                    </PillButton>
                  )}
                </div>
              </div>

              {ttsDownloading && (
                <div>
                  <div className="devx-voice-dl-bar">
                    <div className="devx-voice-dl-fill" style={{ width: `${ttsPct}%` }} />
                  </div>
                  <div
                    className="devx-session-meta"
                    style={{ marginTop: 6, display: 'flex', justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}
                  >
                    <span>
                      {ttsProgress?.phase === 'unpacking'
                        ? tr(lang, 'Распаковка и проверка SHA-256…')
                        : `${formatBytesMb(ttsProgress?.done ?? 0)} / ${formatBytesMb(ttsProgress?.total ?? 174_325_814)}`}
                    </span>
                    <span>{ttsPct}%</span>
                  </div>
                </div>
              )}

              {ttsStatus?.ready && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
                  {(
                    [
                      [0, tr(lang, 'Женский 1')],
                      [2, tr(lang, 'Женский 2')],
                      [1, tr(lang, 'Мужской 1')],
                      [5, tr(lang, 'Мужской 2')],
                    ] as const
                  ).map(([id, title]) => {
                    const selected = ttsVoiceId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          ttsEpochRef.current += 1;
                          stopTtsPlayback();
                          void ttsCancelSynthesis().catch(() => {});
                          setTtsTesting(false);
                          setTtsVoiceIdState(id);
                          setLocalTtsVoiceId(id);
                        }}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 11,
                          cursor: 'pointer',
                          border: `1px solid ${selected ? 'var(--devx-text, #f5f5f5)' : 'var(--devx-outline, rgba(255,255,255,0.08))'}`,
                          background: selected ? 'rgba(255,255,255,0.07)' : 'transparent',
                          color: 'var(--devx-text, #f5f5f5)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 13, fontWeight: selected ? 600 : 500 }}>{title}</span>
                        {selected && <IconCheck size={14} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        <div className="devx-android-divider" />
        <div className="devx-android-static-row">
          <div className="devx-android-row-title">{tr(lang, 'Скорость речи')}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <PillButton
              onClick={() => {
                const next = Math.max(0.6, Math.round((ttsSpeed - 0.05) * 20) / 20);
                ttsEpochRef.current += 1;
                stopTtsPlayback();
                void ttsCancelSynthesis().catch(() => {});
                setTtsTesting(false);
                setTtsSpeedState(next);
                setTtsSpeed(next);
              }}
            >
              −
            </PillButton>
            <span className="devx-android-row-val" style={{ fontVariantNumeric: 'tabular-nums', minWidth: 44, textAlign: 'center' }}>
              {ttsSpeed.toFixed(2)}×
            </span>
            <PillButton
              onClick={() => {
                const next = Math.min(1.8, Math.round((ttsSpeed + 0.05) * 20) / 20);
                ttsEpochRef.current += 1;
                stopTtsPlayback();
                void ttsCancelSynthesis().catch(() => {});
                setTtsTesting(false);
                setTtsSpeedState(next);
                setTtsSpeed(next);
              }}
            >
              +
            </PillButton>
            <PillButton
              variant={ttsTesting ? 'outline' : 'primary'}
              onClick={() => void handleTtsTest()}
            >
              {ttsTesting ? <IconPlayerStop size={14} /> : <IconPlayerPlay size={14} />}
              <span>{ttsTesting ? tr(lang, 'Остановить') : tr(lang, 'Послушать')}</span>
            </PillButton>
          </div>
        </div>
      </div>
    </div>
  );
}
