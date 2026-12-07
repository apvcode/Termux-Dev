import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ChatAuroraGlow,
  RotatingGreeting,
  SplashOverlay,
  WelcomeCeremonyOverlay,
} from '../Ceremony';
import { MarkdownView, StreamingMarkdownView } from '../MarkdownView';
import {
  LiveAssistantStatus,
  SourcesListModal,
  ThinkingTimelineModal,
} from '../../features/chat/ChatMessageParts';
import { useChatStore } from '../../stores/chatStore';
import { LANGUAGES } from '../../i18n';

const DESKTOP_ROOT = path.resolve(import.meta.dirname, '../../../..');

describe('DevX Desktop UI stability & anti-flicker guards', () => {
  it('renders Ceremony components cleanly across all 9 languages without per-char/per-word animated spans', () => {
    const splashHtml = renderToStaticMarkup(React.createElement(SplashOverlay, { leaving: false }));
    expect(splashHtml).toContain('devx');
    expect(splashHtml).toContain('devx-splash-screen');

    const auroraHtml = renderToStaticMarkup(
      React.createElement(ChatAuroraGlow, { active: true, ambient: false, mode: 'chat' }),
    );
    expect(auroraHtml).toContain('devx-aurora-layer intense chat');
    expect(auroraHtml).not.toContain('<canvas');

    for (const { id } of LANGUAGES) {
      const welcomeHtml = renderToStaticMarkup(
        React.createElement(WelcomeCeremonyOverlay, {
          lang: id,
          active: true,
          initialName: 'Илья',
          onBeginIris: () => {},
          onFinished: () => {},
        }),
      );
      expect(welcomeHtml).toContain('devx-welcome-question');
      expect(welcomeHtml).not.toContain('devx-welcome-char');
      expect(welcomeHtml).not.toContain('<canvas');

      const greetHtml = renderToStaticMarkup(
        React.createElement(RotatingGreeting, {
          lang: id,
          name: 'Илья',
          mode: 'chat',
        }),
      );
      expect(greetHtml).toContain('devx-phrase-line');
      expect(greetHtml).not.toContain('devx-word-blur');
    }
  });

  it('keeps chatStore activePath message identities stable while streaming tokens', () => {
    useChatStore.getState().clearActiveChat();
    const msg1 = {
      id: 'u1',
      chatId: 'c1',
      parentId: null,
      role: 'user' as const,
      content: 'Привет',
      attachmentIds: [],
      status: 'complete' as const,
      createdAt: 1,
      updatedAt: 1,
    };
    const msg2 = {
      id: 'a1',
      chatId: 'c1',
      parentId: 'u1',
      role: 'assistant' as const,
      content: '',
      attachmentIds: [],
      status: 'inflight' as const,
      createdAt: 2,
      updatedAt: 2,
    };
    useChatStore.getState().loadChatPayload({
      chat: {
        id: 'c1',
        title: 'Тест',
        titleFinal: true,
        spaceKind: null,
        spaceId: null,
        spaceName: null,
        model: null,
        selectedChildren: {},
        pinned: false,
        archived: false,
        locked: false,
        createdAt: 1,
        updatedAt: 2,
      },
      messages: [msg1, msg2],
      attachments: [],
      activePath: [msg1, msg2],
      siblingsMap: {},
    });

    const initialPathRef = useChatStore.getState().activePath;
    useChatStore.getState().applyChatEvent({
      e: 'chat.stream',
      chatId: 'c1',
      messageId: 'a1',
      kind: 'reasoning',
      delta: 'Думаю...',
    });
    useChatStore.getState().applyChatEvent({
      e: 'chat.stream',
      chatId: 'c1',
      messageId: 'a1',
      kind: 'delta',
      delta: 'Ответ ',
    });
    useChatStore.getState().applyChatEvent({
      e: 'chat.stream',
      chatId: 'c1',
      messageId: 'a1',
      kind: 'delta',
      delta: 'готов.',
    });

    const midState = useChatStore.getState();
    expect(midState.activePath).toBe(initialPathRef);
    expect(midState.streaming?.reasoning).toBe('Думаю...');
    expect(midState.streaming?.content).toBe('Ответ готов.');

    useChatStore.getState().applyChatEvent({
      e: 'chat.stream',
      chatId: 'c1',
      messageId: 'a1',
      kind: 'done',
      message: { ...msg2, content: 'Ответ готов.', status: 'complete' },
    });
    const finalState = useChatStore.getState();
    expect(finalState.streaming).toBeNull();
    expect(finalState.activePath[1]?.content).toBe('Ответ готов.');
    expect(finalState.activePath[1]?.status).toBe('complete');

    // Hydration from inflight payload + live snapshot + beginStreaming + sources
    useChatStore.getState().beginStreaming('c1', 'a2');
    expect(useChatStore.getState().streaming?.messageId).toBe('a2');
    useChatStore.getState().applyChatEvent({
      e: 'chat.stream',
      chatId: 'c1',
      messageId: 'a2',
      kind: 'sources',
      sources: [{ title: 'Docs', url: 'https://example.org/docs', host: 'example.org', opened: true }],
    });
    expect(useChatStore.getState().streaming?.sources).toHaveLength(1);
    expect(useChatStore.getState().streaming?.sources[0]?.opened).toBe(true);

    useChatStore.getState().clearActiveChat();
    useChatStore.getState().loadChatPayload({
      chat: {
        id: 'c1',
        title: 'Тест',
        titleFinal: true,
        spaceKind: null,
        spaceId: null,
        spaceName: null,
        model: null,
        selectedChildren: {},
        pinned: false,
        archived: false,
        locked: false,
        createdAt: 1,
        updatedAt: 2,
      },
      messages: [msg1, msg2],
      attachments: [],
      activePath: [msg1, msg2],
      siblingsMap: {},
      live: {
        messageId: 'a1',
        content: 'Частичный',
        reasoning: 'Анализ',
        steps: [{ id: 's1', name: 'web_search', kind: 'search', label: 'Поиск', status: 'running', at: 2 }],
        sources: [{ title: 'Site', url: 'https://site.test', host: 'site.test', opened: false }],
      },
    });
    const hydrated = useChatStore.getState();
    expect(hydrated.streaming?.messageId).toBe('a1');
    expect(hydrated.streaming?.content).toBe('Частичный');
    expect(hydrated.streaming?.steps[0]?.kind).toBe('search');
    expect(hydrated.streaming?.sources).toHaveLength(1);
  });

  it('renders live status, chronological thinking timeline, grouped sources, and streaming markdown safely', () => {
    const streamMdHtml = renderToStaticMarkup(
      React.createElement(StreamingMarkdownView, {
        text: 'Первый абзац\n\nВторой абзац',
        streaming: true,
        serif: true,
      }),
    );
    expect(streamMdHtml).toContain('devx-md-stream');

    const statusHtml = renderToStaticMarkup(
      React.createElement(LiveAssistantStatus, {
        streaming: true,
        hasContent: false,
        reasoning: '**Проверяю файлы**',
        steps: [
          {
            id: 's1',
            name: 'web_search',
            kind: 'search',
            label: 'Поиск в интернете',
            detail: 'рыбченкова',
            status: 'running',
            at: 0,
          },
        ],
        sources: [{ title: 'Example', url: 'https://example.com', host: 'example.com', opened: false }],
        onOpenThinking: () => {},
        onOpenSources: () => {},
      }),
    );
    expect(statusHtml).toContain('devx-live-status-btn');
    expect(statusHtml).toContain('devx-favicon-stack');
    expect(statusHtml).toContain('Просмотрено сайтов: 1');

    const thinkingHtml = renderToStaticMarkup(
      React.createElement(ThinkingTimelineModal, {
        open: true,
        onClose: () => {},
        reasoning: 'Первый шаг мысли. Второй шаг после инструмента.',
        steps: [
          {
            id: 's1',
            name: 'search_chats',
            kind: 'history',
            label: 'Ищу в чатах',
            detail: 'русский язык',
            note: 'Русский язык на завтра',
            status: 'done',
            at: 19,
          },
        ],
        streaming: false,
        durationSec: 4,
      }),
    );
    expect(thinkingHtml).toContain('devx-thinking-timeline');
    expect(thinkingHtml).toContain('Ищу в чатах');
    expect(thinkingHtml).toContain('русский язык');

    const sourcesHtml = renderToStaticMarkup(
      React.createElement(SourcesListModal, {
        sources: [
          { title: 'Read Doc', url: 'https://rusneb.ru/doc', host: 'rusneb.ru', opened: true },
          { title: 'Search Hit', url: 'https://forms.app/hit', host: 'forms.app', opened: false },
        ],
        onClose: () => {},
      }),
    );
    expect(sourcesHtml).toContain('Прочитано');
    expect(sourcesHtml).toContain('Найдено');
    expect(sourcesHtml).toContain('rusneb.ru');
    expect(sourcesHtml).toContain('forms.app');
  });

  it('keeps global.css and workspace components free of WebKitGTK flicker and scroll-lag hazards', () => {
    const css = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/styles/global.css'), 'utf8');
    expect(css).not.toMatch(/backdrop-filter\s*:/);
    expect(css).not.toMatch(/filter\s*:\s*blur/);
    expect(css).not.toMatch(/mix-blend-mode\s*:/);
    expect(css).not.toMatch(/mask-image\s*:/);
    expect(css).not.toMatch(/devx-msg-pop/);
    expect(css).not.toMatch(/devx-composer-aura/);
    expect(css).toContain('font-display: block;');
    expect(css).toContain('.devx-chat-feed');
    expect(css).toContain('.devx-chat-workspace::before');
    expect(css).toMatch(/\.devx-welcome-stage\s*\{[^}]*\}/);
    expect(css.match(/\.devx-welcome-stage\s*\{[^}]*\}/)?.[0]).not.toContain('translateZ(0)');
    expect(css.match(/\.devx-phrase-line\s*\{[^}]*\}/)?.[0]).not.toContain('translateZ(0)');
    expect(css.match(/\.devx-phrase-line\s*\{[^}]*\}/)?.[0]).toContain('display: block;');

    const html = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/index.html'), 'utf8');
    expect(html).toContain('background: #000000;');
    expect(html).toContain('href="/fonts/inter_variable.ttf"');
    expect(html).toContain('href="/fonts/source_serif_4_variable.ttf"');

    const tauriConf = fs.readFileSync(path.join(DESKTOP_ROOT, 'src-tauri/tauri.conf.json'), 'utf8');
    expect(tauriConf).toContain('"backgroundColor": "#000000"');

    const mainRs = fs.readFileSync(path.join(DESKTOP_ROOT, 'src-tauri/src/main.rs'), 'utf8');
    expect(mainRs).toContain('WEBKIT_DISABLE_DMABUF_RENDERER');
    expect(mainRs).toContain('WAYLAND_DISPLAY');
    expect(mainRs).toContain('is_wayland');
    expect(mainRs).toContain('WEBKIT_FORCE_VBLANK_TIMER');
    expect(mainRs).not.toContain('WEBKIT_USE_SKIA_FOR_COMPOSITION');

    const appTsx = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/App.tsx'), 'utf8');
    expect(appTsx).toContain('{(!welcomeShown || irisOpening) && mainContent}');

    const chatWs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/chat/ChatWorkspace.tsx'),
      'utf8',
    );
    expect(chatWs).not.toContain('devx-ws-header');
  });

  it('memoizes MarkdownView and isolates composer input state with rAF scrolling', () => {
    expect((MarkdownView as unknown as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for('react.memo'));
    const mdHtml = renderToStaticMarkup(
      React.createElement(MarkdownView, { text: 'Привет **мир**', serif: true }),
    );
    expect(mdHtml).toContain('<strong>мир</strong>');

    const chatWs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/chat/ChatWorkspace.tsx'),
      'utf8',
    );
    expect(chatWs).toContain('const ChatComposerDock = memo(');
    expect(chatWs).toContain('window.requestAnimationFrame');

    const appTsx = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/App.tsx'), 'utf8');
    expect(appTsx).toContain('const HomeComposer = memo(');

    const agentWs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/agent/AgentWorkspace.tsx'),
      'utf8',
    );
    expect(agentWs).toContain('window.requestAnimationFrame');
  });
});
