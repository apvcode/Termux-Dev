# Архитектура DevX Desktop (`desktop/spec/architecture.md`)

Документ описывает компонентную архитектуру **DevX Desktop**, взаимодействие с единым ядром `devx serve`, два режима интерфейса («Агент» и «Чат»), стек фронтенда (React + Vite + TypeScript), переиспользование 18 тем и 9 языков из CLI-репозитория, а также структуру каталогов `desktop/` и стратегию веток.

---

## 1. Архитектура компонентов и потоки данных

### 1.1. Ключевой принцип: единое ядро `devx serve`

В текущей кодовой базе `devx` уже реализован фундамент многоклиентской архитектуры в `src/remote/`:
- фоновый хост `RemoteHost` (`src/remote/host.ts`) и демон `runDaemon` (`src/remote/daemon.ts`);
- локальный сокет управления `serveControl` / `ControlClient` (`src/remote/control.ts`: `~/.devx/remote/control.sock` на Linux/macOS и `\\.\pipe\devx-remote-<user>` на Windows);
- изолированные процессы сессий `spawnProcessWorker` (`src/remote/worker-main.ts`, `src/remote/worker-api.ts`);
- защищённый канал с телефоном (`devx-android`): прямой WebSocket (`:47821`) и публичный MQTT Relay с E2EE-шифрованием (P-256 ECDH/ECDSA + HKDF + AES-256-GCM, см. `docs/remote-protocol.md`).

**Целевая архитектура** расширяет этот слой до универсального локального сервера **`devx serve`**:
1. **Единственный владелец состояния `~/.devx`:** все чтения/записи единой сущности `Chat` (`kind: 'chat' | 'agent'`), сообщений, проектов, блокнотов, памяти, настроек `~/.devxrc.json` и синхронизации с телефоном идут через `devx serve`, исключая гонки файлов между CLI и Desktop.
2. **Тонкая Rust-оболочка Tauri 2:** Rust отвечает строго за системную интеграцию (окно, трей, автозапуск, keyring только для ключа синхронизации и локальных секретов Desktop, deep-links, single-instance, updater, запуск/перезапуск sidecar), не дублируя бизнес-логику LLM или хранилища на Rust. API-ключи провайдеров продолжают храниться в `~/.devxrc.json` (права `0600`), чтобы терминальный `devx` работал по SSH и без GUI-keyring.
3. **Прямой локальный WebSocket для UI:** React UI подключается к `devx serve` напрямую по `ws://127.0.0.1:<port>` с одноразовым per-launch токеном авторизации из `~/.devx/serve.json` (передаётся из Rust через Tauri `invoke('get_core_connection')`). Это избавляет от сериализации длинных стримов токенов, больших diff'ов и чанков медиа через Tauri IPC.
4. **Всегда единый старт CLI и общая модель чатов:** терминальный `devx` всегда автоматически подключается к запущенному `devx serve` (иначе работает в standalone-режиме с `~/.devx`). Режимы «Агент» и «Чат» работают с одной и той же сущностью `Chat` (`kind: 'chat' | 'agent'`).

### 1.2. Схема компонентов (Mermaid)

```mermaid
flowchart LR
    subgraph DesktopApp["DevX Desktop (Tauri 2)"]
        UI["React UI<br/>(Vite + TypeScript)<br/>Режим Агента / Режим Чата"]
        Rust["Tauri Rust Shell<br/>TrayIcon · Autostart · Keyring<br/>Deep-Link · Single-Instance<br/>Updater · Sidecar Lifecycle"]
        UI <-->|"Tauri IPC<br/>(invoke / events:<br/>окна, диалоги, keyring, URL)"| Rust
    end

    subgraph Core["Единое ядро devx serve (Portable Node.js + esbuild)"]
        Serve["devx serve<br/>(Local WS RPC + Control Socket<br/>+ Direct WS :47821 + MQTT Relay)"]
        W1["worker-main (PID 1)<br/>Chat kind=agent (cwd: projA)"]
        W2["worker-main (PID 2)<br/>Chat kind=agent (cwd: projB)"]
        ChatSvc["Chat & Knowledge Service<br/>(Chat, Project, Notebook,<br/>Memory, Skills, Sync)"]
        Serve <-->|"Node IPC"| W1
        Serve <-->|"Node IPC"| W2
        Serve <--> ChatSvc
    end

    Storage[("~/.devx & ~/.devxrc.json<br/>sessions · chats · projects<br/>notebooks · memory · skills<br/>remote keys & devices")]
    CLI["Терминальный devx<br/>(CLI / TUI)"]
    Phone["Телефон (devx-android)<br/>Direct WS или MQTT Relay<br/>(P-256 + AES-256-GCM)"]

    Rust -->|"spawn / healthcheck / stop"| Serve
    UI <-->|"Local WS JSON-RPC<br/>(токены, события, diff, чаты)"| Serve
    CLI <-->|"control.sock / Named Pipe<br/>или Local WS"| Serve
    Serve <--> Storage
    Serve <-->|"Синхронизация<br/>только телефон ↔ ПК"| Phone
```

