import { describe, it, expect, afterEach } from 'vitest';
import { getTools, getToolSource, CapabilitySession } from '../../src/tools/index.js';
import { registerComputerUseBridge } from '../../src/tools/computer-use.js';

describe('lazy capability loading', () => {
  afterEach(() => {
    registerComputerUseBridge(null);
  });

  it('withholds computer_* tools until load_capability is called and respects planMode', async () => {
    registerComputerUseBridge({
      isConnected: () => true,
      isControlEnabled: () => true,
      isChatVisionEnabled: () => true,
      getCapabilities: () => undefined,
      call: async () => ({ ok: true }),
    });

    const session = new CapabilitySession();
    const src = getToolSource(false, { lazyCapabilities: true, capabilitySession: session });
    const initialNames = new Set(src.current().map((t) => t.name));
    expect(initialNames.has('load_capability')).toBe(true);
    expect(initialNames.has('computer_screenshot')).toBe(false);
    expect(initialNames.has('computer_click')).toBe(false);

    const loader = src.current().find((t) => t.name === 'load_capability')!;
    const out = await loader.execute({ capabilities: ['computer_use'] }, {} as any, {} as any);
    expect(out).toContain('Loaded "computer_use"');
    expect(out).toContain('computer_draw_svg');

    const afterNames = new Set(src.current().map((t) => t.name));
    expect(afterNames.has('computer_screenshot')).toBe(true);
    expect(afterNames.has('computer_click')).toBe(true);
    expect(afterNames.has('load_capability')).toBe(false);

    // PLAN mode only allows read-only vision tools even after loading.
    const planSession = new CapabilitySession();
    const planSrc = getToolSource(true, { lazyCapabilities: true, capabilitySession: planSession });
    expect(planSrc.explainMissing?.('computer_click')).toMatch(/disabled/i);
    expect(planSrc.explainMissing?.('computer_screenshot')).toContain('load_capability');
    const planLoader = planSrc.current().find((t) => t.name === 'load_capability')!;
    await planLoader.execute({ capabilities: ['computer_use'] }, {} as any, {} as any);
    const planAfter = new Set(planSrc.current().map((t) => t.name));
    expect(planAfter.has('computer_screenshot')).toBe(true);
    expect(planAfter.has('computer_click')).toBe(false);

    // Default getTools() without lazyCapabilities remains eager for backward compatibility.
    const eager = new Set(getTools(false).map((t) => t.name));
    expect(eager.has('computer_screenshot')).toBe(true);
    expect(eager.has('computer_click')).toBe(true);
  });
});
