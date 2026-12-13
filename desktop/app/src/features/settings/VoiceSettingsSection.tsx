import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconCheck,
  IconDownload,
  IconMicrophone,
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
      const [st, devs] = await Promise.all([asrModelStatus(), asrListInputDevices()]);
      setStatus(st);
      setDownloading(st.downloading);
      setInputDevices(devs);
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

  return (
    <div className="devx-settings-stack" style={{ gap: 14 }}>
      <h2 className="devx-settings-page-title">{tr(lang, 'Голосовой ввод')}</h2>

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
    </div>
  );
}
