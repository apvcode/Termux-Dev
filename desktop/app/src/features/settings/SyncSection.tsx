import { useCallback, useEffect, useState } from 'react';
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconChevronDown,
  IconCloud,
  IconCopy,
  IconDeviceDesktop,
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
import { LangId, localeFor, tr, trStatic, useAppLang } from '../../i18n';
import { AndroidSwitch, DevxField, PillButton, SettingsToast } from './SettingsPrimitives';
import { HelpTooltip } from '../../components/HelpTooltip';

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
  liveSync?: boolean;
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
  if (b < 1024) return trStatic('{0} Б', b);
  if (b < 1024 * 1024) return trStatic('{0} КБ', (b / 1024).toFixed(1));
  return trStatic('{0} МБ', (b / (1024 * 1024)).toFixed(2));
}

function formatSpeed(bps: number | undefined): string {
  const s = Math.max(0, Number(bps) || 0);
  if (s === 0) return '—';
  if (s < 1024) return trStatic('{0} Б/с', s);
  if (s < 1024 * 1024) return trStatic('{0} КБ/с', (s / 1024).toFixed(1));
  return trStatic('{0} МБ/с', (s / (1024 * 1024)).toFixed(2));
}

function localizeSyncProgressLabel(lang: LangId, progress: SyncProgressState | null): string {
  const raw = progress?.label;
  if (!raw) return tr(lang, 'Подготовка синхронизации...');
  return tr(lang, raw);
}

function localizeSyncDetail(lang: LangId, detail: string | undefined): string {
  if (!detail) return '';
  const m = detail.match(/^(\d+)\s+файлов$/);
  if (m) return ` · ${tr(lang, '{0} файлов', m[1])}`;
  return ` · ${detail}`;
}

