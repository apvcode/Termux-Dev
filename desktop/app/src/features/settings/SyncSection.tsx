import { useCallback, useEffect, useState } from 'react';
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconChevronDown,
  IconCloud,
  IconCopy,
  IconDeviceMobile,
  IconFolder,
  IconGauge,
  IconKey,
  IconLink,
  IconPlayerPause,
  IconPlayerStop,
  IconQrcode,
  IconRefresh,
  IconShieldCheck,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { AndroidSwitch, DevxField, PillButton, SettingsToast } from './SettingsPrimitives';

interface SyncStats {
  pulled: number;
  pushed: number;
  merged: number;
  blobsUp: number;
  blobsDown: number;
  at: number;
}

interface SyncProgressState {
  phase: 'counting' | 'pulling' | 'pushing' | 'applying' | 'done';
  label: string;
  pullTotal: number;
  pullDone: number;
  pushTotal: number;
  pushDone: number;
  merged: number;
  bytesTransferred?: number;
  bytesPerSec?: number;
  blobsUp?: number;
  blobsDown?: number;
  startedAt?: number;
  etaSec?: number | null;
  detail?: string;
}

interface SyncCategories {
  providers: boolean;
  chats: boolean;
  projects: boolean;
  notebooks: boolean;
  library: boolean;
  persona: boolean;
  memoryNotes: boolean;
  memorySummary: boolean;
  settings: boolean;
}

const DEFAULT_CATEGORIES: SyncCategories = {
  providers: true,
  chats: true,
  projects: true,
  notebooks: true,
  library: true,
  persona: true,
  memoryNotes: true,
  memorySummary: true,
  settings: true,
};

type SyncDirection = 'both' | 'pull' | 'push';

interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  deviceId: string | null;
  deviceName: string;
  vaultId: string | null;
  epoch: number;
  autoIntervalMs: number;
  direction?: SyncDirection;
  categories?: SyncCategories;
  backend:
    | { type: 'folder'; path: string }
    | { type: 'webdav'; url: string; user: string; hasPassword: boolean }
    | null;
  syncing: boolean;
  activePeerName?: string | null;
  progress?: SyncProgressState | null;
  lastSyncAt: number | null;
  lastError: string | null;
  lastStats: SyncStats | null;
}

function formatBytes(bytes: number | undefined): string {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${b} Б`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} КБ`;
  return `${(b / (1024 * 1024)).toFixed(2)} МБ`;
}

function formatSpeed(bps: number | undefined): string {
  const s = Math.max(0, Number(bps) || 0);
  if (s === 0) return '—';
  if (s < 1024) return `${s} Б/с`;
  if (s < 1024 * 1024) return `${(s / 1024).toFixed(1)} КБ/с`;
  return `${(s / (1024 * 1024)).toFixed(2)} МБ/с`;
}

