# Каноническая модель данных DevX (Android ↔ Desktop ↔ CLI)

Документ описывает единую каноническую модель данных для **DevX Desktop** (Tauri 2 + React, ядро `devx serve` + общая папка `~/.devx`), **CLI (`devx`)** и **DevX Android**, а также правила E2E-синхронизации **телефон ↔ ПК** без собственного сервера.

**Архитектурный принцип подключения CLI ↔ ядро:** терминальный `devx` **всегда автоматически** подключается к уже запущенному ядру `devx serve` (без отдельного флага); если ядро не запущено, `devx` работает автономно с той же общей папкой `~/.devx`. Чаты и агентские сессии хранятся **вместе как единая сущность `Chat`** с полем `kind: "chat" | "agent"` (переключение режима = смена `kind` без создания отдельного хранилища или отдельной сущности `AgentSession`).

Все JSON-схемы (draft `https://json-schema.org/draft/2020-12/schema`) расположены в [schema/](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/), а валидные синтетические фикстуры — в [fixtures/](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/).

---

## 1. Результаты инвентаризации текущих хранилищ

### 1.1. Android (`devx-android`)

По результатам аудита [build.gradle.kts](file:///home/mega/Projects/termux-dev/devx-android/app/build.gradle.kts), [Storage.kt](file:///home/mega/Projects/termux-dev/devx-android/app/src/main/java/com/apvcode/devx/data/Storage.kt), [Domain.kt](file:///home/mega/Projects/termux-dev/devx-android/app/src/main/java/com/apvcode/devx/data/Domain.kt), [Projects.kt](file:///home/mega/Projects/termux-dev/devx-android/app/src/main/java/com/apvcode/devx/data/Projects.kt), [PrefFiles.kt](file:///home/mega/Projects/termux-dev/devx-android/app/src/main/java/com/apvcode/devx/data/PrefFiles.kt) и др.:

- **Room / SQLite для данных приложения НЕ используется.** В приложении нет Room-сущностей и миграций БД (`Attachments.kt` лишь открывает прикреплённые пользователем `.db`/`.sqlite` файлы в режиме `OPEN_READONLY` для текстовой сводки в контекст LLM).
- **Все доменные данные уже хранятся в виде атомарных JSON-файлов** (`AtomicFile.write`) в `context.filesDir`:
  - `chats/<id>.json` — отдельные JSON-файлы чатов с деревом сообщений (`Msg.parentId` + `Chat.selected`);
  - `projects.json` и `projects_meta.json` (`__format: 2`) — список имён и метаданные проектов/блокнотов (`ProjectInfo`, `StudyPlan`, `Flashcard`, `Concept`, `ConceptLink`, `Lesson`, `ExamResult`, `StudyLog`, `sources`, `cheatsheet`);
  - `providers.json`, `model.json`, `efforts.json` — провайдеры, выбранная модель, уровни рассуждений (`off`..`max`);
  - `memory.json`, `memory_summary.json`, `project_<id>.json`, `project_<id>_summary.json` — глобальная и проектная память;
  - `library_meta.json` — AI-сводки и `firstSeen` файлов библиотеки;
  - `mcp_servers.json` — удалённые HTTP/REST MCP-серверы;
  - `tasks.json` — локальные будильники/расписания (`ScheduledTask`);
  - `remote_computers.json` — спаренные ПК (`ComputerStore`, **device-local**).
- **Файлы/блобы** в `context.filesDir`: `attachments/`, `artifacts/<id12>/`, `workspace/<chatId>/`, `card_images/`, `skills/`, `trash/<id12>/`.
- **Настройки и секреты** в `SharedPreferences` (XML): `devx_prefs.xml` (`Prefs` + `Persona`), `settings.xml` (`maxPhotos`), `skills.xml` (`off`), `cards.xml`, `rich_state.xml`, `applock.xml`, `secrets.xml` (AES-256-GCM с аппаратным ключом в Android KeyStore: API-ключи, токены MCP, ключи веб-поиска, PBKDF2-хэш PIN), а также локальные `autobackup.xml`, `earcon.xml`, `dnd.xml`.

**Вывод о совместимости:** переход на единую каноническую JSON-модель **не требует сложной миграции из Room/SQLite** — в Android достаточно маппера/адаптера поверх существующих JSON-хранилищ (или инкрементального перехода на канонические JSON-структуры).

### 1.2. CLI (`devx/src/` и `~/.devx/`)

По результатам аудита [session.ts](file:///home/mega/Projects/termux-dev/devx/src/core/session.ts), [session-journal.ts](file:///home/mega/Projects/termux-dev/devx/src/core/session-journal.ts), [session-media.ts](file:///home/mega/Projects/termux-dev/devx/src/core/session-media.ts), [types.ts](file:///home/mega/Projects/termux-dev/devx/src/core/types.ts), [custom-providers.ts](file:///home/mega/Projects/termux-dev/devx/src/core/custom-providers.ts), [local-config.ts](file:///home/mega/Projects/termux-dev/devx/src/core/local-config.ts), [memory.ts](file:///home/mega/Projects/termux-dev/devx/src/core/memory.ts), [remote/store.ts](file:///home/mega/Projects/termux-dev/devx/src/remote/store.ts):

- `~/.devxrc.json` (+ `.bak`, права `0600`) — глобальный конфиг (активные `provider`/`model`/`baseUrl`/`apiKey`, карты `apiKeys`/`baseUrls`/`customProviders`/`effort`/`contextLimits`/`prices`/`reasoningProfiles`, политики `trustedProjects`/`trustedMcp`/`bashAllowlist`/`allowedTools`/`hooks`, настройки интерфейса и `webSearch`).
- `<cwd>/.devx.json` или `.devxrc.json` — проектный конфиг (безопасные поля применяются всегда, привилегированные — только при `trustedProjects[cwd] === true`).
- `~/.devx/sessions/` — снапшоты `<id>.json` (+ `.bak`), WAL-журнал `<id>.jsonl` (`{"g":N,"k":"h|m|s",...}`), и вынесенные картинки `<id>.images/<sha256_32>.<ext>`. Сообщения хранятся **линейным массивом** OpenAI/Anthropic-формата (`role: system|user|assistant|tool`, `tool_calls`, `tool_call_id`, `thinking_blocks`, `reasoning`, `at`, `checkpoint`).
- `<cwd>/.devx/memory.md` — Markdown-файл с буллетами `• <факт>` (при работе в `~` — `~/.devx/memory.md`).
- `<cwd>/.devx/plan.md` — утверждённый план (TTL 24 часа).
- `~/.devx/commands/`, `<cwd>/.devx/commands/`, `<cwd>/.claude/commands/` — пользовательские слэш-команды (`.md` / `.prompt` с YAML frontmatter).
- `~/.devx/mcp.json`, `<cwd>/.devx/mcp.json`, `<cwd>/.mcp.json` — stdio и HTTP MCP-серверы.
- `~/.devx/history.jsonl` — история введённых промптов (до 500 строк).
- `~/.devx/formats.json`, `capabilities.json`, `price-catalog.json`, `reasoning-catalog.json`, `vision-catalog.json`, `update-check.json` — локальные кэши.
- `~/.devx/remote/` — `identity.json` (ECDSA P-256), `devices.json`, `settings.json`, `uploads/`, `marks.json`, `control.sock`.

---

## 2. Идентификаторы, версионирование и формат E2E-синхронизации

### 2.1. Обоснование формата `id`: UUIDv7 (RFC 9562)

Для всех канонических сущностей (кроме `Blob`) выбран **UUIDv7** (`^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`):

| Критерий | UUIDv7 (RFC 9562) | ULID |
| :--- | :--- | :--- |
| Стандартизация | Официальный стандарт IETF RFC 9562 (2024), `"format": "uuid"` в JSON Schema | Де-факто спецификация, нет нативного `format` |
| Хронологическая сортировка | 48-битный префикс Unix ms + 74 случайных/монотонных бита | 48-битный префикс Unix ms + 80 случайных бит |
| Нативная поддержка стека | Rust `uuid::Uuid::now_v7()`, TypeScript/Node, Kotlin/Java `java.util.UUID` | Требует сторонних Crockford Base32 парсеров |
| Коллизии при оффлайн-создании | Практически исключены (74 бита энтропии на миллисекунду) | Практически исключены |

- **Исключение — `Blob`:** использует контент-адресуемый `id = "sha256:<64 hex>"` для автоматической дедупликации одинаковых файлов/картинок между телефоном и ПК.
- **Миграция legacy ID:** старые идентификаторы (`sess_<ts>_<rand>`, 8-символьные `ProjectInfo.id`, 5-символьные `MemoryNote.id`, `c...`/`l...`/`k...` в `StudyPlan`) при первичной миграции получают детерминированный или сгенерированный `UUIDv7`, а исходный ID сохраняется в опциональном поле `legacyId` / `legacySessionId` / `shortId`.

### 2.2. Общий конверт сущности для Sync-протокола

Каждая сущность содержит:
- `"schemaVersion": 1`
- `"type": "<CanonicalEntityName>"` — точное каноническое имя (`Chat` — объединяет обычный чат и режим `AgentSession`, `Message`, `Attachment`, `Blob`, `Project`, `Notebook`, `Source`, `Flashcard`, `ConceptMap`, `LibraryFile`, `MemoryNote`, `Skill`, `Persona`, `Provider`, `Settings`, `TrashItem`)
- `"id"` (UUIDv7 или `sha256:...` для `Blob`)
- Метаданные синхронизации: `updatedAt` (Unix ms), `deletedAt` (`null` или Unix ms для tombstone / 30-дневной корзины), `syncRev` (монотонный счётчик или LWW-метка), `originDeviceId`.
- Локальные поля устройства изолируются внутри вложенного объекта `deviceLocal` (при отправке в sync-канал `deviceLocal` вырезается или не включается в payload).

---

## 3. Канонические сущности

### 3.1. `Chat` (единая сущность: обычный чат и режим `AgentSession`)

Схема: [chat.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/chat.schema.json) · Фикстура: [chat.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/chat.json) · **Статус:** синхронизируется (кроме `temporary: true` и `agent.deviceLocal`).

**Объединение режимов (`kind: "chat" | "agent"`):**
Чаты (Android / Desktop chat mode) и сессии агента (`devx serve` / терминальный `devx` / Remote-сессии) хранятся **в одном общем хранилище как единая сущность `Chat`**. Отдельной сущности/таблицы `AgentSession` не существует:
- `kind = "chat"` — обычный разговор (Android / Desktop);
- `kind = "agent"` — сессия coding-агента с рабочим каталогом, режимом (`normal | plan | yolo | extra`), инструментами, чекпоинтами и стоимостью.
- Переключение режима в UI или CLI выполняется изменением `kind` (без миграции между хранилищами), а подструктура `agent` (`$defs/AgentState` внутри [chat.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/chat.schema.json)) опциональна и заполняется при `kind == "agent"` (и может сохраняться при временном переключении обратно в `kind == "chat"`).

| Поле | Тип | Обяз. | Sync | Описание |
| :--- | :--- | :---: | :---: | :--- |
| `schemaVersion` | `integer (1)` | да | да | Версия схемы. |
| `type` | `"Chat"` | да | да | Дискриминатор для Sync-протокола. |
| `id` | `UuidV7` | да | да | Уникальный ID чата/сессии. |
| `legacyId` | `string \| null` | нет | нет | Прежний ID (`sess_...` или UUIDv4). |
| `kind` | `"chat" \| "agent"` | да | да | Режим беседы; переключение режима = изменение `kind`. |
| `title` | `string` | да | да | Заголовок чата (до 200 символов). |
| `titleFinal` | `boolean` | да | да | Итоговый заголовок (сгенерирован моделью или задан пользователем). |
| `spaceKind` | `"project" \| "ideas" \| "study" \| null` | нет | да | Тип родительского пространства. |
| `spaceId` | `string \| null` | нет | да | UUIDv7 проекта или блокнота. |
| `spaceName` | `string \| null` | нет | да | Денормализованное имя пространства (для обратной совместимости). |
| `model` | `ModelRef \| null` | нет | да | Привязанная модель `{ providerId, modelId }`. |
| `selectedChildren` | `Record<string, UuidV7>` | да | да | Карта активного ветвления: `"root"` или `parentId -> childId`. |
| `pinned` | `boolean` | да | да | Закреплён в списке. |
| `archived` | `boolean` | да | да | В архиве. |
| `locked` | `boolean` | да | да | Заблокирован экраном блокировки (не попадает в поиск/Library). |
| `temporary` | `boolean` | нет | нет | Временный чат (не сохраняется и не синхронизируется). |
| `libraryFileIds` | `UuidV7[]` | нет | да | Файлы библиотеки, подключённые к чату. |
| `compactionSummary` | `object \| null` | нет | да | Сжатое резюме ранней части переписки (`text`, `upToMessageId`, `tokensBefore`, `tokensAfter`, `messageCount`, `durationSeconds`). |
| `agent` | `AgentState \| null` | нет | частично | Подструктура агентского режима (`$defs/AgentState`): `mode` (`normal\|plan\|yolo\|extra`), `planMode`, `yolo`, `extra`, `status`, `effort`, `costUsd`, `costEstimated`, `ctxUsed`, `ctxLimit`, `mcp` (`pendingCount`, `activeServers[]`) — синхронизируются; **`agent.deviceLocal`** (`deviceId`, `cwd`, `workspaceDir`, `trusted`, `terminalAttached`, `queuedCount`, `journalGen`, `checkpoints[]`, `backgroundTasks[]`, `pendingApproval`) — **строго device-local** (стримится только по live RPC, не сохраняется в sync-состояние других устройств). |
| `createdAt`, `updatedAt` | `TimestampMs` | да | да | Время создания и последнего изменения. |
| `deletedAt`, `trashExpiresAt` | `TimestampMs \| null` | нет | да | Мягкое удаление и срок 30-дневной корзины. |

**Таблица соответствия (Android ↔ Каноническая модель `Chat` ↔ CLI/Remote):**

| Android (`Chat` в `Domain.kt` + `SessionState` в `RemoteSession.kt`) | Каноническая модель (`Chat`) | CLI (`ChatSession` в `session.ts` + `SessionRuntime` в `remote/runtime.ts`) |
| :--- | :--- | :--- |
| `id: String` | `id: UuidV7` | `id: "sess_<ts>_<rand>"` -> `legacyId` |
| обычный `Chat` vs `RemoteSession` | `kind: "chat" \| "agent"` | всегда агентская сессия (`kind = "agent"`) |
| `title`, `titleFinal` | `title`, `titleFinal` | `title`, `titleGenerated` |
| `projectId`, `project` | `spaceId`, `spaceName`, `spaceKind` | отсутствует (привязка через `cwd`) |
| `model: ModelRef?` | `model: { providerId, modelId }` | `model: string` + `config.provider` |
| `selected: Map<String, String>` | `selectedChildren` | отсутствует (линейный массив) |
| `pinned`, `archived`, `locked`, `temporary` | одноимённые поля | отсутствуют |
| `summary`, `summaryUpTo`, `summaryBefore/After/Count/Seconds` | `compactionSummary` | inline в `History` + `COMPACT_MARK` |
| `libraryFiles: List<Attachment>` | `libraryFileIds: UuidV7[]` | отсутствует |
| `SessionState.plan/yolo/extra/effort/cost/ctx` (в `RemoteSession`) | `agent.{mode, planMode, yolo, extra, status, effort, costUsd, costEstimated, ctxUsed, ctxLimit, mcp}` | `ChatSession.{planMode, totalCost, costEstimated}` + `SessionRuntime.state()` |
| `workspace/<chatId>/`, `SessionState.cwd/trusted/terminal/queued` | `agent.deviceLocal.{deviceId, cwd, workspaceDir, trusted, terminalAttached, queuedCount, journalGen, checkpoints, backgroundTasks, pendingApproval}` | `cwd`, `journalGen`, `checkpoints[]`, `BackgroundManager`, `Permission` |

---

### 3.2. `Message`

Схема: [message.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/message.schema.json) · Фикстура: [message.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/message.json) · **Статус:** синхронизируется (кроме `deviceLocal`).

| Поле | Тип | Обяз. | Sync | Описание |
| :--- | :--- | :---: | :---: | :--- |
| `schemaVersion` | `integer (1)` | да | да | Версия схемы. |
| `type` | `"Message"` | да | да | Дискриминатор типа. |
| `id` | `UuidV7` | да | да | ID сообщения (сортируется по времени создания). |
| `chatId` | `UuidV7` | да | да | ID родительского `Chat`. |
| `parentId` | `UuidV7 \| null` | да | да | ID предыдущего сообщения в ветке (`null` для корня). |
| `activeChildId` | `UuidV7 \| null` | нет | да | Опциональный указатель на активного потомка (зеркало `Chat.selectedChildren`). |
| `role` | `"system" \| "user" \| "assistant" \| "tool"` | да | да | Роль отправителя. |
| `content` | `string` | да | да | Сырой Markdown-текст (включая fenced-блоки `devx-card`, `devx-file` и т.д.). |
| `blocks` | `ContentBlock[]` | нет | да | Структурированное представление блоков (текст, код, SVG, файл, UI, график). |
| `attachmentIds` | `UuidV7[]` | нет | да | Ссылки на `Attachment.id`. |
| `mentions` | `MentionRef[]` | нет | да | Упоминания `@` (`project`, `notebook`, `file`, `task`). |
| `reasoning` | `object \| null` | нет | да | `{ text, durationSeconds, stats, thinkingBlocks[] }`. |
| `toolCalls` | `ToolCall[]` | нет | да | Вызовы инструментов моделью (`id`, `name`, `arguments`, `argsError`). |
| `toolCallId`, `toolName` | `string \| null` | нет | да | Идентификация ответа инструмента при `role == "tool"`. |
| `steps` | `ToolActivity[]` | нет | да | Сводка шагов инструментов (`kind`, `detail`, `note`, `at`). |
| `sources` | `SourceCitation[]` | нет | да | Веб-источники (`url`, `title`, `opened`). |
| `usage` | `TokenUsage \| null` | нет | да | Токены и стоимость (`tokensIn`, `tokensOut`, `contextTokens`, `cacheReadTokens`, `cacheWriteTokens`, `reasoningTokens`, `costUsd`). |
| `status` | `"complete" \| "inflight" \| "stopped" \| "error"` | да | да | Статус генерации ответа. |
| `errorKind`, `errorDetail` | `ErrorKind \| null`, `string \| null` | нет | да | Категория и текст ошибки. |
| `deviceLocal` | `object` | нет | **нет** | `checkpointSha` (git SHA для `/undo`), `repoRoot`. |
| `createdAt`, `updatedAt`, `deletedAt` | `TimestampMs` | да | да | Временные метки и мягкое удаление. |

#### Особенности ветвления (`parentId` / `activeChildId` / `selectedChildren`)
1. **Неизменяемость узлов дерева:** редактирование сообщения пользователя или повторная генерация ответа (`Regenerate` / `Rewrite`) создаёт **новый** `Message` с тем же `parentId`, оставляя старую ветку нетронутой.
2. **Определение активной ветки (`activePath`):**
   - Группируем сообщения чата по `parentId ?? "root"`.
   - Начиная с ключа `k = "root"`, выбираем следующего ребёнка:
     1) сначала по `chat.selectedChildren[k]` (приоритетный источник, т.к. не мутирует родительское сообщение при переключении ветки и корректно мержится по LWW между устройствами);
     2) если записи нет — по `parentMsg.activeChildId`;
     3) иначе — последнего потомка по `createdAt` (`UUIDv7`).
