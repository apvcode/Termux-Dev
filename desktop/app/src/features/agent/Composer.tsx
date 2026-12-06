import { useEffect, useMemo, useRef, useState } from 'react';
import {
  IconActivity,
  IconArrowBackUp,
  IconArrowsMinimize,
  IconArrowUp,
  IconCpu,
  IconEraser,
  IconFile,
  IconInfoCircle,
  IconListCheck,
  IconPaperclip,
  IconPlayerStop,
  IconPlugConnected,
  IconPlus,
  IconShieldLock,
  IconTerminal2,
  IconX,
} from '@tabler/icons-react';
import { consumeComposerGlide } from '../chat/composerFlight';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import {
  AgentModeDropdown,
  CommandPlusPopover,
  CommandPopoverSection,
  execModeFromSession,
  execModeToSessionFlags,
  ModelPickerDropdown,
} from '../../components/ComposerControls';
import { type SlashCommand, useAgentStore } from '../../stores/agentStore';
import { type DraftAttachment, filesToDraftAttachments } from '../chat/attachments';

const BUILTIN_COMMANDS: SlashCommand[] = [
  { cmd: '/plan', desc: 'Переключить режим планирования (Plan)' },
  { cmd: '/agent', desc: 'Переключить в режим Agent' },
  { cmd: '/yolo', desc: 'Включить автоподтверждение (YOLO)' },
  { cmd: '/extra', desc: 'Полный доступ без подтверждений (YOLO Extra)' },
  { cmd: '/compact', desc: 'Сжать историю диалога' },
  { cmd: '/undo', desc: 'Откатить последний шаг по checkpoint' },
  { cmd: '/clear', desc: 'Начать чистый диалог в этой папке' },
  { cmd: '/info', desc: 'Контекст, токены и стоимость сессии' },
  { cmd: '/tasks', desc: 'Проверить запущенные фоновые процессы' },
  { cmd: '/mcp', desc: 'Статус подключённых MCP-серверов' },
  { cmd: '/trust', desc: 'Доверять папке и .devx.json' },
];

const IMMEDIATE_SLASH_COMMANDS = new Set([
  '/compact',
  '/undo',
  '/clear',
  '/plan',
  '/agent',
  '/yolo',
  '/extra',
  '/info',
  '/tasks',
  '/mcp',
  '/trust',
]);

