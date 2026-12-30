import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconArrowBackUp,
  IconChevronRight,
  IconCloudUpload,
  IconFilePlus,
  IconFolderOff,
  IconLock,
  IconMessageOff,
  IconTrash,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { isTauriRuntime, pickOpenPath, pickSavePath, saveBytesWithDialog } from '../../api/saveFile';
import { localeFor, tr, useAppLang } from '../../i18n';
import { useAgentStore } from '../../stores/agentStore';
import { useChatStore } from '../../stores/chatStore';
import { useNotebookStore } from '../../stores/notebookStore';
import { BackupProgressCard, type BackupProgressState } from './BackupProgressCard';
import { HelpTooltip } from '../../components/HelpTooltip';
import {
  AndroidModal,
  AndroidSwitch,
  ChoiceModal,
  DevxField,
  PillButton,
  SubScreenHeader,
} from './SettingsPrimitives';

interface TrashItem {
  id: string;
  kind: 'chat' | 'project' | 'notebook';
  title: string;
  deletedAt: number;
  expiresAt: number;
}

type LockScope = 'chats' | 'app' | 'all';
type LockTimeout = '0' | '30' | '60' | '300';

const TIMEOUT_LABELS: Record<LockTimeout, string> = {
  '0': 'Сразу',
  '30': '30 секунд',
  '60': '1 минуту',
  '300': '5 минут',
};

function readBool(key: string, def = false): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? def : v === '1';
  } catch {
    return def;
  }
}

function readStr(key: string, def = ''): string {
  try {
    return localStorage.getItem(key) ?? def;
  } catch {
    return def;
  }
}

function writePref(key: string, val: string): void {
  try {
    localStorage.setItem(key, val);
  } catch {}
}

/**
 * Hash PIN with SHA-256 so plaintext is never stored in localStorage.
 * Note: UI App Lock enforcement is not yet wired to a lock screen / backend gate.
 */