3. **Совместимость с CLI:** в CLI при `/rewind` сообщения ранее усекались; в канонической модели `/rewind` переводит `selectedChildren` на выбранную ветку (или создаёт новую ветку от предыдущего `parentId`), сохраняя полную историю без потери данных при синхронизации.

**Таблица соответствия:**

| Android (`Msg` в `Domain.kt`) | Каноническая модель (`Message`) | CLI (`Message` в `types.ts`) |
| :--- | :--- | :--- |
| `id`, `parentId` | `id`, `parentId`, `activeChildId` | отсутствует (индекс в массиве) |
| `role: Role (User/Assistant)` | `role: system \| user \| assistant \| tool` | `role: system \| user \| assistant \| tool` |
| `text` + `parseBlocks()` | `content` + `blocks[]` | `content` |
| `attachments: List<Attachment>` | `attachmentIds: UuidV7[]` | `images: [{ path, dataUrl, file }]` + `[Attached file]` в `content` |
| `mentions: List<String>` | `mentions: MentionRef[]` | отсутствует |
| `reasoning`, `thoughtSeconds` | `reasoning.text`, `reasoning.durationSeconds` | `reasoning: { text, sec, stats }`, `thinking_blocks` |
| `steps: List<ToolActivity>` | `steps[]` | отдельные `Message` с `tool_calls` и `role: 'tool'` |
| `sources: List<Source>` | `sources[]` | отсутствует |
| `tokensIn`, `tokensOut`, `contextTokens` | `usage` | `TokenUsage` в логе сессии |
| `inflight`, `stopped`, `error`, `errorDetail` | `status`, `errorKind`, `errorDetail` | `INTERRUPTED_TOOL_RESULT` при восстановлении |
| отсутствует | `deviceLocal.checkpointSha` | `checkpoint: string` |

