import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconFileText,
  IconFolderOpen,
  IconMessagePlus,
  IconPin,
  IconPinnedOff,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import type { DesktopCoreClient, SessionListItem } from '../../../api/coreClient';
import { isTauriRuntime } from '../../../api/coreClient';
import { ConfirmDeleteModal, type ConfirmDeleteTarget } from '../../../components/ConfirmDeleteModal';
import { type LangId, tr } from '../../../i18n';
import { useAgentProjectsStore } from '../../../stores/agentProjectsStore';
import { SettingsToast } from '../../settings/SettingsPrimitives';
import { PlanStepDots } from '../ComposerPlanDock';
import { normalizeProjectPath } from './groupSessions';

type ProjectTab = 'chats' | 'instructions' | 'rules' | 'memory' | 'skills';

interface ProjectInfoPayload {
  root: string;
  repoRoot: string;
  instructions: Array<{ path: string; rel: string; size: number; kind: string }>;
  rules: Array<{
    name: string;
    rel: string;
    path: string;
    description: string;
    trigger: 'always_on' | 'model_decision' | 'glob' | 'manual';
    globs: string;
    source: string;
  }>;
  workflows: Array<{
    name: string;
    rel: string;
    path: string;
    description: string;
    source: string;
  }>;
  skills: Array<{
    name: string;
    description: string;
    path: string;
  }>;
  memory: {
    path: string;
    exists: boolean;
    text: string;
  };
  hasAgentsDir: boolean;
  hasDevxDir: boolean;
  mcp: {
    path: string;
    exists: boolean;
  };
}

interface AgentProjectPageProps {
  client: DesktopCoreClient | null;
  path: string;
  sessions: SessionListItem[];
  onOpenSession: (id: string, cwd: string) => void;
  onStartChat: (path: string, text: string) => void;
  onNewChat: (path: string) => void;
  onOpenFolder: (path: string) => void;
  lang: LangId;
}

const DEFAULT_AGENTS_MD = `# Project Developer Instructions (AGENTS.md)

## Overview
Project description and goals.

## Tech Stack
- TypeScript / Node.js

## Coding Guidelines
- Clean, modular code
- Verify changes after editing
`;

const NEW_RULE_TEMPLATE = `---
description: 
trigger: always_on
---

`;

const NEW_WORKFLOW_TEMPLATE = `---
description: 
---

`;

function relativeTime(ts: number, lang: LangId): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return tr(lang, 'только что');
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min} ${lang === 'ru' ? 'мин' : 'm'}`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} ${lang === 'ru' ? 'ч' : 'h'}`;
  const days = Math.floor(hrs / 24);
  return `${days} ${lang === 'ru' ? 'дн' : 'd'}`;
}