async function hashPinSha256(pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`devx-lock-v1:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `sha256:${hex}`;
}

export function DataSecuritySection({
  client,
  connected,
  onError,
  onNotice,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
}) {
  const lang = useAppLang();
  const [sub, setSub] = useState<'root' | 'lock' | 'trash'>('root');

  // Security / App Lock
  const [lockEnabled, setLockEnabled] = useState(() => Boolean(readStr('devx.lock.pin')));
  const [lockScope, setLockScope] = useState<LockScope>(
    () => (readStr('devx.lock.scope', 'chats') as LockScope) || 'chats',
  );
  const [lockTimeout, setLockTimeout] = useState<LockTimeout>(
    () => (readStr('devx.lock.timeout', '0') as LockTimeout) || '0',
  );
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pin1, setPin1] = useState('');
  const [pin2, setPin2] = useState('');
  const [timeoutOpen, setTimeoutOpen] = useState(false);

  // Auto-backup & WebDAV preferences (synced in localStorage)
  const [autoBackupOn, setAutoBackupOn] = useState(() => readBool('devx.backup.auto'));
  const [webDavUrl, setWebDavUrl] = useState(() => readStr('devx.backup.webdav.url'));
  const [webDavLogin, setWebDavLogin] = useState(() => readStr('devx.backup.webdav.login'));
  const [weeklyKeys, setWeeklyKeys] = useState(() => readBool('devx.backup.weeklyKeys'));
  const [weeklyLean, setWeeklyLean] = useState(() => readBool('devx.backup.weeklyLean'));
  const [webDavOpen, setWebDavOpen] = useState(false);
  const [davUrlDraft, setDavUrlDraft] = useState('');
  const [davLoginDraft, setDavLoginDraft] = useState('');
  const [davPassDraft, setDavPassDraft] = useState('');
  const [davError, setDavError] = useState<string | null>(null);
  const [weeklyPwdOpen, setWeeklyPwdOpen] = useState(false);
  const [wkPwd1, setWkPwd1] = useState('');
  const [wkPwd2, setWkPwd2] = useState('');

  // Manual backup / restore
  const [exportOpen, setExportOpen] = useState(false);
  const [exportPass1, setExportPass1] = useState('');
  const [exportPass2, setExportPass2] = useState('');
  const [exporting, setExporting] = useState(false);
  const [backupProgress, setBackupProgress] = useState<BackupProgressState | null>(null);
  const [backupProgressMode, setBackupProgressMode] = useState<'export' | 'inspect' | 'restore' | null>(null);
  const [backupStartedAt, setBackupStartedAt] = useState(0);
  const [pendingImport, setPendingImport] = useState<any | null>(null);
  const [pendingZip, setPendingZip] = useState<{
    sourcePath?: string;
    base64?: string;
    hasSecrets: boolean;
    source: 'desktop' | 'android';
    manifest: { version?: string; at?: number };
    preview: { chats?: number; projects?: number; memoryFiles?: number; skills?: number; attachments?: number };
  } | null>(null);
  const [importPass, setImportPass] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!client) return;
    return client.addGlobalListener((ev: any) => {
      if (ev?.e === 'backup.progress') {
        setBackupProgress({
          mode: ev.mode ?? 'export',
          phase: ev.phase ?? 'pack',
          doneFiles: Number(ev.doneFiles ?? 0),
          totalFiles: Number(ev.totalFiles ?? 0),
          doneBytes: Number(ev.doneBytes ?? 0),
          totalBytes: Number(ev.totalBytes ?? 0),
        });
      }
    });
  }, [client]);

  // Trash
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [emptyTrashOpen, setEmptyTrashOpen] = useState(false);

  // Clear all data
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const loadTrash = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ items: TrashItem[] }>('data.trash.list');
      setTrashItems(res.items ?? []);
    } catch {}
  }, [client, connected]);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  const clearAllData = async () => {
    if (!client || !connected || clearingAll) return;
    setClearingAll(true);
    setClearError(null);
    try {
      await client.call<{ ok: boolean }>('data.clearAll', { confirm: true }, 60_000);
      useChatStore.getState().clearActiveChat();
      useChatStore.getState().setChats([]);
      useChatStore.getState().setProjects([]);
      useChatStore.getState().setActiveProjectId(null);
      useNotebookStore.getState().clearActiveNotebook();
      useNotebookStore.getState().setNotebooks([]);
      useAgentStore.getState().clearSession();
      useAgentStore.getState().setCommands([]);
      try {
        for (const k of Object.keys(localStorage)) {
          if (k.startsWith('devx.') || k.startsWith('devx:')) {
            localStorage.removeItem(k);
          }
        }
      } catch {}
      setConfirmClearOpen(false);
      window.location.reload();
    } catch (err: any) {
      const msg = err?.message ?? tr(lang, 'Не удалось удалить данные');
      setClearError(msg);
      onError(msg);
    } finally {
      setClearingAll(false);
    }
  };

  const runExport = async (withKeys: boolean) => {
    if (!client || !connected || exporting) return;
    const password = withKeys ? exportPass1 : undefined;
    if (withKeys && (!password || password.length < 4 || password !== exportPass2)) return;

    const defaultName = `devx-backup-${new Date().toISOString().slice(0, 10)}.zip`;
    let targetPath: string | undefined;
    if (isTauriRuntime()) {
      const picked = await pickSavePath(defaultName, 'DevX Backup', ['zip']);
      if (!picked) return;
      targetPath = picked;
    }

    setExportOpen(false);
    setExporting(true);
    setBackupProgress(null);
    setBackupProgressMode('export');
    setBackupStartedAt(Date.now());
    try {
      const res = await client.call<{
        ok?: boolean;
        path?: string;
        base64?: string;
        filename?: string;
        bytes?: number;
        hasSecrets?: boolean;
      }>('data.backup.exportZip', {
        ...(targetPath ? { targetPath } : {}),
        ...(password ? { password } : {}),
        includeKeys: withKeys,
      }, 300_000);

      if (!targetPath && res.base64) {
        const bin = atob(res.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        await saveBytesWithDialog(bytes, res.filename || defaultName, 'application/zip', 'DevX Backup', ['zip']);
      }
      onNotice(tr(lang, 'Копия сохранена.'));
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Копию сохранить не удалось.'));
    } finally {
      setExporting(false);
      setBackupProgressMode(null);
      setBackupProgress(null);
    }
  };

  const inspectZipSource = async (params: { sourcePath?: string; base64?: string }) => {
    if (!client || !connected) return;
    setImportError(null);
    setImportPass('');
    setBackupProgress(null);
    setBackupProgressMode('inspect');
    setBackupStartedAt(Date.now());
    try {
      const res = await client.call<{
        manifest: { version?: string; at?: number };
        hasSecrets: boolean;
        source: 'desktop' | 'android';
        preview: { chats?: number; projects?: number; memoryFiles?: number; skills?: number; attachments?: number };
      }>('data.backup.inspectZip', params, 120_000);
      setPendingZip({
        ...params,
        hasSecrets: Boolean(res.hasSecrets),
        source: res.source === 'android' ? 'android' : 'desktop',
        manifest: res.manifest ?? {},
        preview: res.preview ?? {},
      });
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Это не копия DevX или файл повреждён.'));
    } finally {
      setBackupProgressMode(null);
      setBackupProgress(null);
    }
  };

  const openRestorePicker = async () => {
    if (isTauriRuntime()) {
      const picked = await pickOpenPath('DevX Backup', ['zip', 'json']);
      if (!picked) return;
      if (picked.toLowerCase().endsWith('.zip')) {
        await inspectZipSource({ sourcePath: picked });
      } else {
        onError(tr(lang, 'Выберите архив .zip (или переключитесь на выбор файла JSON).'));
      }
      return;
    }
    restoreInputRef.current?.click();
  };

  const handleImportFile = async (file: File) => {
    try {
      if (file.name.toLowerCase().endsWith('.zip')) {
        const buf = new Uint8Array(await file.arrayBuffer());
        let binary = '';
        for (let i = 0; i < buf.length; i += 0x8000) {
          binary += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        }
        await inspectZipSource({ base64: btoa(binary) });
        return;
      }
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
        onError(tr(lang, 'Это не копия DevX или файл повреждён.'));
        return;
      }
      setPendingImport(parsed);
    } catch {
      onError(tr(lang, 'Это не копия DevX или файл повреждён.'));
    }
  };

  const confirmImportZip = async () => {
    if (!client || !connected || !pendingZip || importing) return;
    if (pendingZip.hasSecrets && importPass.length < 4) {
      setImportError(tr(lang, 'Введите пароль для расшифровки ключей (от 4 символов).'));
      return;
    }
    setImportError(null);
    setImporting(true);
    setBackupProgress(null);
    setBackupStartedAt(Date.now());
    try {
      await client.call('data.backup.importZip', {
        ...(pendingZip.sourcePath ? { sourcePath: pendingZip.sourcePath } : {}),
        ...(pendingZip.base64 ? { base64: pendingZip.base64 } : {}),
        ...(pendingZip.hasSecrets ? { password: importPass } : {}),
      }, 300_000);
      setPendingZip(null);
      window.location.reload();
    } catch (err: any) {
      const msg = String(err?.message ?? '');
      if (msg.includes('WRONG_PASSWORD')) {
        setImportError(tr(lang, 'Неверный пароль. Данные не изменены.'));
      } else {
        setImportError(msg || tr(lang, 'Не удалось восстановить копию.'));
      }
    } finally {
      setImporting(false);
    }
  };

  const confirmImport = async () => {
    if (!client || !connected || !pendingImport || importing) return;
    setImporting(true);
    try {
      await client.call('data.backup.import', { backup: pendingImport });
      setPendingImport(null);
      window.location.reload();
    } catch (err: any) {
      onError(err?.message ?? tr(lang, 'Не удалось восстановить копию.'));
    } finally {
      setImporting(false);
    }
  };

  // ── Sub-screen: App Lock
  if (sub === 'lock') {
    const scopeIdx = lockScope === 'chats' ? 0 : lockScope === 'app' ? 1 : 2;
    const statusText = !lockEnabled
      ? tr(lang, 'Включите, чтобы ваши чаты оставались приватными.')
      : lockScope === 'chats'
        ? tr(lang, 'Закрытые чаты открываются по коду.')
        : lockScope === 'app'
          ? tr(lang, 'Devx открывается по коду.')
          : tr(lang, 'Devx и закрытые чаты открываются по коду.');

    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader title={tr(lang, 'Блокировка приложения')} onBack={() => setSub('root')} />

        <div className="devx-padlock-hero">
          <div className={`devx-padlock-glyph${lockEnabled ? ' locked' : ''}`}>
            <IconLock size={54} stroke={1.6} />
          </div>
          <div style={{ fontSize: 18, fontWeight: 500 }}>{tr(lang, 'Блокировка приложения')}</div>
          <div className="devx-hint-caption" style={{ maxWidth: 400 }}>
            {statusText}
          </div>
        </div>

        <div className="devx-android-group">
          <div
            className="devx-android-row"
            role="button"
            tabIndex={0}
            onClick={() => {
              if (lockEnabled) {
                setLockEnabled(false);
                writePref('devx.lock.pin', '');
                onNotice(tr(lang, 'Блокировка выключена.'));
              } else {
                setPin1('');
                setPin2('');
                setPinModalOpen(true);
              }
            }}
          >
            <div>
              <div className="devx-android-row-title">{tr(lang, 'Блокировка приложения')}</div>
              <div className="devx-session-meta">{tr(lang, 'Код при открытии приложения')}</div>
            </div>
            <AndroidSwitch
              checked={lockEnabled}
              onChange={(next) => {
                if (!next) {
                  setLockEnabled(false);
                  writePref('devx.lock.pin', '');
                  onNotice(tr(lang, 'Блокировка выключена.'));
                } else {
                  setPin1('');
                  setPin2('');
                  setPinModalOpen(true);
                }
              }}
              label={tr(lang, 'Блокировка приложения')}
            />
          </div>
        </div>

        {lockEnabled && (
          <div className="devx-settings-pane-enter" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="devx-android-sec-label">{tr(lang, 'Что блокировать')}</div>
            <div className="devx-seg3">
              <div className="devx-seg3-thumb" style={{ transform: `translateX(${scopeIdx * 100}%)` }} />
              {(['chats', 'app', 'all'] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  className={`devx-seg3-btn${lockScope === sc ? ' active' : ''}`}
                  onClick={() => {
                    setLockScope(sc);
                    writePref('devx.lock.scope', sc);
                  }}
                >
                  {sc === 'chats' ? tr(lang, 'Чаты') : sc === 'app' ? tr(lang, 'Приложение') : tr(lang, 'Всё')}
                </button>
              ))}
            </div>

            <div className="devx-android-group">
              <button
                type="button"
                className="devx-android-row"
                onClick={() => {
                  setPin1('');
                  setPin2('');
                  setPinModalOpen(true);
                }}
              >
                <span className="devx-android-row-title">{tr(lang, 'Сменить код')}</span>
                <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
              </button>
              <div className="devx-android-divider" />
              <button
                type="button"
                className="devx-android-row"
                onClick={() => setTimeoutOpen(true)}
              >
                <span className="devx-android-row-title">{tr(lang, 'Блокировать через')}</span>
                <span className="devx-android-row-right">
                  <span className="devx-android-row-val">{tr(lang, TIMEOUT_LABELS[lockTimeout])}</span>
                  <IconChevronRight size={19} stroke={1.8} />
                </span>
              </button>
            </div>

            <div className="devx-hint-caption">
              {tr(lang, 'Отдельный чат можно закрыть из его меню: он открывается этим же кодом.')} </div>
            <div className="devx-hint-caption">
              {tr(lang, 'Код восстановить нельзя. Если вы его забыли, поможет только сброс данных приложения.')} </div>
          </div>
        )}

        <AndroidModal
          open={pinModalOpen}
          title={lockEnabled ? tr(lang, 'Сменить код') : tr(lang, 'Новый 6-значный код')}
          onClose={() => setPinModalOpen(false)}
          width={380}
        >
          <DevxField
            label={tr(lang, 'Код (6 цифр)')}
            type="password"
            maxChars={6}
            autoFocus
            value={pin1}
            onChange={(v) => setPin1(v.replace(/\D+/g, ''))}
          />
          <DevxField
            label={tr(lang, 'Повторите код')}
            type="password"
            maxChars={6}
            value={pin2}
            onChange={(v) => setPin2(v.replace(/\D+/g, ''))}
          />
          <PillButton
            variant="primary"
            fullWidth
            disabled={pin1.length !== 6 || pin1 !== pin2}
            onClick={() => {
              void hashPinSha256(pin1)
                .then((hashed) => {
                  writePref('devx.lock.pin', hashed);
                  setLockEnabled(true);
                  setPinModalOpen(false);
                  onNotice(tr(lang, 'Код сохранён.'));
                })
                .catch(() => {
                  onError(tr(lang, 'Не удалось сохранить код.'));
                });
            }}
          >
            {tr(lang, 'Сохранить')} </PillButton>
        </AndroidModal>

        <ChoiceModal<LockTimeout>
          open={timeoutOpen}
          title={tr(lang, 'Блокировать через')}
          selected={lockTimeout}
          options={[
            { id: '0', label: tr(lang, 'Сразу') },
            { id: '30', label: tr(lang, '30 секунд') },
            { id: '60', label: tr(lang, '1 минуту') },
            { id: '300', label: tr(lang, '5 минут') },
          ]}
          onSelect={(v) => {
            setLockTimeout(v);
            writePref('devx.lock.timeout', v);
          }}
          onClose={() => setTimeoutOpen(false)}
        />
      </div>
    );
  }

  // ── Sub-screen: Trash
  if (sub === 'trash') {
    const restoreItem = async (id: string) => {
      if (!client || !connected) return;
      try {
        const res = await client.call<{ items: TrashItem[] }>('data.trash.restore', { id });
        setTrashItems(res.items ?? []);
        onNotice(tr(lang, 'Восстановлено.'));
      } catch (err: any) {
        onError(err?.message ?? tr(lang, 'Не удалось восстановить'));
      }
    };

    const deleteItemForever = async (id: string) => {
      if (!client || !connected) return;
      try {
        const res = await client.call<{ items: TrashItem[] }>('data.trash.delete', { id });
        setTrashItems(res.items ?? []);
      } catch (err: any) {
        onError(err?.message ?? tr(lang, 'Не удалось удалить'));
      }
    };

    const emptyAll = async () => {
      if (!client || !connected) return;
      try {
        await client.call('data.trash.empty');
        setTrashItems([]);
        setEmptyTrashOpen(false);
        onNotice(tr(lang, 'Корзина очищена.'));
      } catch (err: any) {
        onError(err?.message ?? tr(lang, 'Не удалось очистить корзину'));
      }
    };

    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader title={tr(lang, 'Корзина')} onBack={() => setSub('root')} />
        <div className="devx-hint-caption">
          {tr(lang, 'Удалённые чаты, проекты и блокноты хранятся здесь 30 дней, их можно вернуть.')} </div>

        {trashItems.length === 0 ? (
          <div className="devx-empty-note">{tr(lang, 'Корзина пуста')}</div>
        ) : (
          <>
            <div className="devx-android-group">
              {trashItems.map((it, idx) => {
                const daysLeft = Math.max(
                  1,
                  Math.ceil((it.expiresAt - Date.now()) / (24 * 60 * 60 * 1000)),
                );
                const kindLabel =
                  it.kind === 'chat' ? tr(lang, 'Чат') : it.kind === 'notebook' ? tr(lang, 'Блокнот') : tr(lang, 'Проект');
                const Icon = it.kind === 'chat' ? IconMessageOff : IconFolderOff;
                return (
                  <div key={`${it.kind}-${it.id}`}>
                    {idx > 0 && <div className="devx-android-divider" />}
                    <div className="devx-android-static-row" style={{ flexWrap: 'wrap', gap: 12 }}>
                      <span className="devx-android-row-left" style={{ flex: 1 }}>
                        <span className="devx-android-row-icon">
                          <Icon size={20} stroke={1.8} />
                        </span>
                        <div>
                          <div className="devx-android-row-title">{it.title}</div>
                          <div className="devx-session-meta">
                            {tr(lang, '{0} · осталось дней: {1}', kindLabel, daysLeft)}
                          </div>
                        </div>
                      </span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <PillButton variant="primary" onClick={() => void restoreItem(it.id)}>
                          {tr(lang, 'Вернуть')} </PillButton>
                        <PillButton variant="outline" onClick={() => void deleteItemForever(it.id)}>
                          {tr(lang, 'Удалить навсегда')} </PillButton>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <PillButton variant="outline" fullWidth onClick={() => setEmptyTrashOpen(true)}>
              {tr(lang, 'Очистить корзину')} </PillButton>
          </>
        )}

        <AndroidModal
          open={emptyTrashOpen}
          title={tr(lang, 'Очистить корзину')}
          onClose={() => setEmptyTrashOpen(false)}
          width={380}
        >
          <div className="devx-hint-caption" style={{ padding: 0 }}>
            {tr(lang, 'Всё из корзины удалится навсегда вместе с файлами. Отменить нельзя.')} </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
            <PillButton variant="danger" fullWidth onClick={() => void emptyAll()}>
              {tr(lang, 'Удалить навсегда')} </PillButton>
            <PillButton variant="outline" fullWidth onClick={() => setEmptyTrashOpen(false)}>
              {tr(lang, 'Отмена')} </PillButton>
          </div>
        </AndroidModal>
      </div>
    );
  }

  // ── Root Data & Security Screen (1:1 DataScreen.kt)
  const davHost = webDavUrl
    ? (() => {
        try {
          const u = new URL(webDavUrl);
          return `${u.host}${u.pathname}`;
        } catch {
          return webDavUrl;
        }
      })()
    : '';
  const exportPwdValid =
    (!exportPass1 && !exportPass2) || (exportPass1.length >= 4 && exportPass1 === exportPass2);

  return (
    <div className="devx-settings-stack" style={{ gap: 14 }}>
      <h2 className="devx-settings-page-title">{tr(lang, 'Данные и защита')}</h2>

      {/* Безопасность */}
      <div className="devx-android-sec-label">{tr(lang, 'Безопасность')}</div>
      <div className="devx-android-group">
        <button type="button" className="devx-android-row" onClick={() => setSub('lock')}>
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconLock size={20} stroke={1.8} />
            </span>
            <span className="devx-android-row-title">{tr(lang, 'Блокировка приложения')}</span>
          </span>
          <span className="devx-android-row-right">
            <span className="devx-android-row-val">{lockEnabled ? tr(lang, 'Вкл.') : tr(lang, 'Выкл.')}</span>
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>
      </div>

      {/* Автокопия */}
      <div className="devx-android-sec-label">{tr(lang, 'Автокопия')}</div>
      <div className="devx-android-group">
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => {
            const next = !autoBackupOn;
            setAutoBackupOn(next);
            writePref('devx.backup.auto', next ? '1' : '0');
            onNotice(next ? tr(lang, 'Еженедельная автокопия включена.') : tr(lang, 'Автокопия выключена.'));
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title devx-title-with-tip">
              <span>{tr(lang, 'Автокопия')}</span>
              <HelpTooltip
                title={tr(lang, 'Автокопия')}
                text={tr(lang, 'Раз в неделю автоматически сохраняет резервную копию ваших чатов, блокнотов, памяти и настроек в локальную папку (или WebDAV, если подключён).')}
              />
            </div>
            <div className="devx-session-meta">
              {autoBackupOn
                ? tr(lang, 'Раз в неделю в папку ~/.devx/backups')
                : tr(lang, 'Выключено: раз в неделю копия сохраняется в выбранную папку')}
            </div>
          </div>
          <AndroidSwitch
            checked={autoBackupOn}
            onChange={(next) => {
              setAutoBackupOn(next);
              writePref('devx.backup.auto', next ? '1' : '0');
            }}
            label={tr(lang, 'Автокопия')}
          />
        </div>

        <div className="devx-android-divider" />

        <button
          type="button"
          className="devx-android-row"
          onClick={() => {
            setDavUrlDraft(webDavUrl);
            setDavLoginDraft(webDavLogin);
            setDavPassDraft('');
            setDavError(null);
            setWebDavOpen(true);
          }}
        >
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconCloudUpload size={20} stroke={1.8} />
            </span>
            <div>
              <div className="devx-android-row-title">{tr(lang, 'Копия в папку WebDAV')}</div>
              <div className="devx-session-meta">
                {webDavUrl
                  ? tr(lang, 'Загружается на {0}', davHost)
                  : tr(lang, 'Nextcloud, NAS или любой сервер WebDAV: недельная копия загружается и туда')}
              </div>
            </div>
          </span>
          <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
        </button>

        {(autoBackupOn || Boolean(webDavUrl)) && (
          <>
            <div className="devx-android-divider" />
            <div
              className="devx-android-row"
              role="button"
              tabIndex={0}
              onClick={() => {
                if (weeklyKeys) {
                  setWeeklyKeys(false);
                  writePref('devx.backup.weeklyKeys', '0');
                } else {
                  setWkPwd1('');
                  setWkPwd2('');
                  setWeeklyPwdOpen(true);
                }
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="devx-android-row-title devx-title-with-tip">
                  <span>{tr(lang, 'Ключи в еженедельной копии')}</span>
                  <HelpTooltip
                    title={tr(lang, 'Ключи в копии')}
                    text={tr(lang, 'Включает API-ключи провайдеров в зашифрованный архив под отдельным паролем. Без этой опции при восстановлении ключи нужно будет ввести заново.')}
                  />
                </div>
                <div className="devx-session-meta">
                  {tr(lang, 'Закрыты паролем, который хранится в локальном хранилище этого устройства')} </div>
              </div>
              <AndroidSwitch
                checked={weeklyKeys}
                onChange={(next) => {
                  if (!next) {
                    setWeeklyKeys(false);
                    writePref('devx.backup.weeklyKeys', '0');
                  } else {
                    setWkPwd1('');
                    setWkPwd2('');
                    setWeeklyPwdOpen(true);
                  }
                }}
                label={tr(lang, 'Ключи в еженедельной копии')}
              />
            </div>

            <div className="devx-android-divider" />

            <div
              className="devx-android-row"
              role="button"
              tabIndex={0}
              onClick={() => {
                const next = !weeklyLean;
                setWeeklyLean(next);
                writePref('devx.backup.weeklyLean', next ? '1' : '0');
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="devx-android-row-title devx-title-with-tip">
                  <span>{tr(lang, 'Лёгкая еженедельная копия')}</span>
                  <HelpTooltip
                    title={tr(lang, 'Лёгкая копия')}
                    text={tr(lang, 'Исключает тяжёлые вложения (фото, видео и большие файлы), чтобы архив создавался быстрее и занимал меньше места. Все тексты, настройки и память сохраняются.')}
                  />
                </div>
                <div className="devx-session-meta">
                  {tr(lang, 'Без прикреплённых фото, видео и файлов (чаты, блокноты, память и настройки остаются)')} </div>
              </div>
              <AndroidSwitch
                checked={weeklyLean}
                onChange={(next) => {
                  setWeeklyLean(next);
                  writePref('devx.backup.weeklyLean', next ? '1' : '0');
                }}
                label={tr(lang, 'Лёгкая еженедельная копия')}
              />
            </div>
          </>
        )}
      </div>

      {/* Копия вручную */}
      <div className="devx-android-sec-label">{tr(lang, 'Копия вручную')}</div>
      <div className="devx-android-group">
        <button
          type="button"
          className="devx-android-row"
          onClick={() => {
            setExportPass1('');
            setExportPass2('');
            setExportOpen(true);
          }}
        >
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconFilePlus size={20} stroke={1.8} />
            </span>
            <div>
              <div className="devx-android-row-title">{tr(lang, 'Сделать резервную копию')}</div>
              <div className="devx-session-meta">
                {tr(lang, 'Чаты, проекты, память, навыки, настройки и (с паролем) ключи в одном файле')} </div>
            </div>
          </span>
        </button>

        <div className="devx-android-divider" />

        <button
          type="button"
          className="devx-android-row"
          onClick={() => void openRestorePicker()}
        >
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconArrowBackUp size={20} stroke={1.8} />
            </span>
            <div>
              <div className="devx-android-row-title">{tr(lang, 'Восстановить из копии')}</div>
              <div className="devx-session-meta">{tr(lang, 'Берёт файл, сохранённый раньше')}</div>
            </div>
          </span>
        </button>
      </div>

      {/* Удалённое */}
      <div className="devx-android-sec-label">{tr(lang, 'Удалённое')}</div>
      <div className="devx-android-group">
        <button type="button" className="devx-android-row" onClick={() => setSub('trash')}>
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconFolderOff size={20} stroke={1.8} />
            </span>
            <span className="devx-android-row-title">{tr(lang, 'Корзина')}</span>
          </span>
          <span className="devx-android-row-right">
            {trashItems.length > 0 && (
              <span className="devx-android-row-val">{tr(lang, 'Элементов: {0}', trashItems.length)}</span>
            )}
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>
      </div>

      {/* Полная очистка данных */}
      <div className="devx-android-sec-label">{tr(lang, 'Очистка')}</div>
      <div className="devx-android-group">
        <button
          type="button"
          className="devx-android-row"
          disabled={!connected || clearingAll}
          onClick={() => {
            setClearError(null);
            setConfirmClearOpen(true);
          }}
        >
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon" style={{ color: 'var(--devx-danger)' }}>
              <IconTrash size={20} stroke={1.8} />
            </span>
            <div>
              <div className="devx-android-row-title" style={{ color: 'var(--devx-danger)' }}>
                {tr(lang, 'Удалить все данные')}
              </div>
              <div className="devx-session-meta">
                {tr(lang, 'Удаляет абсолютно всё: чаты, проекты, блокноты, библиотеку, память, навыки, характер, сессии агента, провайдеры с API-ключами и настройки.')}
              </div>
            </div>
          </span>
        </button>
      </div>

      <input
        ref={restoreInputRef}
        type="file"
        accept=".zip,.json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleImportFile(f);
        }}
      />

      {/* WebDAV Dialog */}
      <AndroidModal
        open={webDavOpen}
        title={tr(lang, 'Копия в папку WebDAV')}
        onClose={() => setWebDavOpen(false)}
        width={430}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {tr(lang, 'Адрес папки (https), ваш логин и пароль. Копия кладётся в эту папку, четыре новейшие остаются.')} </div>
        <DevxField label={tr(lang, 'Адрес папки (https://…)')} autoFocus value={davUrlDraft} onChange={setDavUrlDraft} />
        <DevxField label={tr(lang, 'Логин')} value={davLoginDraft} onChange={setDavLoginDraft} />
        <DevxField label={tr(lang, 'Пароль')} type="password" value={davPassDraft} onChange={setDavPassDraft} />
        {davError && (
          <div className="devx-hint-caption" style={{ color: 'var(--devx-danger)', padding: 0 }}>
            {davError}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <PillButton
            variant="primary"
            fullWidth
            onClick={() => {
              const u = davUrlDraft.trim();
              if (!u.startsWith('https://')) {
                setDavError(tr(lang, 'Адрес должен начинаться с https:// (пароль нельзя отправлять открытым текстом).'));
                return;
              }
              setWebDavUrl(u);
              setWebDavLogin(davLoginDraft.trim());
              writePref('devx.backup.webdav.url', u);
              writePref('devx.backup.webdav.login', davLoginDraft.trim());
              setWebDavOpen(false);
              onNotice(tr(lang, 'Настройки WebDAV сохранены.'));
            }}
          >
            {tr(lang, 'Проверить и сохранить')} </PillButton>
          {webDavUrl && (
            <PillButton
              variant="outline"
              fullWidth
              onClick={() => {
                setWebDavUrl('');
                setWebDavLogin('');
                writePref('devx.backup.webdav.url', '');
                writePref('devx.backup.webdav.login', '');
                setWebDavOpen(false);
                onNotice(tr(lang, 'WebDAV отключён.'));
              }}
            >
              {tr(lang, 'Отключить')} </PillButton>
          )}
          <PillButton variant="outline" fullWidth onClick={() => setWebDavOpen(false)}>
            {tr(lang, 'Отмена')} </PillButton>
        </div>
      </AndroidModal>

      {/* Weekly Keys Password Dialog */}
      <AndroidModal
        open={weeklyPwdOpen}
        title={tr(lang, 'Ключи в еженедельной копии')}
        onClose={() => setWeeklyPwdOpen(false)}
        width={420}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {tr(lang, 'Ключи API и токены можно добавить, закрыв паролем. Не меньше 4 символов, одинаково дважды.')} </div>
        <DevxField label={tr(lang, 'Пароль')} type="password" autoFocus value={wkPwd1} onChange={setWkPwd1} />
        <DevxField label={tr(lang, 'Повторите пароль')} type="password" value={wkPwd2} onChange={setWkPwd2} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <PillButton
            variant="primary"
            fullWidth
            disabled={wkPwd1.length < 4 || wkPwd1 !== wkPwd2}
            onClick={() => {
              setWeeklyKeys(true);
              writePref('devx.backup.weeklyKeys', '1');
              setWeeklyPwdOpen(false);
            }}
          >
            {tr(lang, 'Сохранить')} </PillButton>
          <PillButton variant="outline" fullWidth onClick={() => setWeeklyPwdOpen(false)}>
            {tr(lang, 'Отмена')} </PillButton>
        </div>
      </AndroidModal>

      {/* Manual Export Modal */}
      <AndroidModal
        open={exportOpen}
        title={tr(lang, 'Ключи и токены в файл?')}
        onClose={() => setExportOpen(false)}
        width={430}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {tr(lang, 'Чаты, проекты, память, навыки и настройки сохраняются в архив .zip (совместим с телефоном). По желанию задайте пароль (от 4 символов, одинаково дважды), чтобы зашифровать ключи API.')} </div>
        <DevxField label={tr(lang, 'Пароль (необязательно)')} type="password" value={exportPass1} onChange={setExportPass1} />
        <DevxField label={tr(lang, 'Повторите пароль')} type="password" value={exportPass2} onChange={setExportPass2} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <PillButton
            variant="primary"
            fullWidth
            disabled={exporting || exportPass1.length < 4 || exportPass1 !== exportPass2}
            onClick={() => void runExport(true)}
          >
            {tr(lang, 'Копия с ключами')} </PillButton>
          <PillButton
            variant="outline"
            fullWidth
            disabled={exporting || !exportPwdValid}
            onClick={() => void runExport(false)}
          >
            {tr(lang, 'Копия без ключей')} </PillButton>
        </div>
      </AndroidModal>

      {/* Non-dismissible Export / Inspect Progress Modal (1:1 Android BackupProgressCard) */}
      <AndroidModal
        open={Boolean(backupProgressMode)}
        title={
          backupProgressMode === 'inspect'
            ? tr(lang, 'Проверка архива')
            : tr(lang, 'Создание резервной копии')
        }
        onClose={() => {}}
        width={420}
      >
        {backupProgressMode && (
          <BackupProgressCard
            progress={backupProgress}
            mode={backupProgressMode}
            startedAt={backupStartedAt}
          />
        )}
      </AndroidModal>

      {/* Cross-Platform ZIP Import Preview & Progress Modal */}
      <AndroidModal
        open={Boolean(pendingZip)}
        title={tr(lang, 'Восстановить из копии')}
        onClose={() => {
          if (!importing) setPendingZip(null);
        }}
        width={440}
      >
        {pendingZip && (
          <div style={{ transition: 'opacity 220ms ease' }}>
            {importing ? (
              <BackupProgressCard
                progress={backupProgress}
                mode="restore"
                startedAt={backupStartedAt}
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="devx-hint-caption" style={{ padding: 0, whiteSpace: 'pre-line' }}>
                  {tr(
                    lang,
                    'Создана {0} ({1}).\nЧатов: {2} · проектов: {3} · заметок памяти: {4} · навыков: {5}.',
                    pendingZip.manifest.at
                      ? new Date(pendingZip.manifest.at).toLocaleDateString(localeFor(lang))
                      : tr(lang, 'ранее'),
                    pendingZip.source === 'android' ? tr(lang, 'Android') : tr(lang, 'Desktop'),
                    pendingZip.preview.chats ?? 0,
                    pendingZip.preview.projects ?? 0,
                    pendingZip.preview.memoryFiles ?? 0,
                    pendingZip.preview.skills ?? 0,
                  )}
                </div>
                {pendingZip.hasSecrets && (
                  <DevxField
                    label={tr(lang, 'Пароль для расшифровки ключей')}
                    type="password"
                    autoFocus
                    value={importPass}
                    onChange={(v) => {
                      setImportPass(v);
                      setImportError(null);
                    }}
                  />
                )}
                {importError && (
                  <div className="devx-hint-caption" style={{ color: 'var(--devx-danger)', padding: 0 }}>
                    {importError}
                  </div>
                )}
                <div className="devx-hint-caption" style={{ padding: 0 }}>
                  {tr(lang, 'Данные и ключи из архива вернутся на место; одноимённые будут заменены. После завершения приложение перезагрузится.')}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <PillButton
                    variant="primary"
                    fullWidth
                    disabled={importing || (pendingZip.hasSecrets && importPass.length < 4)}
                    onClick={() => void confirmImportZip()}
                  >
                    {tr(lang, 'Восстановить из копии')}
                  </PillButton>
                  <PillButton variant="outline" fullWidth onClick={() => setPendingZip(null)}>
                    {tr(lang, 'Отмена')}
                  </PillButton>
                </div>
              </div>
            )}
          </div>
        )}
      </AndroidModal>

      {/* Manual Import Confirm Modal */}
      <AndroidModal
        open={Boolean(pendingImport)}
        title={tr(lang, 'Восстановить из копии')}
        onClose={() => setPendingImport(null)}
        width={440}
      >
        {pendingImport && (
          <>
            <div className="devx-hint-caption" style={{ padding: 0, whiteSpace: 'pre-line' }}>
              {tr(
                lang,
                'Создана {0} (версия {1}).\nЧатов: {2} · проектов и блокнотов: {3} · заметок памяти: {4} · навыков: {5}.',
                pendingImport.createdAt
                  ? new Date(pendingImport.createdAt).toLocaleDateString(localeFor(lang))
                  : tr(lang, 'ранее'),
                pendingImport.version,
                pendingImport.chats?.length ?? 0,
                (pendingImport.projects?.length ?? 0) + (pendingImport.notebooks?.length ?? 0),
                pendingImport.memoryNotes?.length ?? 0,
                pendingImport.skills?.length ?? 0,
              )}
            </div>
            <div className="devx-hint-caption" style={{ padding: 0 }}>
              {tr(lang, 'Чаты, проекты, память, навыки и настройки из файла вернутся на место; одноимённые будут заменены. Приложение перезагрузится.')} </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PillButton variant="primary" fullWidth disabled={importing} onClick={() => void confirmImport()}>
                {importing ? tr(lang, 'Восстанавливаю…') : tr(lang, 'Восстановить из копии')}
              </PillButton>
              <PillButton variant="outline" fullWidth onClick={() => setPendingImport(null)}>
                {tr(lang, 'Отмена')} </PillButton>
            </div>
          </>
        )}
      </AndroidModal>

      {/* Clear All Data Confirm Modal */}
      <AndroidModal
        open={confirmClearOpen}
        title={tr(lang, 'Удалить все данные')}
        onClose={() => {
          if (!clearingAll) setConfirmClearOpen(false);
        }}
        width={420}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          {tr(lang, 'Будут безвозвратно удалены все чаты, проекты, блокноты, библиотека, память, навыки, характер, провайдеры и API-ключи, серверы MCP и настройки синхронизации. Чаты агента (DevX CLI) сохранятся. После очистки приложение перезагрузится и откроет экран приветствия.')} </div>
        {clearError && (
          <div className="devx-hint-caption" style={{ color: 'var(--devx-danger)', padding: 0 }}>
            {clearError}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
          <PillButton
            variant="danger"
            fullWidth
            disabled={!connected || clearingAll}
            onClick={() => void clearAllData()}
          >
            {clearingAll ? tr(lang, 'Удаление…') : tr(lang, 'Удалить всё навсегда')}
          </PillButton>
          <PillButton variant="outline" fullWidth disabled={clearingAll} onClick={() => setConfirmClearOpen(false)}>
            {tr(lang, 'Отмена')} </PillButton>
        </div>
      </AndroidModal>
    </div>
  );
}