---

### 3.3. `Attachment` и `Blob`

Схемы: [attachment.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/attachment.schema.json), [blob.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/blob.schema.json) · Фикстуры: [attachment.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/attachment.json), [blob.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/blob.json) · **Статус:** метаданные синхронизируются; бинарные `Blob` передаются по требованию (on-demand/chunked до 1–4 МБ), `deviceLocal.localPath` / `cachePath` не синхронизируются.

- **`Attachment`** — метаданные вложения (`kind`: `image`, `text`, `pdf`, `video`, `file`, `quote`; `name`, `mime`, `size`, `durationMs`, `sourceUrl`, `ownerKind`, `ownerId`) и ссылки на до трёх контент-адресуемых `Blob`:
  - `blobHash` — основной файл (в т.ч. сжатая модельная копия фото или извлечённый текст Office/SQLite);
  - `originalBlobHash` — высокоразрешённый оригинал фото (`.orig.jpg` до 4096px) или исходный Office-документ (`.orig.docx`/`.xlsx`);
  - `thumbBlobHash` — превью видео (`.thumb.jpg`).
- **`Blob`** — неизменяемый контент-адресуемый объект (`id: "sha256:<64 hex>"`, `size`, `mime`, `role`, `encoding`, `chunkSizeBytes`).

**Таблица соответствия:**

