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
import { MarkdownView, stabilizeStreamingTail, StreamingMarkdownView } from '../MarkdownView';
import {
  buildThinkingTimeline,
  FoldedUserText,
  LiveAssistantStatus,
  SourcesListModal,
  ThinkingSidePanel,
} from '../../features/chat/ChatMessageParts';
import { ToolCard } from '../ToolCard';
import { buildTurnThinkingData } from '../../features/agent/AgentWorkspace';
import { ComposerPlanDock } from '../../features/agent/ComposerPlanDock';
import { useChatStore } from '../../stores/chatStore';
import { ConfirmDeleteModal } from '../ConfirmDeleteModal';
import { DevxCardBlock } from '../blocks/InteractiveCardBlock';
import { FileTypeIcon, getFileIconKey } from '../FileTypeIcon';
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
      React.createElement(ThinkingSidePanel, {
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
        sources: [{ title: 'Example', url: 'https://example.com', host: 'example.com', opened: true }],
        streaming: false,
        durationSec: 4,
      }),
    );
    expect(thinkingHtml).toContain('devx-qwen-timeline');
    expect(thinkingHtml).toContain('Проверил прошлые чаты');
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
    expect(mainRs).toContain('has_nvidia');
    expect(mainRs).toContain('dmabuf_disabled');
    expect(mainRs).toContain('WEBKIT_FORCE_VBLANK_TIMER');
    expect(mainRs).toContain('WEBKIT_USE_SKIA_FOR_COMPOSITION');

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

  it('renders ConfirmDeleteModal for single and batch deletion and optimistically removes deleted chats', () => {
    const singleHtml = renderToStaticMarkup(
      React.createElement(ConfirmDeleteModal, {
        target: { ids: ['c1'], title: 'Мой важный чат' },
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(singleHtml).toContain('devx-delete-dialog');
    expect(singleHtml).toContain('Удалить чат?');
    expect(singleHtml).toContain('Мой важный чат');
    expect(singleHtml).toContain('Отмена');
    expect(singleHtml).toContain('Удалить');

    const batchHtml = renderToStaticMarkup(
      React.createElement(ConfirmDeleteModal, {
        target: { ids: ['c1', 'c2', 'c3'] },
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(batchHtml).toContain('Удалить чаты?');
    expect(batchHtml).toContain('Чатов уйдёт в корзину: 3.');

    const emptyHtml = renderToStaticMarkup(
      React.createElement(ConfirmDeleteModal, {
        target: null,
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(emptyHtml).toBe('');

    useChatStore.getState().setChats([
      {
        id: 'c1',
        title: 'Chat 1',
        spaceId: null,
        spaceName: null,
        model: null,
        pinned: false,
        archived: false,
        locked: false,
        messageCount: 1,
        preview: 'Hi',
        createdAt: 1,
        updatedAt: 2,
      },
      {
        id: 'c2',
        title: 'Chat 2',
        spaceId: null,
        spaceName: null,
        model: null,
        pinned: false,
        archived: false,
        locked: false,
        messageCount: 0,
        preview: '',
        createdAt: 3,
        updatedAt: 4,
      },
    ]);
    useChatStore.getState().loadChatPayload({
      chat: {
        id: 'c1',
        title: 'Chat 1',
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
      messages: [],
      activePath: [],
      siblingsMap: {},
      attachments: [],
    });
    expect(useChatStore.getState().activeChatId).toBe('c1');
    useChatStore.getState().removeChatsByIds(['c1']);
    expect(useChatStore.getState().chats.map((c) => c.id)).toEqual(['c2']);
    expect(useChatStore.getState().activeChatId).toBeNull();
  });

  it('renders Android-parity Markdown formatting, rounded copy/export tables, file icons, and zero-reflow frost canvas', () => {
    const md = [
      '<u>обычное</u> ++плюсами++ <u1>подлеж</u1> <u2>сказ</u2> <ud>доп</ud> <udad>обст</udad> <uw>опр</uw>',
      '',
      '==выделение== ~~зачерк~~ <del>тег</del> ||спойлер||',
      '',
      'Внутри строки \\(a^2 + b^2 = c^2\\) и $ x + y $.',
      '',
      '\\[E = mc^2\\]',
      '',
      '| Поле | Значение |',
      '| --- | --- |',
      '| Тест | 42 |',
    ].join('\n');

    const html = renderToStaticMarkup(React.createElement(MarkdownView, { text: md, serif: true }));
    expect(html).toContain('devx-rich-u');
    expect(html).toContain('devx-syntax-u1');
    expect(html).toContain('devx-syntax-u2');
    expect(html).toContain('devx-syntax-ud');
    expect(html).toContain('devx-syntax-udad');
    expect(html).toContain('devx-syntax-uw');
    expect(html).toContain('devx-rich-mark');
    expect(html).toContain('<del');
    expect(html).toContain('devx-rich-spoiler');
    expect(html).toContain('katex');
    expect(html).toContain('devx-md-table-card');
    expect(html).toContain('Копировать');
    expect(html).toContain('Экспорт CSV');

    expect(getFileIconKey('book.pdf')).toBe('ft_pdf');
    expect(getFileIconKey('Fragment 1.txt')).toBe('ft_txt');
    expect(getFileIconKey('app.apk')).toBe('ft_l_apk');
    expect(getFileIconKey('report.docx')).toBe('ft_docx');
    expect(getFileIconKey('sheet.xlsx')).toBe('ft_l_xlsx');
    expect(getFileIconKey('main.py')).toBe('ft_l_py');
    expect(getFileIconKey('mystery.binunknown')).toBe('ft_unknown');

    const pdfSvg = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: 'book.pdf' }));
    const apkSvg = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: 'app.apk' }));
    expect(pdfSvg).toContain('<svg');
    expect(apkSvg).toContain('<g transform="translate(');
    expect(pdfSvg).not.toEqual(apkSvg);

    const chatWs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/chat/ChatWorkspace.tsx'),
      'utf8',
    );
    expect(chatWs).toContain('FrostedGlassCanvas');
    expect(chatWs).toContain('passive: true');

    const frostSrc = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/components/FrostedGlassCanvas.tsx'), 'utf8');
    expect(frostSrc).not.toContain('getClientRects');
    expect(frostSrc).not.toContain('ro.observe(feedEl.firstElementChild)');
    expect(frostSrc).toContain('translate3d(0,');

    const css = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/styles/global.css'), 'utf8');
    expect(css).toContain('contain: layout style;');
    expect(css).not.toContain('content-visibility: auto;');
  });

  it('keeps ThinkingSidePanel timeline keys stable across growing words, newlines, and appended steps', () => {
    const chunks = [
      'Первая строка',
      'Первая строка\nВторая строка',
      'Первая строка\nВторая строка\n\nТретий абзац со словом',
      'Первая строка\nВторая строка\n\nТретий абзац со словом\nЧетвёртая строка',
    ];
    const keys = chunks.map((text) => {
      const items = buildThinkingTimeline(text, []);
      expect(items).toHaveLength(1);
      expect(items[0]?.type).toBe('thought');
      return items[0]?.key;
    });
    expect(new Set(keys).size).toBe(1);

    const prevText = chunks[3];
    const withStep = buildThinkingTimeline(`${prevText}\nПятая строка после шага`, [
      {
        id: 'step-1',
        name: 'web_search',
        kind: 'search',
        label: 'Поиск',
        status: 'done',
        at: prevText.length,
      },
    ]);
    expect(withStep[0]?.type).toBe('thought');
    expect(withStep[0]?.key).toBe(keys[0]);
    expect(withStep[1]?.type).toBe('step');
    expect(withStep[2]?.type).toBe('thought');

    const streamingPanelHtml = renderToStaticMarkup(
      React.createElement(ThinkingSidePanel, {
        open: true,
        onClose: () => {},
        reasoning: prevText,
        steps: [],
        sources: [],
        streaming: true,
      }),
    );
    expect(streamingPanelHtml).toContain('devx-qwen-timeline');
    expect(streamingPanelHtml).toContain('devx-md-stream');

    const css = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/styles/global.css'), 'utf8');
    expect(css).toMatch(/\.devx-qwen-thought-body\s+\.devx-md-settled-block[\s\S]*?animation:\s*none;/);
  });

  it('uses inline devx-card forms instead of CLI ask_questions in Desktop Chat and matches Android submit styling', () => {
    const devxRoot = path.resolve(DESKTOP_ROOT, '..');
    const chatEngineSrc = fs.readFileSync(path.join(devxRoot, 'src/serve/chat-engine.ts'), 'utf8');
    const systemPromptSrc = fs.readFileSync(path.join(devxRoot, 'src/serve/system-prompt.ts'), 'utf8');

    expect(chatEngineSrc).not.toContain('askQuestionsTool.definition');
    expect(chatEngineSrc).toContain('ask in a devx-card form or in plain words');
    expect(systemPromptSrc).not.toContain('clarifying questions via ask_questions');
    expect(systemPromptSrc).toContain('use an inline devx-card form');

    const cardObj = {
      type: 'card',
      title: 'Вопрос',
      subtitle: 'Напиши ответ и нажми «Отправить»',
      children: [
        { type: 'input', id: 'q1', label: 'Что отправить?', multiline: true },
        { type: 'button', label: 'Отправить', action: 'submit' },
      ],
    };
    const cardHtml = renderToStaticMarkup(
      React.createElement(DevxCardBlock, {
        data: cardObj,
        rawJson: JSON.stringify(cardObj),
      }),
    );
    expect(cardHtml).toContain('devx-form-card');
    expect(cardHtml).toContain('devx-pill-btn filled');
    expect(cardHtml).toContain('Отправить');

    const cardBlockSrc = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/components/blocks/InteractiveCardBlock.tsx'),
      'utf8',
    );
    expect(cardBlockSrc).toContain("header || tr(lang, 'Мой ответ:')");
    expect(cardBlockSrc).toContain("submitted && isSubmit\n            ? node.sentLabel || tr(lang, 'Отправлено')");

    const css = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/styles/global.css'), 'utf8');
    expect(css).toMatch(/\.devx-form-card\s+\.devx-pill-btn\s*\{[^}]*width:\s*100%;/);
  });

  it('renders Markdown-formatted user replies (such as card answers) in serif MarkdownView while keeping plain messages sans-serif', () => {
    const cardAnswerHtml = renderToStaticMarkup(
      React.createElement(FoldedUserText, {
        text: 'Мой ответ:\n\n- Что отправить? — Ответ',
      }),
    );
    expect(cardAnswerHtml).toContain('devx-user-md');
    expect(cardAnswerHtml).toContain('devx-md-serif');
    expect(cardAnswerHtml).toContain('<li>');

    const plainUserHtml = renderToStaticMarkup(
      React.createElement(FoldedUserText, {
        text: 'Сделай карточку с вопросом отправки',
      }),
    );
    expect(plainUserHtml).toContain('devx-user-text');
    expect(plainUserHtml).not.toContain('devx-md-serif');
    expect(plainUserHtml).not.toContain('devx-user-md');
  });

  it('stabilizes trailing markdown delimiters while streaming without altering complete or fenced blocks', () => {
    expect(stabilizeStreamingTail('Проверю `de_dust')).toBe('Проверю `de_dust`');
    expect(stabilizeStreamingTail('Проверю `')).toBe('Проверю ');
    expect(stabilizeStreamingTail('Это **важный фрагм')).toBe('Это **важный фрагм**');
    expect(stabilizeStreamingTail('Это **')).toBe('Это ');
    expect(stabilizeStreamingTail('```ts\nconst x = `open')).toBe('```ts\nconst x = `open');
    expect(stabilizeStreamingTail('Готовый текст с `кодом` и **жирным**.')).toBe(
      'Готовый текст с `кодом` и **жирным**.',
    );
  });

  it('avoids streaming block-fade flicker, banned pulse keyframes, and scroll-to-bottom spacer collapse', () => {
    const css = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/styles/global.css'), 'utf8');
    expect(css).not.toContain('devx-stream-block-in');
    expect(css).not.toContain('animation: devx-ag-pulse');
    expect(css).not.toContain('animation: devx-status-breathe');

    const agentWs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/agent/AgentWorkspace.tsx'),
      'utf8',
    );
    expect(agentWs).not.toContain('el.scrollHeight - spacerH - curTop - el.clientHeight');
    const scrollToBottomBlock = agentWs.slice(
      agentWs.indexOf('const scrollToBottomSmooth = useCallback'),
      agentWs.indexOf('const handleStartEdit = useCallback'),
    );
    expect(scrollToBottomBlock).toContain('pinTurnRef.current = true');
    expect(scrollToBottomBlock).not.toContain("spacerRef.current.style.height = '0px'");
    expect(agentWs).toContain('const [toolsOpen, setToolsOpen] = useState(false);');
  });

  it('moves background task notes into reasoning steps, lazy-mounts ToolCard body, and keeps tail spacer outside feed-inner', () => {
    const thinking = buildTurnThinkingData([
      {
        idx: 0,
        item: {
          k: 'note',
          kind: 'bg',
          text: 'bg-1 "Build server" finished (exit code 0) after 4s.\nLast output:\nOK',
        },
      },
    ]);
    expect(thinking.steps).toHaveLength(1);
    expect(thinking.steps[0]?.name).toBe('background_task');
    expect(thinking.steps[0]?.label).toBe('Build server');
    expect(thinking.steps[0]?.note).toBe('OK');

    const closedToolHtml = renderToStaticMarkup(
      React.createElement(ToolCard, {
        name: 'edit_file',
        desc: 'Edit big.ts',
        args: '{"path":"big.ts"}',
        result: '--- a/big.ts\n+++ b/big.ts\n@@ -1 +1 @@\n-a\n+b',
      }),
    );
    expect(closedToolHtml).toContain('devx-ag-collapse');
    expect(closedToolHtml).not.toContain('<pre');
    expect(closedToolHtml).not.toContain('devx-diff');

    const agentWs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/agent/AgentWorkspace.tsx'),
      'utf8',
    );
    expect(agentWs).not.toContain('BackgroundNoteCard');
    expect(agentWs).toMatch(/<\/div>\s*<div ref=\{spacerRef\} className="devx-pin-tail-spacer"/);

    const chatWs = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/chat/ChatWorkspace.tsx'),
      'utf8',
    );
    expect(chatWs).toMatch(/<\/div>\s*<div ref=\{spacerRef\} className="devx-pin-tail-spacer"/);
  });

  it('renders ComposerPlanDock attached to Composer when running with tasks and keeps it hidden when idle', () => {
    const activeHtml = renderToStaticMarkup(
      React.createElement(ComposerPlanDock, {
        sessionKey: 's1',
        running: true,
        tasks: [
          { text: 'Шаг 1', status: 'completed' },
          { text: 'Шаг 2', status: 'in_progress' },
          { text: 'Шаг 3', status: 'pending' },
        ],
      }),
    );
    expect(activeHtml).toContain('devx-plan-dock');
    expect(activeHtml).toContain('Шаг 2');
    expect(activeHtml).toContain('1/3');
    expect(activeHtml).toContain('<svg class="devx-ag-step-dots"');
    expect((activeHtml.match(/<circle/g) ?? []).length).toBeGreaterThanOrEqual(4);

    const css = fs.readFileSync(path.join(DESKTOP_ROOT, 'app/src/styles/global.css'), 'utf8');
    const drawerMatch = css.match(/\.devx-thinking-drawer\s*\{([^}]*)\}/);
    expect(drawerMatch).not.toBeNull();
    expect(drawerMatch![1]).toContain('position: absolute');
    expect(drawerMatch![1]).toContain('translate3d');
    expect(drawerMatch![1]).not.toMatch(/transition:[^;]*\bwidth\b/);

    const feedMatch = css.match(/\.devx-feed\s*\{([^}]*)\}/);
    expect(feedMatch).not.toBeNull();
    expect(feedMatch![1]).toContain('overflow-anchor: none');

    const idleHtml = renderToStaticMarkup(
      React.createElement(ComposerPlanDock, {
        sessionKey: 's1',
        running: false,
        tasks: [{ text: 'Шаг 1', status: 'completed' }],
      }),
    );
    expect(idleHtml).not.toContain('devx-plan-dock-head');

    const composerSrc = fs.readFileSync(
      path.join(DESKTOP_ROOT, 'app/src/features/agent/Composer.tsx'),
      'utf8',
    );
    expect(composerSrc).toContain('ComposerPlanDock');
  });
});
