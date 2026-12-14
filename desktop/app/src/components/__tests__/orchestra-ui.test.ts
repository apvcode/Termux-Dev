import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { useAgentStore } from '../../stores/agentStore';
import {
  ModelPickerDropdown,
  readRememberedOrchestraPrefs,
  saveRememberedOrchestraPrefs,
} from '../ComposerControls';
import { detectModelFamily, ModelBrandIcon } from '../ModelBrandIcon';
import { EffortSlider } from '../EffortSlider';
import { SubagentSwarmCard, SubagentsFloatingPill } from '../../features/agent/SubagentSwarmCard';
import { SubagentInspectorDrawer } from '../../features/agent/SubagentInspectorDrawer';

describe('DevX Desktop Orchestra & Subagents UI', () => {
  it('handles subagent lifecycle events and instant setSessionOrchestra in agentStore cleanly', () => {
    useAgentStore.getState().clearSession();
    useAgentStore.getState().loadSnapshot(
      'sess_1',
      {
        state: {
          id: 'sess_1',
          title: 'Test',
          cwd: '/tmp/proj',
          running: true,
          plan: false,
          yolo: false,
          extra: false,
          model: 'gemini-4-neon',
          effort: { supported: false, levels: [], level: null, alwaysOn: false },
          cost: 0,
          costEstimated: false,
          ctx: { used: 0, limit: 100000 },
          trusted: true,
          mcpPending: 0,
          queued: 0,
          orchestra: {
            enabled: false,
            workerProvider: null,
            workerModel: null,
            workerEffort: null,
            maxConcurrent: 6,
            isolation: 'shared',
            autoApproveWorkers: false,
          },
        },
        items: [],
        subagents: [],
      },
      1,
    );

    useAgentStore.getState().setSessionOrchestra({
      enabled: true,
      workerProvider: 'deepseek',
      workerModel: 'deepseek-v4-flash',
      workerEffort: 'high',
    });
    expect(useAgentStore.getState().sessionState?.orchestra?.enabled).toBe(true);
    expect(useAgentStore.getState().sessionState?.orchestra?.workerEffort).toBe('high');

    useAgentStore.getState().applyEvent('sess_1', 2, {
      e: 'subagent_spawned',
      subagent: {
        id: 'sub_1',
        role: 'Security Reviewer',
        mode: 'read_only',
        modelSource: 'worker',
        model: 'deepseek-v4-flash',
        status: 'running',
        isolation: 'shared',
        currentAction: '→ Read auth.ts',
        liveSnippet: 'Checking JWT validation',
        liveReasoning: 'Inspecting token verification flow',
        recentSteps: [{ kind: 'tool_start', text: '→ Read auth.ts', toolName: 'read_file', ts: 1001 }],
        createdAt: 1000,
        startedAt: 1001,
        toolsCount: 1,
        tokensIn: 50,
        tokensOut: 20,
        cost: 0.0001,
        filesTouched: [],
      },
    });

    expect(useAgentStore.getState().subagents).toHaveLength(1);
    expect(useAgentStore.getState().subagents[0].liveReasoning).toBe('Inspecting token verification flow');

    useAgentStore.getState().applyEvent('sess_1', 3, {
      e: 'subagent_done',
      subagent: {
        id: 'sub_1',
        role: 'Security Reviewer',
        mode: 'read_only',
        modelSource: 'worker',
        model: 'deepseek-v4-flash',
        status: 'completed',
        isolation: 'shared',
        currentAction: 'Completed',
        liveSnippet: 'No issues found',
        createdAt: 1000,
        startedAt: 1001,
        endedAt: 2500,
        toolsCount: 2,
        tokensIn: 120,
        tokensOut: 60,
        cost: 0.0003,
        filesTouched: [],
        summary: 'All checks passed.',
      },
    });

    expect(useAgentStore.getState().subagents[0].status).toBe('completed');
    expect(useAgentStore.getState().subagents[0].summary).toBe('All checks passed.');
  });

  it('detects model families for ModelBrandIcon and renders compact Orchestra ModelPicker, inline timeline, SwarmCard, and Drawer', () => {
    expect(detectModelFamily('gemini-4-neon')).toBe('gemini');
    expect(detectModelFamily('gpt-6.1')).toBe('openai');
    expect(detectModelFamily('deepseek-v4.1-flash')).toBe('deepseek');
    expect(detectModelFamily('glm-5')).toBe('glm');
    expect(detectModelFamily('hy4-pro')).toBe('hunyuan');
    expect(detectModelFamily('claude-sonnet-4.5')).toBe('claude');

    const iconHtml = renderToStaticMarkup(
      React.createElement(ModelBrandIcon, { model: 'deepseek-v4.1-flash', size: 15 }),
    );
    expect(iconHtml).toContain('devx-model-brand-ico deepseek');

    const prevStorage = (globalThis as any).localStorage;
    const backing = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
      setItem: (k: string, v: string) => { backing.set(k, String(v)); },
      removeItem: (k: string) => { backing.delete(k); },
    };
    try {
      saveRememberedOrchestraPrefs({
        enabled: true,
        workerProvider: 'deepseek',
        workerModel: 'deepseek-v4-flash',
        workerEffort: 'high',
        maxConcurrent: 10,
        isolation: 'worktree',
        autoApproveWorkers: true,
      });
      const prefs = readRememberedOrchestraPrefs();
      expect(prefs.maxConcurrent).toBe(10);
      expect(prefs.workerEffort).toBe('high');
    } finally {
      (globalThis as any).localStorage = prevStorage;
    }

    const prefs = {
      enabled: true,
      workerProvider: 'deepseek',
      workerModel: 'deepseek-v4-flash',
      workerEffort: 'high',
      maxConcurrent: 10,
      isolation: 'worktree' as const,
      autoApproveWorkers: true,
    };

    const fakeClient = { call: async () => ({}) } as any;

    useAgentStore.getState().setSubagents([
      {
        id: 'sub_1',
        role: 'Security Reviewer',
        mode: 'read_only',
        modelSource: 'worker',
        model: 'deepseek-v4-flash',
        status: 'running',
        isolation: 'shared',
        currentAction: '→ Read auth.ts',
        liveSnippet: 'Checking JWT validation',
        liveReasoning: 'Checking JWT expiry handling',
        recentSteps: [{ kind: 'tool_start', text: '→ Read auth.ts', toolName: 'read_file', ts: 1001 }],
        createdAt: 1000,
        startedAt: 1001,
        toolsCount: 1,
        tokensIn: 50,
        tokensOut: 20,
        cost: 0.0001,
        filesTouched: [],
      },
    ]);

    const pickerHtml = renderToStaticMarkup(
      React.createElement(ModelPickerDropdown, {
        client: fakeClient,
        currentModel: 'gemini-4-neon',
        currentProvider: 'google',
        providers: [],
        models: [],
        onModelsLoaded: () => {},
        onSelectModel: () => {},
        orchestra: {
          prefs,
          activeCount: 1,
          onChange: () => {},
        },
      }),
    );
    expect(pickerHtml).toContain('devx-model-trigger orchestra-on');
    expect(pickerHtml).toContain('devx-model-trigger-arrow');
    expect(pickerHtml).not.toContain('devx-model-trigger-worker');
    expect(pickerHtml).not.toContain('devx-model-trigger-name');
    expect(pickerHtml).toContain('devx-model-brand-ico gemini');
    expect(pickerHtml).toContain('devx-model-brand-ico deepseek');
    expect(pickerHtml).not.toContain('РУКОВОДИТЕЛЬ');

    const sampleItems = useAgentStore.getState().subagents;

    const pillHtml = renderToStaticMarkup(
      React.createElement(SubagentsFloatingPill, {
        client: fakeClient,
        sessionId: 'sess_1',
        onInspect: () => {},
        itemsOverride: sampleItems,
      }),
    );
    expect(pillHtml).toContain('devx-swarm-pill');

    const cardHtml = renderToStaticMarkup(
      React.createElement(SubagentSwarmCard, {
        client: fakeClient,
        sessionId: 'sess_1',
        inspectedId: 'sub_1',
        onInspect: () => {},
        itemsOverride: sampleItems,
      }),
    );
    expect(cardHtml).toContain('devx-swarm-card');
    expect(cardHtml).toContain('Security Reviewer');

    const drawerHtml = renderToStaticMarkup(
      React.createElement(SubagentInspectorDrawer, {
        client: fakeClient,
        sessionId: 'sess_1',
        subagentId: 'sub_1',
        onClose: () => {},
        onNotify: () => {},
        detailOverride: {
          ...sampleItems[0],
          prompt: 'Audit jwt.ts',
          logs: [
            { at: 1001, kind: 'thought', text: 'Checking expiry logic' },
            { at: 1002, kind: 'tool_start', text: '→ Read jwt.ts', toolName: 'read_file' },
          ],
        },
      }),
    );
    expect(drawerHtml).toContain('devx-subagent-drawer open');
    expect(drawerHtml).toContain('devx-qwen-timeline');
    expect(drawerHtml).toContain('devx-qwen-rail');
    expect(drawerHtml).toContain('Security Reviewer');
    expect(drawerHtml).toContain('Audit jwt.ts');
    expect(drawerHtml).toContain('Checking expiry logic');

    const sliderHtml = renderToStaticMarkup(
      React.createElement(EffortSlider, {
        levels: ['off', 'low', 'medium', 'high', 'max'],
        value: 'high',
        caption: 'Уровень рассуждений',
        onChange: () => {},
      }),
    );
    expect(sliderHtml).toContain('devx-effort-slider-track');
    expect(sliderHtml).toContain('devx-effort-slider-fill');
    expect(sliderHtml).toContain('devx-effort-slider-thumb');
    expect(sliderHtml).toContain('devx-effort-slider-badge');
    expect(sliderHtml).toContain('role="slider"');
    expect(sliderHtml).toContain('aria-valuenow="4"');
    expect(sliderHtml).toContain('Высокий');
  });
});