| Android (`AttachmentStore` / `ArtifactStore`) | Каноническая модель | CLI (`session-media.ts` / `remote/media.ts`) |
| :--- | :--- | :--- |
| `attachments/<uuid>.{jpg,pdf,txt,mp4,bin}` | `Attachment` + `Blob` (`sha256:...`) | `sessions/<id>.images/<sha256_32>.<ext>` |
| `attachments/<uuid>.orig.*` | `Attachment.originalBlobHash` | отсутствует |
| `attachments/<uuid>.thumb.jpg` | `Attachment.thumbBlobHash` | отсутствует |
| `artifacts/<id12>/meta.json` | `Attachment(ownerKind="artifact")` + `LibraryFile(origin="made")` | `MediaRef(by="send" \| "look")` |

---

### 3.4. `Project`

Схема: [project.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/project.schema.json) · Фикстура: [project.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/project.json) · **Статус:** синхронизируется (кроме `deviceLocal`).

- Объединяет `ProjectInfo(kind="project")` из Android и проектную папку `<cwd>` (`.devx.json`, `.devx/memory.md`, `.devx/plan.md`) из CLI.
- **Device-local поля (`deviceLocal`):** `localPathsByDevice` (карта `deviceId -> абсолютный путь на диске`), `trusted` (`trustedProjects[cwd]`), `codebaseMap`, `activePlanMarkdown` (из `.devx/plan.md`).

