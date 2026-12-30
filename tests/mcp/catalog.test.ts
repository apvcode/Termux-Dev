import { describe, expect, it } from 'vitest';
import {
  MCP_CATALOG,
  parseAntigravityMcpList,
  parseOpenCodeMcpConfig,
  runMcpPostInstall,
} from '../../src/mcp/catalog.js';

describe('MCP catalog & importers', () => {
  it('has unique valid catalog items with command or url', () => {
    const ids = new Set<string>();
    for (const item of MCP_CATALOG) {
      expect(item.id).toMatch(/^[a-z0-9-]+$/);
      expect(ids.has(item.id)).toBe(false);
      ids.add(item.id);
      expect(item.name.length).toBeGreaterThan(0);
      expect(Boolean(item.config.command || item.config.url)).toBe(true);
    }
    expect(ids.has('notion')).toBe(true);
    expect(ids.has('blender')).toBe(true);
    expect(ids.has('playwright')).toBe(true);

    const expectedNewIds = [
      'roblox-studio',
      'unity',
      'unreal-engine',
      'godot',
      'vercel',
      'sentry',
      'slack',
      'firecrawl',
      'sequential-thinking',
      'docker',
      'obsidian',
      'sqlite',
    ];
    for (const id of expectedNewIds) {
      expect(ids.has(id)).toBe(true);
    }

    const gamedevIds = ['roblox-studio', 'unity', 'unreal-engine', 'godot', 'blender'];
    for (const id of gamedevIds) {
      const item = MCP_CATALOG.find((entry) => entry.id === id);
      expect(item?.category).toBe('gamedev');
    }
  });

  it('parses agy mcp list output accurately', () => {
    const sample = [
      'NAME      TYPE   STATUS   COMMAND/URL',
      'blender   stdio  enabled  /usr/bin/uvx mcp-for-blender',
      'notion    stdio  enabled  npx -y mcp-remote https://mcp.notion.com/mcp',
      'unityMCP  http   enabled  http://127.0.0.1:8080/mcp',
      'oldSrv    stdio  disabled npx -y some-pkg "arg with space"',
    ].join('\n');

    const parsed = parseAntigravityMcpList(sample);
    expect(parsed.blender).toEqual({
      command: '/usr/bin/uvx',
      args: ['mcp-for-blender'],
    });
    expect(parsed.notion).toEqual({
      command: 'npx',
      args: ['-y', 'mcp-remote', 'https://mcp.notion.com/mcp'],
    });
    expect(parsed.unityMCP).toEqual({
      url: 'http://127.0.0.1:8080/mcp',
    });
    expect(parsed.oldSrv).toEqual({
      command: 'npx',
      args: ['-y', 'some-pkg', 'arg with space'],
      disabled: true,
    });
  });

  it('parses OpenCode MCP config format', () => {
    const raw = {
      mcp: {
        context7: {
          type: 'remote',
          url: 'https://mcp.context7.com/mcp',
          headers: { Authorization: 'Bearer ${TOKEN}' },
        },
        localTool: {
          type: 'local',
          command: ['npx', '-y', '@modelcontextprotocol/server-memory'],
          environment: { FOO: 'bar' },
          enabled: false,
        },
      },
    };

    const parsed = parseOpenCodeMcpConfig(raw);
    expect(parsed.context7).toEqual({
      url: 'https://mcp.context7.com/mcp',
      headers: { Authorization: 'Bearer ${TOKEN}' },
    });
    expect(parsed.localTool).toEqual({
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-memory'],
      env: { FOO: 'bar' },
      disabled: true,
    });
  });

  it('defines postInstall for blender and skips servers without one', async () => {
    const blender = MCP_CATALOG.find((item) => item.id === 'blender');
    expect(blender?.postInstall).toEqual({
      command: 'uvx',
      args: ['mcp-for-blender', 'install-addon'],
      description: 'Install Blender MCP addon into detected Blender versions',
    });

    const skipped = await runMcpPostInstall('memory', {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-memory'],
    });
    expect(skipped).toEqual({ ran: false, ok: true });
  });
});
