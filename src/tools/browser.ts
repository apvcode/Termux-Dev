import type { Tool } from '../core/types.js';
import { BrowserManager } from '../browser/manager.js';

export interface BrowserExecResult {
  text: string;
  images?: Array<{ path: string; dataUrl: string }>;
}

export interface BrowserProxy {
  execute: (tool: string, args: any) => Promise<BrowserExecResult>;
}

let activeBrowserProxy: BrowserProxy | null = null;

export function registerBrowserProxy(proxy: BrowserProxy | null): void {
  activeBrowserProxy = proxy;
}

export async function executeBrowserTool(name: string, args: any): Promise<BrowserExecResult> {
  const mgr = BrowserManager.getInstance();
  switch (name) {
    case 'browser_open': {
      const url = String(args?.url ?? '').trim();
      if (!url) throw new Error('url is required');
      const st = await mgr.navigate(url, { autoOpen: true });
      return {
        text: JSON.stringify({
          ok: true,
          url: st.url,
          title: st.title,
          tabs: st.tabs.length,
          note: 'Page opened in the built-in browser. Call browser_snapshot to inspect interactive elements.',
        }),
      };
    }
    case 'browser_snapshot': {
      const snap = await mgr.snapshot();
      return {
        text: `URL: ${snap.url}\nTitle: ${snap.title}\nInteractive refs: ${snap.refCount}\n\n${snap.treeText}`,
      };
    }
    case 'browser_click': {
      const pos = await mgr.click({
        ref: args?.ref ? String(args.ref) : undefined,
        selector: args?.selector ? String(args.selector) : undefined,
        x: typeof args?.x === 'number' ? args.x : undefined,
        y: typeof args?.y === 'number' ? args.y : undefined,
        button: args?.button,
        clickCount: typeof args?.clickCount === 'number' ? args.clickCount : undefined,
      });
      const st = mgr.getState();
      return { text: JSON.stringify({ ok: true, clicked: pos, url: st.url, title: st.title }) };
    }
    case 'browser_type': {
      await mgr.type({
        ref: args?.ref ? String(args.ref) : undefined,
        selector: args?.selector ? String(args.selector) : undefined,
        text: String(args?.text ?? ''),
        clear: Boolean(args?.clear),
        submit: Boolean(args?.submit),
      });
      const st = mgr.getState();
      return { text: JSON.stringify({ ok: true, url: st.url, title: st.title }) };
    }
    case 'browser_key': {
      const key = String(args?.key ?? '').trim();
      if (!key) throw new Error('key is required');
      await mgr.pressKey(key);
      return { text: JSON.stringify({ ok: true, key }) };
    }
    case 'browser_scroll': {
      await mgr.scroll({
        direction: args?.direction,
        amount: typeof args?.amount === 'number' ? args.amount : undefined,
        x: typeof args?.x === 'number' ? args.x : undefined,
        y: typeof args?.y === 'number' ? args.y : undefined,
      });
      return { text: JSON.stringify({ ok: true, direction: args?.direction ?? 'down' }) };
    }
    case 'browser_screenshot': {
      const shot = await mgr.screenshot({ fullPage: Boolean(args?.fullPage) });
      return {
        text: JSON.stringify({
          ok: true,
          path: shot.path,
          width: shot.width,
          height: shot.height,
        }),
        images: [{ path: shot.path, dataUrl: shot.dataUrl }],
      };
    }
    case 'browser_tabs': {
      const action = String(args?.action ?? 'list');
      if (action === 'new') {
        const st = await mgr.newTab(args?.url ? String(args.url) : 'about:blank');
        return { text: JSON.stringify({ ok: true, tabs: st.tabs }) };
      }
      if (action === 'select') {
        const st = await mgr.selectTab(String(args?.tabId ?? ''));
        return { text: JSON.stringify({ ok: true, activeTabId: st.activeTabId, url: st.url, title: st.title }) };
      }
      if (action === 'close') {
        const st = await mgr.closeTab(String(args?.tabId ?? ''));
        return { text: JSON.stringify({ ok: true, tabs: st.tabs }) };
      }
      const tabs = await mgr.refreshTabs();
      return { text: JSON.stringify({ tabs }) };
    }
    case 'browser_console': {
      const limit = typeof args?.limit === 'number' ? args.limit : 50;
      return { text: JSON.stringify({ entries: mgr.getConsole(limit) }, null, 2) };
    }
    case 'browser_network': {
      const limit = typeof args?.limit === 'number' ? args.limit : 50;
      const entries = mgr.getNetwork(limit);
      const filtered = args?.errorsOnly
        ? entries.filter((e) => e.error || (typeof e.status === 'number' && e.status >= 400))
        : entries;
      return { text: JSON.stringify({ entries: filtered }, null, 2) };
    }
    case 'browser_eval': {
      const expr = String(args?.expression ?? '').trim();
      if (!expr) throw new Error('expression is required');
      const result = await mgr.evaluate(expr);
      return { text: result };
    }
    case 'browser_handover': {
      const reason = String(args?.reason ?? 'Please complete the action in the browser panel.').trim();
      mgr.requestHandover(reason);
      return {
        text: JSON.stringify({
          ok: true,
          handedOver: true,
          reason,
          instruction:
            'The browser panel has been opened and handed over to the user. Stop calling browser tools for now and ask the user to complete the step and click "Done, continue".',
        }),
      };
    }
    default:
      throw new Error(`Unknown browser tool: ${name}`);
  }
}