### 1.3. Жизненный цикл sidecar и взаимодействие с внешним `devx serve`

При запуске **DevX Desktop** Rust-оболочка действует по следующему алгоритму:
1. Проверяет, не запущен ли уже внешний/фоновый `devx serve` (через lock/port-файл `~/.devx/serve.json` + ping контрольного сокета и сверку версии протокола).
2. Если `devx serve` уже работает и его версия совместима — Desktop **подключается к нему как клиент** (не порождая второй демон, чтобы CLI, телефон и Desktop видели одни и те же живые сессии).
3. Если `devx serve` не запущен — Tauri запускает встроенный sidecar (`binaries/node` + `resources/core/serve.mjs --port 0 --token <random>`).
4. При закрытии окна:
   - Если включено «Сворачивать в трей» или активна синхронизация с телефоном / бежит агент — окно скрывается в трей, `devx serve` продолжает работу.
   - При явном выходе из трея (`Quit`): если `devx serve` был запущен самим Desktop как sidecar и нет подключённых терминалов/телефонов (или пользователь подтвердил остановку), Rust отправляет graceful `shutdown` и ждёт завершения дочернего процесса перед выходом.

---

## 2. Два режима UI, канонические сущности и RPC-протокол

### 2.1. Переключение режимов и навигация

DevX Desktop объединяет два полноценных рабочих пространства в одном окне с мгновенным переключением в верхнем/боковом переключателе (`Ctrl+1` / `Ctrl+2`) и единой палитрой команд (`Ctrl+K`):

1. **Режим агента (Agent Mode)** — эволюция терминального `devx` и экрана удалённых сессий:
   - Группировка по рабочим папкам (`cwd` проектов) и список бесед `Chat` с `kind: 'agent'` (включая живые сессии, открытые в терминале `terminal: true`, с возможностью перехвата или наблюдения), а также мгновенное переключение любого чата в агентский режим (`chat.setKind`).
   - Стриминг ответа: поток текстовых дельт (`text`), сворачиваемый блок рассуждений (`reasoning` с длительностью), карточки вызовов инструментов (`tool_gen` → `tool_start` → `tool_end`), медиа-вложения (`media` с подгрузкой по `file.get` / `media.resolve`).
   - Встроенные **diff-блоки** для изменений файлов и кнопка отката по checkpoint'ам (`/undo` / `session.undo`).
   - Переключатель режимов работы агента: **Plan** (карточка `plan` с выбором *Выполнить / Сжать контекст и выполнить / Править*), **Agent** (стандартный с подтверждениями), **YOLO** и **Extra** (с двойным подтверждением).
   - Интерактивные карточки подтверждений (`perm` с обратным отсчётом `timeoutMs`), структурированные опросы (`ask`), поле ввода с `@path`-упоминаниями файлов, вставкой изображений/файлов и автодополнением **slash-команд** (`/plan`, `/compact`, `/undo`, `/mcp`, `/effort`, `/model`, `/export` и т. д.).
   - Последующие фазы IDE-lite: правая/левая панель дерева файлов `cwd`, просмотр исходников и встроенный терминал на `@xterm/xterm`.