**Таблица соответствия:**

| Android (`ProjectInfo` с `kind="project"`) | Каноническая модель (`Project`) | CLI (`.devx.json` + `.devx/`) |
| :--- | :--- | :--- |
| ключ в `projects_meta.json`, `projects.json` | `name`, `sortOrder` | `path.basename(cwd)` |
| `id` (8 hex), `description`, `instructions`, `icon`, `color` | `id` (UUIDv7), `legacyId`, `description`, `instructions`, `look` | отсутствуют |
| `defaultModel`, `defaultReasoning` | `defaultModel`, `defaultReasoning` | `.devx.json` -> `model` |
| `sources`, `disabledSources` | `sourceIds`, `disabledSourceIds` | отсутствуют |
| `memory` (`project_<id>_summary.json`) | `memorySummary` | `.devx/memory.md` (см. `MemoryNote`) |
| отсутствует | `deviceLocal.localPathsByDevice`, `trusted`, `codebaseMap`, `activePlanMarkdown` | `cwd`, `trustedProjects[cwd]`, `.devx/plan.md` |

---

### 3.5. `Notebook` (идеи и учебный)

Схема: [notebook.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/notebook.schema.json) · Фикстура: [notebook.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/notebook.json) · **Статус:** синхронизируется полностью.

- Выделен из `ProjectInfo` для `kind = "ideas" | "study"`.
- Для учебного блокнота (`kind == "study"`) содержит `goal`, `deadlineEpochDay`, `cheatsheet` (Markdown + LaTeX) и `studyPlan`:
  - `lessons[]` (`id`, `title`, `status: "todo"|"doing"|"done"`, `note`, `doneEpochDay`);
  - `studyLog` (`actionsByEpochDay`, `minutesByEpochDay` — хранятся за последние ~120 дней, используются для streak и графиков);
  - `exams[]` (`at`, `title`, `correct`, `total`, `weakTopics[]` — последние 20 экзаменов).
- **Таблица соответствия:** Android `ProjectInfo(kind="ideas"|"study")` + `StudyPlan` + `StudyLog` ↔ Каноническая модель `Notebook` ↔ CLI не имеет аналога (синхронизируется на Desktop для просмотра/работы в `DevX Desktop` и передачи контекста агенту).

---

### 3.6. `Source`

Схема: [source.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/source.schema.json) · Фикстура: [source.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/source.json) · **Статус:** синхронизируется.

- Выносит элементы `ProjectInfo.sources: List<Attachment>` в самостоятельную синхронизируемую сущность, привязанную к `spaceId` (`Project` или `Notebook`).
- Поддерживает типы `file`, `web` (URL + сохранённый снимок текста), `text`, `image`, `pdf`, `video`, флаг `enabled` (вместо отдельного списка `disabledSources`, хотя ссылки сохраняются для совместимости), а также AI-сводку `summary`.

---

### 3.7. `Flashcard` (+ SRS-состояние)

Схема: [flashcard.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/flashcard.schema.json) · Фикстура: [flashcard.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/flashcard.json) · **Статус:** синхронизируется.

- Представляет карточку из `StudyPlan.cards` со встроенным состоянием алгоритма **SM-2** (`srs`):
  - `dueAt` (Unix ms следующего показа), `intervalDays` (`0..365`), `easeFactor` (`1.3..3.0`, по умолчанию `2.5`), `reps`, `lapses`, `lastReviewedAt`, `lastRating` (`again | hard | good | easy`).
  - Правила пересчёта полностью повторяют `Flashcard.review()` в `Projects.kt`:
    - `again`: `lapses++`, `reps = 0`, `intervalDays = 0`, `easeFactor = max(1.3, ease - 0.2)`, `dueAt = now + 10 min`;
    - `hard`: `interval = max(1, round(interval * 1.2))`, `ease = max(1.3, ease - 0.15)`;
    - `good`: `1` дн. (`reps=0`), `3` дн. (`reps=1`), иначе `round(interval * ease)`;
    - `easy`: `3` дн. (`reps=0`), `6` дн. (`reps=1`), иначе `round(interval * ease * 1.3)`, `ease = min(3.0, ease + 0.15)`.
  - Картинка карточки (`CardImages`, до 1024px JPEG) синхронизируется через `imageBlobHash` (`Blob` с `role = "card_image"`).

---

### 3.8. `ConceptMap`

