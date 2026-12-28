import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IconBolt } from '@tabler/icons-react';
import {
  AGENT_EXEC_MODES,
  AGENT_EXEC_MODE_STORAGE_KEY,
  AgentModeDropdown,
  CommandPlusPopover,
  execModeFromSession,
  execModeToSessionFlags,
  ModelPickerDropdown,
  readRememberedAgentExecMode,
  saveRememberedAgentExecMode,
  WorkspaceFolderDropdown,
} from '../ComposerControls';
import { SearchScreen } from '../../features/search/SearchScreen';
import { buildTurnThinkingData } from '../../features/agent/AgentWorkspace';
import { isFileEditDiff, ToolCard } from '../ToolCard';
import { useAgentStore } from '../../stores/agentStore';
import { decodedBase64ByteLength } from '../../features/agent/uploadAgentFiles';

const DESKTOP_ROOT = path.resolve(import.meta.dirname, '../../../..');

describe('DeepSeek Harness composer controls & smooth Chat↔Agent transitions', () => {
  it('maps AgentExecMode <-> session flags cleanly', () => {
    expect(execModeFromSession({ yolo: false, extra: false })).toBe('agent');
    expect(execModeFromSession({ yolo: true, extra: false })).toBe('yolo');
    expect(execModeFromSession({ yolo: false, extra: true })).toBe('extra');
    expect(execModeFromSession({ yolo: true, extra: true })).toBe('extra');

    expect(execModeToSessionFlags('agent')).toEqual({ yolo: false, extra: false });
    expect(execModeToSessionFlags('yolo')).toEqual({ yolo: true, extra: false });
    expect(execModeToSessionFlags('extra')).toEqual({ yolo: true, extra: true });
    expect(AGENT_EXEC_MODES.map((m) => m.id)).toEqual(['agent', 'yolo', 'extra']);
  });

  it('persists and restores remembered AgentExecMode cleanly', () => {
    const prevStorage = (globalThis as any).localStorage;
    const backing = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
    };
    try {
      expect(readRememberedAgentExecMode()).toBe('agent');
      backing.set(AGENT_EXEC_MODE_STORAGE_KEY, 'invalid-mode');
      expect(readRememberedAgentExecMode()).toBe('agent');

      saveRememberedAgentExecMode('yolo');
      expect(readRememberedAgentExecMode()).toBe('yolo');

      saveRememberedAgentExecMode('extra');
      expect(readRememberedAgentExecMode()).toBe('extra');

      saveRememberedAgentExecMode('agent');
      expect(readRememberedAgentExecMode()).toBe('agent');
    } finally {
      (globalThis as any).localStorage = prevStorage;
    }
  });

  it('computes exact decoded byte lengths from base64 strings', () => {
    expect(decodedBase64ByteLength('')).toBe(0);
    expect(decodedBase64ByteLength('YQ==')).toBe(1); // "a"
    expect(decodedBase64ByteLength('YWI=')).toBe(2); // "ab"
    expect(decodedBase64ByteLength('YWJj')).toBe(3); // "abc"
  });

  it('renders AgentModeDropdown, ModelPickerDropdown, WorkspaceFolderDropdown, and CommandPlusPopover cleanly', () => {
    const modeHtml = renderToStaticMarkup(
      React.createElement(AgentModeDropdown, {
        value: 'extra',
        onChange: () => {},
      }),
    );
    expect(modeHtml).toContain('devx-mode-trigger extra');
    expect(modeHtml).toContain('YOLO Extra');

    const wsHtml = renderToStaticMarkup(
      React.createElement(WorkspaceFolderDropdown, {
        currentCwd: '/workspace/termux-dev',
        recentDirs: ['/workspace/termux-dev'],
        onSelectCwd: () => {},
        onOpenFolderPicker: () => {},
      }),
    );
    expect(wsHtml).toContain('devx-ws-trigger');
    expect(wsHtml).toContain('termux-dev');

    const modelHtml = renderToStaticMarkup(
      React.createElement(ModelPickerDropdown, {
        client: null,
        currentModel: 'deepseek-reasoner',
        providers: [],
        models: [{ id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', context: 128000 }],
        onModelsLoaded: () => {},
        onSelectModel: () => {},
        effort: { supported: true, levels: ['low', 'high'], level: 'high', alwaysOn: false },
        onSelectEffort: () => {},
        open: true,
      }),
    );
    expect(modelHtml).toContain('devx-model-trigger');
    expect(modelHtml).toContain('DeepSeek Reasoner');
    expect(modelHtml).toContain('128k');
    expect(modelHtml).toContain('devx-effort-footer');

    const plusHtml = renderToStaticMarkup(
      React.createElement(CommandPlusPopover, {
        open: true,
        onClose: () => {},
        sections: [
          {
            title: 'Команды',
            items: [
              {
                id: 'compact',
                label: 'Сжать контекст',
                desc: 'Сжать историю (/compact)',
                icon: React.createElement(IconBolt, { size: 15 }),
                onSelect: () => {},
              },
            ],
          },
        ],
      }),
    );
    expect(plusHtml).toContain('devx-cmd-popover');
    expect(plusHtml).toContain('Сжать контекст');
    expect(plusHtml).toContain('/compact');
  });

  it('hides subscription/ACP providers in ModelPickerDropdown when excludeSubscriptions is true', () => {
    const prevByProvider = useAgentStore.getState().modelsByProvider;
    const prevInitialByProvider = useAgentStore.getInitialState().modelsByProvider;
    const apiProvider = {
      id: 'openai',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      hasKey: true,
      custom: false,
      current: false,
    };
    const subProvider = {
      id: 'acp:antigravity',
      name: 'Antigravity',
      baseUrl: '',
      hasKey: true,
      custom: false,
      current: false,
      subscription: true,
    };
    const nextByProvider = {
      openai: [{ id: 'gpt-4.1', name: 'GPT-4.1', context: 128000 }],
      'acp:antigravity': [{ id: 'gemini-neon', name: 'Gemini Neon', context: 1000000 }],
    };
    useAgentStore.getState().setModelsByProvider(nextByProvider);
    (useAgentStore.getInitialState() as any).modelsByProvider = nextByProvider;
    try {
      const chatHtml = renderToStaticMarkup(
        React.createElement(ModelPickerDropdown, {
          client: null,
          currentModel: 'gemini-neon',
          currentProvider: 'acp:antigravity',
          providers: [apiProvider, subProvider],
          models: [{ id: 'gemini-neon', name: 'Gemini Neon', context: 1000000 }],
          onModelsLoaded: () => {},
          onSelectModel: () => {},
          excludeSubscriptions: true,
          open: true,
        }),
      );
      const chatListHtml = chatHtml.slice(chatHtml.indexOf('devx-model-list'));
      expect(chatListHtml).toContain('OpenAI');
      expect(chatListHtml).toContain('GPT-4.1');
      expect(chatListHtml).not.toContain('Antigravity');
      expect(chatListHtml).not.toContain('Gemini Neon');

      const agentHtml = renderToStaticMarkup(
        React.createElement(ModelPickerDropdown, {
          client: null,
          currentModel: 'gemini-neon',
          currentProvider: 'acp:antigravity',
          providers: [apiProvider, subProvider],
          models: [{ id: 'gemini-neon', name: 'Gemini Neon', context: 1000000 }],
          onModelsLoaded: () => {},
          onSelectModel: () => {},
          excludeSubscriptions: false,
          open: true,
        }),
      );
      const agentListHtml = agentHtml.slice(agentHtml.indexOf('devx-model-list'));
      expect(agentListHtml).toContain('OpenAI');
      expect(agentListHtml).toContain('GPT-4.1');
      expect(agentListHtml).toContain('Antigravity');
      expect(agentListHtml).toContain('Gemini Neon');
    } finally {
      useAgentStore.getState().setModelsByProvider(prevByProvider);
      (useAgentStore.getInitialState() as any).modelsByProvider = prevInitialByProvider;
    }
  });

  it('includes sliding pill & directional transition styles without forbidden flicker properties', () => {
    const css = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/styles/global.css'), 'utf8');
    expect(css).toContain('.devx-mode-pill-thumb');
    expect(css).toContain('@keyframes devx-mode-enter-right');
    expect(css).toContain('@keyframes devx-mode-enter-left');
    for (const sel of [
      '.devx-mode-pill-thumb',
      '.devx-mode-stage',
      '.devx-popover-menu',
      '.devx-cmd-popover',
    ]) {
      const match = css.match(new RegExp(`\\${sel}\\s*\\{[^}]*\\}`));
      expect(match?.[0]).toBeTruthy();
      expect(match?.[0]).not.toContain('translateZ(0)');
      expect(match?.[0]).not.toContain('backface-visibility: hidden');
    }
    expect(css).toContain('.devx-nav-collapsible.collapsed');
    expect(css).toContain('@keyframes devx-mode-swap');
    expect(css).not.toMatch(/\.devx-mode-trigger\.yolo[^{]*\{[^}]*--devx-warning/);
    expect(css).not.toMatch(/\.devx-mode-trigger\.extra[^{]*\{[^}]*--devx-danger/);
  });

  it('scopes SearchScreen to agent sessions in agent mode and verifies unified AgentWorkspace', () => {
    const searchHtml = renderToStaticMarkup(
      React.createElement(SearchScreen, {
        open: true,
        mode: 'agent',
        client: null,
        connected: false,
        chats: [
          {
            id: 'c1',
            title: 'Обычный чат',
            spaceId: null,
            spaceName: null,
            model: null,
            pinned: false,
            archived: false,
            locked: false,
            messageCount: 1,
            preview: 'Hi',
            createdAt: 1,
            updatedAt: 2,
          },
        ],
        sessions: [
          {
            id: 's1',
            title: 'Сессия рефакторинга',
            cwd: '/workspace/termux-dev',
            model: 'deepseek-chat',
            updatedAt: 1000,
            createdAt: 900,
            messages: 3,
            open: true,
            running: false,
            status: null,
            terminal: false,
          },
        ],
        projects: [],
        notebooks: [],
        onSelectChat: () => {},
        onSelectSession: () => {},
        onSelectProject: () => {},
        onSelectNotebook: () => {},
        onOpenLibrary: () => {},
        onClose: () => {},
      }),
    );
    expect(searchHtml).toContain('Сессия рефакторинга');
    expect(searchHtml).not.toContain('Обычный чат');

    const appTsx = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/App.tsx'), 'utf8');
    expect(appTsx).not.toContain('devx-agent-topbar-pill');

    const agentWs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/agent/AgentWorkspace.tsx'),
      'utf8',
    );
    expect(agentWs).not.toContain('devx-ws-header');
    expect(agentWs).not.toContain('devx-agent-statusbar');
    expect(agentWs).toContain('devx-topbar-space-pill');
    expect(agentWs).toContain('CollapsibleTurnWork');
    expect(agentWs).toContain('AgentStepsList');
    expect(agentWs).toContain('todo_list');
    expect(agentWs).toContain('StreamingMarkdownView');
    expect(agentWs).toContain('FlyingUserBubble');
    expect(agentWs).toContain('ThinkingSidePanel');

    const toolHtml = renderToStaticMarkup(
      React.createElement(ToolCard, {
        name: 'edit_file',
        desc: 'Edit App.tsx',
        args: '{"path":"src/App.tsx"}',
        result: '--- a/src/App.tsx\n+++ b/src/App.tsx\n@@ -1,1 +1,2 @@\n+line\n-old',
      }),
    );
    expect(toolHtml).toContain('devx-ag-tool');
    expect(toolHtml).toContain('devx-ag-collapse');
    expect(toolHtml).toContain('+1');
    expect(toolHtml).toContain('-1');
    expect(toolHtml).toContain('devx-ag-tool-verb');
    expect(isFileEditDiff('bash', '--- tmp newest ---\n-rw-r--r-- 1 user\n-rw-r--r-- 2 user')).toBe(false);
    expect(isFileEditDiff('edit_file', '--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b')).toBe(true);
    expect(agentWs).toContain('const [toolsOpen, setToolsOpen] = useState(false);');

    const agentComposer = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/agent/Composer.tsx'),
      'utf8',
    );
    expect(agentComposer).toContain('FrostedGlassCanvas');
    expect(agentComposer).toContain('devx-composer-dock');
    expect(agentComposer).toContain('AgentModeDropdown');
    expect(agentComposer).toContain("'session.mode'");

    useAgentStore.getState().clearSession();
    useAgentStore.getState().loadSnapshot('s1', { state: { id: 's1', title: 'Test', cwd: '/tmp', running: false, plan: true, yolo: false, extra: false, model: 'm', effort: { supported: false, levels: [], level: null, alwaysOn: false }, cost: 0, costEstimated: false, ctx: { used: 0, limit: 1000 }, trusted: true, mcpPending: 0, queued: 0 }, items: [] }, 0);
    useAgentStore.getState().enqueueOptimisticUser('Привет агент');
    expect(useAgentStore.getState().items).toHaveLength(1);
    expect((useAgentStore.getState().items[0] as any)?.optimistic).toBe(true);
    expect(useAgentStore.getState().sessionState?.running).toBe(true);
    useAgentStore.getState().applyEvent('s1', 1, { e: 'turn_start' });
    useAgentStore.getState().applyEvent('s1', 2, { e: 'user', text: 'Привет агент', at: 12345 });
    expect(useAgentStore.getState().items).toHaveLength(1);
    expect((useAgentStore.getState().items[0] as any)?.optimistic).toBeUndefined();
    useAgentStore.getState().applyEvent('s1', 3, { e: 'reasoning', d: 'Думаю над планом' });
    useAgentStore.getState().applyEvent('s1', 4, { e: 'plan', id: 'p1', summary: 'План', files: ['a.ts'], steps: ['Шаг 1'] });
    useAgentStore.getState().applyEvent('s1', 5, { e: 'plan_done', id: 'p1', choice: 'go' });
    useAgentStore.getState().applyEvent('s1', 6, { e: 'turn_end' });
    const items = useAgentStore.getState().items;
    expect(items.some((it) => it.k === 'plan' && it.choice === 'go')).toBe(true);
    expect(items.some((it) => it.k === 'thought' && Boolean(it.sec))).toBe(true);

    const beforeCount = items.length;
    useAgentStore.getState().enqueueOptimisticUser('Отменится');
    expect(useAgentStore.getState().items).toHaveLength(beforeCount + 1);
    useAgentStore.getState().rollbackOptimisticUser();
    expect(useAgentStore.getState().items).toHaveLength(beforeCount);
    expect(useAgentStore.getState().sessionState?.running).toBe(false);
    expect(agentWs).toContain('devx-ag-live-status-btn');

    const beforeFlush = buildTurnThinkingData([], 'First thought');
    const afterFlush = buildTurnThinkingData(
      [
        { idx: 0, item: { k: 'thought', text: 'First thought' } },
        { idx: 1, item: { k: 'tool', id: 't1', name: 'bash', desc: '→ Run: ls -la', args: '{}', result: 'ok' } },
        { idx: 2, item: { k: 'thought', text: 'Second thought' } },
        { idx: 3, item: { k: 'tool', id: 't2', name: 'read_file', desc: '→ Read a.ts', args: '{}', result: null } },
      ],
      'Live tail thought',
    );
    expect(afterFlush.reasoning.startsWith(beforeFlush.reasoning)).toBe(true);
    expect(afterFlush.steps).toHaveLength(2);
    expect(afterFlush.steps[0]?.at).toBe('First thought'.length);
    expect(afterFlush.steps[0]?.status).toBe('done');
    expect(afterFlush.steps[0]?.detail).toBe('ls -la');
    expect(afterFlush.steps[1]?.at).toBeGreaterThan(afterFlush.steps[0]!.at!);
    expect(afterFlush.steps[1]?.status).toBe('running');
    expect(afterFlush.steps[1]?.kind).toBe('file');
  });
});