2. **Режим чата (Chat Mode)** — десктопный паритет с `devx-android` без привязки к папке с кодом:
   - Ветвящиеся чаты (`Chat` + дерево `Message` с `parentId` для редактирования запроса, регенерации ответа и переключения веток `< 1/3 >`).
   - **Проекты (`Project`)**: отдельные пространства со своим системным промптом, инструкциями и прикреплёнными чатами.
   - **Блокноты (`Notebook`) и Источники (`Source`)**: сборники материалов (локальные файлы, PDF, веб-страницы, текстовые вырезки) с поиском по источникам.
   - **Учебные карточки (`Flashcard`)** и **Карта понятий (`ConceptMap`)**: генерация из чатов/блокнотов, режим повторения карточек и интерактивный граф связей.
   - **Библиотека (`LibraryFile`)**, **Память (`MemoryNote`)**, **Навыки (`Skill`)**, **Характер/Персона (`Persona`)**.
   - **Провайдеры (`Provider`) и Настройки (`Settings`)**: общие для обоих режимов (OpenAI/Anthropic форматы, модели из каталогов и кастомные модели, ключи в `~/.devxrc.json` с правами `0600`, системный keyring для ключа синхронизации, 18 тем и 9 языков, статус синхронизации с телефоном).

### 2.2. Канонические сущности (единое JSON-хранилище в `~/.devx/`)

Метаданные режимов «Агент» и «Чат» на этапах 1–5 хранятся в структурированных JSON-файлах и JSONL-журналах внутри `~/.devx/` (без нативных зависимостей SQLite; поиск по источникам — на чистом JS FTS/BM25).

| Сущность | Режим / область | Где хранится | Краткая роль |
| --- | --- | --- | --- |
| `Chat` | Агент и Чат (`kind: 'chat' \| 'agent'`) | `~/.devx/sessions/` / канонический store | Единая сущность беседы и кодинг-сессии (`cwd` и живой `worker-main` при `kind='agent'`) |
| `Message` | Чат / Агент | Внутри `Chat` | Узел сообщения (`id`, `parentId`, `activeChildId`, `role`, `content`, `reasoning`, вложения) |
| `Attachment` / `Blob` | Чат / Агент | `~/.devx/blobs/` (`sha256`) | Вложения сообщений и контент-адресуемые бинарные объекты |
| `Project` | Чат / Агент | `~/.devx/projects/` | Рабочий проект с инструкциями, заметками и привязанными `Chat` |
| `Notebook` | Чат | `~/.devx/notebooks/` | Блокнот знаний (`ideas` / `study`), объединяющий `Source`, карточки и карты понятий |
| `Source` | Чат | Внутри `Notebook` / `Project` | Источник знаний (файл, URL, цитата, извлечённый текст) |
| `Flashcard` | Чат | `~/.devx/notebooks/` / `cards/` | Учебная карточка (вопрос/ответ, интервалы повторения SM-2) |
| `ConceptMap` | Чат | `~/.devx/notebooks/` / `maps/` | Граф понятий (узлы и направленные связи) |
| `LibraryFile` | Чат | `~/.devx/library/` | Сохранённый файл/документ библиотеки пользователя |
| `MemoryNote` | Общее / Чат | `~/.devx/memory/` | Факт/заметка долгосрочной памяти с тегами и источником |
| `Skill` | Общее | `~/.devx/skills/` | Переиспользуемый навык / промпт-инструкция и slash-команда |
| `Persona` | Чат | `~/.devx/personas/` | Профиль характера/роли ассистента |
| `Provider` | Общее | `~/.devxrc.json` | Провайдер LLM (`OpenAI`/`Anthropic`, `baseUrl`, модели, кастомные модели, ключи в `~/.devxrc.json`) |
| `Settings` | Общее | `~/.devxrc.json` + `remote/settings.json` | Тема, `pureBlack`, язык, параметры агента, реле и синка |
| `TrashItem` | Общее | `~/.devx/trash/` | 30-дневная корзина мягко удалённых `Chat`, `Project`, `Notebook` |

### 2.3. Ключевые RPC-методы и события между UI и `devx serve`

