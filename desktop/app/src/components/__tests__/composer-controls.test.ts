import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IconBolt } from '@tabler/icons-react';
import {
  AGENT_EXEC_MODES,
  AgentModeDropdown,
  CommandPlusPopover,
  execModeFromSession,
  execModeToSessionFlags,
  ModelPickerDropdown,
  WorkspaceFolderDropdown,
} from '../ComposerControls';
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
        currentCwd: '/home/mega/Projects/termux-dev',
        recentDirs: ['/home/mega/Projects/termux-dev'],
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
  });
});