export function AgentProjectPage({
  client,
  path,
  sessions,
  onOpenSession,
  onStartChat,
  onNewChat,
  onOpenFolder,
  lang,
}: AgentProjectPageProps) {
  const key = normalizeProjectPath(path);
  const alias = useAgentProjectsStore((s) => s.aliases[key]);
  const setAlias = useAgentProjectsStore((s) => s.setAlias);
  const pinned = useAgentProjectsStore((s) => s.pinned.includes(key));
  const togglePin = useAgentProjectsStore((s) => s.togglePin);

  const displayName =
    alias?.trim() || path.split(/[\\/]/).filter(Boolean).pop() || path;

  const [tab, setTab] = useState<ProjectTab>('chats');
  const [info, setInfo] = useState<ProjectInfoPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(displayName);
  const [quickPrompt, setQuickPrompt] = useState('');

  // File editors state
  const [agentsDraft, setAgentsDraft] = useState('');
  const [agentsSaved, setAgentsSaved] = useState('');
  const [agentsExists, setAgentsExists] = useState(false);

  const [memoryDraft, setMemoryDraft] = useState('');
  const [memorySaved, setMemorySaved] = useState('');

  const [selectedRuleRel, setSelectedRuleRel] = useState<string | null>(null);
  const [ruleDraft, setRuleDraft] = useState('');
  const [ruleSaved, setRuleSaved] = useState('');

  const [selectedWorkflowRel, setSelectedWorkflowRel] = useState<string | null>(null);
  const [workflowDraft, setWorkflowDraft] = useState('');
  const [workflowSaved, setWorkflowSaved] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<ConfirmDeleteTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const toastTimerRef = useRef<number | null>(null);

  const canOpenFolder = isTauriRuntime();

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setNameDraft(displayName);
  }, [displayName]);

  const loadInfo = useCallback(async () => {
    if (!client || !path) return;
    setLoading(true);
    setError(null);
    try {
      const data = await client.call<ProjectInfoPayload>('project.info', { root: path });
      setInfo(data);
      setMemoryDraft(data.memory.text ?? '');
      setMemorySaved(data.memory.text ?? '');

      const agentsFile = await client
        .call<{ text: string; exists: boolean }>('project.file.read', {
          root: path,
          rel: 'AGENTS.md',
        })
        .catch(() => ({ text: '', exists: false }));
      setAgentsExists(Boolean(agentsFile.exists));
      setAgentsDraft(agentsFile.text ?? '');
      setAgentsSaved(agentsFile.text ?? '');
    } catch (err: any) {
      setError(err?.message || tr(lang, 'Не удалось загрузить данные проекта'));
    } finally {
      setLoading(false);
    }
  }, [client, path, lang]);

  useEffect(() => {
    setSelectedRuleRel(null);
    setSelectedWorkflowRel(null);
    void loadInfo();
  }, [loadInfo]);

  const isDirty =
    (tab === 'instructions' && agentsDraft !== agentsSaved) ||
    (tab === 'memory' && memoryDraft !== memorySaved) ||
    (tab === 'rules' && selectedRuleRel !== null && ruleDraft !== ruleSaved) ||
    (tab === 'skills' && selectedWorkflowRel !== null && workflowDraft !== workflowSaved);

  const handleTabChange = (next: ProjectTab) => {
    if (next === tab) return;
    if (isDirty) {
      const ok = window.confirm(tr(lang, 'Есть несохранённые изменения. Переключить вкладку без сохранения?'));
      if (!ok) return;
    }
    setTab(next);
  };

  const writeFile = useCallback(
    async (rel: string, content: string, onSuccess?: () => void) => {
      if (!client) return;
      setSaving(true);
      setError(null);
      try {
        await client.call('project.file.write', { root: path, rel, content });
        onSuccess?.();
        showToast(tr(lang, 'Сохранено'));
        await loadInfo();
      } catch (err: any) {
        setError(err?.message || tr(lang, 'Ошибка сохранения'));
      } finally {
        setSaving(false);
      }
    },
    [client, path, showToast, loadInfo, lang],
  );

  const openRuleEditor = async (rel: string) => {
    if (!client) return;
    if (selectedRuleRel && ruleDraft !== ruleSaved) {
      const ok = window.confirm(tr(lang, 'Есть несохранённые изменения. Открыть другое правило?'));
      if (!ok) return;
    }
    setError(null);
    try {
      const res = await client.call<{ text: string; exists: boolean }>('project.file.read', {
        root: path,
        rel,
      });
      setSelectedRuleRel(rel);
      setRuleDraft(res.text ?? '');
      setRuleSaved(res.text ?? '');
    } catch (err: any) {
      setError(err?.message || tr(lang, 'Не удалось прочитать файл правила'));
    }
  };

  const createNewRule = async () => {
    const raw = window.prompt(tr(lang, 'Имя правила (латиница, цифры, - и _):'), 'code-style');
    if (!raw) return;
    const slug = raw.trim().replace(/\.md$/i, '');
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(slug)) {
      setError(tr(lang, 'Недопустимое имя файла'));
      return;
    }
    const rel = `.agents/rules/${slug}.md`;
    await writeFile(rel, NEW_RULE_TEMPLATE, () => {
      setSelectedRuleRel(rel);
      setRuleDraft(NEW_RULE_TEMPLATE);
      setRuleSaved(NEW_RULE_TEMPLATE);
    });
  };

  const openWorkflowEditor = async (rel: string) => {
    if (!client) return;
    if (selectedWorkflowRel && workflowDraft !== workflowSaved) {
      const ok = window.confirm(tr(lang, 'Есть несохранённые изменения. Открыть другой workflow?'));
      if (!ok) return;
    }
    setError(null);
    try {
      const res = await client.call<{ text: string; exists: boolean }>('project.file.read', {
        root: path,
        rel,
      });
      setSelectedWorkflowRel(rel);
      setWorkflowDraft(res.text ?? '');
      setWorkflowSaved(res.text ?? '');
    } catch (err: any) {
      setError(err?.message || tr(lang, 'Не удалось прочитать workflow'));
    }
  };

  const createNewWorkflow = async () => {
    const raw = window.prompt(tr(lang, 'Имя workflow (латиница, цифры, - и _):'), 'check');
    if (!raw) return;
    const slug = raw.trim().replace(/\.md$/i, '');
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(slug)) {
      setError(tr(lang, 'Недопустимое имя файла'));
      return;
    }
    const rel = `.agents/workflows/${slug}.md`;
    await writeFile(rel, NEW_WORKFLOW_TEMPLATE, () => {
      setSelectedWorkflowRel(rel);
      setWorkflowDraft(NEW_WORKFLOW_TEMPLATE);
      setWorkflowSaved(NEW_WORKFLOW_TEMPLATE);
    });
  };

  const confirmDeleteFile = async (rels: string[]) => {
    const rel = rels[0];
    setDeleteTarget(null);
    if (!client || !rel) return;
    setError(null);
    try {
      await client.call('project.file.delete', { root: path, rel });
      if (selectedRuleRel === rel) setSelectedRuleRel(null);
      if (selectedWorkflowRel === rel) setSelectedWorkflowRel(null);
      showToast(tr(lang, 'Удалено'));
      await loadInfo();
    } catch (err: any) {
      setError(err?.message || tr(lang, 'Не удалось удалить файл'));
    }
  };

  const submitQuickPrompt = () => {
    const text = quickPrompt.trim();
    if (!text) return;
    setQuickPrompt('');
    onStartChat(path, text);
  };

  const otherInstructions = (info?.instructions ?? []).filter((f) => f.rel !== 'AGENTS.md');

  return (
    <div className="devx-agent-proj-page">
      <div className="devx-agent-proj-inner">
        <header className="devx-agent-proj-header">
          <div className="devx-agent-proj-title-block">
            {editingName ? (
              <input
                type="text"
                className="devx-agent-proj-title-input"
                value={nameDraft}
                autoFocus
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setAlias(key, nameDraft);
                    setEditingName(false);
                  } else if (e.key === 'Escape') {
                    setNameDraft(displayName);
                    setEditingName(false);
                  }
                }}
                onBlur={() => {
                  setAlias(key, nameDraft);
                  setEditingName(false);
                }}
              />
            ) : (
              <h1
                className="devx-agent-proj-title"
                onClick={() => setEditingName(true)}
                title={tr(lang, 'Нажмите, чтобы переименовать')}
              >
                {displayName}
              </h1>
            )}
            <div className="devx-agent-proj-path">{path}</div>
          </div>

          <div className="devx-agent-proj-header-actions">
            <button
              type="button"
              className="devx-agent-proj-btn primary"
              onClick={() => onNewChat(path)}
            >
              <IconMessagePlus size={15} />
              <span>{tr(lang, 'Новый чат')}</span>
            </button>
            {canOpenFolder && (
              <button
                type="button"
                className="devx-agent-proj-btn"
                onClick={() => onOpenFolder(path)}
              >
                <IconFolderOpen size={15} />
                <span>{tr(lang, 'Открыть папку')}</span>
              </button>
            )}
            <button
              type="button"
              className="devx-agent-proj-btn"
              onClick={() => togglePin(key)}
            >
              {pinned ? <IconPinnedOff size={15} /> : <IconPin size={15} />}
              <span>{pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}</span>
            </button>
          </div>
        </header>

        <div className="devx-agent-proj-quick">
          <textarea
            className="devx-agent-proj-quick-input"
            rows={1}
            placeholder={tr(lang, 'Быстрый старт: опишите задачу для агента в этом проекте...')}
            value={quickPrompt}
            onChange={(e) => setQuickPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitQuickPrompt();
              }
            }}
          />
          <button
            type="button"
            className="devx-agent-proj-quick-send"
            disabled={!quickPrompt.trim()}
            onClick={submitQuickPrompt}
            aria-label={tr(lang, 'Отправить')}
          >
            <IconArrowUp size={16} stroke={2.2} />
          </button>
        </div>

        <nav className="devx-agent-proj-tabs" role="tablist">
          {(
            [
              ['chats', tr(lang, 'Чаты'), sessions.length],
              ['instructions', tr(lang, 'Инструкции'), info?.instructions.length ?? 0],
              ['rules', tr(lang, 'Правила'), info?.rules.length ?? 0],
              ['memory', tr(lang, 'Память'), info?.memory.exists ? 1 : 0],
              [
                'skills',
                tr(lang, 'Навыки и команды'),
                (info?.skills.length ?? 0) + (info?.workflows.length ?? 0),
              ],
            ] as Array<[ProjectTab, string, number]>
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`devx-agent-proj-tab${tab === id ? ' active' : ''}`}
              onClick={() => handleTabChange(id)}
            >
              <span>{label}</span>
              {count > 0 && <span className="devx-agent-proj-tab-count">{count}</span>}
            </button>
          ))}
        </nav>

        {error && <div className="devx-agent-proj-error">{error}</div>}

        <div className="devx-agent-proj-body" key={tab}>
          {tab === 'chats' && (
            <div className="devx-agent-proj-list">
              {sessions.length === 0 ? (
                <div className="devx-agent-proj-empty">{tr(lang, 'В этом проекте пока нет чатов')}</div>
              ) : (
                sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="devx-agent-proj-chat-row"
                    onClick={() => onOpenSession(s.id, s.cwd || path)}
                  >
                    <div className="devx-agent-proj-chat-title">
                      {s.running && <PlanStepDots size={12} className="devx-sess-running-dots" />}
                      <span>{s.title || tr(lang, 'Без названия')}</span>
                    </div>
                    <div className="devx-agent-proj-chat-meta">
                      <span>{s.messages}</span>
                      <span>·</span>
                      <span>{relativeTime(s.updatedAt, lang)}</span>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}

          {tab === 'instructions' && (
            <div className="devx-agent-proj-section">
              <div className="devx-agent-proj-section-head">
                <div>
                  <div className="devx-agent-proj-section-title">AGENTS.md</div>
                  <div className="devx-agent-proj-section-hint">
                    {tr(lang, 'Основные инструкции проекта. Загружаются в каждый чат этого проекта.')}
                  </div>
                </div>
                {agentsExists ? (
                  <button
                    type="button"
                    className="devx-agent-proj-btn primary"
                    disabled={saving || agentsDraft === agentsSaved}
                    onClick={() =>
                      void writeFile('AGENTS.md', agentsDraft, () => {
                        setAgentsSaved(agentsDraft);
                        setAgentsExists(true);
                      })
                    }
                  >
                    {tr(lang, 'Сохранить')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="devx-agent-proj-btn primary"
                    disabled={saving}
                    onClick={() =>
                      void writeFile('AGENTS.md', DEFAULT_AGENTS_MD, () => {
                        setAgentsDraft(DEFAULT_AGENTS_MD);
                        setAgentsSaved(DEFAULT_AGENTS_MD);
                        setAgentsExists(true);
                      })
                    }
                  >
                    <IconPlus size={14} />
                    <span>{tr(lang, 'Создать AGENTS.md')}</span>
                  </button>
                )}
              </div>

              {agentsExists && (
                <textarea
                  className="devx-agent-proj-editor"
                  value={agentsDraft}
                  onChange={(e) => setAgentsDraft(e.target.value)}
                  spellCheck={false}
                />
              )}

              {otherInstructions.length > 0 && (
                <div className="devx-agent-proj-sublist">
                  <div className="devx-agent-proj-subtitle">
                    {tr(lang, 'Другие найденные инструкции (только чтение)')}
                  </div>
                  {otherInstructions.map((f) => (
                    <div key={f.path} className="devx-agent-proj-ro-row">
                      <IconFileText size={14} />
                      <span className="devx-agent-proj-ro-rel">{f.rel}</span>
                      <span className="devx-agent-proj-ro-meta">{f.size} B</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'rules' && (
            <div className="devx-agent-proj-section">
              <div className="devx-agent-proj-section-head">
                <div>
                  <div className="devx-agent-proj-section-title">{tr(lang, 'Правила проекта')}</div>
                  <div className="devx-agent-proj-section-hint">
                    {tr(lang, 'Совместимо с Antigravity/Codex (.agents/rules)')}
                  </div>
                </div>
                <button
                  type="button"
                  className="devx-agent-proj-btn primary"
                  disabled={saving}
                  onClick={() => void createNewRule()}
                >
                  <IconPlus size={14} />
                  <span>{tr(lang, 'Новое правило')}</span>
                </button>
              </div>

              <div className="devx-agent-proj-split">
                <div className="devx-agent-proj-items">
                  {(info?.rules ?? []).length === 0 ? (
                    <div className="devx-agent-proj-empty">{tr(lang, 'Правил пока нет')}</div>
                  ) : (
                    (info?.rules ?? []).map((rule) => (
                      <div
                        key={rule.rel}
                        className={`devx-agent-proj-item-row${selectedRuleRel === rule.rel ? ' active' : ''}`}
                        onClick={() => void openRuleEditor(rule.rel)}
                      >
                        <div className="devx-agent-proj-item-main">
                          <div className="devx-agent-proj-item-name">{rule.name}</div>
                          {rule.description && (
                            <div className="devx-agent-proj-item-desc">{rule.description}</div>
                          )}
                          <div className="devx-agent-proj-item-badges">
                            <span className="devx-agent-proj-badge">{rule.trigger}</span>
                            <span className="devx-agent-proj-badge">{rule.source}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="devx-agent-proj-icon-btn"
                          title={tr(lang, 'Удалить')}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget({ ids: [rule.rel], title: rule.name, permanent: true });
                          }}
                        >
                          <IconTrash size={14} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {selectedRuleRel && (
                  <div className="devx-agent-proj-editor-pane">
                    <div className="devx-agent-proj-editor-head">
                      <span className="devx-agent-proj-ro-rel">{selectedRuleRel}</span>
                      <button
                        type="button"
                        className="devx-agent-proj-btn primary"
                        disabled={saving || ruleDraft === ruleSaved}
                        onClick={() =>
                          void writeFile(selectedRuleRel, ruleDraft, () => setRuleSaved(ruleDraft))
                        }
                      >
                        {tr(lang, 'Сохранить')}
                      </button>
                    </div>
                    <textarea
                      className="devx-agent-proj-editor"
                      value={ruleDraft}
                      onChange={(e) => setRuleDraft(e.target.value)}
                      spellCheck={false}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'memory' && (
            <div className="devx-agent-proj-section">
              <div className="devx-agent-proj-section-head">
                <div>
                  <div className="devx-agent-proj-section-title">.devx/memory.md</div>
                  <div className="devx-agent-proj-section-hint">
                    {tr(lang, 'Агент сам дописывает сюда важные факты через save_memory. Можно редактировать вручную.')}
                  </div>
                </div>
                <button
                  type="button"
                  className="devx-agent-proj-btn primary"
                  disabled={saving || memoryDraft === memorySaved}
                  onClick={() =>
                    void writeFile('.devx/memory.md', memoryDraft, () =>
                      setMemorySaved(memoryDraft),
                    )
                  }
                >
                  {tr(lang, 'Сохранить')}
                </button>
              </div>
              <textarea
                className="devx-agent-proj-editor"
                value={memoryDraft}
                onChange={(e) => setMemoryDraft(e.target.value)}
                placeholder={tr(lang, 'Память проекта пока пуста.')}
                spellCheck={false}
              />
            </div>
          )}

          {tab === 'skills' && (
            <div className="devx-agent-proj-section">
              <div className="devx-agent-proj-sublist">
                <div className="devx-agent-proj-subtitle">{tr(lang, 'Навыки проекта (только чтение)')}</div>
                {(info?.skills ?? []).length === 0 ? (
                  <div className="devx-agent-proj-empty">{tr(lang, 'Проектных навыков нет')}</div>
                ) : (
                  (info?.skills ?? []).map((sk) => (
                    <div key={sk.name} className="devx-agent-proj-ro-row">
                      <div className="devx-agent-proj-item-main">
                        <div className="devx-agent-proj-item-name">{sk.name}</div>
                        <div className="devx-agent-proj-item-desc">{sk.description}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="devx-agent-proj-section-head" style={{ marginTop: 18 }}>
                <div>
                  <div className="devx-agent-proj-section-title">{tr(lang, 'Workflows (слэш-команды)')}</div>
                  <div className="devx-agent-proj-section-hint">
                    {tr(lang, 'Файлы из .agents/workflows/*.md доступны в чате как /имя.')}
                  </div>
                </div>
                <button
                  type="button"
                  className="devx-agent-proj-btn primary"
                  disabled={saving}
                  onClick={() => void createNewWorkflow()}
                >
                  <IconPlus size={14} />
                  <span>{tr(lang, 'Новый workflow')}</span>
                </button>
              </div>

              <div className="devx-agent-proj-split">
                <div className="devx-agent-proj-items">
                  {(info?.workflows ?? []).length === 0 ? (
                    <div className="devx-agent-proj-empty">{tr(lang, 'Workflows пока нет')}</div>
                  ) : (
                    (info?.workflows ?? []).map((wf) => (
                      <div
                        key={wf.rel}
                        className={`devx-agent-proj-item-row${selectedWorkflowRel === wf.rel ? ' active' : ''}`}
                        onClick={() => void openWorkflowEditor(wf.rel)}
                      >
                        <div className="devx-agent-proj-item-main">
                          <div className="devx-agent-proj-item-name">/{wf.name}</div>
                          {wf.description && (
                            <div className="devx-agent-proj-item-desc">{wf.description}</div>
                          )}
                        </div>
                        <button
                          type="button"
                          className="devx-agent-proj-icon-btn"
                          title={tr(lang, 'Удалить')}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget({ ids: [wf.rel], title: `/${wf.name}`, permanent: true });
                          }}
                        >
                          <IconTrash size={14} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {selectedWorkflowRel && (
                  <div className="devx-agent-proj-editor-pane">
                    <div className="devx-agent-proj-editor-head">
                      <span className="devx-agent-proj-ro-rel">{selectedWorkflowRel}</span>
                      <button
                        type="button"
                        className="devx-agent-proj-btn primary"
                        disabled={saving || workflowDraft === workflowSaved}
                        onClick={() =>
                          void writeFile(selectedWorkflowRel, workflowDraft, () =>
                            setWorkflowSaved(workflowDraft),
                          )
                        }
                      >
                        {tr(lang, 'Сохранить')}
                      </button>
                    </div>
                    <textarea
                      className="devx-agent-proj-editor"
                      value={workflowDraft}
                      onChange={(e) => setWorkflowDraft(e.target.value)}
                      spellCheck={false}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {loading && !info && (
            <div className="devx-agent-proj-empty">{tr(lang, 'Загрузка…')}</div>
          )}
        </div>
      </div>

      <ConfirmDeleteModal
        target={deleteTarget}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={(ids) => void confirmDeleteFile(ids)}
      />
      <SettingsToast message={toast} onClear={() => setToast(null)} />
    </div>
  );
}
