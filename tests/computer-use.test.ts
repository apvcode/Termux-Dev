import { describe, it, expect, afterEach } from 'vitest';
import {
  COMPUTER_USE_CONTROL_TOOL_NAMES,
  COMPUTER_USE_VISION_TOOL_NAMES,
  computerBatchTool,
  computerDrawPathTool,
  computerDrawStrokesTool,
  computerKeyTool,
  computerScrollTool,
  executeComputerUseTool,
  registerComputerUseBridge,
  type ComputerUseBridge,
} from '../src/tools/computer-use.js';
import { getTools } from '../src/tools/index.js';
import { buildChatTools } from '../src/serve/chat-tools.js';
import { CLIConsoleGuard, buildPermissionRequest, newPermissionMemory, rememberKeyFor } from '../src/permissions/guard.js';
import { imagesToSend } from '../src/providers/shared.js';

function makeFakeBridge(opts: { connected?: boolean; control?: boolean; chatVision?: boolean }): ComputerUseBridge {
  return {
    isConnected: () => opts.connected !== false,
    isControlEnabled: () => Boolean(opts.control),
    isChatVisionEnabled: () => opts.chatVision !== false,
    getCapabilities: () => undefined,
    call: async (action: string) => ({ ok: true, action }),
  };
}

describe('Computer Use tools & gating', () => {
  afterEach(() => {
    registerComputerUseBridge(null);
  });

  it('exposes ONLY read-only vision tools in regular Chat mode', () => {
    registerComputerUseBridge(makeFakeBridge({ connected: true, control: true, chatVision: true }));
    const chatDefs = buildChatTools({
      chatId: 'c1',
      spaceId: null,
      spaceKind: null,
      chatStore: {} as any,
      broadcast: () => {},
    });
    const names = new Set(chatDefs.map((d) => d.name));
    for (const v of COMPUTER_USE_VISION_TOOL_NAMES) {
      expect(names.has(v)).toBe(true);
    }
    for (const c of COMPUTER_USE_CONTROL_TOOL_NAMES) {
      expect(names.has(c)).toBe(false);
    }
  });

  it('hides vision tools in Chat when chatVisionEnabled is false', () => {
    registerComputerUseBridge(makeFakeBridge({ connected: true, control: false, chatVision: false }));
    const chatDefs = buildChatTools({
      chatId: 'c1',
      spaceId: null,
      spaceKind: null,
      chatStore: {} as any,
      broadcast: () => {},
    });
    const names = new Set(chatDefs.map((d) => d.name));
    for (const v of COMPUTER_USE_VISION_TOOL_NAMES) {
      expect(names.has(v)).toBe(false);
    }
  });

  it('exposes control tools in Agent mode only when enabled and not in planMode', () => {
    registerComputerUseBridge(makeFakeBridge({ connected: true, control: false, chatVision: true }));
    const visionOnly = new Set(getTools(false).map((t) => t.name));
    expect(visionOnly.has('computer_screenshot')).toBe(true);
    expect(visionOnly.has('computer_click')).toBe(false);

    registerComputerUseBridge(makeFakeBridge({ connected: true, control: true, chatVision: true }));
    const planNames = new Set(getTools(true).map((t) => t.name));
    expect(planNames.has('computer_screenshot')).toBe(true);
    expect(planNames.has('computer_click')).toBe(false);
    expect(planNames.has('computer_draw_path')).toBe(false);

    const agentNames = new Set(getTools(false).map((t) => t.name));
    for (const v of COMPUTER_USE_VISION_TOOL_NAMES) expect(agentNames.has(v)).toBe(true);
    for (const c of COMPUTER_USE_CONTROL_TOOL_NAMES) expect(agentNames.has(c)).toBe(true);
  });

  it('blocks control tool execution when allowControl is false', async () => {
    registerComputerUseBridge(makeFakeBridge({ connected: true, control: true, chatVision: true }));
    await expect(
      executeComputerUseTool('computer_click', { x: 10, y: 20 }, { allowControl: false }),
    ).rejects.toThrow(/disabled in regular Chat/i);
  });

  it('validates computer_draw_path arguments', () => {
    expect(() => computerDrawPathTool.validateArgs({ points: [[0, 0]] })).toThrow();
    expect(() => computerDrawPathTool.validateArgs({ points: [[0, 0], [100, 120]] })).not.toThrow();
  });

  it('prompts on control tools in PermissionGuard, includes computer_wait, and splits pointer/input keys', () => {
    const memory = newPermissionMemory();
    const guard = new CLIConsoleGuard(false, [], { memory });

    expect(guard.check('computer_screenshot', {})).toBe(false);
    expect(guard.check('computer_zoom', { x1: 0, y1: 0, x2: 100, y2: 100 })).toBe(false);
    expect(guard.check('computer_list_windows', {})).toBe(false);

    expect(guard.check('computer_click', { x: 10, y: 20 })).toBe(true);
    expect(guard.check('computer_draw_path', { points: [[0, 0], [10, 10]] })).toBe(true);
    expect(guard.check('computer_wait', { ms: 500 })).toBe(true);
    expect(guard.check('computer_type', { text: 'hello' })).toBe(true);
    expect(guard.check('computer_key', { key: 'c', modifiers: ['ctrl'] })).toBe(true);

    expect(rememberKeyFor('computer_click', {})).toEqual({ kind: 'tool', key: 'computer_pointer' });
    expect(rememberKeyFor('computer_wait', {})).toEqual({ kind: 'tool', key: 'computer_pointer' });
    expect(rememberKeyFor('computer_type', {})).toEqual({ kind: 'tool', key: 'computer_input' });

    // Approving pointer does NOT silently approve keyboard/focus tools.
    memory.tools.add('computer_pointer');
    expect(guard.check('computer_click', { x: 10, y: 20 })).toBe(false);
    expect(guard.check('computer_draw_path', { points: [[0, 0], [10, 10]] })).toBe(false);
    expect(guard.check('computer_wait', { ms: 500 })).toBe(false);
    expect(guard.check('computer_type', { text: 'hello' })).toBe(true);
    expect(guard.check('computer_key', { key: 'c', modifiers: ['ctrl'] })).toBe(true);

    // High-risk keyboard actions are flagged as danger.
    expect(buildPermissionRequest('computer_type', { text: 'rm -rf /', press_enter: true }).danger).toBe(true);
    expect(buildPermissionRequest('computer_key', { key: 'q', modifiers: ['ctrl'] }).danger).toBe(true);
    expect(buildPermissionRequest('computer_click', { x: 10, y: 20 }).danger).toBe(false);
  });

  it('keeps the latest 2 image-bearing turns in imagesToSend (screenshot + zoom / dual reads)', () => {
    const msgs: any[] = [
      { role: 'tool', content: 'old', images: [{ path: 'old.png', dataUrl: 'data:image/png;base64,1' }] },
      { role: 'assistant', content: 'thinking' },
      { role: 'tool', content: 'top', images: [{ path: 'kb_top.png', dataUrl: 'data:image/png;base64,2' }] },
      { role: 'assistant', content: 'next' },
      { role: 'tool', content: 'mid', images: [{ path: 'kb_mid.png', dataUrl: 'data:image/png;base64,3' }] },
    ];
    const kept = imagesToSend(msgs);
    expect(kept.has(0)).toBe(false);
    expect(kept.has(2)).toBe(true);
    expect(kept.has(4)).toBe(true);
  });

  it('does not let computer_batch bypass computer_input permission or danger flag', () => {
    const memory = newPermissionMemory();
    memory.tools.add('computer_pointer');
    const guard = new CLIConsoleGuard(false, [], { memory });

    const pointerBatch = { actions: [{ action: 'mouse_click', params: { x: 10, y: 10 } }] };
    expect(guard.check('computer_batch', pointerBatch)).toBe(false);
    expect(rememberKeyFor('computer_batch', pointerBatch)).toEqual({ kind: 'tool', key: 'computer_pointer' });

    const inputBatch = { actions: [{ action: 'focus_window', params: { title: 'Browser' } }] };
    expect(guard.check('computer_batch', inputBatch)).toBe(true);
    expect(rememberKeyFor('computer_batch', inputBatch)).toEqual({ kind: 'tool', key: 'computer_input' });

    const dangerBatch = { actions: [{ action: 'type_text', params: { text: 'test', press_enter: true } }] };
    expect(guard.check('computer_batch', dangerBatch)).toBe(true);
    expect(buildPermissionRequest('computer_batch', dangerBatch).danger).toBe(true);
  });

  it('does not offer session/always remember for Computer Use to remote phone peers', async () => {
    let seenOffer: any = null;
    const guard = new CLIConsoleGuard(false, [], {
      remote: true,
      decide: async (_req, offer) => {
        seenOffer = offer;
        return 'deny';
      },
    });
    const allowed = await guard.askUser('computer_click', { x: 10, y: 20 });
    expect(allowed).toBe(false);
    expect(seenOffer).toEqual({});
  });

  it('ignores session/always answers for Computer Use when remote is true', async () => {
    const memory = newPermissionMemory();
    let alwaysCalled = false;
    const guard = new CLIConsoleGuard(false, [], {
      remote: true,
      memory,
      onAlways: () => { alwaysCalled = true; },
      decide: async () => 'session',
    });
    expect(await guard.askUser('computer_click', { x: 10, y: 20 })).toBe(true);
    expect(memory.tools.has('computer_pointer')).toBe(false);
    expect(alwaysCalled).toBe(false);

    const guardAlways = new CLIConsoleGuard(false, [], {
      remote: true,
      memory,
      onAlways: () => { alwaysCalled = true; },
      decide: async () => 'always',
    });
    expect(await guardAlways.askUser('computer_type', { text: 'hi' })).toBe(true);
    expect(memory.tools.has('computer_input')).toBe(false);
    expect(alwaysCalled).toBe(false);
  });

  it('validates computer_batch with mouse_move_rel and key_hold', () => {
    expect(() =>
      computerBatchTool.validateArgs({
        actions: [
          { action: 'mouse_move_rel', params: { dx: 120, dy: -30, steps: 5 } },
          { action: 'key_hold', params: { keys: ['w', 'shift'], ms: 500 } },
        ],
      }),
    ).not.toThrow();
    expect(computerBatchTool.definition.description).toContain('mouse_move_rel');
    expect(computerBatchTool.definition.description).toContain('key_hold');
  });

  it('flags computer_key_hold with modifiers/system keys and Return/Enter key_press as danger', () => {
    expect(buildPermissionRequest('computer_key_hold', { keys: ['w'], ms: 400 }).danger).toBe(false);
    expect(buildPermissionRequest('computer_key_hold', { keys: ['super'], ms: 200 }).danger).toBe(true);
    expect(buildPermissionRequest('computer_key_hold', { keys: ['alt+f4'], ms: 200 }).danger).toBe(true);
    expect(buildPermissionRequest('computer_key_hold', { keys: ['ctrl', 'q'], ms: 200 }).danger).toBe(true);
    expect(buildPermissionRequest('computer_key_hold', { keys: ['alt+tab'], ms: 200 }).danger).toBe(true);
    expect(buildPermissionRequest('computer_key', { key: 'Return' }).danger).toBe(true);
    expect(buildPermissionRequest('computer_key', { key: 'enter' }).danger).toBe(true);
    expect(buildPermissionRequest('computer_key', { key: 'Escape' }).danger).toBe(false);

    const enterBatch = { actions: [{ action: 'key_press', params: { key: 'Return' } }] };
    expect(buildPermissionRequest('computer_batch', enterBatch).danger).toBe(true);

    const holdDangerBatch = { actions: [{ action: 'key_hold', params: { keys: ['ctrl', 'q'], ms: 200 } }] };
    expect(buildPermissionRequest('computer_batch', holdDangerBatch).danger).toBe(true);
  });

  it('validates computer_draw_strokes, computer_scroll, and computer_key modifiers', () => {
    expect(() =>
      computerDrawStrokesTool.validateArgs({
        strokes: [
          { type: 'line', x1: 0, y1: 0, x2: 100, y2: 100 },
          { type: 'circle', cx: 50, cy: 50, r: 25 },
          { points: [[0, 0], [10, 20]] },
        ],
      }),
    ).not.toThrow();
    expect(() =>
      computerDrawStrokesTool.validateArgs({ strokes: [{ type: 'unknown' }] }),
    ).toThrow();
    expect(() =>
      computerDrawStrokesTool.validateArgs({ strokes: [{ type: 'rect', x: 0, y: 0, w: 10 }] }),
    ).toThrow();

    expect(() => computerScrollTool.validateArgs({ x: 10, y: 20, delta_y: -5 })).not.toThrow();
    expect(() => computerScrollTool.validateArgs({ x: NaN })).toThrow();
    expect(() => computerScrollTool.validateArgs({ delta_y: Infinity })).toThrow();

    expect(() => computerKeyTool.validateArgs({ key: 'c', modifiers: ['control', 'lshift'] })).not.toThrow();
    expect(() => computerKeyTool.validateArgs({ key: 'c', modifiers: ['bogus'] })).toThrow();
  });

  it('reuses last screenshot params and chooses file extension by mime in maybeAutoScreenshot', async () => {
    const calls: Array<{ action: string; params: any }> = [];
    registerComputerUseBridge({
      isConnected: () => true,
      isControlEnabled: () => true,
      isChatVisionEnabled: () => true,
      getCapabilities: () => undefined,
      call: async (action: string, params: any = {}) => {
        calls.push({ action, params });
        if (action === 'screenshot') {
          return {
            dataUrl: 'data:image/png;base64,AAAA',
            mime: 'image/png',
            imageWidth: 800,
            imageHeight: 600,
            screenWidth: 1600,
            screenHeight: 1200,
            regionLabel: calls.length > 2 ? 'other-window' : 'paint-window',
          };
        }
        return { ok: true, x: 100, y: 200 };
      },
    });

    await executeComputerUseTool('computer_screenshot', {
      window: 'Paint',
      png: true,
      grid: true,
      gridSpacing: 50,
      maxDim: 1600,
      cursor: false,
    });
    const clickRes = await executeComputerUseTool('computer_click', { x: 10, y: 20 });

    const autoShotCall = calls.filter((c) => c.action === 'screenshot')[1];
    expect(autoShotCall.params).toEqual({
      window: 'Paint',
      png: true,
      grid: true,
      gridSpacing: 50,
      maxDim: 1600,
      cursor: false,
    });
    expect(clickRes.images?.[0]?.path).toMatch(/\.png$/);
    expect(clickRes.text).toContain('screenshot region changed');
  });
});