Формат кадров совместим с уже описанным в `docs/remote-protocol.md` (`{"k":"req","id":n,"m":"...","p":{...}}`, ответ `{"k":"res","id":n,"ok":true,"r":...}`, поток событий `{"k":"ev","s":id,"n":seq,"e":{...}}` и глобальные уведомления `{"k":"g","e":{...}}`):

- **Пространство `sessions.*` / `session.*` (Режим агента — база из `src/remote/host.ts`):**
  - Запросы: `sessions.list`, `session.open`, `session.detach`, `session.delete`, `session.reset`, `session.send`, `session.stop`, `session.mode`, `session.model`, `session.effort`, `session.rename`, `session.compact`, `session.undo`, `session.info`, `session.tasks`, `session.stopTask`, `session.trust`, `session.mcp`, `session.snapshot`, `session.expand`, `commands.list`, `perm.answer`, `ask.answer`, `plan.decide`, `dirs.list`, `file.get`, `media.resolve`, `upload.begin/chunk/end`.
  - События сессии (`e.e`): `turn_start`, `turn_end`, `user`, `text`, `reasoning`, `tool_gen`, `tool_start`, `tool_end`, `usage`, `state`, `title`, `queued`, `queued_taken`, `perm`, `perm_done`, `ask`, `ask_done`, `plan`, `plan_done`, `compact`, `undone`, `reset`, `note`, `system`, `error`, `reconnecting`, `reconnected`, `gone`, `media`.
- **Пространство `chat.*` и знания (Режим чата, неймспейсы в единственном числе по `core-api.md`):**
  - `chat.list`, `chat.create`, `chat.get`, `chat.send`, `chat.stop`, `chat.rename`, `chat.delete`, `chat.branch` (переключение активной ветки по `parentId`), `chat.message.edit`, `chat.message.regenerate`, `chat.setKind` (переключение `chat` ↔ `agent`);
  - `project.list/create/get/update/delete/attachChat`, `notebook.list/create/get/delete`, `notebook.source.add/remove/reindex`, `notebook.flashcard.generate/list/review`, `notebook.ask`, `library.list/import/get/tag/delete`, `memory.list/create/update/delete/search`, `skill.list/get/save/delete/toggle`, `persona.list/create/update/delete/setDefault`.
  - События (`ev` по `chatId` и глобальные `g`): `chat.delta`, `chat.reasoning`, `chat.done`, `chat.error`, `g: { e: 'chat.created' | 'chat.updated' | 'chat.deleted' | 'project.updated' | 'notebook.updated' | 'memory.updated' | 'skill.updated' | 'persona.updated' }`.
- **Пространство `providers.*` и `settings.*`:**
  - `providers.list`, `models.list`, `provider.add`, `provider.key`, `provider.remove`, `settings.get`, `settings.patch`, `settings.reset`, `settings.autostart.get`, `settings.autostart.set`.
  - Примечание: локальному Desktop-клиенту с валидным токеном не требуется confirmation guard терминала для `provider.add`/`session.trust`/`session.mcp` — эти ограничения относятся только к удалённому телефону (см. `docs/remote-protocol.md`).
- **Пространство `sync.*` (Телефон ↔ ПК без своего сервера):**
  - `sync.status` (подключённые устройства, состояние direct WS `:47821` и MQTT Relay), `sync.pair.begin` (генерация QR `devx-sync1:...`), `sync.pair.confirm` (подтверждение 6-значного SAS-кода в Desktop UI вместо терминала), `sync.devices.list`, `sync.devices.revoke`, `sync.pull`, `sync.push`, `sync.conflicts.resolve`.
  - Глобальные события: `g: { e: 'sync.pairRequest', did, name, sas, via }`.

---

## 3. Стек фронтенда (`desktop/app`)

Базовая платформа: **React 19 (или 18 LTS) + Vite + TypeScript**.