export function SyncSection({
  client,
  connected,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
}) {
  const lang = useAppLang();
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
  const [liveSync, setLiveSync] = useState(false);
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
        setLiveSync(Boolean(res.status.liveSync));
        if (res.status.categories) setCategories({ ...DEFAULT_CATEGORIES, ...res.status.categories });
        setActivePeerName(res.status.activePeerName || null);
        setProgress(
          (res.status.syncing || res.status.activePeerName) && res.status.progress
            ? res.status.progress
            : null,
        );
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
          name: String(ev.name || tr(lang, 'Телефон')),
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
        if (typeof ev.status.liveSync === 'boolean') setLiveSync(ev.status.liveSync);
        if (ev.status.activePeerName) {
          setActivePeerName(ev.status.activePeerName);
        }
        if (!ev.status.syncing && !ev.status.activePeerName) {
          setProgress(null);
        }
      } else if (ev?.e === 'sync.progress' && ev.progress) {
        if (ev.progress.phase === 'done') setProgress(null);
        else setProgress(ev.progress);
      } else if (ev?.e === 'sync.updated') {
        setProgress(null);
        setActivePeerName(null);
        if (ev.status) {
          setStatus(ev.status);
          if (typeof ev.status.liveSync === 'boolean') setLiveSync(ev.status.liveSync);
        }
        void client
          .call<{ devices: Array<{ did: string; name: string; lastSeen?: number }> }>('remote.status')
          .then((r) => {
            if (r?.devices) setRemoteDevices(r.devices);
          })
          .catch(() => {});
        const st = ev.stats;
        if (st) {
          const dev = ev.deviceName ? ` (${ev.deviceName})` : '';
          showNotice(
            tr(lang, 'Синхронизация{0}: ↓ {1}, ↑ {2}, слияний {3}', dev, st.pulled, st.pushed, st.merged),
          );
        }
      }
    });
  }, [client, lang, showNotice]);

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
      setErr(error?.message || tr(lang, 'Не удалось создать QR-код для телефона'));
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
      showNotice(tr(lang, 'Устройство отключено и удалено'));
    } catch (error: any) {
      setErr(error?.message || tr(lang, 'Не удалось удалить устройство'));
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
      showNotice(tr(lang, 'Синхронизация остановлена'));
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
        showNotice(tr(lang, 'Телефон «{0}» успешно подключён!', name));
      } else {
        showNotice(tr(lang, 'Запрос подключения отклонён'));
      }
      void loadStatus();
    } catch (error: any) {
      setErr(error?.message || tr(lang, 'Не удалось ответить на запрос'));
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
      if (res.ok) showNotice(tr(lang, 'Подключение успешно ({0})', res.detail || 'OK'));
      else setErr(res.detail || tr(lang, 'Проверка не пройдена'));
    } catch (error: any) {
      setErr(error?.message || tr(lang, 'Ошибка проверки подключения'));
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
      showNotice(tr(lang, 'Хранилище настроено: ↓ {0}, ↑ {1}', synced.stats.pulled, synced.stats.pushed));
    } catch (error: any) {
      setErr(error?.message || tr(lang, 'Не удалось настроить синхронизацию'));
    } finally {
      setBusy(false);
    }
  };

  const runSyncNow = async () => {
    if (!client) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await client.call<{ stats: SyncStats; status: SyncStatus; notifiedPeers?: number }>(
        'sync.now',
        {},
        60_000,
      );
      setStatus(res.status);
      if (res.notifiedPeers && res.notifiedPeers > 0) {
        if (res.status?.activePeerName) setActivePeerName(res.status.activePeerName);
        showNotice(
          tr(
            lang,
            'Запрос синхронизации отправлен на телефон (↓ {0}, ↑ {1})',
            res.stats.pulled,
            res.stats.pushed,
          ),
        );
      } else {
        setActivePeerName(res.status?.activePeerName || null);
        showNotice(
          tr(
            lang,
            'Синхронизация завершена: ↓ {0}, ↑ {1}, слияний {2}',
            res.stats.pulled,
            res.stats.pushed,
            res.stats.merged,
          ),
        );
      }
    } catch (error: any) {
      setErr(error?.message || tr(lang, 'Ошибка синхронизации'));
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
      setErr(error?.message || tr(lang, 'Не удалось создать код спаривания'));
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
      showNotice(tr(lang, 'Подключено! Получено записей: {0}, медиа: {1}', res.stats.pulled, res.stats.blobsDown));
    } catch (error: any) {
      setErr(error?.message || tr(lang, 'Не удалось подключиться по коду'));
    } finally {
      setBusy(false);
    }
  };

  const disableSync = async () => {
    if (!client) return;
    try {
      const res = await client.call<{ status: SyncStatus }>('sync.disable', { clearConfig: false });
      setStatus(res.status);
      showNotice(tr(lang, 'Автосинхронизация приостановлена'));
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
          ? tr(lang, 'Режим: только копировать с телефона на ПК')
          : nextDir === 'push'
            ? tr(lang, 'Режим: только отправлять с ПК на телефон')
            : tr(lang, 'Режим: двусторонняя синхронизация');
      showNotice(label);
    } catch {
      setErr(tr(lang, 'Не удалось изменить направление синхронизации'));
    }
  };

  const toggleLiveSync = async (next: boolean) => {
    setLiveSync(next);
    if (!client) return;
    try {
      const res = await client.call<{ status: SyncStatus }>('sync.live.set', { liveSync: next });
      if (res?.status) {
        setStatus(res.status);
        if (typeof res.status.liveSync === 'boolean') setLiveSync(res.status.liveSync);
      }
    } catch {
      setLiveSync(!next);
      setErr(tr(lang, 'Не удалось сохранить настройки'));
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
      setErr(tr(lang, 'Не удалось сохранить выбор категорий синхронизации'));
    }
  };

  const categoryRows: Array<{
    key: keyof SyncCategories;
    title: string;
    sub: string;
  }> = [
    { key: 'chats', title: tr(lang, 'Чаты и переписки'), sub: tr(lang, 'Диалоги, ветки и вложения в сообщениях') },
    { key: 'projects', title: tr(lang, 'Проекты'), sub: tr(lang, 'Системные инструкции и привязки чатов') },
    { key: 'notebooks', title: tr(lang, 'Блокноты'), sub: tr(lang, 'Учёба, источники, флеш-карточки и карты понятий') },
    { key: 'library', title: tr(lang, 'Библиотека файлов'), sub: tr(lang, 'Загруженные документы, изображения и артефакты') },
    { key: 'providers', title: tr(lang, 'Провайдеры и ключи'), sub: tr(lang, 'Подключения к ИИ, модели и зашифрованные API-ключи') },
    { key: 'persona', title: tr(lang, 'Характер и навыки'), sub: tr(lang, 'Стиль ответов, черты личности и свои навыки') },
    { key: 'memoryNotes', title: tr(lang, 'Записи в памяти'), sub: tr(lang, 'Сохранённые факты и заметки о вас') },
    { key: 'memorySummary', title: tr(lang, 'Сводка памяти'), sub: tr(lang, 'Общее резюме памяти и предпочтений') },
    { key: 'settings', title: tr(lang, 'Общие настройки'), sub: tr(lang, 'Язык, тема оформления, лимит и контекст') },
  ];
  const enabledCatsCount = categoryRows.filter((r) => categories[r.key]).length;

  const isSyncActive = Boolean(busy || status?.syncing || progress || activePeerName);
  const phaseOrder: Array<{ id: SyncProgressState['phase']; title: string }> = [
    { id: 'counting', title: tr(lang, 'Подготовка') },
    { id: 'pulling', title: tr(lang, 'Получение') },
    { id: 'pushing', title: tr(lang, 'Отправка') },
    { id: 'applying', title: tr(lang, 'Применение') },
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
              <h3 className="devx-sync-hero-title">{tr(lang, 'Прямая синхронизация с телефоном')}</h3>
              <span className={`devx-sync-badge ${remoteDevices.length > 0 ? 'ready' : ''}`}>
                {remoteDevices.length > 0 ? tr(lang, 'Устройств: {0}', remoteDevices.length) : tr(lang, 'По Wi-Fi / Relay E2EE')}
              </span>
            </div>
            <p className="devx-sync-hero-sub">
              {tr(lang, 'Без облаков и сторонних программ: отсканируйте QR-код на телефоне в DevX → Настройки → Синхронизация.')} </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {remoteDevices.length > 0 && (
              <PillButton
                variant="outline"
                disabled={!connected || isSyncActive}
                onClick={() => void runSyncNow()}
                title={tr(lang, 'Синхронизировать с телефоном')}
              >
                <IconRefresh size={15} className={isSyncActive ? 'devx-spin' : ''} />
                <span>{isSyncActive ? tr(lang, 'Синхронизация…') : tr(lang, 'Синхронизировать')}</span>
              </PillButton>
            )}
            <PillButton
              variant="primary"
              disabled={!connected || qrLoading}
              onClick={() => void startRemoteQrPair()}
            >
              <IconQrcode size={15} className={qrLoading ? 'devx-spin' : ''} />
              <span>
                {qrLoading
                  ? tr(lang, 'Генерация…')
                  : remoteQr
                    ? tr(lang, 'Обновить QR')
                    : tr(lang, 'Показать QR-код')}
              </span>
            </PillButton>
          </div>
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
                <div className="devx-sync-incoming-title">{tr(lang, 'Запрос подключения: {0}', incomingPair.name)}</div>
                <div className="devx-session-meta">
                  {tr(lang, 'Сверьте 6-значный код безопасности с экраном телефона ({0})', incomingPair.via || 'E2EE')}
                </div>
              </div>
            </div>

            <div className="devx-sync-sas-grid" aria-label={tr(lang, 'Код сверки {0}', incomingPair.sas)}>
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
                <span>{tr(lang, 'Отклонить')}</span>
              </PillButton>
              <PillButton variant="primary" onClick={() => void respondPair(true)}>
                <IconShieldCheck size={15} />
                <span>{tr(lang, 'Подтвердить подключение')}</span>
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
                </div>
              )}
              <div className="devx-sync-qr-timer">
                <div className="devx-sync-qr-timer-bar">
                  <div className="devx-sync-qr-timer-fill" style={{ width: `${qrRemainPct}%` }} />
                </div>
                <span className="devx-session-meta">
                  {qrRemainSec > 0 ? tr(lang, 'Код действует ещё {0} сек', qrRemainSec) : tr(lang, 'Срок QR-кода истёк — обновите')}
                </span>
              </div>
            </div>

            <div className="devx-sync-qr-side">
              <div className="devx-sync-qr-side-title">{tr(lang, 'Как подключить телефон')}</div>
              <ol className="devx-sync-qr-steps">
                <li>{tr(lang, 'Откройте DevX на телефоне → Настройки → Синхронизация.')}</li>
                <li>{tr(lang, 'Нажмите «Подключить ПК» и наведите камеру на QR-код.')}</li>
                <li>{tr(lang, 'Подтвердите 6-значный код безопасности здесь.')}</li>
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
                  <span>{copiedRemoteUri ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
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
          const pullActive =
            direction !== 'push' &&
            (curPhase === 'pulling' || (progress?.pullDone ?? 0) > 0 || (curPhase === 'counting' && !progress));
          const pushActive =
            direction !== 'pull' && (curPhase === 'pushing' || (progress?.pushDone ?? 0) > 0);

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
                    {activePeerName ? tr(lang, 'Обмен с {0}', activePeerName) : tr(lang, 'Синхронизация хранилища')}
                  </div>
                  <div className="devx-sync-live-sub">
                    {localizeSyncProgressLabel(lang, progress)}
                    {localizeSyncDetail(lang, progress?.detail)}
                    {progress?.etaSec ? tr(lang, ' · ~{0} сек', progress.etaSec) : ''}
                  </div>
                </div>

                <div className="devx-sync-live-right">
                  {total > 0 && <span className="devx-sync-live-pct">{pct}%</span>}
                  <PillButton variant="outline" onClick={() => void cancelSync()}>
                    <IconPlayerStop size={14} />
                    <span>{tr(lang, 'Отмена')}</span>
                  </PillButton>
                </div>
              </div>

              {/* Bidirectional Phone <-> PC Transfer Animation */}
              <div className="devx-sync-flow-strip" aria-hidden="true">
                <div className={`devx-sync-flow-node${pullActive || pushActive ? ' active' : ''}`}>
                  <IconDeviceMobile size={16} />
                  <span>{activePeerName || tr(lang, 'Телефон')}</span>
                </div>
                <div className="devx-sync-flow-lanes">
                  <div
                    className={`devx-sync-flow-lane in${pullActive ? ' active' : ''}`}
                    title={tr(lang, 'Получение с телефона')}
                  >
                    <span className="devx-sync-flow-tag">↓ {progress?.pullDone ?? 0}</span>
                    <div className="devx-sync-flow-rail">
                      <span className="devx-sync-packet d1" />
                      <span className="devx-sync-packet d2" />
                      <span className="devx-sync-packet d3" />
                    </div>
                  </div>
                  <div
                    className={`devx-sync-flow-lane out${pushActive ? ' active' : ''}`}
                    title={tr(lang, 'Отправка на телефон')}
                  >
                    <div className="devx-sync-flow-rail">
                      <span className="devx-sync-packet d1" />
                      <span className="devx-sync-packet d2" />
                      <span className="devx-sync-packet d3" />
                    </div>
                    <span className="devx-sync-flow-tag">↑ {progress?.pushDone ?? 0}</span>
                  </div>
                </div>
                <div className={`devx-sync-flow-node${pullActive || pushActive ? ' active' : ''}`}>
                  <IconDeviceDesktop size={16} />
                  <span>{status?.deviceName || tr(lang, 'ПК')}</span>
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
                  <span>{tr(lang, 'Скорость')}</span>
                  <strong>{speedText}</strong>
                </div>
                <div className="devx-sync-tele-item">
                  <IconCloud size={14} />
                  <span>{tr(lang, 'Объём')}</span>
                  <strong>{volText}</strong>
                </div>
                <div className={`devx-sync-tele-item${pullActive ? ' active-in' : ''}`}>
                  <IconArrowDown size={14} />
                  <span>{tr(lang, 'Получено')}</span>
                  <strong>
                    {progress?.pullTotal
                      ? `${progress.pullDone}/${progress.pullTotal}`
                      : String(progress?.pullDone ?? 0)}
                  </strong>
                </div>
                <div className={`devx-sync-tele-item${pushActive ? ' active-out' : ''}`}>
                  <IconArrowUp size={14} />
                  <span>{tr(lang, 'Отправлено')}</span>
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
                    {d.lastSeen ? tr(lang, ' · был в сети {0}', new Date(d.lastSeen).toLocaleString(localeFor(lang))) : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <PillButton
                    variant="outline"
                    disabled={!connected || isSyncActive}
                    onClick={() => void runSyncNow()}
                    title={tr(lang, 'Синхронизировать с телефоном')}
                  >
                    <IconRefresh size={14} className={isSyncActive ? 'devx-spin' : ''} />
                    <span>{tr(lang, 'Синхронизировать')}</span>
                  </PillButton>
                  <PillButton
                    variant="ghost"
                    onClick={() => void removeRemoteDevice(d.did)}
                    title={tr(lang, 'Отключить и удалить телефон')}
                  >
                    <IconTrash size={14} />
                    <span>{tr(lang, 'Удалить')}</span>
                  </PillButton>
                </div>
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
              <span className="devx-android-row-title">{tr(lang, 'Что синхронизировать')}</span>
              <span className="devx-sync-badge">
                {tr(lang, '{0} из {1}', enabledCatsCount, categoryRows.length)}
              </span>
              <span className="devx-sync-badge">
                {direction === 'pull'
                  ? tr(lang, 'Телефон → ПК')
                  : direction === 'push'
                    ? tr(lang, 'ПК → Телефон')
                    : tr(lang, 'ПК ⇄ Телефон')}
              </span>
            </div>
            <div className="devx-session-meta">
              {direction === 'pull'
                ? tr(lang, 'Компьютер только копирует выбранные данные с телефона и ничего не отправляет обратно')
                : direction === 'push'
                  ? tr(lang, 'Компьютер только отправляет выбранные данные на телефон')
                  : tr(lang, 'Двусторонний обмен выбранных категорий между ПК и телефоном')}
            </div>
          </div>
          <IconChevronDown size={16} className="devx-sync-adv-chevron" />
        </button>

        <div className={`devx-sync-collapse ${catsOpen ? 'open' : ''}`}>
          <div className="devx-sync-collapse-inner">
            <div className="devx-sync-cats-body">
              <div className="devx-android-group">
                <div className="devx-android-static-row">
                  <div style={{ flex: 1, minWidth: 0, paddingRight: 12 }}>
                    <div className="devx-android-row-title devx-title-with-tip">
                      <span>{tr(lang, 'Мгновенная синхронизация')}</span>
                      <HelpTooltip
                        title={tr(lang, 'Мгновенная синхронизация')}
                        text={tr(lang, 'Автоматически отправляет новые сообщения, чаты, проекты и блокноты на телефон сразу после изменений, не дожидаясь ручного запуска синхронизации.')}
                      />
                    </div>
                    <div className="devx-session-meta">
                      {tr(lang, 'Сразу отправлять новые чаты, сообщения, проекты, блокноты и файлы на телефон при любых изменениях')}
                    </div>
                  </div>
                  <AndroidSwitch
                    checked={liveSync}
                    disabled={!connected}
                    onChange={(val) => void toggleLiveSync(val)}
                    label={tr(lang, 'Мгновенная синхронизация')}
                  />
                </div>
              </div>

              <div className="devx-sync-dir-bar" role="radiogroup" aria-label={tr(lang, 'Направление синхронизации')}>
                <button
                  type="button"
                  className={`devx-sync-dir-btn ${direction === 'pull' ? 'active' : ''}`}
                  disabled={!connected}
                  onClick={() => void updateDirection('pull')}
                >
                  <IconArrowDown size={14} />
                  <span>{tr(lang, 'Только с телефона на ПК')}</span>
                </button>
                <button
                  type="button"
                  className={`devx-sync-dir-btn ${direction === 'both' ? 'active' : ''}`}
                  disabled={!connected}
                  onClick={() => void updateDirection('both')}
                >
                  <IconRefresh size={14} />
                  <span>{tr(lang, 'В обе стороны')}</span>
                </button>
                <button
                  type="button"
                  className={`devx-sync-dir-btn ${direction === 'push' ? 'active' : ''}`}
                  disabled={!connected}
                  onClick={() => void updateDirection('push')}
                >
                  <IconArrowUp size={14} />
                  <span>{tr(lang, 'Только с ПК на телефон')}</span>
                </button>
              </div>

              <div className="devx-sync-cats-presets">
                <button
                  type="button"
                  className={`devx-chip-toggle ${enabledCatsCount === categoryRows.length ? 'active' : ''}`}
                  disabled={!connected}
                  onClick={() => void updateCategories(DEFAULT_CATEGORIES)}
                >
                  {tr(lang, 'Включить всё')} </button>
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
                  {tr(lang, 'Только чаты')} </button>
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
          <span>{tr(lang, 'Дополнительно: облако WebDAV, Syncthing или локальная папка')}</span>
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
                        ? tr(lang, 'Автосинхронизация активна')
                        : tr(lang, 'Синхронизация по требованию (E2EE)')
                      : tr(lang, 'Хранилище не настроено')}
                  </div>
                  <div className="devx-session-meta">
                    {status?.vaultId
                      ? tr(lang, 'Vault: {0}… · Эпоха {1}', status.vaultId.slice(0, 12), status.epoch)
                      : tr(lang, 'Локальная папка или WebDAV-облако (без собственного сервера)')}
                    {status?.lastSyncAt
                      ? tr(lang, ' · последний синк {0}', new Date(status.lastSyncAt).toLocaleTimeString(localeFor(lang)))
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
                        <span>{isSyncActive ? tr(lang, 'Идёт синк…') : tr(lang, 'Синхронизировать')}</span>
                      </PillButton>
                      {status.enabled && (
                        <PillButton variant="outline" onClick={() => void disableSync()}>
                          <IconPlayerPause size={14} />
                          <span>{tr(lang, 'Пауза')}</span>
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
                  <span>{tr(lang, 'Локальная папка / Syncthing')}</span>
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
                label={tr(lang, 'Имя этого ПК (в журнале устройств)')}
                value={deviceName}
                onChange={setDeviceName}
                placeholder={tr(lang, 'Например: Workstation')}
              />

              {backendType === 'folder' ? (
                <DevxField
                  label={tr(lang, 'Путь к зашифрованному хранилищу')}
                  value={folderPath}
                  onChange={setFolderPath}
                  placeholder="/home/user/Sync/DevXVault"
                />
              ) : (
                <>
                  <DevxField
                    label={tr(lang, 'URL сервера WebDAV')}
                    value={davUrl}
                    onChange={setDavUrl}
                    placeholder="https://cloud.example.com/remote.php/dav/files/user/DevX"
                  />
                  <div className="devx-sync-two-col">
                    <DevxField
                      label={tr(lang, 'Логин')}
                      value={davUser}
                      onChange={setDavUser}
                      placeholder="username"
                    />
                    <DevxField
                      label={tr(lang, 'Пароль / App Password')}
                      type="password"
                      value={davPass}
                      onChange={setDavPass}
                      placeholder={
                        status?.backend?.type === 'webdav' && status.backend.hasPassword
                          ? tr(lang, '•••••••• (сохранён)')
                          : tr(lang, 'Пароль')
                      }
                    />
                  </div>
                </>
              )}

              <DevxField
                label={tr(lang, 'Пароль восстановления Recovery Passphrase (опционально)')}
                type="password"
                value={passphrase}
                onChange={setPassphrase}
                placeholder={tr(lang, 'Для восстановления ключа SRK на новом устройстве')}
              />

              <div className="devx-nb-form-foot">
                <PillButton variant="outline" disabled={!connected || busy} onClick={() => void testBackend()}>
                  {tr(lang, 'Проверить подключение')} </PillButton>
                <PillButton type="submit" variant="primary" disabled={!connected || busy}>
                  {tr(lang, 'Сохранить и включить')} </PillButton>
              </div>
            </form>

            {/* E2EE Pairing Export / Import */}
            <div className="devx-android-group" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div className="devx-android-row-title devx-title-with-tip">
                    <span>{tr(lang, 'Спаривание по коду Vault (SRK)')}</span>
                    <HelpTooltip
                      title={tr(lang, 'Код спаривания Vault (SRK)')}
                      text={tr(lang, 'SRK — корневой ключ шифрования (end-to-end). Код позволяет безопасно подключить второй ПК или телефон к тому же зашифрованному хранилищу без передачи открытых данных.')}
                    />
                  </div>
                  <div className="devx-session-meta">
                    {tr(lang, 'Передайте корневой ключ (SRK) другому ПК или телефону через общий WebDAV/папку.')} </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AndroidSwitch checked={includeCreds} onChange={setIncludeCreds} />
                    <span className="devx-session-meta">{tr(lang, 'Включить пароль WebDAV')}</span>
                  </div>
                  <PillButton
                    variant="outline"
                    disabled={!status?.configured}
                    onClick={() => void generatePairing()}
                  >
                    <IconKey size={14} />
                    <span>{tr(lang, 'Создать код')}</span>
                  </PillButton>
                </div>
              </div>

              {pairingExport && (
                <div className="devx-pair-box">
                  <div className="devx-sas-row">
                    <IconKey size={16} />
                    <span>{tr(lang, 'Код сверки SAS:')}</span>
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
                      <span>{copiedPair ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
                    </PillButton>
                  </div>
                </div>
              )}

              <div className="devx-android-divider" />

              <form
                style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
                onSubmit={(e) => void acceptPairing(e)}
              >
                <div className="devx-android-row-title">{tr(lang, 'Подключиться к существующему vault')}</div>
                <DevxField
                  label={tr(lang, 'Код спаривания')}
                  value={importCode}
                  onChange={setImportCode}
                  placeholder={tr(lang, 'Вставьте devx-sync1:...')}
                />
                <div className="devx-sync-two-col">
                  <DevxField
                    label={tr(lang, 'Локальная папка (для folder-синхронизации)')}
                    value={importFolder}
                    onChange={setImportFolder}
                    placeholder="/path/to/vault"
                  />
                  <DevxField
                    label={tr(lang, 'Пароль WebDAV (если не в коде)')}
                    type="password"
                    value={importDavPass}
                    onChange={setImportDavPass}
                    placeholder={tr(lang, 'Пароль')}
                  />
                </div>
                <div className="devx-nb-form-foot">
                  <PillButton
                    type="submit"
                    variant="primary"
                    disabled={!connected || busy || !importCode.trim()}
                  >
                    <IconLink size={14} />
                    <span>{tr(lang, 'Подключить и синхронизировать')}</span>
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
