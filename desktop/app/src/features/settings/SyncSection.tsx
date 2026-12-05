import { useCallback, useEffect, useState } from 'react';
import {
  IconCheck,
  IconCloud,
  IconCopy,
  IconFolder,
  IconKey,
  IconLink,
  IconQrcode,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';

interface SyncStats {
  pulled: number;
  pushed: number;
  merged: number;
  blobsUp: number;
  blobsDown: number;
  at: number;
}

interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  deviceId: string | null;
  deviceName: string;
  vaultId: string | null;
  epoch: number;
  autoIntervalMs: number;
  backend:
    | { type: 'folder'; path: string }
    | { type: 'webdav'; url: string; user: string; hasPassword: boolean }
    | null;
  syncing: boolean;
  activePeerName?: string | null;
  progress?: {
    phase: 'counting' | 'pulling' | 'pushing' | 'applying' | 'done';
    label: string;
    pullTotal: number;
    pullDone: number;
    pushTotal: number;
    pushDone: number;
    merged: number;
  } | null;
  lastSyncAt: number | null;
  lastError: string | null;
  lastStats: SyncStats | null;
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
  const [notice, setNotice] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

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
    qrModules: boolean[][];
  } | null>(null);
  const [copiedRemoteUri, setCopiedRemoteUri] = useState(false);
  const [incomingPair, setIncomingPair] = useState<{
    id: number;
    name: string;
    sas: string;
    via: string;
  } | null>(null);
  const [activePeerName, setActivePeerName] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    phase: 'counting' | 'pulling' | 'pushing' | 'applying' | 'done';
    label: string;
    pullTotal: number;
    pullDone: number;
    pushTotal: number;
    pushDone: number;
    merged: number;
  } | null>(null);

  const [importCode, setImportCode] = useState('');
  const [importFolder, setImportFolder] = useState('');
  const [importDavPass, setImportDavPass] = useState('');

  const loadStatus = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const [res, remoteRes] = await Promise.all([
        client.call<{ status: SyncStatus }>('sync.status'),
        client.call<{ devices: Array<{ did: string; name: string; lastSeen?: number }> }>('remote.status').catch(() => null),
      ]);
      if (remoteRes?.devices) setRemoteDevices(remoteRes.devices);
      if (res?.status) {
        setStatus(res.status);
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
      } else if (ev?.e === 'sync.status' && ev.status) {
        setStatus(ev.status);
        if (!ev.status.syncing) {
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
          setNotice(`Синхронизация${dev} завершена: ↓ ${st.pulled}, ↑ ${st.pushed}, слияний ${st.merged}`);
        }
      }
    });
  }, [client]);

  const startRemoteQrPair = async () => {
    if (!client) return;
    setBusy(true);
    setErr(null);
    setNotice(null);
    try {
      const res = await client.call<{
        uri: string;
        expiresAt: number;
        qrModules: boolean[][];
        devices: Array<{ did: string; name: string; lastSeen?: number }>;
      }>('remote.pair', {}, 20_000);
      setRemoteQr({ uri: res.uri, expiresAt: res.expiresAt, qrModules: res.qrModules || [] });
      if (res.devices) setRemoteDevices(res.devices);
    } catch (error: any) {
      setErr(error?.message || 'Не удалось создать QR-код для телефона');
    } finally {
      setBusy(false);
    }
  };

  const removeRemoteDevice = async (did: string) => {
    if (!client) return;
    try {
      const res = await client.call<{ devices: Array<{ did: string; name: string; lastSeen?: number }> }>('remote.device.remove', { did });
      if (res?.devices) setRemoteDevices(res.devices);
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
      setNotice('Синхронизация отменена');
    } catch {}
  };

  const respondPair = async (ok: boolean) => {
    if (!client || !incomingPair) return;
    try {
      await client.call('remote.pair.decision', { id: incomingPair.id, ok });
      setIncomingPair(null);
      if (ok) {
        setRemoteQr(null);
        setNotice('Телефон подключён! Теперь на телефоне можно нажать «Синхронизировать».');
      } else {
        setNotice('Запрос подключения отклонён.');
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
    setNotice(null);
    setErr(null);
    try {
      const res = await client.call<{ ok: boolean; detail?: string }>('sync.test', {
        backend: buildBackendPayload(),
      });
      if (res.ok) setNotice(`Подключение успешно (${res.detail || 'OK'})`);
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
    setNotice(null);
    setErr(null);
    try {
      const res = await client.call<{ status: SyncStatus }>('sync.configure', {
        backend: buildBackendPayload(),
        deviceName: deviceName.trim() || undefined,
        passphrase: passphrase || undefined,
        enabled: true,
      });
      setStatus(res.status);
      setNotice('Хранилище синхронизации настроено (E2EE DXS1).');
      const synced = await client.call<{ stats: SyncStats; status: SyncStatus }>('sync.now', {}, 60_000);
      setStatus(synced.status);
      setNotice(
        `Синхронизация завершена: получено ${synced.stats.pulled}, отправлено ${synced.stats.pushed}.`,
      );
    } catch (error: any) {
      setErr(error?.message || 'Не удалось настроить синхронизацию');
    } finally {
      setBusy(false);
    }
  };

  const runSyncNow = async () => {
    if (!client) return;
    setBusy(true);
    setNotice(null);
    setErr(null);
    try {
      const res = await client.call<{ stats: SyncStats; status: SyncStatus }>('sync.now', {}, 60_000);
      setStatus(res.status);
      setNotice(
        `Готово: получено ${res.stats.pulled}, отправлено ${res.stats.pushed}, объединено ${res.stats.merged}.`,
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
    setNotice(null);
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
      setNotice(
        `Устройство подключено! Получено записей: ${res.stats.pulled}, блобов: ${res.stats.blobsDown}.`,
      );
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
      setNotice('Автосинхронизация выключена.');
    } catch {}
  };

  return (
    <div className="devx-personal-stack">
      <div className="devx-android-section-label">Прямая синхронизация с телефоном (по QR-коду, как Remote)</div>

      <div className="devx-android-group devx-skill-form">
        <div className="devx-android-static-row devx-memory-row">
          <div>
            <div className="devx-android-row-title">
              {activePeerName ? `Синхронизация с ${activePeerName}` : 'Подключение без облака и лишних программ'}
            </div>
            <div className="devx-session-meta">
              {remoteDevices.length > 0
                ? `Привязано устройств: ${remoteDevices.length}`
                : 'Отсканируй QR-код телефоном в DevX → Настройки → Синхронизация'}
            </div>
          </div>
          <button
            type="button"
            className="devx-btn-primary"
            disabled={!connected || busy}
            onClick={() => void startRemoteQrPair()}
          >
            <IconQrcode size={15} />
            <span>{remoteQr ? 'Обновить QR-код' : 'Показать QR-код для телефона'}</span>
          </button>
        </div>

        {(busy || status?.syncing || progress) && (() => {
          const total = progress ? progress.pullTotal + progress.pushTotal : 0;
          const done = progress ? progress.pullDone + progress.pushDone : 0;
          const left = Math.max(0, total - done);
          const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="devx-sync-stats-row" style={{ alignItems: 'center' }}>
                <span>
                  {activePeerName ? `Телефон: ${activePeerName} · ` : ''}
                  {progress?.label || 'Подготовка синхронизации...'}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>{total > 0 ? `${pct}%` : '...'}</span>
                  <button type="button" className="devx-ghost-pill" onClick={() => void cancelSync()}>
                    Отмена
                  </button>
                </div>
              </div>
              {total > 0 ? (
                <div className="devx-sync-bar">
                  <div className="devx-sync-bar-fill" style={{ width: `${pct}%` }} />
                </div>
              ) : (
                <div className="devx-sync-bar" />
              )}
              {progress && (
                <div className="devx-sync-stats-row">
                  <span>Получено: {progress.pullDone}/{progress.pullTotal}</span>
                  <span>Отправлено: {progress.pushDone}/{progress.pushTotal}</span>
                  <span>Осталось: {left}</span>
                </div>
              )}
            </div>
          );
        })()}

        {remoteDevices.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {remoteDevices.map((d) => (
              <div key={d.did} className="devx-android-static-row" style={{ padding: '6px 10px' }}>
                <div>
                  <div className="devx-android-row-title">{d.name}</div>
                  <div className="devx-session-meta">
                    ID {d.did.slice(0, 8)}
                    {d.lastSeen ? ` · ${new Date(d.lastSeen).toLocaleString()}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="devx-ghost-pill"
                  onClick={() => void removeRemoteDevice(d.did)}
                  title="Отключить и удалить телефон"
                >
                  <IconTrash size={14} />
                  <span>Удалить</span>
                </button>
              </div>
            ))}
          </div>
        )}

        {incomingPair && (
          <div className="devx-pair-box">
            <div className="devx-android-row-title">Подключается телефон: {incomingPair.name}</div>
            <div className="devx-sas-row">
              <IconKey size={16} />
              <span>Сверь код с экраном телефона:</span>
              <strong className="devx-sas-digits">{incomingPair.sas}</strong>
            </div>
            <div className="devx-nb-actions-row">
              <button type="button" className="devx-btn-primary" onClick={() => void respondPair(true)}>
                Подтвердить
              </button>
              <button type="button" className="devx-ghost-pill" onClick={() => void respondPair(false)}>
                Отклонить
              </button>
            </div>
          </div>
        )}

        {remoteQr && (
          <div className="devx-pair-box">
            {remoteQr.qrModules.length > 0 && (
              <div style={{ background: '#ffffff', padding: 12, borderRadius: 12, width: 'fit-content' }}>
                <svg
                  width={200}
                  height={200}
                  viewBox={`0 0 ${remoteQr.qrModules[0].length} ${remoteQr.qrModules.length}`}
                  shapeRendering="crispEdges"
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
                      dark ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#000000" /> : null,
                    ),
                  )}
                </svg>
              </div>
            )}
            <div className="devx-pair-code-row">
              <code className="devx-pair-code">{remoteQr.uri}</code>
              <button
                type="button"
                className="devx-ghost-pill"
                onClick={() => {
                  void navigator.clipboard?.writeText(remoteQr.uri);
                  setCopiedRemoteUri(true);
                  window.setTimeout(() => setCopiedRemoteUri(false), 1500);
                }}
              >
                {copiedRemoteUri ? <IconCheck size={14} /> : <IconCopy size={14} />}
                <span>{copiedRemoteUri ? 'Скопировано' : 'Копировать'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <details>
        <summary className="devx-android-section-label" style={{ cursor: 'pointer' }}>
          Дополнительно: облако WebDAV или локальная папка
        </summary>
        <div className="devx-personal-stack" style={{ marginTop: 10 }}>
      <div className="devx-android-section-label">Сквозная синхронизация v1 (E2EE)</div>

      <div className="devx-android-group">
        <div className="devx-android-static-row devx-memory-row">
          <div>
            <div className="devx-android-row-title">
              {status?.configured
                ? status.enabled
                  ? 'Синхронизация активна'
                  : 'Синхронизация на паузе'
                : 'Хранилище не настроено'}
            </div>
            <div className="devx-session-meta">
              {status?.vaultId ? `Vault: ${status.vaultId.slice(0, 12)}… · Эпоха ${status.epoch}` : 'Без своего сервера: WebDAV или локальная папка (Syncthing)'}
              {status?.lastSyncAt
                ? ` · Последний синк: ${new Date(status.lastSyncAt).toLocaleTimeString()}`
                : ''}
            </div>
            {status?.lastError && <div className="devx-inline-error">{status.lastError}</div>}
          </div>

          <div className="devx-nb-actions-row">
            {status?.configured && (
              <>
                <button
                  type="button"
                  className="devx-btn-primary"
                  disabled={!connected || busy || status.syncing}
                  onClick={() => void runSyncNow()}
                >
                  <IconRefresh size={14} className={busy || status.syncing ? 'devx-spin' : ''} />
                  <span>{busy || status.syncing ? 'Синк…' : 'Синхронизировать'}</span>
                </button>
                {status.enabled && (
                  <button
                    type="button"
                    className="devx-ghost-pill"
                    onClick={() => void disableSync()}
                    title="Приостановить"
                  >
                    <IconTrash size={14} />
                    <span>Пауза</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <form className="devx-android-group devx-skill-form" onSubmit={(e) => void saveAndEnable(e)}>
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

        <input
          type="text"
          className="devx-input"
          placeholder="Имя этого ПК (для журнала устройств)"
          value={deviceName}
          onChange={(e) => setDeviceName(e.target.value)}
        />

        {backendType === 'folder' ? (
          <input
            type="text"
            className="devx-input"
            placeholder="/home/user/Sync/DevXVault"
            value={folderPath}
            onChange={(e) => setFolderPath(e.target.value)}
          />
        ) : (
          <>
            <input
              type="url"
              className="devx-input"
              placeholder="https://cloud.example.com/remote.php/dav/files/user/DevX"
              value={davUrl}
              onChange={(e) => setDavUrl(e.target.value)}
            />
            <div className="devx-nb-card-inputs">
              <input
                type="text"
                className="devx-input"
                placeholder="Логин"
                value={davUser}
                onChange={(e) => setDavUser(e.target.value)}
              />
              <input
                type="password"
                className="devx-input"
                placeholder={
                  status?.backend?.type === 'webdav' && status.backend.hasPassword
                    ? '•••••••• (сохранён)'
                    : 'Пароль / App Password'
                }
                value={davPass}
                onChange={(e) => setDavPass(e.target.value)}
              />
            </div>
          </>
        )}

        <input
          type="password"
          className="devx-input"
          placeholder="Пароль восстановления Recovery Passphrase (необязательно)"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
        />

        <div className="devx-nb-form-foot">
          <button
            type="button"
            className="devx-ghost-pill"
            disabled={!connected || busy}
            onClick={() => void testBackend()}
          >
            Проверить
          </button>
          <button type="submit" className="devx-btn-primary" disabled={!connected || busy}>
            Сохранить и включить
          </button>
        </div>
      </form>

      <div className="devx-android-section-label">Спаривание устройств (Код + 6 цифр SAS)</div>

      <div className="devx-android-group devx-skill-form">
        <div className="devx-nb-cards-bar">
          <div className="devx-session-meta">
            Подключите телефон или другой ПК с тем же корневым ключом (SRK).
          </div>
          <div className="devx-nb-actions-row">
            <label className="devx-nb-switch">
              <input
                type="checkbox"
                checked={includeCreds}
                onChange={(e) => setIncludeCreds(e.target.checked)}
              />
              <span>Включить пароль WebDAV</span>
            </label>
            <button
              type="button"
              className="devx-ghost-pill"
              disabled={!status?.configured}
              onClick={() => void generatePairing()}
            >
              <IconQrcode size={15} />
              <span>Создать код спаривания</span>
            </button>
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
              <button
                type="button"
                className="devx-ghost-pill"
                onClick={() => {
                  void navigator.clipboard?.writeText(pairingExport.code);
                  setCopiedPair(true);
                  window.setTimeout(() => setCopiedPair(false), 1500);
                }}
              >
                {copiedPair ? <IconCheck size={14} /> : <IconCopy size={14} />}
                <span>{copiedPair ? 'Скопировано' : 'Копировать'}</span>
              </button>
            </div>
          </div>
        )}

        <div className="devx-android-divider" />

        <form className="devx-personal-stack" onSubmit={(e) => void acceptPairing(e)}>
          <div className="devx-android-row-title">Подключиться к существующему vault</div>
          <input
            type="text"
            className="devx-input"
            placeholder="Вставьте devx-sync1:..."
            value={importCode}
            onChange={(e) => setImportCode(e.target.value)}
          />
          <div className="devx-nb-card-inputs">
            <input
              type="text"
              className="devx-input"
              placeholder="Локальная папка (если синхронизация через папку)"
              value={importFolder}
              onChange={(e) => setImportFolder(e.target.value)}
            />
            <input
              type="password"
              className="devx-input"
              placeholder="Пароль WebDAV (если не включён в код)"
              value={importDavPass}
              onChange={(e) => setImportDavPass(e.target.value)}
            />
          </div>
          <div className="devx-nb-form-foot">
            <button
              type="submit"
              className="devx-btn-primary"
              disabled={!connected || busy || !importCode.trim()}
            >
              <IconLink size={14} />
              <span>Подключить и синхронизировать</span>
            </button>
          </div>
        </form>
      </div>
        </div>
      </details>

      {notice && <div className="devx-feed-notice">{notice}</div>}
      {err && <div className="devx-inline-error">{err}</div>}
    </div>
  );
}