| Задача | Рекомендуемая библиотека | Обоснование и детали интеграции |
| --- | --- | --- |
| **Состояние UI и серверный кэш** | **Zustand** + **TanStack Query (`@tanstack/react-query`)** | **TanStack Query** управляет RPC-запросами списков (`sessions.list`, `chat.list`, `providers.list`, `notebook.*`, `project.*`, `memory.*`), кэшированием и инвалидацией по глобальным событиям `g`. **Zustand** хранит локальное состояние UI (режим Агент/Чат, активный `cwd`, открытые вкладки) и высокочастотные стриминг-буферы токенов `text`/`reasoning` (обновление через `requestAnimationFrame`-батчинг, чтобы стриминг 60–100 ток/с не вызывал каскадных перерисовок всего дерева). |
| **Markdown + GFM + математика** | **`react-markdown`** + **`remark-gfm`** + **`remark-math`** + **`rehype-katex`** | Де-факто стандарт в React: безопасный рендер без `dangerouslySetInnerHTML`, таблицы/чекбоксы GFM, LaTeX-формулы (стили `katex/dist/katex.min.css` бандлятся локально, без CDN). Кастомные компоненты для `a` (открытие ссылок через Tauri `opener`), `img` (`pc:`/`media:` превью), `pre`/`code` и `devx-image`. Завершённые сообщения оборачиваются в `React.memo`. |
| **Подсветка кода** | **`shiki`** (`@shikijs/engine-javascript` или WASM в Web Worker) | Точная VS Code-подсветка (TextMate-грамматики) с поддержкой всех 18 тёмных тем DevX. Использовать `createHighlighterCore` с динамической подгрузкой языков по требованию (не включать все ~200 языков в основной чанк) и JS RegExp-движок или вынос в Web Worker, чтобы подсветка больших файлов не блокировала UI-поток. |
| **Диаграммы и графы** | **`mermaid`** (+ опционально **`@xyflow/react`** для `ConceptMap`) | **`mermaid`** рендерит `mermaid`-блоки из Markdown в изолированном компоненте с кэшем SVG по хэшу исходника и дебаунсом во время стриминга (чтобы не пытаться рендерить недописанный синтаксис на каждом токене). Для интерактивного редактора/просмотрщика **Карты понятий (`ConceptMap`)** в режиме чата дополнительно рекомендуется **`@xyflow/react`** (React Flow) — масштабирование, перетаскивание узлов и поиск. |
| **Diff-просмотр** | **`@pierre/diffs`** | Современная библиотека с готовыми React-компонентами, построенная на CSS Grid, Shadow DOM и Shiki: поддерживает unified и split (side-by-side) просмотр, номера строк, перенос строк и встроенные аннотации без тормозов на больших патчах. *(Резервная альтернатива на случай несовместимости со стилями — `diff2html` или `react-diff-viewer-continued`.)* |
| **Виртуализация длинных лент** | **`@tanstack/react-virtual`** | Длинные агентские сессии содержат сотни шагов с инструментами, картинками и diff'ами. `@tanstack/react-virtual` с `measureElement` корректно работает с элементами переменной высоты, поддерживает точный auto-follow при стриминге, сохранение скролла при подгрузке истории и безболезненную вставку раскрывающихся блоков `reasoning`/`tool`. *(Альтернатива — `react-virtuoso`, если захочется готовый `followOutput` из коробки, но `react-virtual` даёт предсказуемый контроль над DOM при смене веток и ресайзе diff-блоков.)* |
| **Встроенный терминал** | **`@xterm/xterm`** + `@xterm/addon-fit` + `@xterm/addon-webgl` + `@xterm/addon-web-links` | Индустриальный стандарт для IDE-терминалов. Важно предусмотреть автоматический откат с `addon-webgl` на стандартный DOM/Canvas рендерер в случае сбоев WebGL-контекста на Linux WebKitGTK + NVIDIA. Подключается к PTY-потоку в Rust (`portable-pty`) или worker-процессу ядра. |

### 3.1. Переиспользование 18 тем и 9 языков из `devx`