function makeBrowserTool(
  name: string,
  description: string,
  parameters: Tool['definition']['parameters'],
): Tool {
  return {
    name,
    definition: { name, description, parameters },
    validateArgs(args: any) {
      if (parameters.required) {
        for (const req of parameters.required) {
          if (args?.[req] === undefined || args?.[req] === null || args?.[req] === '') {
            throw new Error(`Missing required parameter "${req}" for ${name}`);
          }
        }
      }
    },
    async execute(args: any) {
      if (activeBrowserProxy) {
        const res = await activeBrowserProxy.execute(name, args);
        return res.text;
      }
      const res = await executeBrowserTool(name, args);
      return res.text;
    },
  };
}

export const browserOpenTool = makeBrowserTool(
  'browser_open',
  'Open a URL in the built-in Chromium browser (persistent profile with cookies/logins). Auto-opens the live browser panel in DevX Desktop.',
  {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL to open (e.g. http://localhost:5173 or https://example.com)' },
    },
    required: ['url'],
  },
);

export const browserSnapshotTool = makeBrowserTool(
  'browser_snapshot',
  'Capture a compact accessibility tree of the current page with element refs (e1, e2, ...) for clicking and typing.',
  { type: 'object', properties: {} },
);

export const browserClickTool = makeBrowserTool(
  'browser_click',
  'Click an element in the built-in browser by ref (from browser_snapshot), CSS selector, or x/y coordinates.',
  {
    type: 'object',
    properties: {
      ref: { type: 'string', description: 'Element ref from browser_snapshot, e.g. e3' },
      selector: { type: 'string', description: 'CSS selector fallback' },
      x: { type: 'number', description: 'Viewport X coordinate' },
      y: { type: 'number', description: 'Viewport Y coordinate' },
      button: { type: 'string', enum: ['left', 'right', 'middle'] },
      clickCount: { type: 'number' },
    },
  },
);

export const browserTypeTool = makeBrowserTool(
  'browser_type',
  'Type text into an input in the built-in browser (optionally click ref/selector first, clear existing text, and press Enter).',
  {
    type: 'object',
    properties: {
      ref: { type: 'string', description: 'Element ref from browser_snapshot' },
      selector: { type: 'string', description: 'CSS selector fallback' },
      text: { type: 'string', description: 'Text to type' },
      clear: { type: 'boolean', description: 'Select all and clear before typing' },
      submit: { type: 'boolean', description: 'Press Enter after typing' },
    },
    required: ['text'],
  },
);

export const browserKeyTool = makeBrowserTool(
  'browser_key',
  'Press a keyboard key in the built-in browser (Enter, Tab, Escape, Backspace, ArrowDown, ArrowUp, Space, etc.).',
  {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'Key name to press' },
    },
    required: ['key'],
  },
);

export const browserScrollTool = makeBrowserTool(
  'browser_scroll',
  'Scroll the current page in the built-in browser.',
  {
    type: 'object',
    properties: {
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
      amount: { type: 'number', description: 'Pixels to scroll (default 500)' },
    },
  },
);

export const browserScreenshotTool = makeBrowserTool(
  'browser_screenshot',
  'Take a JPEG screenshot of the current browser page and save it to disk.',
  {
    type: 'object',
    properties: {
      fullPage: { type: 'boolean', description: 'Capture beyond the current viewport' },
    },
  },
);

export const browserTabsTool = makeBrowserTool(
  'browser_tabs',
  'List, create, select, or close tabs in the built-in browser.',
  {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'new', 'select', 'close'] },
      tabId: { type: 'string', description: 'Target tab ID for select/close' },
      url: { type: 'string', description: 'Initial URL for new tab' },
    },
    required: ['action'],
  },
);

export const browserConsoleTool = makeBrowserTool(
  'browser_console',
  'Read recent console logs and runtime errors from the current browser page.',
  {
    type: 'object',
    properties: {
      limit: { type: 'number', description: 'Maximum entries to return (default 50)' },
    },
  },
);

export const browserNetworkTool = makeBrowserTool(
  'browser_network',
  'Read recent network requests and HTTP/network errors from the built-in browser.',
  {
    type: 'object',
    properties: {
      limit: { type: 'number', description: 'Maximum entries to return (default 50)' },
      errorsOnly: { type: 'boolean', description: 'Only return failed requests (status >= 400 or network error)' },
    },
  },
);

export const browserEvalTool = makeBrowserTool(
  'browser_eval',
  'Evaluate a JavaScript expression in the current browser page context.',
  {
    type: 'object',
    properties: {
      expression: { type: 'string', description: 'JavaScript expression to run' },
    },
    required: ['expression'],
  },
);

export const browserHandoverTool = makeBrowserTool(
  'browser_handover',
  'Hand control of the built-in browser panel to the user for manual steps (login, 2FA, CAPTCHA, payment). Never try to bypass CAPTCHAs yourself.',
  {
    type: 'object',
    properties: {
      reason: { type: 'string', description: 'Short explanation shown to the user in the browser panel' },
    },
    required: ['reason'],
  },
);

export const BROWSER_READONLY_TOOLS: Tool[] = [
  browserOpenTool,
  browserSnapshotTool,
  browserScreenshotTool,
  browserTabsTool,
  browserConsoleTool,
  browserNetworkTool,
];

export const BROWSER_CONTROL_TOOLS: Tool[] = [
  browserClickTool,
  browserTypeTool,
  browserKeyTool,
  browserScrollTool,
  browserEvalTool,
  browserHandoverTool,
];

export const BROWSER_TOOLS: Tool[] = [...BROWSER_READONLY_TOOLS, ...BROWSER_CONTROL_TOOLS];
