import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LLMProvider } from '../../src/core/types.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-host-sec-'));
process.env.DEVX_SESSIONS_DIR = path.join(work, 'sessions');
process.env.DEVX_CONFIG_PATH = path.join(work, 'config.json');

import { RemoteHost, inProcessWorkerFactory } from '../../src/remote/host.js';
import { RemoteClient } from '../../src/remote/client.js';
import { dialDirect } from '../../src/remote/links.js';
import { newIdentity } from '../../src/remote/crypto.js';
import { tempStore } from '../helpers/remote-env.js';

beforeAll(() => {
  fs.writeFileSync(process.env.DEVX_CONFIG_PATH!, JSON.stringify({
    provider: 'fake',
    model: 'm1',
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: 'k',
    maxContextTokens: 50000,
  }));
});

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
});

function fakeProvider(): LLMProvider {
  return {
    id: 'fake',
    async chat() {
      return { content: 'ok', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, cost: 0 } };
    },
  };
}

async function setupWithStartIn() {
  const allowedRoot = fs.mkdtempSync(path.join(work, 'allowed-'));
  const outsideRoot = fs.mkdtempSync(path.join(work, 'outside-'));
  const store = tempStore();
  store.settings.startIn = allowedRoot;

  const host = new RemoteHost(store, {
    workerFactory: inProcessWorkerFactory(() => fakeProvider()),
    port: 0,
    bindHost: '127.0.0.1',
    brokers: [],
  });
  host.onPairRequest = async () => true;
  const { port } = await host.start();
  closers.push(() => host.stop());

  const phone = newIdentity();
  const did = crypto.randomBytes(16).toString('hex');
  const pair = host.beginPairing();
  const payload = JSON.parse(Buffer.from(pair.uri.slice(6), 'base64url').toString());
  const token = Buffer.from(payload.t, 'base64url');
  const link = await dialDirect(`ws://127.0.0.1:${port}`);
  const client = await RemoteClient.connect(link, {
    identity: phone,
    did,
    hostPub: store.identity.pub,
    pair: { token, name: 'Test phone' },
  });
  closers.push(() => client.close());
  return { allowedRoot, outsideRoot, client, host };
}

describe('RemoteHost file-write and upload security', () => {
  it('enforces startIn root and path containment for project.file.write and project.file.delete', async () => {
    const { allowedRoot, outsideRoot, client } = await setupWithStartIn();

    // Allowed write inside startIn root
    const ok = await client.request('project.file.write', {
      root: allowedRoot,
      rel: '.devx/rules/allowed.md',
      content: '# ok\n',
    });
    expect(ok.ok).toBe(true);
    expect(fs.readFileSync(path.join(allowedRoot, '.devx/rules/allowed.md'), 'utf8')).toBe('# ok\n');

    // Escape attempt via ../
    await expect(client.request('project.file.write', {
      root: allowedRoot,
      rel: '../escape.md',
      content: 'nope',
    })).rejects.toThrow();
    expect(fs.existsSync(path.join(path.dirname(allowedRoot), 'escape.md'))).toBe(false);

    // Outside allowedRoot (sibling dir)
    await expect(client.request('project.file.write', {
      root: outsideRoot,
      rel: '.devx/rules/evil.md',
      content: 'nope',
    })).rejects.toThrow(/not allowed/i);
    expect(fs.existsSync(path.join(outsideRoot, '.devx/rules/evil.md'))).toBe(false);

    // Delete outside allowedRoot must fail and preserve the file
    const outsideRule = path.join(outsideRoot, '.devx/rules/keep.md');
    fs.mkdirSync(path.dirname(outsideRule), { recursive: true });
    fs.writeFileSync(outsideRule, 'keep', 'utf8');
    await expect(client.request('project.file.delete', {
      root: outsideRoot,
      rel: '.devx/rules/keep.md',
    })).rejects.toThrow(/not allowed/i);
    expect(fs.existsSync(outsideRule)).toBe(true);
  });

  it('rejects upload.chunk payloads that exceed declared upload size', async () => {
    const { client } = await setupWithStartIn();
    const { uid } = await client.request('upload.begin', {
      name: 'note.txt',
      mime: 'text/plain',
      size: 5,
    });
    await expect(client.request('upload.chunk', {
      uid,
      data: Buffer.from('0123456789').toString('base64'),
    })).rejects.toThrow();
  });
});