1. **18 цветовых тем (`src/cli/theme.ts`):**
   - В `src/cli/theme.ts` массив `SPECS` уже содержит все **18 канонических палитр** (`cyan`, `purple`, `matrix`, `amber`, `crimson`, `monochrome`, `nord`, `dracula`, `tokyonight`, `gruvbox`, `catppuccin`, `solarized`, `rosepine`, `monokai`, `github`, `ocean`, `sunset`, `forest`) с ключами `ThemeColors`: `accent`, `plan`, `ok`, `warn`, `err`, `yolo`, `text`, `muted`, `faint`, `rule`, `shade`.
   - Эти данные сейчас сцеплены с `picocolors` и ANSI-функциями (`./colors.js`).
   - **Решение:** вынести чистый массив `THEME_SPECS` (только `id`, `name`, `desc`, `aliases`, `colors`) в общий файл без Node/ANSI-зависимостей (например, `src/core/themes-data.ts`), откуда его импортируют и `src/cli/theme.ts`, и `desktop/app`.
   - В React UI тема применяется через CSS Custom Properties на `:root` (`--devx-accent`, `--devx-plan`, `--devx-text`, `--devx-bg: #0a0a0c` для `pureBlack`, и т. д.), синхронизированные с настройкой `theme` в `~/.devxrc.json`.

2. **9 языков (`src/core/i18n.ts` и `src/core/locales/*.ts`):**
   - В `src/core/locales/` уже поддерживаются **9 языков**: `en`, `ru`, `uk`, `de`, `es`, `fr`, `pt`, `zh`, `ja` (~411 ключей в `en.ts`, типизированных через `Messages` и `MsgKey` — TypeScript проверяет наличие всех ключей во всех локалях на этапе компиляции).
   - **Решение:** поскольку `src/core/locales/*.ts` и `src/core/i18n.ts` написаны на чистом TypeScript без Node-импортов (`fs`, `path` не используются!), их можно **напрямую переиспользовать во фронтенде** через TS path alias (`@devx/core/i18n` → `../../src/core/i18n`) или вынести в общий пакет.
   - Новые строки, специфичные только для оконного интерфейса и режима чата (вкладки, трей, блокноты, карточки, карта понятий), добавляются в `desktop/app/src/locales/` (либо с префиксом `desktop.*` / `chat.*` в общие словари, если планируется перевод CLI-сообщений и Desktop в одном месте). Рекомендуется хранить общие настройки/ошибки/статусы в `src/core/locales/`, а исключительно UI-специфичные ключи Desktop — в `desktop/app/src/i18n/` с обёрткой над `t()`.

---

## 4. Структура каталогов `desktop/` и стратегия веток

### 4.1. Структура каталогов

