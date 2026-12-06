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
import { useAgentStore } from '../../stores/agentStore';
import { useChatStore } from '../../stores/chatStore';
import { useNotebookStore } from '../../stores/notebookStore';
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
  const [pendingImport, setPendingImport] = useState<any | null>(null);
  const [importing, setImporting] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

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
      useAgentStore.getState().setSessions([]);
      useAgentStore.getState().setProviders([]);
      useAgentStore.getState().setModels([]);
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
      const msg = err?.message ?? 'Не удалось удалить данные';
      setClearError(msg);
      onError(msg);
    } finally {
      setClearingAll(false);
    }
  };

  const runExport = async () => {
    if (!client || !connected || exporting) return;
    setExporting(true);
    try {
      const res = await client.call<{ backup: any }>('data.backup.export');
      const json = JSON.stringify(res.backup, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `devx-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportOpen(false);
      onNotice('Копия сохранена.');
    } catch {
      onError('Копию сохранить не удалось.');
    } finally {
      setExporting(false);
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
        onError('Это не копия DevX или файл повреждён.');
        return;
      }
      setPendingImport(parsed);
    } catch {
      onError('Это не копия DevX или файл повреждён.');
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
      onError(err?.message ?? 'Не удалось восстановить копию.');
    } finally {
      setImporting(false);
    }
  };

  // ── Sub-screen: App Lock
  if (sub === 'lock') {
    const scopeIdx = lockScope === 'chats' ? 0 : lockScope === 'app' ? 1 : 2;
    const statusText = !lockEnabled
      ? 'Включите, чтобы ваши чаты оставались приватными.'
      : lockScope === 'chats'
        ? 'Закрытые чаты открываются по коду.'
        : lockScope === 'app'
          ? 'Devx открывается по коду.'
          : 'Devx и закрытые чаты открываются по коду.';

    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader title="Блокировка приложения" onBack={() => setSub('root')} />

        <div className="devx-padlock-hero">
          <div className={`devx-padlock-glyph${lockEnabled ? ' locked' : ''}`}>
            <IconLock size={54} stroke={1.6} />
          </div>
          <div style={{ fontSize: 18, fontWeight: 500 }}>Блокировка приложения</div>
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
                onNotice('Блокировка выключена.');
              } else {
                setPin1('');
                setPin2('');
                setPinModalOpen(true);
              }
            }}
          >
            <div>
              <div className="devx-android-row-title">Блокировка приложения</div>
              <div className="devx-session-meta">Код при открытии приложения</div>
            </div>
            <AndroidSwitch
              checked={lockEnabled}
              onChange={(next) => {
                if (!next) {
                  setLockEnabled(false);
                  writePref('devx.lock.pin', '');
                  onNotice('Блокировка выключена.');
                } else {
                  setPin1('');
                  setPin2('');
                  setPinModalOpen(true);
                }
              }}
              label="Блокировка приложения"
            />
          </div>
        </div>

        {lockEnabled && (
          <div className="devx-settings-pane-enter" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="devx-android-sec-label">Что блокировать</div>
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
                  {sc === 'chats' ? 'Чаты' : sc === 'app' ? 'Приложение' : 'Всё'}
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
                <span className="devx-android-row-title">Сменить код</span>
                <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
              </button>
              <div className="devx-android-divider" />
              <button
                type="button"
                className="devx-android-row"
                onClick={() => setTimeoutOpen(true)}
              >
                <span className="devx-android-row-title">Блокировать через</span>
                <span className="devx-android-row-right">
                  <span className="devx-android-row-val">{TIMEOUT_LABELS[lockTimeout]}</span>
                  <IconChevronRight size={19} stroke={1.8} />
                </span>
              </button>
            </div>

            <div className="devx-hint-caption">
              Отдельный чат можно закрыть из его меню: он открывается этим же кодом.
            </div>
            <div className="devx-hint-caption">
              Код восстановить нельзя. Если вы его забыли, поможет только сброс данных приложения.
            </div>
          </div>
        )}

        <AndroidModal
          open={pinModalOpen}
          title={lockEnabled ? 'Сменить код' : 'Новый 6-значный код'}
          onClose={() => setPinModalOpen(false)}
          width={380}
        >
          <DevxField
            label="Код (6 цифр)"
            type="password"
            maxChars={6}
            autoFocus
            value={pin1}
            onChange={(v) => setPin1(v.replace(/\D+/g, ''))}
          />
          <DevxField
            label="Повторите код"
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
              writePref('devx.lock.pin', pin1);
              setLockEnabled(true);
              setPinModalOpen(false);
              onNotice('Код сохранён.');
            }}
          >
            Сохранить
          </PillButton>
        </AndroidModal>

        <ChoiceModal<LockTimeout>
          open={timeoutOpen}
          title="Блокировать через"
          selected={lockTimeout}
          options={[
            { id: '0', label: 'Сразу' },
            { id: '30', label: '30 секунд' },
            { id: '60', label: '1 минуту' },
            { id: '300', label: '5 минут' },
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
        onNotice('Восстановлено.');
      } catch (err: any) {
        onError(err?.message ?? 'Не удалось восстановить');
      }
    };

    const deleteItemForever = async (id: string) => {
      if (!client || !connected) return;
      try {
        const res = await client.call<{ items: TrashItem[] }>('data.trash.delete', { id });
        setTrashItems(res.items ?? []);
      } catch (err: any) {
        onError(err?.message ?? 'Не удалось удалить');
      }
    };

    const emptyAll = async () => {
      if (!client || !connected) return;
      try {
        await client.call('data.trash.empty');
        setTrashItems([]);
        setEmptyTrashOpen(false);
        onNotice('Корзина очищена.');
      } catch (err: any) {
        onError(err?.message ?? 'Не удалось очистить корзину');
      }
    };

    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader title="Корзина" onBack={() => setSub('root')} />
        <div className="devx-hint-caption">
          Удалённые чаты, проекты и блокноты хранятся здесь 30 дней, их можно вернуть.
        </div>

        {trashItems.length === 0 ? (
          <div className="devx-empty-note">Корзина пуста</div>
        ) : (
          <>
            <div className="devx-android-group">
              {trashItems.map((it, idx) => {
                const daysLeft = Math.max(
                  1,
                  Math.ceil((it.expiresAt - Date.now()) / (24 * 60 * 60 * 1000)),
                );
                const kindLabel =
                  it.kind === 'chat' ? 'Чат' : it.kind === 'notebook' ? 'Блокнот' : 'Проект';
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
                            {kindLabel} · осталось дней: {daysLeft}
                          </div>
                        </div>
                      </span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <PillButton variant="primary" onClick={() => void restoreItem(it.id)}>
                          Вернуть
                        </PillButton>
                        <PillButton variant="outline" onClick={() => void deleteItemForever(it.id)}>
                          Удалить навсегда
                        </PillButton>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <PillButton variant="outline" fullWidth onClick={() => setEmptyTrashOpen(true)}>
              Очистить корзину
            </PillButton>
          </>
        )}

        <AndroidModal
          open={emptyTrashOpen}
          title="Очистить корзину"
          onClose={() => setEmptyTrashOpen(false)}
          width={380}
        >
          <div className="devx-hint-caption" style={{ padding: 0 }}>
            Всё из корзины удалится навсегда вместе с файлами. Отменить нельзя.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
            <PillButton variant="danger" fullWidth onClick={() => void emptyAll()}>
              Удалить навсегда
            </PillButton>
            <PillButton variant="outline" fullWidth onClick={() => setEmptyTrashOpen(false)}>
              Отмена
            </PillButton>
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
      <h2 className="devx-settings-page-title">Данные и защита</h2>

      {/* Безопасность */}
      <div className="devx-android-sec-label">Безопасность</div>
      <div className="devx-android-group">
        <button type="button" className="devx-android-row" onClick={() => setSub('lock')}>
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconLock size={20} stroke={1.8} />
            </span>
            <span className="devx-android-row-title">Блокировка приложения</span>
          </span>
          <span className="devx-android-row-right">
            <span className="devx-android-row-val">{lockEnabled ? 'Вкл.' : 'Выкл.'}</span>
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>
      </div>

      {/* Автокопия */}
      <div className="devx-android-sec-label">Автокопия</div>
      <div className="devx-android-group">
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => {
            const next = !autoBackupOn;
            setAutoBackupOn(next);
            writePref('devx.backup.auto', next ? '1' : '0');
            onNotice(next ? 'Еженедельная автокопия включена.' : 'Автокопия выключена.');
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="devx-android-row-title">Автокопия</div>
            <div className="devx-session-meta">
              {autoBackupOn
                ? 'Раз в неделю в папку ~/.devx/backups'
                : 'Выключено: раз в неделю копия сохраняется в выбранную папку'}
            </div>
          </div>
          <AndroidSwitch
            checked={autoBackupOn}
            onChange={(next) => {
              setAutoBackupOn(next);
              writePref('devx.backup.auto', next ? '1' : '0');
            }}
            label="Автокопия"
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
              <div className="devx-android-row-title">Копия в папку WebDAV</div>
              <div className="devx-session-meta">
                {webDavUrl
                  ? `Загружается на ${davHost}`
                  : 'Nextcloud, NAS или любой сервер WebDAV: недельная копия загружается и туда'}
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
                <div className="devx-android-row-title">Ключи в еженедельной копии</div>
                <div className="devx-session-meta">
                  Закрыты паролем, который хранится в локальном хранилище этого устройства
                </div>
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
                label="Ключи в еженедельной копии"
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
                <div className="devx-android-row-title">Лёгкая еженедельная копия</div>
                <div className="devx-session-meta">
                  Без прикреплённых фото, видео и файлов (чаты, блокноты, память и настройки остаются)
                </div>
              </div>
              <AndroidSwitch
                checked={weeklyLean}
                onChange={(next) => {
                  setWeeklyLean(next);
                  writePref('devx.backup.weeklyLean', next ? '1' : '0');
                }}
                label="Лёгкая еженедельная копия"
              />
            </div>
          </>
        )}
      </div>

      {/* Копия вручную */}
      <div className="devx-android-sec-label">Копия вручную</div>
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
              <div className="devx-android-row-title">Сделать резервную копию</div>
              <div className="devx-session-meta">
                Чаты, проекты, память, навыки, настройки и (с паролем) ключи в одном файле
              </div>
            </div>
          </span>
        </button>

        <div className="devx-android-divider" />

        <button
          type="button"
          className="devx-android-row"
          onClick={() => restoreInputRef.current?.click()}
        >
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconArrowBackUp size={20} stroke={1.8} />
            </span>
            <div>
              <div className="devx-android-row-title">Восстановить из копии</div>
              <div className="devx-session-meta">Берёт файл, сохранённый раньше</div>
            </div>
          </span>
        </button>
      </div>

      {/* Удалённое */}
      <div className="devx-android-sec-label">Удалённое</div>
      <div className="devx-android-group">
        <button type="button" className="devx-android-row" onClick={() => setSub('trash')}>
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconFolderOff size={20} stroke={1.8} />
            </span>
            <span className="devx-android-row-title">Корзина</span>
          </span>
          <span className="devx-android-row-right">
            {trashItems.length > 0 && (
              <span className="devx-android-row-val">Элементов: {trashItems.length}</span>
            )}
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>
      </div>

      {/* Полная очистка данных */}
      <div className="devx-android-sec-label">Очистка</div>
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
                Удалить все данные
              </div>
              <div className="devx-session-meta">
                Удаляет абсолютно всё: чаты, проекты, блокноты, библиотеку, память, навыки, характер, сессии агента, провайдеры с API-ключами и настройки.
              </div>
            </div>
          </span>
        </button>
      </div>

      <input
        ref={restoreInputRef}
        type="file"
        accept=".json"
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
        title="Копия в папку WebDAV"
        onClose={() => setWebDavOpen(false)}
        width={430}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          Адрес папки (https), ваш логин и пароль. Копия кладётся в эту папку, четыре новейшие остаются.
        </div>
        <DevxField label="Адрес папки (https://…)" autoFocus value={davUrlDraft} onChange={setDavUrlDraft} />
        <DevxField label="Логин" value={davLoginDraft} onChange={setDavLoginDraft} />
        <DevxField label="Пароль" type="password" value={davPassDraft} onChange={setDavPassDraft} />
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
                setDavError('Адрес должен начинаться с https:// (пароль нельзя отправлять открытым текстом).');
                return;
              }
              setWebDavUrl(u);
              setWebDavLogin(davLoginDraft.trim());
              writePref('devx.backup.webdav.url', u);
              writePref('devx.backup.webdav.login', davLoginDraft.trim());
              setWebDavOpen(false);
              onNotice('Настройки WebDAV сохранены.');
            }}
          >
            Проверить и сохранить
          </PillButton>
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
                onNotice('WebDAV отключён.');
              }}
            >
              Отключить
            </PillButton>
          )}
          <PillButton variant="outline" fullWidth onClick={() => setWebDavOpen(false)}>
            Отмена
          </PillButton>
        </div>
      </AndroidModal>

      {/* Weekly Keys Password Dialog */}
      <AndroidModal
        open={weeklyPwdOpen}
        title="Ключи в еженедельной копии"
        onClose={() => setWeeklyPwdOpen(false)}
        width={420}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          Ключи API и токены можно добавить, закрыв паролем. Не меньше 4 символов, одинаково дважды.
        </div>
        <DevxField label="Пароль" type="password" autoFocus value={wkPwd1} onChange={setWkPwd1} />
        <DevxField label="Повторите пароль" type="password" value={wkPwd2} onChange={setWkPwd2} />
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
            Сохранить
          </PillButton>
          <PillButton variant="outline" fullWidth onClick={() => setWeeklyPwdOpen(false)}>
            Отмена
          </PillButton>
        </div>
      </AndroidModal>

      {/* Manual Export Modal */}
      <AndroidModal
        open={exportOpen}
        title="Ключи и токены в файл?"
        onClose={() => setExportOpen(false)}
        width={430}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          Чаты, проекты, память, навыки и настройки сохраняются в файл. По желанию задайте пароль (от 4 символов, одинаково дважды).
        </div>
        <DevxField label="Пароль (необязательно)" type="password" value={exportPass1} onChange={setExportPass1} />
        <DevxField label="Повторите пароль" type="password" value={exportPass2} onChange={setExportPass2} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <PillButton
            variant="primary"
            fullWidth
            disabled={exporting || exportPass1.length < 4 || exportPass1 !== exportPass2}
            onClick={() => void runExport()}
          >
            Копия с ключами
          </PillButton>
          <PillButton
            variant="outline"
            fullWidth
            disabled={exporting || !exportPwdValid}
            onClick={() => void runExport()}
          >
            Копия без ключей
          </PillButton>
        </div>
      </AndroidModal>

      {/* Manual Import Confirm Modal */}
      <AndroidModal
        open={Boolean(pendingImport)}
        title="Восстановить из копии"
        onClose={() => setPendingImport(null)}
        width={440}
      >
        {pendingImport && (
          <>
            <div className="devx-hint-caption" style={{ padding: 0 }}>
              Создана{' '}
              {pendingImport.createdAt
                ? new Date(pendingImport.createdAt).toLocaleDateString('ru-RU')
                : 'ранее'}{' '}
              (версия {pendingImport.version}).
              {'\n'}Чатов: {pendingImport.chats?.length ?? 0} · проектов и блокнотов:{' '}
              {(pendingImport.projects?.length ?? 0) + (pendingImport.notebooks?.length ?? 0)} · заметок памяти:{' '}
              {pendingImport.memoryNotes?.length ?? 0} · навыков: {pendingImport.skills?.length ?? 0}.
            </div>
            <div className="devx-hint-caption" style={{ padding: 0 }}>
              Чаты, проекты, память, навыки и настройки из файла вернутся на место; одноимённые будут заменены. Приложение перезагрузится.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PillButton variant="primary" fullWidth disabled={importing} onClick={() => void confirmImport()}>
                {importing ? 'Восстанавливаю…' : 'Восстановить из копии'}
              </PillButton>
              <PillButton variant="outline" fullWidth onClick={() => setPendingImport(null)}>
                Отмена
              </PillButton>
            </div>
          </>
        )}
      </AndroidModal>

      {/* Clear All Data Confirm Modal */}
      <AndroidModal
        open={confirmClearOpen}
        title="Удалить все данные"
        onClose={() => {
          if (!clearingAll) setConfirmClearOpen(false);
        }}
        width={420}
      >
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          Будут безвозвратно удалены все чаты, проекты, блокноты, библиотека, память, навыки, характер, сессии агента, провайдеры и API-ключи, серверы MCP и настройки синхронизации. После очистки приложение перезагрузится и откроет экран приветствия.
        </div>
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
            {clearingAll ? 'Удаление…' : 'Удалить всё навсегда'}
          </PillButton>
          <PillButton variant="outline" fullWidth disabled={clearingAll} onClick={() => setConfirmClearOpen(false)}>
            Отмена
          </PillButton>
        </div>
      </AndroidModal>
    </div>
  );
}