export function Composer({
  client,
  running,
  commands,
  disabled,
  onSend,
  onStop,
  onNotify,
}: {
  client: DesktopCoreClient;
  running: boolean;
  commands: SlashCommand[];
  disabled?: boolean;
  onSend: (text: string, attachments: DraftAttachment[]) => void;
  onStop: () => void;
  onNotify: (msg: string) => void;
}) {
  const lang = useAppLang();
  const sessionState = useAgentStore((s) => s.sessionState);
  const providers = useAgentStore((s) => s.providers);
  const models = useAgentStore((s) => s.models);
  const setModels = useAgentStore((s) => s.setModels);

  const [text, setText] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [draftFiles, setDraftFiles] = useState<DraftAttachment[]>([]);
  const [plusOpen, setPlusOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [glideIn] = useState(() => consumeComposerGlide());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 26), 200)}px`;
  }, [text]);

  const addFiles = async (files: FileList | File[]) => {
    const added = await filesToDraftAttachments(files);
    if (added.length > 0) setDraftFiles((prev) => [...prev, ...added]);
  };

  const allCommands = useMemo(() => {
    const map = new Map<string, SlashCommand>();
    for (const c of BUILTIN_COMMANDS) map.set(c.cmd, c);
    for (const c of commands) map.set(c.cmd, c);
    return [...map.values()];
  }, [commands]);

  const slashQuery =
    text.startsWith('/') && !text.includes(' ') && !text.includes('\n')
      ? text.toLowerCase()
      : null;
  const suggestions = useMemo(() => {
    if (slashQuery === null) return [];
    return allCommands.filter((c) => c.cmd.toLowerCase().startsWith(slashQuery)).slice(0, 8);
  }, [slashQuery, allCommands]);

  const submit = () => {
    const trimmed = text.trim();
    if ((!trimmed && draftFiles.length === 0) || disabled) return;
    const filesToSend = draftFiles;
    setText('');
    setDraftFiles([]);
    setSelectedIdx(0);
    onSend(trimmed, filesToSend);
  };

  const pickCommand = (cmd: string) => {
    setText(`${cmd} `);
    setSelectedIdx(0);
    textareaRef.current?.focus();
  };

  const runDirectCommand = (cmd: string) => {
    setText('');
    setSelectedIdx(0);
    onSend(cmd, []);
  };

  const plusSections: CommandPopoverSection[] = useMemo(() => {
    if (!sessionState) return [];
    const customCommands = commands.filter(
      (c) => !BUILTIN_COMMANDS.some((b) => b.cmd === c.cmd),
    );
    const sections: CommandPopoverSection[] = [
      {
        title: tr(lang, 'Добавить'),
        items: [
          {
            id: 'file',
            label: tr(lang, 'Файл'),
            desc: tr(lang, 'Прикрепить файл или изображение'),
            icon: <IconPaperclip size={15} />,
            onSelect: () => fileInputRef.current?.click(),
          },
          {
            id: 'plan',
            label: tr(lang, 'План'),
            desc: sessionState.plan
              ? tr(lang, 'Выйти из режима планирования')
              : tr(lang, 'Включить режим планирования'),
            icon: <IconListCheck size={15} />,
            active: sessionState.plan,
            onSelect: () => runDirectCommand('/plan'),
          },
        ],
      },
      {
        title: tr(lang, 'Команды'),
        items: [
          {
            id: 'compact',
            label: tr(lang, 'Сжать контекст'),
            desc: tr(lang, 'Сжать историю диалога (/compact)'),
            icon: <IconArrowsMinimize size={15} />,
            disabled: running,
            onSelect: () => runDirectCommand('/compact'),
          },
          {
            id: 'undo',
            label: tr(lang, 'Откатить шаг'),
            desc: tr(lang, 'Откатить последнее изменение по checkpoint (/undo)'),
            icon: <IconArrowBackUp size={15} />,
            disabled: running,
            onSelect: () => runDirectCommand('/undo'),
          },
          {
            id: 'clear',
            label: tr(lang, 'Очистить диалог'),
            desc: tr(lang, 'Начать чистый диалог в этой папке (/clear)'),
            icon: <IconEraser size={15} />,
            disabled: running,
            onSelect: () => runDirectCommand('/clear'),
          },
          {
            id: 'model',
            label: tr(lang, 'Модель'),
            desc: tr(lang, 'Сменить модель и глубину рассуждений'),
            icon: <IconCpu size={15} />,
            onSelect: () => setModelPickerOpen(true),
          },
          {
            id: 'info',
            label: tr(lang, 'Информация'),
            desc: tr(lang, 'Контекст, токены и стоимость сессии (/info)'),
            icon: <IconInfoCircle size={15} />,
            onSelect: () => runDirectCommand('/info'),
          },
          {
            id: 'tasks',
            label: tr(lang, 'Фоновые задачи'),
            desc: tr(lang, 'Проверить запущенные фоновые процессы (/tasks)'),
            icon: <IconActivity size={15} />,
            onSelect: () => runDirectCommand('/tasks'),
          },
          {
            id: 'mcp',
            label: tr(lang, 'MCP-серверы'),
            desc: tr(lang, 'Статус подключённых MCP-серверов (/mcp)'),
            icon: <IconPlugConnected size={15} />,
            onSelect: () => runDirectCommand('/mcp'),
          },
          ...(!sessionState.trusted && !sessionState.terminal
            ? [
                {
                  id: 'trust',
                  label: tr(lang, 'Доверять папке'),
                  desc: tr(lang, 'Разрешить .devx.json и хуки в этой папке (/trust)'),
                  icon: <IconShieldLock size={15} />,
                  onSelect: () => runDirectCommand('/trust'),
                },
              ]
            : []),
        ],
      },
    ];

    if (customCommands.length > 0) {
      sections.push({
        title: tr(lang, 'Пользовательские'),
        items: customCommands.slice(0, 8).map((c) => ({
          id: `custom-${c.cmd}`,
          label: c.cmd,
          desc: c.desc || tr(lang, 'Пользовательская команда'),
          icon: <IconTerminal2 size={15} />,
          onSelect: () => pickCommand(c.cmd),
        })),
      });
    }

    return sections;
  }, [sessionState, commands, running, lang]);

  if (!sessionState) return null;

  const execMode = execModeFromSession(sessionState);

  return (
    <div className={`devx-composer-wrap${glideIn ? ' devx-composer-glide-in' : ''}`}>
      <div className="devx-composer-shell">
        <CommandPlusPopover
          open={plusOpen}
          onClose={() => setPlusOpen(false)}
          sections={plusSections}
        />

        {!plusOpen && suggestions.length > 0 && (
          <div className="devx-slash-popup" role="listbox">
            {suggestions.map((c, idx) => (
              <button
                key={c.cmd}
                type="button"
                className={`devx-slash-item ${idx === selectedIdx ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (IMMEDIATE_SLASH_COMMANDS.has(c.cmd)) runDirectCommand(c.cmd);
                  else pickCommand(c.cmd);
                }}
              >
                <span className="devx-slash-cmd">{c.cmd}</span>
                <span className="devx-slash-desc">{tr(lang, c.desc)}</span>
              </button>
            ))}
          </div>
        )}

        <div className={`devx-pill-composer compact ${running ? 'generating' : ''}`}>
          {draftFiles.length > 0 && (
            <div className="devx-draft-att-list">
              {draftFiles.map((f) => (
                <div key={f.id} className="devx-draft-att-item">
                  {f.isImage && f.previewUrl ? (
                    <img src={f.previewUrl} alt={f.name} className="devx-draft-att-img" />
                  ) : (
                    <IconFile size={14} />
                  )}
                  <span className="devx-draft-att-name">{f.name}</span>
                  <button
                    type="button"
                    className="devx-draft-att-rm"
                    onClick={() => setDraftFiles((prev) => prev.filter((x) => x.id !== f.id))}
                  >
                    <IconX size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="devx-composer-input-wrap">
            <span className={`devx-composer-placeholder${text ? ' hidden' : ''}`}>
              {tr(lang, 'Напишите задачу агенту, / команды…')} </span>
            <textarea
              ref={textareaRef}
              className="devx-textarea"
              rows={1}
              disabled={disabled}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setSelectedIdx(0);
              }}
            onPaste={(e) => {
              if (e.clipboardData?.files?.length) {
                void addFiles(e.clipboardData.files);
              }
            }}
            onKeyDown={(e) => {
              if (plusOpen) return;
              if (suggestions.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSelectedIdx((i) => (i + 1) % suggestions.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSelectedIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                  return;
                }
                if (e.key === 'Tab') {
                  e.preventDefault();
                  const hit = suggestions[selectedIdx];
                  if (hit) pickCommand(hit.cmd);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (suggestions.length > 0 && text.trim() === slashQuery && suggestions[selectedIdx]) {
                  const chosen = suggestions[selectedIdx].cmd;
                  if (IMMEDIATE_SLASH_COMMANDS.has(chosen)) {
                    runDirectCommand(chosen);
                  } else {
                    pickCommand(chosen);
                  }
                  return;
                }
                submit();
              }
            }}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void addFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div className="devx-pill-footer">
            <div className="devx-pill-tools">
              <button
                type="button"
                data-plus-trigger="true"
                className={`devx-circle-icon ${plusOpen ? 'active' : ''}`}
                onClick={() => setPlusOpen((v) => !v)}
                title={tr(lang, 'Команды и вложения (+)')}
                aria-expanded={plusOpen}
              >
                <IconPlus size={18} stroke={1.8} />
              </button>

              <AgentModeDropdown
                value={execMode}
                disabled={disabled}
                onChange={(nextMode) => {
                  const flags = execModeToSessionFlags(nextMode);
                  void client
                    .call('session.mode', {
                      s: sessionState.id,
                      plan: sessionState.plan,
                      yolo: flags.yolo,
                      extra: flags.extra,
                    })
                    .catch((err: any) => onNotify(err?.message ?? tr(lang, 'Не удалось сменить режим')));
                }}
              />
            </div>

            <div className="devx-pill-actions">
              <ModelPickerDropdown
                client={client}
                currentModel={sessionState.model}
                currentProvider={sessionState.provider}
                providers={providers}
                models={models}
                onModelsLoaded={setModels}
                open={modelPickerOpen}
                onOpenChange={setModelPickerOpen}
                onSelectModel={async (model, provider) => {
                  try {
                    await client.call('session.model', {
                      s: sessionState.id,
                      provider: provider || sessionState.provider,
                      model,
                    });
                  } catch (err: any) {
                    onNotify(err?.message ?? tr(lang, 'Не удалось сменить модель'));
                  }
                }}
                effort={sessionState.effort}
                onSelectEffort={async (level) => {
                  try {
                    await client.call('session.effort', { s: sessionState.id, level });
                  } catch (err: any) {
                    onNotify(err?.message ?? tr(lang, 'Не удалось изменить глубину рассуждения'));
                  }
                }}
              />

              {running ? (
                <button
                  type="button"
                  className="devx-circle-send stop"
                  onClick={onStop}
                  title={tr(lang, 'Остановить')}
                >
                  <IconPlayerStop size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  className="devx-circle-send"
                  disabled={disabled || (!text.trim() && draftFiles.length === 0)}
                  onClick={submit}
                  title={tr(lang, 'Отправить')}
                >
                  <IconArrowUp size={18} stroke={2.2} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
