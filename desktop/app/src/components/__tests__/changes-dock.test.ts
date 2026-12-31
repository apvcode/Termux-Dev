import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ComposerChangesDock, type PendingTurnChange } from '../../features/agent/ComposerChangesDock';
import { parseDeepLink } from '../../utils/deepLink';

const sampleEntries: PendingTurnChange[] = [
  { id: '1', desc: 'src/a.ts', diff: '+1\n-2', added: 5, removed: 2 },
  { id: '2', desc: 'src/b.ts', diff: '+3\n-0', added: 3, removed: 0 },
];

describe('ComposerChangesDock', () => {
  it('renders aggregated diff totals and file count', () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerChangesDock, {
        entries: sampleEntries,
        visible: true,
        reverting: false,
        sessionKey: 'sess-1',
        onAcceptAll: vi.fn(),
        onRejectAll: vi.fn(),
        onOpenFileDiff: vi.fn(),
      }),
    );
    expect(html).toContain('+8');
    expect(html).toContain('-2');
    expect(html).toContain('devx-changes-dock-btn reject');
    expect(html).toContain('devx-changes-dock-btn accept');
  });

  it('disables Accept and Reject buttons while reverting', () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerChangesDock, {
        entries: [sampleEntries[0]],
        visible: true,
        reverting: true,
        sessionKey: 'sess-1',
        onAcceptAll: vi.fn(),
        onRejectAll: vi.fn(),
        onOpenFileDiff: vi.fn(),
      }),
    );
    const disabledCount = (html.match(/disabled=""/g) || []).length;
    expect(disabledCount).toBe(2);
  });

  it('collapses when not visible', () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerChangesDock, {
        entries: sampleEntries,
        visible: false,
        reverting: false,
        sessionKey: 'sess-1',
        onAcceptAll: vi.fn(),
        onRejectAll: vi.fn(),
        onOpenFileDiff: vi.fn(),
      }),
    );
    expect(html).not.toContain(' open');
  });
});

describe('parseDeepLink', () => {
  it('parses devx:// open, settings, agent, and chat links', () => {
    expect(parseDeepLink('devx://open?cwd=%2Fhome%2Fuser%2Fproj')).toEqual({
      kind: 'open-cwd',
      cwd: '/home/user/proj',
    });
    expect(parseDeepLink('devx://open?path=C%3A%5Cproj')).toEqual({
      kind: 'open-cwd',
      cwd: 'C:\\proj',
    });
    expect(parseDeepLink('devx://settings')).toEqual({ kind: 'screen', screen: 'settings' });
    expect(parseDeepLink('devx://agent')).toEqual({ kind: 'mode', mode: 'agent' });
    expect(parseDeepLink('devx://chat')).toEqual({ kind: 'mode', mode: 'chat' });
    expect(parseDeepLink('https://example.com/open?cwd=/tmp')).toBeNull();
    expect(parseDeepLink('devx://open')).toBeNull();
    expect(parseDeepLink('not a url')).toBeNull();
  });
});
