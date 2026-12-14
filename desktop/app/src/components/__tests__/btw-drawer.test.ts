import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BtwSideDrawer } from '../../features/agent/BtwSideDrawer';
import { useAgentStore } from '../../stores/agentStore';

describe('/btw side drawer & streaming store', () => {
  it('streams reasoning, tools, and answer into agentStore.btw and renders BtwSideDrawer', () => {
    const store = useAgentStore.getState();
    store.clearSession();
    store.loadSnapshot('s-btw', { state: { id: 's-btw', running: false }, items: [] }, 0);

    useAgentStore.getState().applyEvent('s-btw', 1, {
      e: 'btw_start',
      id: 'b1',
      question: 'Что делает этот файл?',
    });
    useAgentStore.getState().applyEvent('s-btw', 2, {
      e: 'btw_reasoning',
      id: 'b1',
      d: 'Проверяю структуру ',
    });
    useAgentStore.getState().applyEvent('s-btw', 3, {
      e: 'btw_tool_start',
      turnId: 'b1',
      id: 't1',
      name: 'read_file',
      label: 'Read src/app.ts',
    });
    useAgentStore.getState().applyEvent('s-btw', 4, {
      e: 'btw_tool_end',
      turnId: 'b1',
      id: 't1',
      name: 'read_file',
      result: 'ok',
    });
    useAgentStore.getState().applyEvent('s-btw', 5, {
      e: 'btw_text',
      id: 'b1',
      d: 'Файл запускает приложение.',
    });
    useAgentStore.getState().applyEvent('s-btw', 6, {
      e: 'btw_end',
      id: 'b1',
    });

    const btw = useAgentStore.getState().btw;
    expect(btw.open).toBe(true);
    expect(btw.running).toBe(false);
    expect(btw.messages).toHaveLength(2);
    expect(btw.messages[0]).toMatchObject({ role: 'user', text: 'Что делает этот файл?' });
    expect(btw.messages[1]).toMatchObject({
      role: 'assistant',
      reasoning: 'Проверяю структуру ',
      text: 'Файл запускает приложение.',
      streaming: false,
    });
    expect(btw.messages[1].tools?.[0]).toMatchObject({
      id: 't1',
      label: 'Read src/app.ts',
      done: true,
    });

    const html = renderToStaticMarkup(
      React.createElement(BtwSideDrawer, {
        client: { call: async () => ({ ok: true }) } as any,
        sessionId: 's-btw',
        onClose: () => {},
        btwOverride: btw,
      }),
    );

    expect(html).toContain('devx-btw-drawer open');
    expect(html).toContain('/btw');
    expect(html).toContain('Что делает этот файл?');
    expect(html).toContain('Read src/app.ts');
    expect(html).toContain('Файл запускает приложение.');
  });
});