Схема: [concept-map.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/concept-map.schema.json) · Фикстура: [concept-map.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/concept-map.json) · **Статус:** синхронизируется.

- Соответствует `StudyPlan.concepts` (`graph.n`, до 60 узлов: `id`, `name` ≤ 50 симв., `note` ≤ 300 симв.) и `StudyPlan.links` (`graph.e`, до 150 рёбер: `fromId`, `toId`, `label` ≤ 30 симв.).
- CLI-аналога не имеет; используется в Android и DevX Desktop.

---

### 3.9. `LibraryFile`

Схема: [library-file.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/library-file.schema.json) · Фикстура: [library-file.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/library-file.json) · **Статус:** синхронизируется (`summary`, `firstSeenAt`, метаданные).

- Объединяет вычисляемую индексацию `Library.build()` (из [Library.kt](file:///home/mega/Projects/termux-dev/devx-android/app/src/main/java/com/apvcode/devx/data/Library.kt)) и персистентные метаданные `LibraryMeta` (`library_meta.json`: `summary`, `at` -> `firstSeenAt`), а также сгенерированные артефакты (`ArtifactStore`: `artifacts/<id>/meta.json`).
- В CLI частично соответствует `MediaRef` из `remote/media.ts` и файлам в `~/.devx/uploads/`.

---

### 3.10. `MemoryNote`

Схема: [memory-note.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/memory-note.schema.json) · Фикстура: [memory-note.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/memory-note.json) · **Статус:** синхронизируется.

| Android (`MemoryNote` в `Memory.kt`) | Каноническая модель (`MemoryNote`) | CLI (`MemoryManager` в `memory.ts`) |
| :--- | :--- | :--- |
| `id` (5-символьный base32) | `id` (UUIDv7) + `shortId` (5 симв.) | отсутствует (строки `• факт` в `.devx/memory.md`) |
| `memory.json` / `project_<id>.json` | `scope: "person" \| "project" \| "notebook"`, `spaceId` | `<cwd>/.devx/memory.md` (`scope = "project"`) |
| `text` (до 4000 симв.) | `text` | строка после `• ` |
| `createdAt`, `updatedAt`, `expiresAt` | `createdAt`, `updatedAt`, `expiresAt` | отсутствуют |

**Примечание:** При синхронизации проекта на ПК `devx serve` может дополнительно проецировать актуальные `MemoryNote(scope="project")` в `<cwd>/.devx/memory.md` (или читать напрямую из канонического стора), чтобы терминальный `devx` видел те же факты.

---

### 3.11. `Skill`

Схема: [skill.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/skill.schema.json) · Фикстура: [skill.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/skill.json) · **Статус:** пользовательские и проектные скиллы синхронизируются (кроме `deviceLocal.sourcePath`); `builtin` поставляются с приложением.

| Android (`SkillStore` в `Skills.kt`) | Каноническая модель (`Skill`) | CLI (`CustomCommandManager` в `commands.ts`) |
| :--- | :--- | :--- |
| `skills/<slug>/SKILL.md` + доп. файлы | `name`, `slug`, `description`, `instructionsMarkdown`, `files[]` | `~/.devx/commands/*.{md,prompt}`, `.devx/commands/*` |
| YAML frontmatter (`name`, `description`) | `name`, `description` | frontmatter `description` / `# heading` |
| отсутствует | `slashCommand` (`/<slug>`) | `cmd: "/<rawName>"`, `$ARG` / `$1` |
| `SharedPreferences(SKILLS).off` | `enabled` (также отражается в `Settings.syncable.disabledSkillNames`) | нет отдельного флага выключения |

---

### 3.12. `Persona`

Схема: [persona.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/persona.schema.json) · Фикстура: [persona.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/persona.json) · **Статус:** синхронизируется полностью.

- Прямое отображение [Persona.kt](file:///home/mega/Projects/termux-dev/devx-android/app/src/main/java/com/apvcode/devx/data/Persona.kt):
  - `assistantName` (до 30 символов);
  - `stylePreset` (`default`, `concise`, `detailed`, `friendly`, `pro`, `blunt`, `mentor`, `expert`, `playful`, `custom`);
  - `traits` — ровно 13 шкал `0 | 1 | 2` (`length`, `approach`, `expertise`, `examples`, `structure`, `warmth`, `enthusiasm`, `formality`, `humor`, `emoji`, `directness`, `opinions`, `questions`);
  - `customInstructions` (до 1500 символов).
- В текущем CLI `Persona` отсутствует (только передаётся в runtime через `profile` RPC при удалённой сессии с телефона). В `devx serve` каноническая `Persona` инъектируется в `systemPrompt` так же, как в Android (`Persona.section()`).

---

### 3.13. `Provider` (+ `ModelSettings`, `ApiKeyRef`)

Схема: [provider.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/provider.schema.json) · Фикстура: [provider.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/provider.json) · **Статус:** метаданные провайдеров и настройки моделей синхронизируются; **API-ключи НИКОГДА не синхронизируются в открытом виде** (`ApiKeyRef`).

- **`Provider`**: `id`, `slug` (`openai`, `deepseek`, `custom-my-gateway`, ...), `name`, `kind` (`openai` | `anthropic`), `isCustom`, `baseUrl`, `apiFormatOverride`, `listedModels[]`, `anthropicModels[]`, `customModels: ModelSettings[]`, `modelOverrides: Record<modelId, ModelSettings>`, `reasoningInfo`, `modelsUpdatedAt`.
- **`ModelSettings`** (`$defs/ModelSettings`): объединяет Android `CustomModel` (`name`, `id`, `context`, `kind`, `maxTokens`, `temperature`) и CLI-переопределения из `~/.devxrc.json` (`contextLimits`, `prices`, `reasoningProfiles`, `effort`).
- **`ApiKeyRef`** (`$defs/ApiKeyRef`):
  - `secretId` (например, `provider:<uuid>` или `custom-my-gateway`);
  - `storageBackend`: `android_keystore` (Android `Secrets`), `os_keychain` (Desktop/Tauri), `devxrc_local` (`~/.devxrc.json` `apiKeys`), `env_var`, `none`;
  - `hasKey`, `keyHint` (маскированная строка вида `sk-s...0000` из `custom-providers.ts`);
  - `syncableViaVault`: `true` только при явном E2E-импорте/бэкапе с паролем (аналог `Backup.seal` PBKDF2-HMAC-SHA256 + AES-256-GCM).

**Таблица соответствия:**

| Android (`Provider` + `Secrets`) | Каноническая модель (`Provider`) | CLI (`providers.json` + `custom-providers.ts` + `~/.devxrc.json`) |
| :--- | :--- | :--- |
| `id`, `name`, `kind`, `baseUrl` | `id`, `slug`, `name`, `kind`, `baseUrl` | `ALL_PROVIDERS[i].value/label/baseUrl`, `customProviders[id]` |
| `Secrets.get(providerId)` | `apiKeyRef` (`storageBackend`, `secretId`) | `apiKeys[id]` / `apiKey` |
| `listedModels`, `anthropicModels` | `listedModels`, `anthropicModels` | `formats.json` (`gateways[root].openai/anthropic`) |
| `customModels: List<CustomModel>` | `customModels: ModelSettings[]` | `contextLimits`, `prices`, `reasoningProfiles` |
| `reasoningInfo` | `reasoningInfo` | `capabilities.json` (`endpoints`) |

---

### 3.14. Режим агента в `Chat` (подтип `$defs/AgentState`)

Отдельная сущность `AgentSession` **не создаётся** — состояние агентского режима хранится внутри `Chat.agent` (см. [chat.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/chat.schema.json#L68-L162) и фикстуру [chat.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/chat.json)) при `kind == "agent"`:
- Синхронизируемые метаданные: `mode` (`normal | plan | yolo | extra`), `planMode`, `yolo`, `extra`, `status` (`idle | running | waiting_approval | waiting_question | waiting_plan | closed`), `effort`, `costUsd`, `costEstimated`, `ctxUsed`, `ctxLimit`, `mcp` (`pendingCount`, `activeServers[]`).
- **Device-local runtime (`agent.deviceLocal`):** `deviceId`, `cwd`, `workspaceDir`, `trusted`, `terminalAttached`, `queuedCount`, `journalGen`, `checkpoints[]`, `backgroundTasks[]` (`BackgroundInfo` из `core/background.ts`), `pendingApproval` (`Permission` из `RemoteSession.kt`). При live-подключении телефона или `DevX Desktop` к `devx serve` эти поля передаются по RPC-потоку в реальном времени, но не перезаписывают локальное состояние другого устройства при оффлайн-синхронизации.

---

### 3.15. `Settings`

Схема: [settings.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/settings.schema.json) · Фикстура: [settings.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/settings.json) · **Статус:** гибридная сущность, жёстко разделённая на `syncable` и `deviceLocal`.

| Группа | Поля | Источник Android | Источник CLI |
| :--- | :--- | :--- | :--- |
| **`syncable`** | `nickname`, `language`, `theme`, `themeSchedule`, `thinkingGlow`, `blur`, `activeModel`, `summaryModel`, `voiceModel`, `effortByModel`, `personaId`, `memoryEnabled`, `remoteMemoryEnabled`, `webSearch` (без ключей!), `toolsEnabled`, `maxPhotosPerMessage`, `disabledSkillNames`, `voice`, `notifications`, `mcpHttpServers` | `Prefs` (`devx_prefs.xml`), `model.json`, `efforts.json`, `settings.xml`, `skills.xml`, `mcp_servers.json` | `language`, `theme`, `effort`, `enableMemory`, `webSearch.provider/urls`, HTTP `mcpServers` |
| **`deviceLocal`** | `deviceId`, `onboarded`, `ui` (`banner`, `pureBlackTheme`, `diffColors`, `promptHistoryFuzzy`), `agentLimits` (`maxContextTokens`, `maxIterations`, `maxCostPerSessionUsd`, `requestTimeoutSeconds`, `dataSaverLimitMB`, `codebaseMap`, `checkUpdates`), `permissions` (`trustedProjects`, `trustedMcpHashes`, `bashAllowlist`, `allowedTools`, `hooks`), `appLock`, `remoteHost`, `localMcpStdioServers`, `folderUris` | `applock.xml`, `folderUri`, `autobackup.xml`, `remote_computers.json`, `remoteKeepAlive` | `~/.devxrc.json` локальные политики, `remote/settings.json`, `remote/devices.json`, stdio `mcpServers` |

---

### 3.16. `TrashItem` (30-дневная корзина)

Схема: [trash-item.schema.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/schema/trash-item.schema.json) · Фикстура: [trash-item.json](file:///home/mega/Projects/termux-dev/devx/desktop/spec/fixtures/trash-item.json) · **Статус:** синхронизируется (soft-delete tombstone + срок хранения).

- Реализует поведение [Trash.kt](file:///home/mega/Projects/termux-dev/devx-android/app/src/main/java/com/apvcode/devx/data/Trash.kt):
  - Удаление `Chat`, `Project` или `Notebook` (вместе с чатами и памятью) не стирает файлы сразу: сущность помечается `deletedAt = now`, `trashExpiresAt = now + 30 * 86_400_000`, и создаётся запись `TrashItem` (`keepDays = 30`).
  - `keepBlobHashes` удерживает все связанные `Blob` (вложения и созданные артефакты) от сборки мусора, пока элемент находится в корзине.
  - По истечении `expiresAt` (или при ручной очистке) запись удаляется окончательно, после чего неиспользуемые `Blob` подлежат GC.

---

## 4. Сводная матрица синхронизации (Телефон ↔ ПК)

| Сущность | Синхронизация | Примечания по безопасности и локальным полям |
| :--- | :---: | :--- |
| `Chat` (`kind: "chat" \| "agent"`) | **Да** | Кроме `temporary: true` и `agent.deviceLocal` (`deviceId`, `cwd`, `workspaceDir`, `trusted`, `checkpoints`, `backgroundTasks`, `pendingApproval`, `journalGen`). |
| `Message` | **Да** | Кроме `deviceLocal.checkpointSha` / `repoRoot`. |
| `Attachment` | **Да** | Кроме `deviceLocal.localPath`. |
| `Blob` | **Да (chunked)** | Контент-адресуемые по SHA-256; загружаются по требованию / кешируются локально (`deviceLocal.cachePath`). |
| `Project` | **Да** | Кроме `deviceLocal` (`localPathsByDevice`, `trusted`, `codebaseMap`, `activePlanMarkdown`). |
| `Notebook` | **Да** | Включая `studyPlan`, `lessons`, `studyLog`, `exams`, `cheatsheet`. |
| `Source` | **Да** | Источники проектов и блокнотов. |
| `Flashcard` | **Да** | Включая SM-2 SRS-состояние и `imageBlobHash`. |
| `ConceptMap` | **Да** | Граф понятий и связей. |
| `LibraryFile` | **Да** | Метаданные, AI-сводки, `firstSeenAt`, связи `uses`/`spaceIds`. |
| `MemoryNote` | **Да** | Глобальные (`person`) и проектные/учебные (`project`, `notebook`). |
| `Skill` | **Да** (user/project) | `builtin` не синкаются; `deviceLocal.sourcePath` локальный. |
| `Persona` | **Да** | Полностью. |
| `Provider` | **Метаданные** | `ApiKeyRef` хранит только ссылку и `keyHint`; реальные ключи — **только** локально или через защищённый паролем vault. |
| `Settings` | **Частично** | Только блок `syncable`; блок `deviceLocal` не синхронизируется. |
| `TrashItem` | **Да** | 30-дневная корзина и список `keepBlobHashes`. |
| `ScheduledTask`, `AppLock` PIN, `devices.json`, `identity.json`, `history.jsonl`, кэши каталогов | **Нет (device-local)** | Привязаны к ОС/железу конкретного устройства. |

---

## 5. Открытые вопросы и расхождения между Android и CLI

1. **Единое хранилище `devx serve` vs legacy-файлы CLI:**
   - Сегодня CLI пишет плоские `<id>.json` + `<id>.jsonl` в `~/.devx/sessions/`. Чтобы `devx serve` и `DevX Desktop` поддерживали ветвление (`parentId` / `selectedChildren`) и синхронизацию с Android без потери совместимости с терминалом, необходимо решить: (а) переводить ли `~/.devx/sessions/` на канонический формат (сохраняя проекцию для старого CLI), или (б) хранить канонический store в `~/.devx/store/` (SQLite/JSONL-лог синхронизации + индекс) с импортом/экспортом legacy-сессий.
2. **Объединение/конфликты `MemoryNote` и `.devx/memory.md`:**
   - В Android память структурирована (`id`, `createdAt`, `updatedAt`, `expiresAt`, лимит 200 заметок), в CLI — неструктурированный Markdown (`• факт`). Нужен двусторонний парсер/проектор или переход CLI на чтение/запись структурированных заметок проекта с генерацией `.devx/memory.md` только как экспортного представления.
3. **Различие форматов `Provider.id` и `ModelRef`:**
   - В Android `ModelRef` — это пара `(providerId: UUID, model: String)`, а `efforts.json` индексируется по `model.lowercase()`. В CLI `ChatSession.model` — просто строка без `providerId`, а `provider` берётся глобально из `~/.devxrc.json`. При привязке моделей к чатам/проектам нужно нормализовать `providerSlug` ↔ `providerId` (например, детерминированный UUID или сопоставление по `slug` встроенных провайдеров из `providers.json`).
4. **Конфликты `StudyLog` и `Flashcard` SM-2 при оффлайн-ревью:**
   - Если пользователь повторяет карточки и на телефоне оффлайн, и на ПК, простой LWW перезапишет прогресс одного из устройств. Для `StudyLog` желательно суммирование/max по дням (CRDT G-Counter per device), а для `Flashcard` — хранение журнала ревью или merge по `max(reps, lastReviewedAt)`.
5. **Синхронизация `ScheduledTask`:**
   - В Android расписания привязаны к `AlarmManager` (`Tasks.kt`) и телефонным действиям (`StudyReminder`). Следует решить, остаётся ли `ScheduledTask` строго device-local или в будущем появится каноническая сущность кросс-девайсных триггеров.
6. **Формат `Blob` для уменьшенных копий картинок:**
   - Android хранит модельную копию (`.jpg`, уменьшенную) и оригинал (`.orig.jpg` до 4096px). CLI хранит один исходный файл в `.images/<sha256_32>.<ext>`. При синхронизации Desktop ↔ Phone стоит передавать оба хэша (`blobHash` + `originalBlobHash`), разрешая `originalBlobHash == null` на стороне CLI.
7. **Синхронизация API-ключей (Secrets):**
   - В `Backup.kt` секреты шифруются паролем (PBKDF2 600k + AES-256-GCM). Для синхронизации телефон ↔ ПК нужно определить, передаются ли ключи провайдеров автоматически поверх E2E-канала (с подтверждением пользователя, как в `remote/host.ts` при `provider.add`) или остаются строго device-local с опциональным ручным переносом.