export function SyncSection({
  client,
  connected,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
}) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [backendType, setBackendType] = useState<'folder' | 'webdav'>('folder');
  const [folderPath, setFolderPath] = useState('');
  const [davUrl, setDavUrl] = useState('');
  const [davUser, setDavUser] = useState('');
  const [davPass, setDavPass] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [passphrase, setPassphrase] = useState('');

  const [busy, setBusy] = useState(false);
  const [qrLoading, setQrLoading] = useState(false);
  const [toast, setToast] = useState<{ msg: string; kind?: 'info' | 'error' } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [advOpen, setAdvOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.sync.advOpen') === '1';
    } catch {
      return false;
    }
  });
  const [catsOpen, setCatsOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('devx.sync.catsOpen') === '1';
    } catch {
      return false;
    }
  });
  const [direction, setDirection] = useState<SyncDirection>('both');
  const [categories, setCategories] = useState<SyncCategories>(DEFAULT_CATEGORIES);

  const toggleCatsOpen = () => {
    setCatsOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('devx.sync.catsOpen', next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  const toggleAdvOpen = () => {
    setAdvOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('devx.sync.advOpen', next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  const [pairingExport, setPairingExport] = useState<{
    code: string;
    sas: string;
    vaultId: string;
  } | null>(null);
  const [includeCreds, setIncludeCreds] = useState(false);
  const [copiedPair, setCopiedPair] = useState(false);

  const [remoteDevices, setRemoteDevices] = useState<Array<{ did: string; name: string; lastSeen?: number }>>([]);
  const [remoteQr, setRemoteQr] = useState<{
    uri: string;
    expiresAt: number;
    createdAt: number;
    qrModules: boolean[][];
  } | null>(null);
  const [qrNow, setQrNow] = useState(Date.now());
  const [copiedRemoteUri, setCopiedRemoteUri] = useState(false);
  const [incomingPair, setIncomingPair] = useState<{
    id: number;
    name: string;
    sas: string;
    via: string;
  } | null>(null);
  const [activePeerName, setActivePeerName] = useState<string | null>(null);
  const [progress, setProgress] = useState<SyncProgressState | null>(null);

  const [importCode, setImportCode] = useState('');
  const [importFolder, setImportFolder] = useState('');
  const [importDavPass, setImportDavPass] = useState('');

  const showNotice = useCallback((msg: string) => setToast({ msg, kind: 'info' }), []);

  const loadStatus = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const [res, remoteRes] = await Promise.all([
        client.call<{ status: SyncStatus }>('sync.status'),
        client
          .call<{ devices: Array<{ did: string; name: string; lastSeen?: number }> }>('remote.status')
          .catch(() => null),
      ]);
      if (remoteRes?.devices) setRemoteDevices(remoteRes.devices);
      if (res?.status) {
        setStatus(res.status);
        if (res.status.direction) setDirection(res.status.direction);
        if (res.status.categories) setCategories({ ...DEFAULT_CATEGORIES, ...res.status.categories });
        setActivePeerName(res.status.activePeerName || null);
        setProgress(res.status.syncing && res.status.progress ? res.status.progress : null);
        setDeviceName(res.status.deviceName || '');
        if (res.status.backend?.type === 'folder') {
          setBackendType('folder');
          setFolderPath(res.status.backend.path || '');
        } else if (res.status.backend?.type === 'webdav') {
          setBackendType('webdav');
          setDavUrl(res.status.backend.url || '');
          setDavUser(res.status.backend.user || '');
        }
      }
    } catch {}
  }, [client, connected]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!remoteQr) return;
    setQrNow(Date.now());
    const t = window.setInterval(() => setQrNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [remoteQr]);

  useEffect(() => {
    if (!client) return;
    return client.addGlobalListener((ev) => {
      if (ev?.e === 'remote.pair.request') {
        setIncomingPair({
          id: Number(ev.id),
          name: String(ev.name || 'Телефон'),
          sas: String(ev.sas || ''),
          via: String(ev.via || ''),
        });
      } else if (ev?.e === 'remote.devices' && Array.isArray(ev.devices)) {
        setRemoteDevices(ev.devices);
      } else if (ev?.e === 'sync.peer.active') {
        setActivePeerName(ev.deviceName ? String(ev.deviceName) : null);
        if (!ev.deviceName) setProgress(null);
      } else if (ev?.e === 'sync.status' && ev.status) {
        setStatus(ev.status);
        if (!ev.status.syncing && !ev.status.activePeerName) {
          setProgress(null);
          setActivePeerName(null);
        }
      } else if (ev?.e === 'sync.progress' && ev.progress) {
        if (ev.progress.phase === 'done') setProgress(null);
        else setProgress(ev.progress);
      } else if (ev?.e === 'sync.updated') {
        setProgress(null);
        setActivePeerName(null);
        if (ev.status) setStatus(ev.status);
        const st = ev.stats;
        if (st) {
          const dev = ev.deviceName ? ` (${ev.deviceName})` : '';
          showNotice(`Синхронизация${dev}: ↓ ${st.pulled}, ↑ ${st.pushed}, слияний ${st.merged}`);
        }
      }
    });
  }, [client, showNotice]);

  const startRemoteQrPair = async () => {
    if (!client) return;
    setQrLoading(true);
    setErr(null);
    try {
      const res = await client.call<{
        uri: string;
        expiresAt: number;
        qrModules: boolean[][];
        devices: Array<{ did: string; name: string; lastSeen?: number }>;
      }>('remote.pair', {}, 20_000);
      setRemoteQr({
        uri: res.uri,
        expiresAt: res.expiresAt,
        createdAt: Date.now(),
        qrModules: res.qrModules || [],
      });
      if (res.devices) setRemoteDevices(res.devices);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось создать QR-код для телефона');
    } finally {
      setQrLoading(false);
    }
  };

  const removeRemoteDevice = async (did: string) => {
    if (!client) return;
    try {
      const res = await client.call<{ devices: Array<{ did: string; name: string; lastSeen?: number }> }>(
        'remote.device.remove',
        { did },
      );
      if (res?.devices) setRemoteDevices(res.devices);
      setProgress(null);
      setActivePeerName(null);
      showNotice('Устройство отключено и удалено');
    } catch (error: any) {
      setErr(error?.message || 'Не удалось удалить устройство');
    }
  };

  const cancelSync = async () => {
    if (!client) return;
    setBusy(false);
    setProgress(null);
    setActivePeerName(null);
    try {
      const res = await client.call<{ status: SyncStatus }>('sync.cancel');
      if (res?.status) setStatus(res.status);
      showNotice('Синхронизация остановлена');
    } catch {}
  };

  const respondPair = async (ok: boolean) => {
    if (!client || !incomingPair) return;
    try {
      await client.call('remote.pair.decision', { id: incomingPair.id, ok });
      const name = incomingPair.name;
      setIncomingPair(null);
      if (ok) {
        setRemoteQr(null);
        showNotice(`Телефон «${name}» успешно подключён!`);
      } else {
        showNotice('Запрос подключения отклонён');
      }
      void loadStatus();
    } catch (error: any) {
      setErr(error?.message || 'Не удалось ответить на запрос');
    }
  };

  const buildBackendPayload = () => {
    if (backendType === 'folder') {
      return { type: 'folder' as const, path: folderPath.trim() };
    }
    return {
      type: 'webdav' as const,
      url: davUrl.trim(),
      user: davUser.trim() || undefined,
      password: davPass || undefined,
    };
  };

  const testBackend = async () => {
    if (!client) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await client.call<{ ok: boolean; detail?: string }>('sync.test', {
        backend: buildBackendPayload(),
      });
      if (res.ok) showNotice(`Подключение успешно (${res.detail || 'OK'})`);
      else setErr(res.detail || 'Проверка не пройдена');
    } catch (error: any) {
      setErr(error?.message || 'Ошибка проверки подключения');
    } finally {
      setBusy(false);
    }
  };

  const saveAndEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await client.call<{ status: SyncStatus }>('sync.configure', {
        backend: buildBackendPayload(),
        deviceName: deviceName.trim() || undefined,
        passphrase: passphrase || undefined,
        enabled: true,
      });
      setStatus(res.status);
      const synced = await client.call<{ stats: SyncStats; status: SyncStatus }>('sync.now', {}, 60_000);
      setStatus(synced.status);
      showNotice(`Хранилище настроено: ↓ ${synced.stats.pulled}, ↑ ${synced.stats.pushed}`);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось настроить синхронизацию');
    } finally {
      setBusy(false);
    }
  };

  const runSyncNow = async () => {
    if (!client) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await client.call<{ stats: SyncStats; status: SyncStatus }>('sync.now', {}, 60_000);
      setStatus(res.status);
      showNotice(
        `Синхронизация завершена: ↓ ${res.stats.pulled}, ↑ ${res.stats.pushed}, слияний ${res.stats.merged}`,
      );
    } catch (error: any) {
      setErr(error?.message || 'Ошибка синхронизации');
    } finally {
      setBusy(false);
    }
  };

  const generatePairing = async () => {
    if (!client) return;
    setErr(null);
    try {
      const res = await client.call<{ code: string; sas: string; vaultId: string }>(
        'sync.pair.export',
        { includeCredentials: includeCreds },
      );
      setPairingExport(res);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось создать код спаривания');
    }
  };

  const acceptPairing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !importCode.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await client.call<{ status: SyncStatus; stats: SyncStats }>(
        'sync.pair.import',
        {
          code: importCode.trim(),
          folderPath: importFolder.trim() || undefined,
          webdavPassword: importDavPass || undefined,
          deviceName: deviceName.trim() || undefined,
        },
        60_000,
      );
      setStatus(res.status);
      setImportCode('');
      showNotice(`Подключено! Получено записей: ${res.stats.pulled}, медиа: ${res.stats.blobsDown}`);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось подключиться по коду');
    } finally {
      setBusy(false);
    }
  };

  const disableSync = async () => {
    if (!client) return;
    try {
      const res = await client.call<{ status: SyncStatus }>('sync.disable', { clearConfig: false });
      setStatus(res.status);
      showNotice('Автосинхронизация приостановлена');
    } catch {}
  };

  const updateDirection = async (nextDir: SyncDirection) => {
    setDirection(nextDir);
    if (!client) return;
    try {
      const res = await client.call<{ status: SyncStatus }>('sync.direction.set', {
        direction: nextDir,
      });
      if (res?.status?.direction) setDirection(res.status.direction);
      if (res?.status) setStatus(res.status);
      const label =
        nextDir === 'pull'
          ? 'Режим: только копировать с телефона на ПК'
          : nextDir === 'push'
            ? 'Режим: только отправлять с ПК на телефон'
            : 'Режим: двусторонняя синхронизация';
      showNotice(label);
    } catch {
      setErr('Не удалось изменить направление синхронизации');
    }
  };

  const updateCategories = async (patch: Partial<SyncCategories>) => {
    const next = { ...categories, ...patch };
    setCategories(next);
    if (!client) return;
    try {
      const res = await client.call<{ status: SyncStatus }>('sync.categories.set', {
        categories: patch,
      });
      if (res?.status?.categories) {
        setCategories({ ...DEFAULT_CATEGORIES, ...res.status.categories });
      }
      if (res?.status) setStatus(res.status);
    } catch {
      setErr('Не удалось сохранить выбор категорий синхронизации');
    }
  };

  const categoryRows: Array<{
    key: keyof SyncCategories;
    title: string;
    sub: string;
  }> = [
    { key: 'chats', title: 'Чаты и переписки', sub: 'Диалоги, ветки и вложения в сообщениях' },
    { key: 'projects', title: 'Проекты', sub: 'Системные инструкции и привязки чатов' },
    { key: 'notebooks', title: 'Блокноты', sub: 'Учёба, источники, флеш-карточки и карты понятий' },
    { key: 'library', title: 'Библиотека файлов', sub: 'Загруженные документы, изображения и артефакты' },
    { key: 'providers', title: 'Провайдеры и ключи', sub: 'Подключения к ИИ, модели и зашифрованные API-ключи' },
    { key: 'persona', title: 'Характер и навыки', sub: 'Стиль ответов, черты личности и свои навыки' },
    { key: 'memoryNotes', title: 'Записи в памяти', sub: 'Сохранённые факты и заметки о вас' },
    { key: 'memorySummary', title: 'Сводка памяти', sub: 'Общее резюме памяти и предпочтений' },
    { key: 'settings', title: 'Общие настройки', sub: 'Язык, тема оформления, лимит и контекст' },
  ];
  const enabledCatsCount = categoryRows.filter((r) => categories[r.key]).length;

  const isSyncActive = Boolean(busy || status?.syncing || progress || activePeerName);
  const phaseOrder: Array<{ id: SyncProgressState['phase']; title: string }> = [
    { id: 'counting', title: 'Подготовка' },
    { id: 'pulling', title: 'Получение' },
    { id: 'pushing', title: 'Отправка' },
    { id: 'applying', title: 'Применение' },
  ];
  const curPhase = progress?.phase || 'counting';
  const curPhaseIdx = Math.max(0, phaseOrder.findIndex((p) => p.id === curPhase));

  const qrTotalMs = remoteQr ? Math.max(1000, remoteQr.expiresAt - remoteQr.createdAt) : 1;
  const qrRemainingMs = remoteQr ? Math.max(0, remoteQr.expiresAt - qrNow) : 0;
  const qrRemainPct = Math.max(0, Math.min(100, Math.round((qrRemainingMs / qrTotalMs) * 100)));
  const qrRemainSec = Math.ceil(qrRemainingMs / 1000);

  return (
    <div className="devx-personal-stack devx-sync-stack">
      <SettingsToast message={toast?.msg ?? null} kind={toast?.kind} onClear={() => setToast(null)} />

      {/* Direct Phone QR Sync Hero */}
      <div className="devx-sync-hero">
        <div className="devx-sync-hero-head">
          <div className="devx-sync-hero-icon">
            <IconDeviceMobile size={22} stroke={1.85} />
          </div>
          <div className="devx-sync-hero-text">
            <div className="devx-sync-hero-title-row">
              <h3 className="devx-sync-hero-title">Прямая синхронизация с телефоном</h3>
              <span className={`devx-sync-badge ${remoteDevices.length > 0 ? 'ready' : ''}`}>
                {remoteDevices.length > 0 ? `Устройств: ${remoteDevices.length}` : 'По Wi-Fi / Relay E2EE'}
              </span>
            </div>
            <p className="devx-sync-hero-sub">
              Без облаков и сторонних программ: отсканируйте QR-код на телефоне в DevX → Настройки → Синхронизация.
            </p>
          </div>
          <PillButton
            variant="primary"
            disabled={!connected || qrLoading}
            onClick={() => void startRemoteQrPair()}
          >
            <IconQrcode size={15} className={qrLoading ? 'devx-spin' : ''} />
            <span>
              {qrLoading
                ? 'Генерация…'
                : remoteQr
                  ? 'Обновить QR'
                  : 'Показать QR-код'}
            </span>
          </PillButton>
        </div>

        {/* Incoming Pairing Request with Radar Pulse & Segmented SAS */}
        {incomingPair && (
          <div className="devx-sync-incoming-card">
            <div className="devx-sync-incoming-top">
              <div className="devx-sync-radar" aria-hidden="true">
                <span className="devx-sync-radar-ring r1" />
                <span className="devx-sync-radar-ring r2" />
                <span className="devx-sync-radar-core">
                  <IconDeviceMobile size={20} />
                </span>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="devx-sync-incoming-title">Запрос подключения: {incomingPair.name}</div>
                <div className="devx-session-meta">
                  Сверьте 6-значный код безопасности с экраном телефона ({incomingPair.via || 'E2EE'})
                </div>
              </div>
            </div>

            <div className="devx-sync-sas-grid" aria-label={`Код сверки ${incomingPair.sas}`}>
              {incomingPair.sas.split('').map((ch, idx) => (
                <span
                  key={idx}
                  className="devx-sync-sas-digit"
                  style={{ animationDelay: `${idx * 45}ms` }}
                >
                  {ch}
                </span>
              ))}
            </div>

            <div className="devx-sync-incoming-actions">
              <PillButton variant="outline" onClick={() => void respondPair(false)}>
                <IconX size={15} />
                <span>Отклонить</span>
              </PillButton>
              <PillButton variant="primary" onClick={() => void respondPair(true)}>
                <IconShieldCheck size={15} />
                <span>Подтвердить подключение</span>
              </PillButton>
            </div>
          </div>
        )}

        {/* Animated QR Reveal Box */}
        {remoteQr && (
          <div className="devx-sync-qr-card">
            <div className="devx-sync-qr-frame">
              {remoteQr.qrModules.length > 0 && (
                <div className="devx-sync-qr-matrix-wrap">
                  <svg
                    width={196}
                    height={196}
                    viewBox={`0 0 ${remoteQr.qrModules[0].length} ${remoteQr.qrModules.length}`}
                    shapeRendering="crispEdges"
                    className="devx-sync-qr-svg"
                  >
                    <rect
                      x={0}
                      y={0}
                      width={remoteQr.qrModules[0].length}
                      height={remoteQr.qrModules.length}
                      fill="#ffffff"
                    />
                    {remoteQr.qrModules.map((row, y) =>
                      row.map((dark, x) =>
                        dark ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0f172a" /> : null,
                      ),
                    )}
                  </svg>
                  <div className="devx-sync-qr-scanline" aria-hidden="true" />
                </div>
              )}
              <div className="devx-sync-qr-timer">
                <div className="devx-sync-qr-timer-bar">
                  <div className="devx-sync-qr-timer-fill" style={{ width: `${qrRemainPct}%` }} />
                </div>
                <span className="devx-session-meta">
                  {qrRemainSec > 0 ? `Код действует ещё ${qrRemainSec} сек` : 'Срок QR-кода истёк — обновите'}
                </span>
              </div>
            </div>

            <div className="devx-sync-qr-side">
              <div className="devx-sync-qr-side-title">Как подключить телефон</div>
              <ol className="devx-sync-qr-steps">
                <li>Откройте DevX на телефоне → Настройки → Синхронизация.</li>
                <li>Нажмите «Подключить ПК» и наведите камеру на QR-код.</li>
                <li>Подтвердите 6-значный код безопасности здесь.</li>
              </ol>
              <div className="devx-pair-code-row">
                <code className="devx-pair-code">{remoteQr.uri}</code>
                <PillButton
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(remoteQr.uri);
                    setCopiedRemoteUri(true);
                    window.setTimeout(() => setCopiedRemoteUri(false), 1500);
                  }}
                >
                  {copiedRemoteUri ? <IconCheck size={14} /> : <IconCopy size={14} />}
                  <span>{copiedRemoteUri ? 'Скопировано' : 'Копировать'}</span>
                </PillButton>
              </div>
            </div>
          </div>
        )}

        {/* Rich Live Sync Transfer Card */}
        {isSyncActive && (() => {
          const total = progress ? progress.pullTotal + progress.pushTotal : 0;
          const done = progress ? progress.pullDone + progress.pushDone : 0;
          const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
          const speedText = formatSpeed(progress?.bytesPerSec);
          const volText = formatBytes(progress?.bytesTransferred);

          return (
            <div className="devx-sync-live-card">
              <div className="devx-sync-live-top">
                <div className="devx-sync-spinner" aria-hidden="true">
                  <svg className="devx-sync-spinner-svg" viewBox="0 0 36 36">
                    <circle className="devx-sync-spinner-track" cx="18" cy="18" r="15" />
                    <circle className="devx-sync-spinner-arc" cx="18" cy="18" r="15" />
                  </svg>
                  <span className="devx-sync-spinner-dot" />
                </div>

                <div className="devx-sync-live-head-text">
                  <div className="devx-sync-live-title">
                    {activePeerName ? `Обмен с ${activePeerName}` : 'Синхронизация хранилища'}
                  </div>
                  <div className="devx-sync-live-sub">
                    {progress?.label || 'Подготовка синхронизации...'}
                    {progress?.detail ? ` · ${progress.detail}` : ''}
                    {progress?.etaSec ? ` · ~${progress.etaSec} сек` : ''}
                  </div>
                </div>

                <div className="devx-sync-live-right">
                  {total > 0 && <span className="devx-sync-live-pct">{pct}%</span>}
                  <PillButton variant="outline" onClick={() => void cancelSync()}>
                    <IconPlayerStop size={14} />
                    <span>Отмена</span>
                  </PillButton>
                </div>
              </div>

              {/* 4-Stage Stepper */}
              <div className="devx-sync-steps">
                {phaseOrder.map((st, idx) => {
                  const stateCls =
                    idx < curPhaseIdx ? 'done' : idx === curPhaseIdx ? 'active' : '';
                  return (
                    <div key={st.id} className={`devx-sync-step ${stateCls}`}>
                      <span className="devx-sync-step-dot" />
                      <span>{st.title}</span>
                    </div>
                  );
                })}
              </div>

              {/* Progress Bar */}
              <div className="devx-sync-bar">
                {total > 0 ? (
                  <div className="devx-sync-bar-fill" style={{ width: `${pct}%` }} />
                ) : (
                  <div className="devx-sync-bar-indeterminate" />
                )}
              </div>

              {/* Telemetry Grid */}
              <div className="devx-sync-telemetry-grid">
                <div className="devx-sync-tele-item">
                  <IconGauge size={14} />
                  <span>Скорость</span>
                  <strong>{speedText}</strong>
                </div>
                <div className="devx-sync-tele-item">
                  <IconCloud size={14} />
                  <span>Объём</span>
                  <strong>{volText}</strong>
                </div>
                <div className="devx-sync-tele-item">
                  <IconArrowDown size={14} />
                  <span>Получено</span>
                  <strong>
                    {progress?.pullTotal
                      ? `${progress.pullDone}/${progress.pullTotal}`
                      : String(progress?.pullDone ?? 0)}
                  </strong>
                </div>
                <div className="devx-sync-tele-item">
                  <IconArrowUp size={14} />
                  <span>Отправлено</span>
                  <strong>
                    {progress?.pushTotal
                      ? `${progress.pushDone}/${progress.pushTotal}`
                      : String(progress?.pushDone ?? 0)}
                  </strong>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Paired Remote Devices */}
        {remoteDevices.length > 0 && (
          <div className="devx-sync-devices-list">
            {remoteDevices.map((d) => (
              <div key={d.did} className="devx-sync-device-card">
                <div className="devx-sync-device-icon">
                  <IconDeviceMobile size={18} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="devx-android-row-title">{d.name}</div>
                  <div className="devx-session-meta">
                    ID {d.did.slice(0, 8)}
                    {d.lastSeen ? ` · был в сети ${new Date(d.lastSeen).toLocaleString()}` : ''}
                  </div>
                </div>
                <PillButton
                  variant="ghost"
                  onClick={() => void removeRemoteDevice(d.did)}
                  title="Отключить и удалить телефон"
                >
                  <IconTrash size={14} />
                  <span>Удалить</span>
                </PillButton>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Selective Sync Categories Card */}
      <div className="devx-sync-cats-card">
        <button
          type="button"
          className={`devx-sync-cats-head ${catsOpen ? 'open' : ''}`}
          onClick={toggleCatsOpen}
        >
          <div style={{ textAlign: 'left', flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="devx-android-row-title">Что синхронизировать</span>
              <span className="devx-sync-badge">
                {enabledCatsCount} из {categoryRows.length}
              </span>
              <span className="devx-sync-badge">
                {direction === 'pull'
                  ? 'Телефон → ПК'
                  : direction === 'push'
                    ? 'ПК → Телефон'
                    : 'ПК ⇄ Телефон'}
              </span>
            </div>
            <div className="devx-session-meta">
              {direction === 'pull'
                ? 'Компьютер только копирует выбранные данные с телефона и ничего не отправляет обратно'
                : direction === 'push'
                  ? 'Компьютер только отправляет выбранные данные на телефон'
                  : 'Двусторонний обмен выбранных категорий между ПК и телефоном'}
            </div>
          </div>
          <IconChevronDown size={16} className="devx-sync-adv-chevron" />
        </button>

        <div className={`devx-sync-collapse ${catsOpen ? 'open' : ''}`}>
          <div className="devx-sync-collapse-inner">
            <div className="devx-sync-cats-body">
              <div className="devx-sync-dir-bar" role="radiogroup" aria-label="Направление синхронизации">
                <button
                  type="button"
                  className={`devx-sync-dir-btn ${direction === 'pull' ? 'active' : ''}`}
                  disabled={!connected}
                  onClick={() => void updateDirection('pull')}
                >
                  <IconArrowDown size={14} />
                  <span>Только с телефона на ПК</span>
                </button>
                <button
                  type="button"
                  className={`devx-sync-dir-btn ${direction === 'both' ? 'active' : ''}`}
                  disabled={!connected}
                  onClick={() => void updateDirection('both')}
                >
                  <IconRefresh size={14} />
                  <span>В обе стороны</span>
                </button>
                <button
                  type="button"
                  className={`devx-sync-dir-btn ${direction === 'push' ? 'active' : ''}`}
                  disabled={!connected}
                  onClick={() => void updateDirection('push')}
                >
                  <IconArrowUp size={14} />
                  <span>Только с ПК на телефон</span>
                </button>
              </div>

              <div className="devx-sync-cats-presets">
                <button
                  type="button"
                  className={`devx-chip-toggle ${enabledCatsCount === categoryRows.length ? 'active' : ''}`}
                  disabled={!connected}
                  onClick={() => void updateCategories(DEFAULT_CATEGORIES)}
                >
                  Включить всё
                </button>
                <button
                  type="button"
                  className={`devx-chip-toggle ${
                    categories.chats && enabledCatsCount === 1 ? 'active' : ''
                  }`}
                  disabled={!connected}
                  onClick={() =>
                    void updateCategories({
                      providers: false,
                      chats: true,
                      projects: false,
                      notebooks: false,
                      library: false,
                      persona: false,
                      memoryNotes: false,
                      memorySummary: false,
                      settings: false,
                    })
                  }
                >
                  Только чаты
                </button>
              </div>

              <div className="devx-android-group">
                {categoryRows.map((row, idx) => {
                  const on = categories[row.key];
                  return (
                    <div key={row.key}>
                      {idx > 0 && <div className="devx-android-divider" />}
                      <div className="devx-android-static-row">
                        <div style={{ flex: 1, minWidth: 0, paddingRight: 12 }}>
                          <div className="devx-android-row-title">{row.title}</div>
                          <div className="devx-session-meta">{row.sub}</div>
                        </div>
                        <AndroidSwitch
                          checked={on}
                          disabled={!connected}
                          onChange={(val) => void updateCategories({ [row.key]: val })}
                          label={row.title}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Advanced Cloud / Folder Sync */}
      <div className="devx-sync-adv-wrap">
        <button
          type="button"
          className={`devx-sync-adv-toggle ${advOpen ? 'open' : ''}`}
          onClick={toggleAdvOpen}
        >
          <span>Дополнительно: облако WebDAV, Syncthing или локальная папка</span>
          <IconChevronDown size={16} className="devx-sync-adv-chevron" />
        </button>

        <div className={`devx-sync-collapse ${advOpen ? 'open' : ''}`}>
          <div className="devx-sync-collapse-inner">
            <div className="devx-sync-adv-body">
            {/* Vault Status Row */}
            <div className="devx-android-group">
              <div className="devx-android-static-row devx-memory-row">
                <div>
                  <div className="devx-android-row-title">
                    {status?.configured
                      ? status.enabled
                        ? 'Автосинхронизация активна'
                        : 'Синхронизация по требованию (E2EE)'
                      : 'Хранилище не настроено'}
                  </div>
                  <div className="devx-session-meta">
                    {status?.vaultId
                      ? `Vault: ${status.vaultId.slice(0, 12)}… · Эпоха ${status.epoch}`
                      : 'Локальная папка или WebDAV-облако (без собственного сервера)'}
                    {status?.lastSyncAt
                      ? ` · последний синк ${new Date(status.lastSyncAt).toLocaleTimeString()}`
                      : ''}
                  </div>
                  {status?.lastError && <div className="devx-inline-error">{status.lastError}</div>}
                </div>

                <div className="devx-nb-actions-row">
                  {status?.configured && (
                    <>
                      <PillButton
                        variant="primary"
                        disabled={!connected || isSyncActive}
                        onClick={() => void runSyncNow()}
                      >
                        <IconRefresh size={14} className={isSyncActive ? 'devx-spin' : ''} />
                        <span>{isSyncActive ? 'Идёт синк…' : 'Синхронизировать'}</span>
                      </PillButton>
                      {status.enabled && (
                        <PillButton variant="outline" onClick={() => void disableSync()}>
                          <IconPlayerPause size={14} />
                          <span>Пауза</span>
                        </PillButton>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Backend Config Form */}
            <form
              className="devx-android-group"
              style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}
              onSubmit={(e) => void saveAndEnable(e)}
            >
              <div className="devx-nb-actions-row">
                <button
                  type="button"
                  className={`devx-chip-toggle ${backendType === 'folder' ? 'active' : ''}`}
                  onClick={() => setBackendType('folder')}
                >
                  <IconFolder size={14} />
                  <span>Локальная папка / Syncthing</span>
                </button>
                <button
                  type="button"
                  className={`devx-chip-toggle ${backendType === 'webdav' ? 'active' : ''}`}
                  onClick={() => setBackendType('webdav')}
                >
                  <IconCloud size={14} />
                  <span>WebDAV / Nextcloud</span>
                </button>
              </div>

              <DevxField
                label="Имя этого ПК (в журнале устройств)"
                value={deviceName}
                onChange={setDeviceName}
                placeholder="Например: Workstation"
              />

              {backendType === 'folder' ? (
                <DevxField
                  label="Путь к зашифрованному хранилищу"
                  value={folderPath}
                  onChange={setFolderPath}
                  placeholder="/home/user/Sync/DevXVault"
                />
              ) : (
                <>
                  <DevxField
                    label="URL сервера WebDAV"
                    value={davUrl}
                    onChange={setDavUrl}
                    placeholder="https://cloud.example.com/remote.php/dav/files/user/DevX"
                  />
                  <div className="devx-sync-two-col">
                    <DevxField
                      label="Логин"
                      value={davUser}
                      onChange={setDavUser}
                      placeholder="username"
                    />
                    <DevxField
                      label="Пароль / App Password"
                      type="password"
                      value={davPass}
                      onChange={setDavPass}
                      placeholder={
                        status?.backend?.type === 'webdav' && status.backend.hasPassword
                          ? '•••••••• (сохранён)'
                          : 'Пароль'
                      }
                    />
                  </div>
                </>
              )}

              <DevxField
                label="Пароль восстановления Recovery Passphrase (опционально)"
                type="password"
                value={passphrase}
                onChange={setPassphrase}
                placeholder="Для восстановления ключа SRK на новом устройстве"
              />

              <div className="devx-nb-form-foot">
                <PillButton variant="outline" disabled={!connected || busy} onClick={() => void testBackend()}>
                  Проверить подключение
                </PillButton>
                <PillButton type="submit" variant="primary" disabled={!connected || busy}>
                  Сохранить и включить
                </PillButton>
              </div>
            </form>

            {/* E2EE Pairing Export / Import */}
            <div className="devx-android-group" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div className="devx-android-row-title">Спаривание по коду Vault (SRK)</div>
                  <div className="devx-session-meta">
                    Передайте корневой ключ (SRK) другому ПК или телефону через общий WebDAV/папку.
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AndroidSwitch checked={includeCreds} onChange={setIncludeCreds} />
                    <span className="devx-session-meta">Включить пароль WebDAV</span>
                  </div>
                  <PillButton
                    variant="outline"
                    disabled={!status?.configured}
                    onClick={() => void generatePairing()}
                  >
                    <IconKey size={14} />
                    <span>Создать код</span>
                  </PillButton>
                </div>
              </div>

              {pairingExport && (
                <div className="devx-pair-box">
                  <div className="devx-sas-row">
                    <IconKey size={16} />
                    <span>Код сверки SAS:</span>
                    <strong className="devx-sas-digits">{pairingExport.sas}</strong>
                  </div>
                  <div className="devx-pair-code-row">
                    <code className="devx-pair-code">{pairingExport.code}</code>
                    <PillButton
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard?.writeText(pairingExport.code);
                        setCopiedPair(true);
                        window.setTimeout(() => setCopiedPair(false), 1500);
                      }}
                    >
                      {copiedPair ? <IconCheck size={14} /> : <IconCopy size={14} />}
                      <span>{copiedPair ? 'Скопировано' : 'Копировать'}</span>
                    </PillButton>
                  </div>
                </div>
              )}

              <div className="devx-android-divider" />

              <form
                style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
                onSubmit={(e) => void acceptPairing(e)}
              >
                <div className="devx-android-row-title">Подключиться к существующему vault</div>
                <DevxField
                  label="Код спаривания"
                  value={importCode}
                  onChange={setImportCode}
                  placeholder="Вставьте devx-sync1:..."
                />
                <div className="devx-sync-two-col">
                  <DevxField
                    label="Локальная папка (для folder-синхронизации)"
                    value={importFolder}
                    onChange={setImportFolder}
                    placeholder="/path/to/vault"
                  />
                  <DevxField
                    label="Пароль WebDAV (если не в коде)"
                    type="password"
                    value={importDavPass}
                    onChange={setImportDavPass}
                    placeholder="Пароль"
                  />
                </div>
                <div className="devx-nb-form-foot">
                  <PillButton
                    type="submit"
                    variant="primary"
                    disabled={!connected || busy || !importCode.trim()}
                  >
                    <IconLink size={14} />
                    <span>Подключить и синхронизировать</span>
                  </PillButton>
                </div>
              </form>
            </div>
          </div>
          </div>
        </div>
      </div>

      {err && <div className="devx-inline-error">{err}</div>}
    </div>
  );
}