```text
devx/                                   # Корень репозитория (npm-пакет termux-dev)
├── bin/
├── src/                                # Ядро CLI и devx serve
│   ├── core/
│   │   ├── i18n.ts                     # Чистый TS — переиспользуется в Desktop UI
│   │   ├── locales/                    # 9 локалей (en, ru, uk, de, es, fr, pt, zh, ja)
│   │   └── themes-data.ts              # (вынести) Чистые HEX-палитры 18 тем
│   ├── remote/                         # Хост, воркеры, протокол телефон ↔ ПК
│   └── shared/                         # (планируется) Общие RPC-типы и контракты событий
├── desktop/                            # Вся десктопная часть (изолирована от npm pack)
│   ├── package.json                    # Свой изолированный package.json + lockfile!
│   ├── spec/                           # Спецификации этапа 0
│   │   ├── core-api.md                 # Протокол ядра devx serve и RPC
│   │   ├── data-model.md               # Каноническая модель данных (Android ↔ Desktop ↔ CLI)
│   │   ├── sync.md                     # Протокол E2EE-синхронизации телефон ↔ ПК
│   │   ├── packaging.md                # Sidecar, CI/CD, AUR, Windows/Linux
│   │   ├── architecture.md             # Архитектура UI, Tauri и структура каталогов
│   │   ├── schema/                     # JSON Schema (draft 2020-12)
│   │   └── fixtures/                   # Синтетические фикстуры для тестов
│   ├── scripts/                        # Сборка sidecar, загрузка portable Node, генерация AUR/latest.json
│   │   ├── build-sidecar.mjs           # esbuild -> src-tauri/resources/core/{serve,worker}.mjs + JSON
│   │   ├── fetch-node-bins.mjs         # Загрузка node-{linux-x64,linux-arm64,win-x64} в binaries/
│   │   └── make-latest-json.mjs
│   ├── packaging/
│   │   └── aur/
│   │       └── PKGBUILD.tmpl           # Шаблон пакета devx-desktop-bin
│   ├── app/                            # Фронтенд: React + Vite + TypeScript
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vite.config.ts
│   │   └── src/
│   │       ├── api/                    # WS RPC-клиент к devx serve + Tauri IPC адаптер
│   │       ├── stores/                 # Zustand stores (ui, streaming, session/chat buffers)
│   │       ├── components/             # Markdown, Shiki, Mermaid, @pierre/diffs, Xterm, Composer
│   │       ├── features/
│   │       │   ├── agent/              # Режим агента (сессии, diff, plan/perm/ask, дерево файлов)
│   │       │   ├── chat/               # Режим чата (ветки, Project, Notebook, Flashcard, ConceptMap, Library)
│   │       │   ├── sync/               # QR-спаривание, SAS-подтверждение, устройства
│   │       │   └── settings/           # 18 тем, 9 языков, провайдеры, обновления
│   │       ├── i18n/                   # Обёртка над src/core/i18n + desktop-ключи
│   │       └── styles/                 # CSS-переменные тем, KaTeX, layout
│   └── src-tauri/                      # Rust-оболочка Tauri 2
│       ├── Cargo.toml
│       ├── tauri.conf.json
│       ├── capabilities/               # Tauri 2 ACL permissions
│       ├── icons/
│       ├── binaries/                   # (.gitignored) node-<target-triple>[.exe] для сборки
│       ├── resources/                  # (.gitignored) core/{serve.mjs,worker.mjs,*.json}
│       └── src/
│           ├── main.rs                 # Ранний Linux Wayland/NVIDIA фикс (до инициализации GTK)
│           ├── lib.rs                  # Плагины (single-instance, deep-link, autostart, updater, keyring)
│           ├── sidecar.rs              # Жизненный цикл devx serve, поиск внешнего демона
│           └── tray.rs                 # Системный трей и меню
└── package.json                        # CLI dependencies (без React/Vite/Tauri!)
```

**Принцип изоляции зависимостей:** у `desktop/app` и `desktop/scripts` свой `package.json` и `package-lock.json`. Корневой `package.json` не получает фронтенд-зависимостей (`react`, `vite`, `shiki`, `mermaid`, `katex`, `@tauri-apps/api`), чтобы `npm install -g termux-dev` и Termux-установка не увеличивались ни на байт.

### 4.2. Стратегия веток и защита `npm pack`

1. **Ветвление:**
   - Вся разработка Desktop ведётся в ветке **`desktop`**, ответвлённой от **`main`**.
   - Пока `desktop` развивается параллельно с CLI-фичами на `main`, изменения из `main` периодически подтягиваются в `desktop` (`git merge main` или `rebase` до публикации PR), чтобы общие интерфейсы `src/core/` и `src/remote/` не расходились.
   - После стабилизации (либо поэтапно для `src/shared/` и `devx serve`) ветка `desktop` сливается в `main` через PR, где срабатывают оба CI (`ci.yml` для CLI и `desktop-ci.yml` для `desktop/**`).
2. **Гарантия невключения `desktop/` в `npm pack`:**
   - В корневом `package.json` уже используется белый список `"files"`:
     ```json
     "files": [
       "bin",
       "dist",
       "assets/banner.svg",
       "assets/preview.svg",
       "assets/preview.png"
     ]
     ```
   - `npm pack` упаковывает **только** перечисленные пути (плюс `package.json`, `README.md`, `LICENSE`). Каталог `desktop/` и его `node_modules` в npm-архив не попадают.
   - Дополнительно при создании каталога `desktop/` рекомендуется добавить строку `desktop/` в `.npmignore` как вторую линию защиты и дополнить `scripts/check-release.js` проверкой, что файлы из `desktop/` отсутствуют в выводе `npm pack --dry-run --json`.
   - Крупные бинарники в `desktop/src-tauri/binaries/` и сгенерированные бандлы в `desktop/src-tauri/resources/` должны быть добавлены в `.gitignore` (загружаются скриптом `fetch-node-bins.mjs` и собираются `build-sidecar.mjs`).
