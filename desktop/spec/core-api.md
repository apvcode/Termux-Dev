# Спецификация `devx serve` и протокола ядра (`core-api`)

> **Статус документа:** архитектурная спецификация v1  
> **Целевая система:** единое локальное ядро `devx serve` (TypeScript / Node.js) для `DevX Desktop` (Tauri 2 + React + Vite + TypeScript), терминального CLI `devx` и мобильного клиента (телефон ↔ ПК, E2E без собственного сервера).  
> **Платформы:** Linux, Windows (первая очередь), macOS (позже).

---

## 1. Контекст и архитектурные принципы

### 1.1. Принятые решения
1. **Единое ядро `devx serve` (TypeScript):** вся бизнес-логика агентных сессий, чатов, провайдеров, инструментов, MCP-серверов, поиска и синхронизации выполняется в одном процессе ядра (и его изолированных воркерах сессий), а не дублируется в Rust-бэкенде Tauri или в UI.
2. **Клиенты ядра:**
   - **DevX Desktop** (Tauri 2 + React) — основной графический клиент на Linux и Windows.
   - **Терминальный `devx`** (Node.js CLI/TUI) — подключается к запущенному `devx serve`, а при его отсутствии умеет откатываться в автономный режим (`standalone`).
   - **Мобильный клиент** (Android / телефон) — подключается через подсистему `remote` (Direct WebSocket в LAN/VPN или публичный MQTT Relay с E2E-шифрованием, без собственного сервера).
3. **Общая папка данных `~/.devx`:** общая для CLI, `devx serve` и `DevX Desktop` (глобальная конфигурация провайдеров/ключей — `~/.devxrc.json` или путь из `DEVX_CONFIG_PATH`).
4. **Синхронизация только телефон ↔ ПК (E2E):** облачный сервер синхронизации отсутствует; состояние чатов, заметок памяти, настроек и медиафайлов синхронизируется напрямую между спаренными устройствами.

### 1.2. Канонические сущности доменной модели
Все существующие и проектируемые методы протокола используют единые канонические имена сущностей:

| Сущность | Назначение |
| --- | --- |
| `Chat` | Единая сущность беседы и агентской сессии (`kind: 'chat' \| 'agent'`). В режиме `'agent'` содержит подструктуру `agent` (`AgentState`: `cwd`, режим `plan/yolo/extra`, чекпоинты, стоимость, живой воркер). Переключение режима = смена `kind` без отдельного хранилища. |
| `Message` | Сообщение внутри `Chat` (дерево веток `parentId` / `activeChildId`, роль, контент, блоки, вложения, reasoning, tool_calls, метаданные). |
| `Attachment` / `Blob` | Вложение сообщения и контент-адресуемый бинарный объект (`sha256:<hex64>`). |
| `Project` | Рабочее пространство / контейнер знаний и настроек, объединяющий `Chat`, `Source`, инструкции и локальный контекст. |
| `Notebook` | Исследовательский или учебный блокнот (`ideas` / `study`) с источниками, карточками и картой понятий. |
| `Source` | Источник внутри `Notebook` или `Project` (документ, URL, локальный файл, заметка, выдержка). |
| `Flashcard` | Карточка интервального повторения (SM-2) внутри `Notebook`. |
| `ConceptMap` | Граф понятий и связей внутри `Notebook`. |
| `LibraryFile` | Файл в единой библиотеке пользователя (`~/.devx/library/`). |
| `MemoryNote` | Долгосрочная заметка памяти о пользователе и проекте (`MemoryManager`). |
| `Skill` | Переиспользуемый навык / шаблон инструкций и slash-команд. |
| `Persona` | Системный профиль характера ассистента (имя, пресет, 13 шкал, инструкции). |
| `Provider` | Конфигурация LLM-провайдера (`id`, `slug`, `name`, `kind`, `baseUrl`, `apiKeyRef`, модели). |
| `Settings` | Глобальные (`syncable`) и локальные (`deviceLocal`) настройки ядра, интерфейса и удалённого доступа. |
| `TrashItem` | Запись 30-дневной корзины для мягко удалённых `Chat`, `Project`, `Notebook`. |

### 1.3. Обозначение статусов методов в спецификации
- **`есть`** — метод уже реализован в `src/remote/` и сохраняет обратную совместимость.
- **`расширить`** — метод существует в `src/remote/`, но требует новых полей, снятия `TERMINAL_ONLY`-ограничений или адаптации для локального Desktop/CLI клиента.
- **`добавить для desktop`** — новый метод, отсутствующий в `src/remote/`, необходимый для `devx serve`, `DevX Desktop` и будущих режимов.

---

## 2. Аудит существующего протокола Devx Remote

### 2.1. Модульная структура `src/remote/` и смежных модулей
Анализ текущей кодовой базы (`src/remote/*`, `src/cli/server.ts`, `src/cli/index.ts`, `docs/remote-protocol.md`):

| Файл | Роль в текущей архитектуре |
| --- | --- |
| `src/remote/host.ts` | Класс `RemoteHost`: управление прямым WS-листенером, Relay-хостом, пирами (`PeerCtx`), открытыми сессиями (`OpenSession`), воркерами (`spawnProcessWorker`), 40-мс батчингом дельт `text`/`reasoning`, счетчиком `seq`, `marks.json`, загрузкой файлов (`upload.*`), подтверждениями `guard` и сбором idle-воркеров (`IDLE_WORKER_MS = 10 мин`). |
| `src/remote/control.ts` | `serveControl` / `ControlClient`: локальный NDJSON-сокет (`control.sock` с правами `0600` на POSIX, именованный канал `\\.\pipe\devx-remote-<username>` на Windows) для CLI `devx remote ...` и подключения терминальных чатов (`TerminalLink`). |
| `src/remote/worker-api.ts` | Обёртка `createWorkerApi` над `SessionRuntime`: таблица из 27 внутренних вызовов воркера (`init`, `snapshot`, `send`, `stop`, `perm`, `ask`, `plan` и др.). |
| `src/remote/worker-main.ts` | Точка входа дочернего процесса воркера (`child_process.fork`), обмен по IPC-каналу Node.js (`{ ready }`, `{ id, m, p }`, `{ ev }`, `{ rpc }`). |
| `src/remote/runtime.ts` | Класс `SessionRuntime`: исполнение агентного цикла `Agent`, `History`, `SessionManager`, чекпоинты, MCP, `CLIConsoleGuard` с `remote: true`, формирование `snapshotItems` и генерация `RtEvent`. |
| `src/remote/terminal-worker.ts` | Реализация интерфейса `Worker` для сессии, живущей в открытом терминале (`terminal: true`). Проксирует команды телефона в `TerminalLink`. |
| `src/remote/terminal-link.ts` | Клиентская часть терминала (`src/cli/index.ts`), подключающаяся к `control.sock` / pipe с автопереподключением раз в 8 с, пересылающая события терминала и принимающая ввод/управление/подтверждения от телефона. |
| `src/remote/client.ts` | Класс `RemoteClient` (TypeScript-клиент поверх `ClientChannel`) для тестов и `devx remote ping`. |
| `src/remote/links.ts` | `listenDirect` / `dialDirect` / `wsLink`: HTTP+WebSocket-сервер (`0.0.0.0`, default port `47821`, fallback `+1..+3, 0`), лимит upgrade-флуда (30 попыток за 10 с с одного IP), `maxPayload = 4 MiB`. |
| `src/remote/relay.ts` | `RelayHost` / `dialRelay` / `Chunker`: транспорт поверх публичных MQTT-брокеров (WSS, `QoS 0`) с чанкингом по 12 КБ (`PKT_CHUNK = 0x01`, `PKT_BYE = 0x02`), топики `devx/v1/<hostId>/up` и `devx/v1/<hostId>/dn/<connHex>`. |
| `src/remote/secure.ts` | `acceptLink` / `connectLink`: 4-шаговое рукопожатие, keepalive `ping`/`pong` каждые 15 с, idle-таймаут 45 с, таймаут рукопожатия 20 с. |
| `src/remote/crypto.ts` | Криптопримитивы: ECDSA/ECDH P-256 (`prime256v1`), HKDF-SHA256 (`devx1 keys`, 68 байт → `c2s`, `s2c`, 6-значный SAS), AES-256-GCM (`Sealer`/`Opener` с 64-битным монотонным `seq` в nonce и AAD). |
| `src/remote/store.ts` | `RemoteStore`: каталог `~/.devx/remote` (`DEVX_REMOTE_DIR`, режим `0700`), файлы `identity.json`, `devices.json`, `settings.json` (режим `0600`), дефолт настроек (`port: 47821`, `relay: true`, `brokers: [0, 1]`). |
| `src/remote/daemon.ts` | `runDaemon`: проверка единственности экземпляра через `ControlClient.connect()`, запуск `RemoteHost`, ротация `host.log` (512 КБ), запись `host.pid` (`0600`), обработка `SIGTERM`/`SIGINT`. |
| `src/remote/autostart.ts` | Настройка автозапуска демона: `systemd --user` (`devx-remote.service`), `launchd` (`dev.devx.remote.plist`), Windows Startup VBS (`devx-remote.vbs`). |
| `src/remote/cli.ts` | Подкоманды `devx remote`: `start`, `daemon`, `pair`, `status`, `devices`, `revoke`, `name`, `stop`, `logs`, `service`. `ensureHost()` спавнит detached `devx remote daemon` и ждёт `ControlClient.connect()`. |
| `src/remote/media.ts` | `MediaRef`, `mediaFromResult`, `mediaForPath`, `readMediaChunk`: регистрация изображений/файлов из `read_file` и `send_file`, `MAX_MEDIA_BYTES = 5 GiB`, чанки `MEDIA_CHUNK_BYTES = 1 MiB`. |
| `src/remote/config.ts` | `loadRemoteConfig`, `patchGlobalConfig`, `forProvider`: загрузка `~/.devxrc.json` + проектного `.devx.json`/`.devxrc.json` с учётом `trustedProjects` и `trustedMcp`. |
| `src/remote/phones.ts` | TUI-меню `/phones` для просмотра и отзыва спаренных телефонов. |
| `src/cli/server.ts` | Локальный HTTP preview-сервер (`startServer`): содержит готовый паттерн защиты от DNS-rebinding (`isAllowedHost`) и фильтрации секретных/скрытых путей (`isBlockedName`, `isServable` через `realpath`). |

### 2.2. Сетевые и шифрованные кадры (External Remote Protocol v1)
Внешний протокол (телефон ↔ хост) использует 4 уровня:
1. **Link:** бинарные сообщения через Direct WebSocket (`wsLink`) или MQTT Relay (`Chunker`: `0x01 || conn(8B) || msgId(u32BE) || idx(u16BE) || total(u16BE) || payload<=12KB`, либо `0x02 || conn(8B)` для разрыва).
2. **Handshake:**
   - `0x01` (`PKT_HELLO`): JSON `{"k":"hello","v":1,"did":"<32 hex>","e":"<b64 P-256 pub 65B>","n":"<b64 16B>"}`
   - `0x02` (`PKT_HELLO2`): JSON `{"k":"hello2","e":"<b64 65B>","n":"<b64 16B>","sig":"<b64 DER ECDSA>"}` (подпись `devx1-host || helloBody || eS || nS`)
   - `0x03` (`PKT_DATA`): зашифрованный `{"k":"auth","sig":"<b64 DER ECDSA>", "pair"?: {"tok":"<b64 16B>","spk":"<b64 65B>","name":"<string>"}}` (подпись `devx1-client || salt`)
   - `0x03` (`PKT_DATA`): ответ хоста `{"k":"ready","paired":boolean,"host":{...}}` или `{"k":"denied","why":"token"|"refused"}`
   - `0x04` (`PKT_DENY`): незашифрованный отказ `{"k":"deny","why":"version"|"bad hello"|"bad signature"|"unknown device"}`
3. **Encrypted Frame:** `seq(8B u64BE) || ciphertext || gcmTag(16B)`, AES-256-GCM, `nonce = 0x00000000 || seq`, `AAD = seq`. Строго возрастающий `seq` защищает от replay-атак.
4. **App Layer (UTF-8 JSON внутри `PKT_DATA`):**
   - Keepalive: `{"k":"ping","t":number}` ↔ `{"k":"pong","t":number}` (каждые 15 с, таймаут тишины 45 с).

### 2.3. Формат прикладных кадров RPC (`RemoteHost` ↔ `Peer`)

| Направление | Кадр | Формат JSON | Назначение |
| --- | --- | --- | --- |
| Клиент → Хост | Запрос (`req`) | `{"k":"req","id":number,"m":string,"p":object}` | Вызов RPC-метода `m` с параметрами `p`. Поле `id` обязательно (`number`). |
| Хост → Клиент | Ответ (`res`) | `{"k":"res","id":number,"ok":true,"r":any}` или `{"k":"res","id":number,"ok":false,"err":string}` | Результат или текст ошибки для запроса `id`. |
| Хост → Клиент | Событие сессии (`ev`) | `{"k":"ev","s":string,"n":number,"e":RtEvent}` | Упорядоченное событие сессии `s` с монотонным номером `n` (`++s.seq`). |
| Хост → Клиент | Глобальное событие (`g`) | `{"k":"g","e":RtEvent}` | Глобальное событие (сейчас `{"e":"sessions"}`), не привязанное к `s` и `seq`. |
| Хост → Клиент | Обратный RPC (`rpc`) | `{"k":"rpc","id":string,"m":string,"p":object}` | Запрос хоста к клиенту (например, `m:"memory"`, таймаут 15 с). |
| Клиент → Хост | Ответ обратного RPC (`rpc.res`) | `{"k":"rpc.res","id":string,"ok":boolean,"r"?:any,"err"?:string}` | Ответ клиента на `rpc`. |

### 2.4. Внутренний протокол Worker IPC (`host.ts` ↔ `worker-main.ts`)
Для каждой не-терминальной сессии `RemoteHost` форкает процесс Node.js (`worker-main.js`) с `cwd` проекта и `DEVX_REMOTE_WORKER=1`, `stdio: ['ignore', 'ignore', 'ignore', 'ipc']`.

**Сообщения IPC:**
- Воркер → Хост при старте: `{ ready: true }`
- Хост → Воркер (вызов): `{ id: number, m: string, p: any }` (таймаут по умолчанию `60_000` мс; для `init` и `mcp` и `file` — `120_000` мс; для `compact` — `180_000` мс; для `busy` — `5_000` мс)
- Воркер → Хост (ответ): `{ id: number, ok: boolean, r?: any, err?: string }`
- Воркер → Хост (поток событий): `{ ev: RtEvent }`
- Воркер → Хост (обратный RPC): `{ rpc: number, m: string, p: any }` (таймаут 20 с)
- Хост → Воркер (ответ на RPC): `{ rpcRes: number, ok: boolean, r?: any, err?: string }`

**Методы `worker-api.ts`:**
`init`, `snapshot`, `mediaResolve`, `file`, `state`, `send`, `stop`, `perm`, `ask`, `plan`, `profile`, `mode`, `model`, `effort`, `trust`, `rename`, `reset`, `compact`, `undo`, `info`, `tasks`, `stopTask`, `mcp`, `commands`, `expand`, `busy`, `close`.

**Буферизация на стороне `RemoteHost`:**
События `text` и `reasoning` объединяются в батч по одинаковому типу `e` и сбрасываются каждые **40 мс** (либо немедленно перед любым другим типом события).

### 2.5. Локальный Control-сокет (`control.ts`, `terminal-link.ts`, `terminal-worker.ts`)
- **Путь транспорта:**
  - POSIX: `~/.devx/remote/control.sock` (права `0600`).
  - Windows: `\\.\pipe\devx-remote-<username>` (или с суффиксом `-<sha1(dir)[0..8]>` при заданном `DEVX_REMOTE_DIR`).
- **Кодировка:** построчный JSON (NDJSON, разделитель `\n`).
- **Команды управления (`cmd`):**
  - `status` → возвращает `{ pid, version, name, hostId, uptime, port, addresses, relay, devices, connected, sessions, settings }`.
  - `pair` → генерирует одноразовый токен (TTL 5 мин) и возвращает `{ uri, expiresAt }`, привязывая сокет как канал ожидания `ev: 'pair-request'`.
  - `pair-decision { ok: boolean }` → подтверждает/отклоняет спаривание.
  - `confirm-decision { qid: number, ok: boolean }` → ответ локального терминала на запрос `confirm-request`.
  - `revoke { device: string }` → удаляет устройство и разрывает его активные соединения (`kick`), возвращает `{ name }`.
  - `rename { name: string }` → переименовывает компьютер (до 40 символов) и сохраняет `settings.json`.
  - `stop` → отвечает `ok: true` и через 100 мс останавливает хост.
- **События от хоста (`ev`):**
  - `pair-request`: `{ ev: 'pair-request', did, name, sas, via }` (таймаут 120 с, дедупликация по `did`).
  - `confirm-request`: `{ ev: 'confirm-request', id, kind: 'mcp'|'provider'|'trust', title, lines, from }` (таймаут 60 с; только один активный вопрос одновременно).
  - `confirm-done`: `{ ev: 'confirm-done', id, ok }`.
- **Протокол терминального чата (`t`):**
  - Терминал → Хост:
    - `{ t: 'hello', id, cwd, title }` — регистрирует открытый чат терминала (`TerminalWorker` заменяет фоновый воркер, если сессия уже была открыта, и отправляет `undone` подключённым телефонам).
    - `{ t: 'event', e: RtEvent }` — транслирует события агента/состояния.
    - `{ t: 'reply', id, ok, r?, err? }` — ответ на `ask` или `control`.
  - Хост → Терминал:
    - `{ t: 'send', text, queued }` — входящее сообщение от телефона.
    - `{ t: 'stop' }` — прервать текущий ход.
    - `{ t: 'plan', id, choice }` — решение по плану (`go` | `compact` | `edit`).
    - `{ t: 'control', id, what: 'mode'|'model'|'effort', ... }` — изменение настроек терминальной сессии.
    - `{ t: 'ask', what: 'snapshot'|'info'|'file'|'mediaResolve', ..., id }` — запрос данных у терминала (`id` ставится последним, чтобы не перекрыть `file` ID).

### 2.6. События сессии (`RtEvent`) и глобальные события
Каждый кадр `ev` имеет структуру `{"k":"ev","s":"<sessionId>","n":<seq>,"e":{...}}`:

| `e.e` | Поля payload | Описание |
| --- | --- | --- |
| `turn_start` | `at: number` | Начало нового хода агента. Сбрасывает `pending` карточки на хосте. |
| `turn_end` | `ms, cost, tools, tokensOut, tokensIn, aborted, failed` | Завершение хода. Если `peers.size === 0 && !terminal`, ставит марку `unread` (или `error` при `failed`). |
| `user` | `text: string, files: string[], images: number` | Зафиксированное сообщение пользователя (без блока `--- Attached Files ---`). |
| `text` | `d: string` | Батч текстовой дельты ответа ассистента. |
| `reasoning` | `d: string` | Батч дельты рассуждений (`thinking`). |
| `tool_gen` | `name: string, bytes: number, hint?: string` | Прогресс генерации аргументов инструмента. |
| `tool_start` | `id, name, desc, args` | Начало вызова инструмента (`args` обрезается до 1500 символов). |
| `tool_end` | `id, name, result, size` | Результат инструмента (`result` обрезается до 6000 символов). |
| `media` | `id, name, mime, size, by: 'look'|'send'` | Регистрация медиафайла/картинки, возвращённой `read_file` или `send_file`. |
| `usage` | `prompt, completion, cost, total, estimated` | Статистика токенов и стоимости шага LLM. |
| `state` | `id, title, cwd, running, plan, yolo, extra, model, provider, effort, cost, costEstimated, ctx: {used, limit}, trusted, mcpPending, queued, terminal?` | Полный снимок управляемого состояния сессии. |
| `title` | `title: string` | Обновлённый заголовок сессии (предварительный или сгенерированный). |
| `queued` | `n: number, text: string` | Сообщение поставлено в очередь (агент занят). |
| `queued_taken` | `text: string` | Сообщение из очереди взято агентом в работу. |
| `perm` | `id, title, lines, notes, danger, offer: {session?, always?}, timeoutMs, deadline` | Запрос разрешения на действие инструмента. |
| `perm_done` | `id, answer, why?` | Закрытие карточки `perm` (`why: 'timeout'` при таймауте). |
| `ask` | `id, questions` | Запрос уточняющих вопросов от `ask_questions`. |
| `ask_done` | `id` | Закрытие карточки `ask`. |
| `plan` | `id, summary, files, steps` | Готовый план в `planMode`, ожидающий решения пользователя. |
| `plan_done` | `id, choice` | Решение по плану принято (`go` \| `compact` \| `edit`). |
| `compact` | `summary: string` | Контекст сжат. |
| `undone` | — | Откат последнего хода (`/undo`) или переподхват терминалом; клиенту следует перечитать снимок. |
| `reset` | `id: string` | Начата новая сессия (`/new` / `/clear`); хост сбрасывает `seq = 0` и обновляет `s.id`. |
| `note` | `text: string` | Уведомление от фоновой задачи или подсказка (`ask_questions` в терминале). |
| `system` | `text: string` | Системное сообщение. |
| `error` | `text: string, fatal?: boolean` | Ошибка выполнения или воркера. Ставит марку `error`. |
| `reconnecting` | `attempt, max, reason` | Повторная попытка подключения к LLM-провайдеру. |
| `reconnected` | — | Соединение с LLM-провайдером восстановлено. |
| `gone` | — | Процесс воркера завершился или терминал закрыл чат. |

**Глобальные события (`k: "g"`):**
- `{"e":"sessions"}` — изменился список, статусы, заголовки, марки `unread`/`error`/`ask` или открытость сессий.

### 2.7. Справочник существующих RPC-методов (`host.ts`)

> **Примечание о `guard`:** для методов `provider.add`, `provider.key`, `provider.remove`, `session.trust`, `session.mcp` (`add`/`import`) от удалённого телефона вызывается локальное подтверждение `confirm-request`. Возможные ошибки отказа:
> - `Not allowed: the person at the computer said no.`
> - `Not allowed: no devx terminal is open in this chat, so nobody answered.`
> - `Not allowed: nobody answered at the computer within a minute.`
> - `Not allowed: the computer is already asking the person something else.`

#### Глобальные методы (не требуют `p.s`)

1. **`hello`** — Статус: **`расширить`**
   - **Параметры:** `{ name?: string, memory?: boolean }`
   - **Ответ:** `{ host: { name, os, version, home, hostId, protocol: 1, addresses: string[] }, sessions: Array<{ id, cwd, running, peers, title? }> }`
   - **Побочные эффекты:** сохраняет профиль клиента (`plainLine(name, 60)`, флаг `memory`), передаёт обновлённый `profile` в воркеры прикреплённых сессий.
   - **Ошибки:** нет (валидация мягкая).
   - **Расширение для `devx serve`:** добавить локальную авторизацию (`token`), `clientType: 'cli' | 'desktop' | 'phone'`, `clientVersion`, `capabilities`.

2. **`sessions.list`** — Статус: **`расширить`**
   - **Параметры:** `{ q?: string, limit?: number }` (по умолчанию `limit = 30` при наличии `q`, иначе `200`).
   - **Ответ:** `{ sessions: Array<{ id, title, cwd: string | null, model, updatedAt, createdAt, messages, open: boolean, running: boolean, status: 'unread'|'error'|'ask'|null, terminal: boolean, snippet?: string }> }`
   - **Ошибки:** ошибки чтения индекса чатов.
   - **Расширение для `devx serve`:** фильтрация по `cwd`/`projectId`, сортировка, пагинация (`cursor`/`offset`).

3. **`attention`** — Статус: **`есть`**
   - **Параметры:** `{}`
   - **Ответ:** `{ unread: number, ask: number, error: number, total: number }`
   - **Ошибки:** нет.

4. **`session.open`** — Статус: **`расширить`**
   - **Параметры:** `{ id?: string, cwd?: string, plan?: boolean }`
   - **Ответ:** `{ s: string, e: 'snapshot', state: RtEvent, items: SnapshotItem[], more: number, live: LiveState | null, seq: number }`
   - **Поведение:** подключает к уже открытой `OpenSession` либо спавнит воркер (`init` таймаут 120 с). Если `id` указан, а `cwd` удалена — открывает в `os.homedir()`. Снимает марку `unread`/`error`.
   - **Ошибки:** `The folder <cwd> does not exist on the computer.`, `That chat no longer exists.`, `No configuration in ~/.devxrc.json...`, `The configuration has no provider or model...`, ошибки спавна/таймаута воркера.
   - **Расширение для `devx serve`:** поддержка `provider`, `model`, `projectId`, опции `followTerminal` и догона событий через `fromSeq`.

5. **`session.detach`** — Статус: **`есть`**
   - **Параметры:** `{ s: string }`
   - **Ответ:** `{}`
   - **Поведение:** отписывает клиента от событий сессии; если сессия не использовалась (`!s.used`) и больше нет подписчиков, воркер закрывается (`dropIfEmpty`).

6. **`session.delete`** — Статус: **`есть`**
   - **Параметры:** `{ id: string }`
   - **Ответ:** `{ deleted: boolean }`
   - **События:** закрывает активный воркер (если открыт), удаляет файлы с диска, очищает кэш индекса, шлёт `g: { e: 'sessions' }`.

7. **`dirs.list`** — Статус: **`есть`**
   - **Параметры:** `{ path?: string }` (по умолчанию `os.homedir()`, поддерживает `~`)
   - **Ответ:** `{ path: string, parent: string | null, home: string, dirs: string[], recent: string[] }` (скрытые папки `.*` и `node_modules` исключены; `recent` — до 8 последних `cwd` из индекса).
   - **Ошибки:** `Cannot open <dir>`.

8. **`models.list`** — Статус: **`есть`**
   - **Параметры:** `{ provider?: string }`
   - **Ответ:** `{ provider: string, models: Array<{ id: string, name: string, context: number | null, viaAnthropic?: boolean }> }`
   - **Ошибки:** `Unknown provider.`, `Cannot reach the provider: ...`, `The provider rejected the API key.`, `The provider answered HTTP <status>.`.

9. **`providers.list`** — Статус: **`расширить`**
   - **Параметры:** `{}`
   - **Ответ:** `{ providers: Array<{ id, name, baseUrl, hasKey, custom, current }>, available: Array<{ id, name, baseUrl }>, current: { provider, model } }`
   - **Расширение:** поддержка дефолтных настроек `Provider` для Chat Mode, проверка статуса подключения / баланса / доступности моделей без утечки секретного ключа.

10. **`provider.add`** — Статус: **`расширить`**
    - **Параметры:** `{ name: string, baseUrl: string, apiKey?: string }`
    - **Ответ:** `{ id: string }`
    - **Ошибки:** `The address must start with http:// or https://`, `The address is not valid.`, `Give the provider a name.`, ошибки `guard` (для телефона).
    - **Расширение:** локальные привилегированные клиенты (`cli`, `desktop`) выполняют без `guard`; поддержка выбора формата API (`openai` / `anthropic` / `auto`).

11. **`provider.key`** — Статус: **`расширить`**
    - **Параметры:** `{ id: string, apiKey: string }`
    - **Ответ:** `{}`
    - **Ошибки:** ошибки `guard` (для телефона), ошибки записи конфига.
    - **Расширение:** для локальных клиентов без `guard`; явная установка дефолтного провайдера (`provider.setDefault` или параметр `makeCurrent`).

12. **`provider.remove`** — Статус: **`расширить`**
    - **Параметры:** `{ id: string }`
    - **Ответ:** `{ removed: boolean }`
    - **Ошибки:** `No such provider.`, ошибки `guard` (для телефона).
    - **Расширение:** для локальных клиентов без `guard`.

13. **`upload.begin`** — Статус: **`есть`**
    - **Параметры:** `{ name: string, mime: string, size: number }` (`0 <= size <= 5 GiB`, проверяется свободное место `size + 256 MiB`)
    - **Ответ:** `{ uid: string, got: number, resume: boolean }` (возобновляет прерванную загрузку того же `(did, safeName, size)` в течение 30 мин).
    - **Ошибки:** `Files up to 5 GB can be sent.`, `Not enough room on this computer: ...`.

14. **`upload.chunk`** — Статус: **`есть`**
    - **Параметры:** `{ uid: string, data: string (base64), offset?: number }`
    - **Ответ:** `{ got: number }` (идемпотентно для уже записанных байтов).
    - **Ошибки:** `Unknown upload.`, `A piece is missing: ...`, `More data than announced.`.

15. **`upload.end`** — Статус: **`есть`**
    - **Параметры:** `{ uid: string }`
    - **Ответ:** `{ name: string, size: number }`
    - **Ошибки:** `Unknown upload.`, `The file is incomplete (...)`.

#### Сессионные методы (требуют `p.s` — ID открытой `AgentSession`; иначе ошибка `That session is not open.`)

16. **`session.send`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string, text?: string, files?: string[] (upload uids) }`
    - **Ответ:** `{ queued: boolean }`
    - **Поведение:** переносит загруженные файлы в `<cwd>/.devx/uploads/` (с дедупликацией имени). При `s.terminal` добавляет `@path`-упоминания в текст. Запускает ход или ставит в очередь `pending`.
    - **События:** `turn_start`, `user`, `state`, или `queued` + `state`.
    - **Ошибки:** `A file is not fully uploaded.`, `The terminal does not answer.`.
    - **Расширение:** приём локальных путей/буфера от Desktop (без обязательного chunked-upload), указание `source: 'cli' | 'desktop' | 'phone'` для отображения автора сообщения при совместной работе.

17. **`session.stop`** — Статус: **`есть`**
    - **Параметры:** `{ s: string }`
    - **Ответ:** `{}`
    - **Поведение:** вызывает `abort.abort()`, очищает `pending`, закрывает ожидающие `perm`/`ask` как `deny`/`[]`.

18. **`session.mode`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string, plan?: boolean, yolo?: boolean, extra?: boolean }`
    - **Ответ:** `{}` (для терминальной сессии — `{ ok: boolean }`)
    - **События:** `state`.
    - **Расширение:** поддержка `sessionLock` и трансляция причины изменения в другие подключённые клиенты.

19. **`session.model`** — Статус: **`есть`**
    - **Параметры:** `{ s: string, provider?: string, model: string }`
    - **Ответ:** `{}` (для терминала `{ ok: boolean }`)
    - **События:** `state`.
    - **Ошибки:** в терминале `No model was named.`.

20. **`session.effort`** — Статус: **`есть`**
    - **Параметры:** `{ s: string, level?: string | null }` (`null` или `'auto'` сбрасывает переопределение)
    - **Ответ:** `{ ok: boolean, why?: string }`
    - **События:** `state` при успехе.

21. **`session.rename`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string, title: string }` (очищается `plainLine(title, 200)` / до 80 символов в воркере)
    - **Ответ:** `{}`
    - **События:** `title`, `state`, глобальное `sessions`.
    - **Ошибки:** в терминале `This chat is open in the terminal: change that there.`.
    - **Расширение:** снять ограничение в единой архитектуре `devx serve`.

22. **`session.compact`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string }` (таймаут воркера 180 с)
    - **Ответ:** `{ ok: boolean, text: string }`
    - **События:** `compact`, `state`.
    - **Ошибки:** при активном ходе `{ ok: false, text: 'Wait until the answer is finished, or stop it first.' }`; в терминале `TERMINAL_ONLY`.
    - **Расширение:** доступность для локальных клиентов и при совместной работе CLI + Desktop.

23. **`session.undo`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string }`
    - **Ответ:** `{ ok: boolean, text: string }`
    - **События:** `undone`.
    - **Ошибки:** при активном ходе `{ ok: false, text: 'Stop the answer first.' }`; в терминале `TERMINAL_ONLY`.
    - **Расширение:** снять `TERMINAL_ONLY` после переноса владения сессией в `devx serve`; возвращать список восстановленных файлов для UI.

24. **`session.info`** — Статус: **`есть`**
    - **Параметры:** `{ s: string }`
    - **Ответ:** `{ context: ContextBreakdown, usage: { requests, promptTokens, completionTokens, cacheRead, cacheWrite, totalCost, estimated, lastPrompt }, state: RtEvent }` (в терминальной сессии `usage: {}, context: {}`).

25. **`session.tasks`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string }`
    - **Ответ:** `Array<{ id, label, command, status, startedAt }>` (в терминале `[]`).
    - **Расширение:** добавить получение вывода фоновой задачи (`session.taskLogs`) и поддержку при открытии сессии из CLI.

26. **`session.stopTask`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string, id: string }`
    - **Ответ:** `{ ok: boolean }`
    - **Ошибки:** в терминале `TERMINAL_ONLY`.
    - **Расширение:** снятие `TERMINAL_ONLY`.

27. **`session.trust`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string }`
    - **Ответ:** `{}`
    - **События:** `state`.
    - **Ошибки:** `TERMINAL_ONLY` в терминале; для телефона требует `guard` (`kind: 'trust'`).
    - **Расширение:** локальные `cli`/`desktop` клиенты выполняют доверие напрямую (с явным диалогом в Desktop UI), без `guard`-переадресации.

28. **`session.mcp`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string, args?: string }` (таймаут воркера 120 с; подкоманды: статус, `reload`/`restart`/`r`, `import`, `add <name> <command|url> [args]`)
    - **Ответ:** `{ ok: boolean, text: string }`
    - **Ошибки:** `TERMINAL_ONLY` в терминале; для `add`/`import` от телефона требует `guard` (`kind: 'mcp'`).
    - **Расширение:** структурированный JSON-список серверов/инструментов (`mcp.list`, `mcp.toggle`, `mcp.remove`) для UI панели Desktop помимо текстового ответа.

29. **`session.reset`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string }`
    - **Ответ:** `{ id: string }` (новый `sessionId`)
    - **События:** `reset` (обновляет `s.id` и сбрасывает `s.seq = 0`), `state`, глобальное `sessions`.
    - **Ошибки:** `TERMINAL_ONLY` в терминале.
    - **Расширение:** поддержка при активном CLI-клиенте в `devx serve`.

30. **`media.resolve`** — Статус: **`есть`**
    - **Параметры:** `{ s: string, paths: string[] }` (до 12 путей за вызов)
    - **Ответ:** `{ items: Array<{ path: string, id?: string, name?: string, mime?: string, size?: number, by?: 'look'|'send', error?: string }> }`
    - **Безопасность:** отклоняет секретные файлы (`isCredentialStore`, `isSecretFile`, учитывая `realpathSync`) и файлы вне `cwd` (если не были показаны инструментами).

31. **`file.get`** — Статус: **`есть`**
    - **Параметры:** `{ s: string, id: string, offset?: number, len?: number }` (таймаут воркера 120 с, `len` ограничен 1 MiB)
    - **Ответ:** `{ id: string, name: string, mime: string, size: number, offset: number, data: string (base64), done: boolean }`
    - **Ошибки:** `That file is not part of this chat.`.

32. **`session.snapshot`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string, limit?: number }` (по умолчанию `120`)
    - **Ответ:** `{ e: 'snapshot', state: RtEvent, items: SnapshotItem[], more: number, live: LiveState | null, seq: number }`
    - **Расширение:** добавить cursor-пагинацию старых сообщений (`beforeIndex` / `offset`), т.к. сейчас отдаются только последние `limit` элементов.

33. **`commands.list`** — Статус: **`есть`**
    - **Параметры:** `{ s: string }`
    - **Ответ:** `Array<{ cmd: string, desc: string, custom?: boolean }>` (в терминале `[]`).

34. **`session.expand`** — Статус: **`есть`**
    - **Параметры:** `{ s: string, line: string }`
    - **Ответ:** `{ text: string | null }` (в терминале `{ text: null }`).

35. **`perm.answer`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string, id: string, answer: 'allow' | 'session' | 'always' | 'deny' | string }`
    - **Ответ:** `{ ok: boolean }`
    - **События:** `perm_done`.
    - **Ошибки:** `TERMINAL_ONLY` в терминале.
    - **Примечание безопасности:** в текущем `SessionRuntime` включён `remote: true`, поэтому `always` не записывается в глобальный конфиг и действует только на сессию.
    - **Расширение:** в `devx serve` для локальных клиентов (`cli`, `desktop`) разрешать запись `always` в `~/.devxrc.json`, для телефона сохранять ограничение до `session`; возвращать в `perm_done` поле `resolvedBy`.

36. **`ask.answer`** — Статус: **`расширить`**
    - **Параметры:** `{ s: string, id: string, answers: Array<string | null> }`
    - **Ответ:** `{ ok: boolean }`
    - **События:** `ask_done`.
    - **Ошибки:** `TERMINAL_ONLY` в терминале.
    - **Расширение:** поддержка одновременного отображения и ответа в CLI и Desktop.

37. **`plan.decide`** — Статус: **`есть`**
    - **Параметры:** `{ s: string, id: string, choice: 'go' | 'compact' | 'edit' }`
    - **Ответ:** `{ ok: boolean }`
    - **События:** `plan_done` (и при `go`/`compact` — автоматический запуск `send('Go!')`).
    - **Ошибки:** `Unknown answer to the plan.`, `This plan is no longer waiting for an answer.`.

#### Обратный RPC (Хост → Телефон)

38. **`memory`** (внутри `k: 'rpc'`) — Статус: **`расширить`**
    - **Параметры:** `{ action: 'list' | 'search', query?: string }`
    - **Ответ:** массив заметок или строка (таймаут 15 с).
    - **Расширение:** в `devx serve` дополняется локальным `memory.*` хранилищем ПК, а телефонная память остаётся источником при подключённом телефоне (`phone_memory`) или синхронизируется через `sync.*`.

---

## 3. Архитектура `devx serve`

### 3.1. Выбор и обоснование локального транспорта

Рассмотрены два основных варианта транспорта между `devx serve`, `DevX Desktop` (Tauri 2 + React WebView) и Node.js CLI (`devx`):

| Критерий | Вариант A: `ws://127.0.0.1:<port>` (+ HTTP loopback) | Вариант B: Unix Domain Socket / Named Pipe + мост через Tauri IPC |
| --- | --- | --- |
| **Доступность из React (WebView2 / WebKitGTK)** | Прямой нативный `WebSocket` без промежуточной двойной сериализации через Rust. | Невозможно открыть UDS/Pipe из WebView JS; требуется Rust-прокси и мост через Tauri `invoke`/`Channel`. |
| **Доступность из Node.js CLI (`devx`)** | Библиотека `ws` уже входит в `dependencies` (`package.json`); идентичный код для Linux и Windows. | Модуль `net` требует раздельной обработки `control.sock` (POSIX) и `\\.\pipe\...` (Windows) + ручного NDJSON-парсера. |
| **Потоковая передача и крупные payload** | Нативный message framing, поддержка бинарных фреймов/HTTP streaming для `file.get`/`upload`. | Приходится чанковать/кодировать через NDJSON и прогонять мегабайты через Tauri IPC bridge. |
| **Безопасность локального периметра** | Требует явного токена, bind на `127.0.0.1`, проверки `Host` и `Origin` (от CSRF/DNS-rebinding). | Защищается правами ОС (`0600` / DACL pipe), не подвержен браузерному CSRF. |

**Принятое решение:**
1. **Основной транспорт ядра `devx serve`: `ws://127.0.0.1:<port>`** (и HTTP/1.1 на том же loopback-порту для `GET /healthz` и опциональной потоковой отдачи/загрузки бинарных медиафайлов).
   - Сервер биндится **строго на `127.0.0.1`** (никогда не на `0.0.0.0`) на порт по умолчанию `47820` (или эфемерный свободный порт `0`, если занят; реальный порт публикуется в discovery-файле).
   - `DevX Desktop` получает `{ wsUrl, token }` через минимальную Tauri Rust-команду `bootstrap_core` (которая читает `~/.devx/serve.json` или запускает `devx serve` как sidecar/процесс) и далее держит прямое WebSocket-соединение из React/TypeScript-слоя.
   - Терминальный `devx` на Linux и Windows подключается по тому же `ws://127.0.0.1:<port>` с тем же JSON-протоколом и библиотекой `ws`.
2. **Обратная совместимость `control.sock` / Named Pipe:** `devx serve` (при активной подсистеме Remote) временно сохраняет `serveControl` из `control.ts` для старых версий `devx remote` CLI до полного перехода всех подкоманд `remote` на единый WS-протокол `devx serve`.

### 3.2. Локальная аутентификация и защита от атак

#### 3.2.1. Токен и права доступа к файлу
При каждом старте `devx serve` генерирует криптостойкий 256-битный одноразовый на время жизни процесса токен:
`token = crypto.randomBytes(32).toString('hex')` (64 hex-символа).

Токен записывается атомарно (через `.tmp` + `rename`) в `~/.devx/serve.json`:
- **Linux / macOS:** директория `~/.devx` с правами `0700`, файл `~/.devx/serve.json` с правами `0600` (владелец — текущий UID). При старте и чтении проверяется `mode & 0o077 === 0` и совпадение `uid === process.getuid()`.
- **Windows:** создаётся в `%USERPROFILE%\.devx\serve.json`. Сразу после создания выставляется ограниченный DACL только для текущего пользователя (`SID` владельца + `SYSTEM`, без доступа группе `Users` / `Everyone`), например через `icacls <file> /inheritance:r /grant:r "%USERNAME%:F"`. (Отказ `chmod` на Windows в текущем `secure-file.ts` недостаточен для многопользовательских Windows-систем, поэтому для `serve.json` вводится явная фиксация ACL).

#### 3.2.2. Передача токена и handshake локального WebSocket
Поскольку браузерный `WebSocket` в WebView не позволяет задавать произвольный HTTP-заголовок `Authorization`, используется унифицированная двухступенчатая схема:
1. **HTTP Upgrade / HTTP-запросы:**
   - Для Node.js CLI и Rust допускается `Authorization: Bearer <token>` на HTTP Upgrade и REST/media эндпоинтах.
   - Токен **никогда** не передаётся в URL query string (`?token=...`), чтобы не попадать в логи и dev-инспекторы.
2. **Первый WebSocket-кадр (`hello`):**
   - После открытия WS клиент обязан в течение **2000 мс** отправить `{"k":"req","id":1,"m":"hello","p":{"token":"<64-hex>","clientType":"desktop"|"cli","clientVersion":"...","name":"...","memory":false}}`.
   - Сервер сравнивает `token` через `crypto.timingSafeEqual`.
   - Любой запрос до успешного `hello` или неверный токен приводят к немедленному закрытию сокета с кодом `4001` (`Unauthorized`).

#### 3.2.3. Защита от DNS-rebinding и локального CSRF (Cross-Site WebSocket Hijacking)
В отличие от удалённых телефонов, браузер на том же ПК может попытаться открыть `ws://127.0.0.1:<port>` с произвольной веб-страницы. Защита строится по аналогии с `src/cli/server.ts` и усиливается проверкой `Origin`:
1. **Проверка `Host` (защита от DNS-rebinding):**
   - Переиспользуется и ужесточается логика `isAllowedHost` (`src/cli/server.ts`): принимаются только `127.0.0.1:<port>`, `[::1]:<port>` или `localhost:<port>` (точное совпадение порта ядра). Любой внешний домен в `Host` немедленно получает `403 Forbidden`.
2. **Проверка `Origin` на HTTP Upgrade (защита от CSWSH / CSRF):**
   - **Отсутствующий `Origin`:** разрешён (Node.js CLI `ws`, Tauri Rust-бэкенд).
   - **Tauri WebView origins (белый список):** `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost` (стандартные origin-схемы Tauri 2 для Linux WebKitGTK и Windows WebView2).
   - **Режим разработки (`vite dev`):** `http://localhost:<vitePort>` / `http://127.0.0.1:<vitePort>` разрешается **только** при явном запуске ядра с флагом `--dev-origin <origin>` или env `DEVX_SERVE_DEV_ORIGIN`.
   - **Все остальные `Origin`** (например, `https://evil.example`, `null` от sandboxed iframe, `file://`) — немедленный отказ `403 Forbidden` до завершения WebSocket upgrade.
3. **Токен как последний рубеж:** даже если атакующий обошёл проверку `Origin` или запустил локальный процесс от имени другого непривилегированного сервиса/браузера, без чтения `~/.devx/serve.json` (`0600`/ACL) подключение отклоняется на шаге `hello`.

### 3.3. Обнаружение (Discovery), lock-файл и fallback в автономный режим

#### 3.3.1. Файл обнаружения `~/.devx/serve.json`
```json
{
  "version": 1,
  "pid": 12345,
  "port": 47820,
  "wsUrl": "ws://127.0.0.1:47820/ws",
  "httpUrl": "http://127.0.0.1:47820",
  "token": "<64-hex-token>",
  "startedAt": 1796488151000,
  "managedBy": "daemon",
  "devxVersion": "2.1.5",
  "hostId": "<24-hex>",
  "capabilities": ["agent", "chat", "remote", "sync"]
}
```
Чтобы исключить гонку при одновременном запуске `devx serve` из CLI и из Desktop, используется lock-файл старта `~/.devx/serve.lock`, открываемый с флагом `O_CREAT | O_EXCL` (`wx`), содержащий `{ pid, startedAt }`. Если `serve.lock` старше 15 с и указанный `pid` мёртв — lock считается протухшим и удаляется.

#### 3.3.2. Алгоритм обнаружения для терминального `devx` и Desktop
1. Прочитать `~/.devx/serve.json`. Если файла нет — ядро не запущено.
2. Проверить живость процесса: `process.kill(pid, 0)`. Если `ESRCH` — процесс мёртв, удалить протухший `serve.json`.
3. Выполнить активный зонд (`GET http://127.0.0.1:<port>/healthz` с `Authorization: Bearer <token>`, таймаут 500 мс, проверка совпадения `pid` и `hostId` в ответе) или пробный WS `hello`. Это защищает от ложного срабатывания при повторном использовании PID ОС (`PID reuse`).
4. При `ECONNREFUSED` / таймауте после проверки мёртвого PID — очистить протухший `serve.json`.

#### 3.3.3. Автоподключение терминального `devx` и fallback в автономный режим
- При обычном старте `devx` в терминале поведение **фиксированное (без флага настройки)**: CLI **всегда автоматически** ищет запущенный `devx serve` и подключается к нему:
  - **Случай 1: `devx serve` запущен и прошёл проверку (`/healthz`).** Терминальный `devx` подключается к нему по `ws://127.0.0.1:<port>` как клиент с `clientType: 'cli'`. Сессия запускается/открывается внутри ядра; если пользователь закрывает терминал, сессия остаётся в общем хранилище и продолжает быть видимой в Desktop/телефоне.
  - **Случай 2: `devx serve` не запущен (или недоступен / битый `serve.json` / явно передан отладочный `--standalone`).** Терминальный `devx` **не падает и не тормозит старт**: он автоматически переходит в автономный режим (`standalone`), запуская `Agent` и `SessionManager` локально с той же папкой `~/.devx`.
  - **Случай 3: `devx serve` стартует позже.** Автономный терминал остаётся в своём режиме до конца работы процесса (без пересоздания `Agent` на лету), а общие файлы в `~/.devx` становятся видны при следующем открытии.

### 3.4. Жизненный цикл `devx serve`

#### 3.4.1. Точки запуска и остановки
1. **`devx serve` (CLI):**
   - `devx serve` — запуск в foreground (удобно для `systemd`, отладки и Tauri sidecar).
   - `devx serve start` — запуск в фоне (`detached: true`, `unref()`), ожидание готовности `~/.devx/serve.json`.
   - `devx serve stop` — корректная остановка через RPC `serve.shutdown` (с фолбэком на `SIGTERM` по `pid`).
   - `devx serve status` / `devx serve logs` — диагностика, аналогичная `devx remote status/logs`.
2. **Взаимодействие с `devx remote start` и `autostart.ts`:**
   - `devx remote start` / `devx remote daemon` становятся обёртками над `devx serve`: если `devx serve` уже работает, `devx remote start` просто включает/активирует в нём подсистему Remote (`remote.enable`), а если не работает — запускает `devx serve --with-remote`.
   - `src/remote/autostart.ts` обновляется для запуска единого юнита `devx serve` (Linux `~/.config/systemd/user/devx-serve.service`, Windows Startup / Task Scheduler, macOS LaunchAgent позже) с миграцией старого `devx-remote.service` / `devx-remote.vbs`.
3. **Запуск из DevX Desktop (Tauri 2):**
   - При старте Desktop проверяет `~/.devx/serve.json`.
   - Если ядро уже работает (`managedBy: 'daemon'` или от другого клиента), Desktop просто подключается к нему.
   - Если ядро не запущено, Tauri Rust-слой спавнит процесс ядра (`devx serve --managed`) и ждёт появления валидного `serve.json`.

#### 3.4.2. Refcount и политика idle-завершения
Ядро ведёт реестр активных клиентов по категориям:
- `desktop`: GUI-подключения Tauri (`DevX Desktop`).
- `cli`: терминальные клиенты `devx`.
- `phone`: удалённые мобильные устройства (`RemoteHost` peers).
- `remoteActive`: включена ли внешняя подсистема прослушивания (LAN WS + MQTT Relay) и есть ли спаренные телефоны.

**Правила завершения:**
- **Режим `daemon` (запущен через `devx serve start`, `autostart`, `devx remote start`):** работает постоянно независимо от числа подключённых клиентов (`refcount = 0` не останавливает ядро). Останавливается только явно (`devx serve stop`, `SIGTERM`, `serve.shutdown`).
- **Режим `managed` (запущен самим `DevX Desktop` при его открытии):**
  - Пока подключён хотя бы один `desktop` или `cli` или `phone` клиент — ядро работает.
  - Если `remoteActive === true` (пользователь включил удалённый доступ с телефона или есть активная синхронизация `sync.*`) — ядро автоматически переходит в `detached`/`daemon`-поведение (либо подчиняется настройке `settings.keepCoreRunningOnClose`, по умолчанию `true` при настроенном Remote).
  - Когда последний локальный клиент отключается (`desktop === 0 && cli === 0 && phone === 0 && !remoteActive`): запускается grace-таймер **30 секунд**. Если в этот момент в какой-либо `AgentSession` идёт активный ход (`running === true`) или есть незавершённая фоновая задача (`background`), ядро дожидается завершения хода (до лимита или явного `serve.shutdown({ force: true })`), затем аккуратно сохраняет все сессии (`SessionManager.flush`), удаляет `~/.devx/serve.json` и завершается.
- **Сборка idle-воркеров сессий:** сохраняется правило из `host.ts` (`IDLE_WORKER_MS = 10 * 60_000`) — воркер конкретной `AgentSession` выгружается из памяти через 10 мин простоя, если к нему не прикреплён ни один клиент и нет активных задач.

### 3.5. Одновременная работа CLI и DevX Desktop (и телефона) в одной сессии

В существующем `src/remote/` терминальная сессия жила внутри процесса CLI (`TerminalWorker`), что делало невозможными многие операции удалённо (`TERMINAL_ONLY`) и создавало разрыв при закрытии терминала. В архитектуре `devx serve` модель выравнивается: **единым владельцем `SessionRuntime` становится `devx serve`**, а CLI и Desktop выступают равноправными локальными клиентами.

#### 3.5.1. Общий `seq` и догон пропущенных событий (`session.replay`)
- Каждая `OpenSession` в `devx serve` хранит монотонный счётчик `seq` и кольцевой буфер последних `N = 500` событий (`{ n: number, e: RtEvent }`).
- Каждое событие рассылается **всем** клиентам в `s.peers` (и CLI, и Desktop, и телефон) с одним и тем же `n`.
- При кратковременном разрыве или переподключении клиент передаёт `fromSeq` в `session.open` или вызывает `session.replay { s, fromSeq }`:
  - Если `fromSeq` ещё находится в кольцевом буфере → ядро отдаёт пропущенные события по порядку без перезагрузки всей истории.
  - Если буфер переполнился или произошёл `reset` (`seq = 0`) → ядро возвращает полный `session.snapshot`.

#### 3.5.2. Синхронизация ввода/вывода
- Когда один из клиентов вызывает `session.send`, событие `user` (или `queued` / `queued_taken`) дополняется метаданными источника: `source: { clientId, clientType: 'cli'|'desktop'|'phone', clientName? }`.
- Все подключённые клиенты отображают сообщение пользователя, статус очереди `queued` и поток `text`/`reasoning`/`tool_start`/`tool_end` синхронно.
- Для локальных клиентов (`cli`, `desktop`) окно батчинга `text`/`reasoning` может быть уменьшено с 40 мс до **16 мс** (или оставаться 40 мс для `phone`/Relay), при этом порядок `seq` остаётся единым для сессии.

#### 3.5.3. Интерактивные подтверждения (`perm`, `ask`, `plan`, `confirm-request`)
1. **Сессионные запросы (`perm`, `ask`, `plan`):**
   - `SessionRuntime` рассылает `perm` / `ask` / `plan` с уникальным `id` (и `deadline` / `timeoutMs`) всем прикреплённым к сессии клиентам.
   - Применяется атомарное правило **first-writer-wins**: первый корректный ответ (`perm.answer`, `ask.answer`, `plan.decide`) от CLI, Desktop или телефона удаляет waiter из `permWaiters`/`askWaiters`/`planWaiters` и рассылает всем клиентам `perm_done` / `ask_done` / `plan_done` с полем `resolvedBy: { clientId, clientType }`.
   - Повторный/запоздавший ответ второго клиента получает `{ ok: false, reason: 'already_resolved' }` и UI второго клиента закрывает карточку по событию `*_done`.
   - Для локальных клиентов (`cli`, `desktop`) разрешён вариант `always` (запись в `~/.devxrc.json`), а для `phone` `always` по-прежнему ограничивается сессией (`remote` политика безопасности).
2. **Системные подтверждения для запросов с телефона (`confirm-request`):**
   - Если телефон вызывает `provider.add/key/remove`, `session.trust` или `session.mcp add/import`, `devx serve` отправляет `confirm-request` **всем подключённым локальным доверенным клиентам** (`cli` и `desktop`).
   - Первый ответ через `confirm.decision { qid, ok }` (из Desktop-модалки или из TUI терминала) закрывает вопрос для всех через `confirm-done`.
   - Если локальных клиентов нет (`cli === 0 && desktop === 0`), телефон получает `REFUSED_NOBODY` (как сейчас).

#### 3.5.4. Блокировки мутирующих операций (`sessionLock`)
Для предотвращения гонок при одновременном нажатии кнопок в Desktop и вводе команд в CLI:
- На каждую `OpenSession` заводится асинхронная очередь-мьютекс `sessionLock` для структурных мутаций: `session.undo`, `session.compact`, `session.reset`, `session.delete`, `session.model`, `session.mode`, `session.trust`.
- Если в этот момент выполняется `running === true`, `undo` и `compact` отклоняются с понятной ошибкой (как и сейчас), а `session.delete` сначала корректно останавливает ход и отсоединяет клиентов с событием `gone` / `deleted`.

---

## 4. Спецификация расширений и новых неймспейсов

### 4.1. Схемы канонических сущностей (TypeScript-контракты)

```ts
export type ClientType = 'cli' | 'desktop' | 'phone';

export interface Provider {
  id: string;
  name: string;
  baseUrl: string;
  apiFormat?: 'openai' | 'anthropic' | 'auto';
  hasKey: boolean;
  custom: boolean;
  current: boolean;
}

// В проекциях `sessions.list` для обратной совместимости с Remote отдаётся плоский вид AgentSessionSummary (проекция Chat с kind === 'agent').
export interface Chat {
  id: string;
  kind: 'chat' | 'agent';
  title: string;
  titleFinal: boolean;
  spaceKind?: 'project' | 'ideas' | 'study' | null;
  spaceId?: string | null;
  personaId?: string | null;
  skillIds: string[];
  model?: { providerId: string; modelId: string } | null;
  selectedChildren: Record<string, string>;
  pinned: boolean;
  archived: boolean;
  locked: boolean;
  agent?: {
    mode: 'normal' | 'plan' | 'yolo' | 'extra';
    planMode: boolean;
    yolo: boolean;
    extra: boolean;
    status: 'idle' | 'running' | 'waiting_approval' | 'waiting_question' | 'waiting_plan' | 'closed';
    effort?: string | null;
    costUsd: number;
    costEstimated: boolean;
    ctxUsed: number;
    ctxLimit: number;
    cwd?: string | null;
    open?: boolean;
    terminal?: boolean;
  } | null;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  lastMessagePreview?: string;
}

export type AgentSessionSummary = Chat & { kind: 'agent' };

export interface Message {
  id: string;
  chatId: string;
  parentId?: string | null;
  branchId?: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  reasoning?: { text: string; sec: string; stats: string };
  attachments?: Array<{ id: string; name: string; mime: string; size: number; libraryFileId?: string }>;
  sourceIds?: string[];
  model?: string;
  provider?: string;
  usage?: { promptTokens: number; completionTokens: number; cost?: number };
  createdAt: number;
  editedAt?: number;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  cwd?: string | null;
  instructions?: string;
  personaId?: string | null;
  provider?: string | null;
  model?: string | null;
  skillIds: string[];
  sourceIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface Notebook {
  id: string;
  title: string;
  projectId: string | null;
  description?: string;
  sourceCount: number;
  flashcardCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface Source {
  id: string;
  notebookId?: string | null;
  projectId?: string | null;
  libraryFileId?: string | null;
  kind: 'file' | 'url' | 'note' | 'repo_snippet';
  title: string;
  uriOrPath?: string;
  mime?: string;
  size?: number;
  status: 'pending' | 'indexed' | 'error';
  error?: string;
  chunkCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Flashcard {
  id: string;
  notebookId: string;
  sourceId?: string | null;
  front: string;
  back: string;
  tags: string[];
  dueAt: number;
  intervalDays: number;
  easeFactor: number;
  reps: number;
  createdAt: number;
  updatedAt: number;
}

export interface LibraryFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  tags: string[];
  storedPath: string; // только для локальных клиентов; не отдаётся на телефон напрямую без media.resolve
  createdAt: number;
}

export interface MemoryNote {
  id: string;
  content: string;
  category?: 'preference' | 'fact' | 'contact' | 'workflow' | 'other';
  tags: string[];
  projectId?: string | null;
  source: 'user' | 'auto' | 'phone_sync';
  createdAt: number;
  updatedAt: number;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  prompt: string;
  triggers?: string[];
  enabled: boolean;
  scope: 'global' | 'project';
  projectId?: string | null;
  updatedAt: number;
}

export interface Persona {
  id: string;
  name: string;
  description?: string;
  systemPrompt: string;
  avatar?: string;
  defaultProvider?: string | null;
  defaultModel?: string | null;
  skillIds: string[];
  isDefault: boolean;
  updatedAt: number;
}

export interface Settings {
  general: { language: string; theme: string; keepCoreRunningOnClose: boolean; autostart: boolean };
  agent: { defaultProvider: string; defaultModel: string; autoApprove: boolean; autoApproveAll: boolean; maxIterations: number; maxContextTokens: number };
  remote: { enabled: boolean; name: string; port: number; relay: boolean; brokers: number[]; startIn?: string };
  sync: { autoSync: boolean; syncMemory: boolean; syncChats: boolean; syncLibraryMeta: boolean };
}
```

### 4.2. Новые методы в базовых неймспейсах (`serve.*`, `session.*`, `confirm.*`)

| Метод | Статус | Параметры | Ответ | Описание / События |
| --- | --- | --- | --- | --- |
| `serve.status` | **`добавить для desktop`** | `{}` | `{ pid, version, uptime, managedBy, clients: Array<{ id, type, name, connectedAt }>, sessions: AgentSession[], remote: { running, port, relay, connectedPhones } }` | Полная телеметрия ядра для Desktop и `devx serve status`. |
| `serve.shutdown` | **`добавить для desktop`** | `{ force?: boolean }` | `{ stopping: boolean }` | Грациозная остановка ядра; при активных сессиях без `force` возвращает ошибку или ждёт завершения. Событие `g: { e: 'serve.stopping' }`. |
| `session.replay` | **`добавить для desktop`** | `{ s: string, fromSeq: number }` | `{ events: Array<{ n: number, e: RtEvent }>, resetRequired: boolean, currentSeq: number }` | Быстрый догон пропущенных событий из кольцевого буфера вместо полного `session.snapshot`. |
| `session.taskLogs` | **`добавить для desktop`** | `{ s: string, id: string, tail?: number }` | `{ id: string, status: string, lines: string[] }` | Чтение хвоста логов фоновой задачи агента. |
| `confirm.decision` | **`добавить для desktop`** | `{ qid: number, ok: boolean }` | `{ ok: boolean }` | Ответ локального клиента (`desktop` или `cli`) на `confirm-request` от телефона. Событие `confirm-done`. |

### 4.3. Заготовка новых неймспейсов (`добавить для desktop`)

Все перечисленные ниже методы имеют статус **`добавить для desktop`**. Локальное хранение на этапе 1–5 строится на структурированных JSON-файлах и JSONL-журналах в `~/.devx/` (без нативных аддонов SQLite; поиск по источникам — чистый JS FTS/BM25), бинарные файлы библиотеки — в `~/.devx/library/`.

#### 4.3.1. `chat.*` (единая сущность `Chat` с `kind: 'chat' | 'agent'`, `Message`)
| Метод | Параметры | Ответ | События / Ошибки |
| --- | --- | --- | --- |
| `chat.list` | `{ q?: string, kind?: 'chat'\|'agent', spaceId?: string, archived?: boolean, limit?: number, offset?: number }` | `{ chats: Chat[], total: number }` | — |
| `chat.create` | `{ kind?: 'chat'\|'agent', title?: string, spaceId?: string, spaceKind?: 'project'\|'ideas'\|'study', cwd?: string, personaId?: string, provider?: string, model?: string, skillIds?: string[] }` | `{ chat: Chat }` | `g: { e: 'chat.created', chat }` |
| `chat.get` | `{ chatId: string, branchId?: string, limit?: number, beforeId?: string }` | `{ chat: Chat, messages: Message[], hasMore: boolean }` | Ошибка: `Chat not found.` |
| `chat.send` | `{ chatId: string, text: string, attachments?: Array<{ uploadUid?: string, libraryFileId?: string }>, parentId?: string }` | `{ message: Message, runId: string }` | Поток событий `chat.delta`, `chat.reasoning`, `chat.done`, `chat.error` |
| `chat.stop` | `{ chatId: string, runId?: string }` | `{ stopped: boolean }` | `chat.done { aborted: true }` |
| `chat.rename` | `{ chatId: string, title: string }` | `{ chat: Chat }` | `g: { e: 'chat.updated', chat }` |
| `chat.delete` | `{ chatId: string }` | `{ deleted: boolean }` | `g: { e: 'chat.deleted', chatId }` |
| `chat.branch` | `{ chatId: string, fromMessageId: string }` | `{ branchId: string, messages: Message[] }` | Ветвление истории сообщения. |
| `chat.message.edit` | `{ chatId: string, messageId: string, content: string, regenerate?: boolean }` | `{ message: Message, runId?: string }` | Создаёт новую ветку или обновляет сообщение. |
| `chat.message.regenerate` | `{ chatId: string, messageId: string }` | `{ runId: string }` | Перегенерация ответа ассистента. |
| `chat.setKind` | `{ chatId: string, kind: 'chat' \| 'agent', cwd?: string }` | `{ chat: Chat }` | Мгновенное переключение режима `chat` ↔ `agent` в едином хранилище (`g: { e: 'chat.updated', chat }`). |

#### 4.3.2. `project.*` (`Project`)
| Метод | Параметры | Ответ | События |
| --- | --- | --- | --- |
| `project.list` | `{ q?: string }` | `{ projects: Project[] }` | — |
| `project.create` | `{ name: string, cwd?: string, description?: string, instructions?: string, personaId?: string }` | `{ project: Project }` | `g: { e: 'project.updated', project }` |
| `project.get` | `{ projectId: string }` | `{ project: Project, chats: Chat[], sources: Source[] }` | Ошибка: `Project not found.` |
| `project.update` | `{ projectId: string, patch: Partial<Project> }` | `{ project: Project }` | `g: { e: 'project.updated', project }` |
| `project.delete` | `{ projectId: string, deleteData?: boolean }` | `{ deleted: boolean }` | `g: { e: 'project.deleted', projectId }` |
| `project.attachChat` | `{ projectId: string, chatId: string \| null }` | `{ ok: boolean }` | Привязка/отвязка `Chat` (включая агентский `kind: 'agent'`). |

#### 4.3.3. `notebook.*` (`Notebook`, `Source`, `Flashcard`)
| Метод | Параметры | Ответ | События |
| --- | --- | --- | --- |
| `notebook.list` | `{ projectId?: string, q?: string }` | `{ notebooks: Notebook[] }` | — |
| `notebook.create` | `{ title: string, projectId?: string, description?: string }` | `{ notebook: Notebook }` | `g: { e: 'notebook.updated', notebook }` |
| `notebook.get` | `{ notebookId: string }` | `{ notebook: Notebook, sources: Source[], flashcardsCount: number }` | Ошибка: `Notebook not found.` |
| `notebook.delete` | `{ notebookId: string }` | `{ deleted: boolean }` | `g: { e: 'notebook.deleted', notebookId }` |
| `notebook.source.add` | `{ notebookId: string, kind: Source['kind'], title?: string, uriOrPath?: string, libraryFileId?: string, content?: string }` | `{ source: Source }` | `notebook.source.status` (`pending` → `indexed`\|`error`) |
| `notebook.source.remove` | `{ notebookId: string, sourceId: string }` | `{ removed: boolean }` | — |
| `notebook.source.reindex` | `{ notebookId: string, sourceId?: string }` | `{ queued: number }` | `notebook.source.status` |
| `notebook.flashcard.generate` | `{ notebookId: string, sourceIds?: string[], count?: number, topic?: string }` | `{ flashcards: Flashcard[] }` | — |
| `notebook.flashcard.list` | `{ notebookId: string, dueOnly?: boolean }` | `{ flashcards: Flashcard[] }` | — |
| `notebook.flashcard.review` | `{ flashcardId: string, grade: 1 \| 2 \| 3 \| 4 }` | `{ flashcard: Flashcard }` | Обновляет интервал повторения (SRS). |
| `notebook.ask` | `{ notebookId: string, query: string, sourceIds?: string[], chatId?: string }` | `{ answer: string, citations: Array<{ sourceId: string, excerpt: string }> }` | Запрос с опорой на проиндексированные `Source`. |

#### 4.3.4. `library.*` (`LibraryFile`)
| Метод | Параметры | Ответ | Примечания |
| --- | --- | --- | --- |
| `library.list` | `{ q?: string, tag?: string, mimePrefix?: string, limit?: number, offset?: number }` | `{ files: LibraryFile[], total: number }` | — |
| `library.import` | `{ path?: string, uploadUid?: string, name?: string, tags?: string[] }` | `{ file: LibraryFile }` | Дедупликация по `sha256`. |
| `library.get` | `{ id: string }` | `{ file: LibraryFile }` | Метаданные; байты отдаются через `file.get` или HTTP `/library/:id`. |
| `library.tag` | `{ id: string, tags: string[] }` | `{ file: LibraryFile }` | — |
| `library.delete` | `{ id: string }` | `{ deleted: boolean }` | `g: { e: 'library.deleted', id }` |

#### 4.3.5. `memory.*` (`MemoryNote`)
| Метод | Параметры | Ответ | Примечания |
| --- | --- | --- | --- |
| `memory.list` | `{ category?: MemoryNote['category'], projectId?: string }` | `{ notes: MemoryNote[] }` | — |
| `memory.create` | `{ content: string, category?: MemoryNote['category'], tags?: string[], projectId?: string }` | `{ note: MemoryNote }` | `g: { e: 'memory.updated' }` |
| `memory.update` | `{ id: string, patch: Partial<MemoryNote> }` | `{ note: MemoryNote }` | `g: { e: 'memory.updated' }` |
| `memory.delete` | `{ id: string }` | `{ deleted: boolean }` | `g: { e: 'memory.updated' }` |
| `memory.search` | `{ query: string, projectId?: string, limit?: number }` | `{ notes: MemoryNote[] }` | Поиск для агента и Chat Mode. |

#### 4.3.6. `skill.*` (`Skill`)
| Метод | Параметры | Ответ | Примечания |
| --- | --- | --- | --- |
| `skill.list` | `{ scope?: 'global'\|'project', projectId?: string }` | `{ skills: Skill[] }` | Объединяет встроенные и пользовательские `Skill`. |
| `skill.get` | `{ id: string }` | `{ skill: Skill }` | — |
| `skill.save` | `{ skill: Omit<Skill, 'updatedAt'> }` | `{ skill: Skill }` | `g: { e: 'skill.updated', skill }` |
| `skill.delete` | `{ id: string }` | `{ deleted: boolean }` | `g: { e: 'skill.deleted', id }` |
| `skill.toggle` | `{ id: string, enabled: boolean }` | `{ skill: Skill }` | — |

#### 4.3.7. `persona.*` (`Persona`)
| Метод | Параметры | Ответ | Примечания |
| --- | --- | --- | --- |
| `persona.list` | `{}` | `{ personas: Persona[] }` | — |
| `persona.create` | `{ name: string, systemPrompt: string, description?: string, defaultProvider?: string, defaultModel?: string, skillIds?: string[] }` | `{ persona: Persona }` | `g: { e: 'persona.updated', persona }` |
| `persona.update` | `{ id: string, patch: Partial<Persona> }` | `{ persona: Persona }` | — |
| `persona.delete` | `{ id: string }` | `{ deleted: boolean }` | — |
| `persona.setDefault` | `{ id: string }` | `{ ok: boolean }` | — |

#### 4.3.8. `sync.*` (E2E синхронизация телефон ↔ ПК без сервера)
| Метод | Параметры | Ответ | Примечания |
| --- | --- | --- | --- |
| `sync.status` | `{}` | `{ remoteEnabled: boolean, hostId: string, port: number, addresses: string[], relay: RelayStatus[], devices: DeviceInfo[], connected: ConnectedDevice[], lastSyncAt?: number, pendingConflicts: number }` | Объединяет статус `RemoteHost` и дельта-синхронизации. |
| `sync.pair.begin` | `{}` | `{ uri: string, expiresAt: number }` | Аналог `control.ts` `pair`, открывает поток `g: { e: 'sync.pairRequest', did, name, sas, via }`. |
| `sync.pair.confirm` | `{ did: string, ok: boolean }` | `{ ok: boolean }` | Подтверждение 6-значного SAS прямо из Desktop UI. |
| `sync.devices.list` | `{}` | `{ devices: DeviceInfo[], connected: ConnectedDevice[] }` | Список спаренных телефонов. |
| `sync.devices.revoke` | `{ didOrName: string }` | `{ revoked: boolean, name?: string }` | Удаляет ключ телефона и рвёт соединение (`kick`). |
| `sync.pull` | `{ did?: string, scopes: Array<'chats'|'memory'|'settings'|'library_meta'>, sinceCursor?: string }` | `{ cursor: string, applied: number, conflicts: SyncConflict[] }` | E2E-обмен дельтами напрямую с телефоном (Direct/Relay). |
| `sync.push` | `{ did?: string, scopes: Array<'chats'|'memory'|'settings'|'library_meta'> }` | `{ pushed: number, cursor: string }` | Отправка локальных изменений ПК на спаренный телефон. |
| `sync.conflicts.resolve` | `{ conflictId: string, resolution: 'keep_pc' \| 'keep_phone' \| 'keep_both' }` | `{ ok: boolean }` | Разрешение конфликта редактирования. |

#### 4.3.9. `settings.*` (`Settings`)
| Метод | Параметры | Ответ | Примечания |
| --- | --- | --- | --- |
| `settings.get` | `{}` | `{ settings: Settings }` | Агрегирует `~/.devxrc.json` и `~/.devx/remote/settings.json` (без секретов/API-ключей). |
| `settings.patch` | `{ patch: DeepPartial<Settings> }` | `{ settings: Settings }` | Атомарно обновляет конфиг. Событие `g: { e: 'settings.updated', settings }`. |
| `settings.reset` | `{ section?: keyof Settings }` | `{ settings: Settings }` | Сброс секции или всех настроек на дефолт. |
| `settings.autostart.get` | `{}` | `{ supported: boolean, enabled: boolean, target?: string }` | Делегирует в `autostart.ts`. |
| `settings.autostart.set` | `{ enabled: boolean }` | `{ enabled: boolean }` | Вызывает `enableAutostart` / `disableAutostart`. |

### 4.4. Новые события ядра
- **События `Chat` (`k: "ev"`, канал `chat:<chatId>` или `s: chatId`):** `chat.delta`, `chat.reasoning`, `chat.done`, `chat.error`.
- **Локальные привилегированные события (`k: "g"`):**
  - `confirm-request` (`{ e: 'confirm-request', id, kind, title, lines, from }`) и `confirm-done` (`{ e: 'confirm-done', id, ok }`) — перенесены из `control.ts` в основной WS-протокол для `desktop` и `cli`.
  - `sync.pairRequest` (`{ e: 'sync.pairRequest', did, name, sas, via }`).
  - `serve.stopping` (`{ e: 'serve.stopping', reason }`).
  - `provider.changed` (`{ e: 'provider.changed', id, by: deviceId, fields }`) — уведомление Desktop UI при автоматическом применении изменений `Provider` по каналу синхронизации с телефона.
  - `chat.created` / `chat.updated` / `chat.deleted`, `project.updated` / `project.deleted`, `notebook.updated` / `notebook.deleted`, `notebook.source.status`, `memory.updated`, `skill.updated` / `skill.deleted`, `persona.updated`, `library.deleted`, `settings.updated`.

---

## 5. Сводная матрица статусов методов

| Статус | Методы |
| --- | --- |
| **`есть`** (18) | `attention`, `session.detach`, `session.delete`, `dirs.list`, `models.list`, `upload.begin`, `upload.chunk`, `upload.end`, `session.model`, `session.effort`, `session.info`, `media.resolve`, `file.get`, `commands.list`, `session.expand`, `plan.decide`, `session.stop`, `memory` *(reverse RPC)* |
| **`расширить`** (20) | `hello`, `sessions.list`, `session.open`, `providers.list`, `provider.add`, `provider.key`, `provider.remove`, `session.send`, `session.mode`, `session.rename`, `session.compact`, `session.undo`, `session.tasks`, `session.stopTask`, `session.trust`, `session.mcp`, `session.reset`, `session.snapshot`, `perm.answer`, `ask.answer` *(итого: 18 `есть` + 20 `расширить` = 38 существующих RPC с учётом `memory`)* |
| **`добавить для desktop`** (66) | `serve.status`, `serve.shutdown`, `session.replay`, `session.taskLogs`, `confirm.decision`, `chat.*` (11), `project.*` (6), `notebook.*` (11), `library.*` (5), `memory.*` (5), `skill.*` (5), `persona.*` (5), `sync.*` (8), `settings.*` (5) |

*(Примечание: по мере реализации `chat.*`, `project.*`, `notebook.*` часть методов может объединяться через единый `patch`, не меняя канонической схемы сущностей.)*

---

## 6. Зафиксированные решения и открытые вопросы

1. **Участие Rust-слоя Tauri в транспорте (прямой WS vs резервный IPC-прокси):**
   - Основной транспорт — прямой `ws://127.0.0.1:<port>` из React-слоя (через Tauri bootstrap для получения токена из `~/.devx/serve.json`).
   - **Принято (оркестратор):** если на конкретных версиях Linux WebKitGTK возникнут ограничения при подключении `tauri://localhost` к `ws://127.0.0.1:<port>`, на этапе 2–3 добавляется резервный Tauri IPC-прокси.
2. **Объединение `Chat` и агентских сессий — РЕШЕНО:**
   - Чаты и сессии агента хранятся **вместе как единая сущность `Chat`** с полем `kind: 'chat' | 'agent'` (переключение режима — `chat.setKind`). Отдельной сущности `AgentSession` нет.
3. **Упаковка `devx serve` для DevX Desktop на Windows и Linux — РЕШЕНО:**
   - Ядро упаковывается внутрь установщика в виде Portable Node.js 22 LTS + `esbuild`-бандла (см. `desktop/spec/packaging.md`); системный `node` не требуется.
4. **Автоперехват сессий терминального `devx` — РЕШЕНО:**
   - При запущенном `devx serve` обычный запуск `devx` в терминале **всегда автоматически** подключается к `devx serve` как клиент (без флага); при отсутствии ядра — автономный режим.
5. **Права `DevX Desktop` для `confirm-request` от телефона — РЕШЕНО:**
   - Локальный `DevX Desktop` (с валидным токеном из `~/.devx/serve.json`) может отвечать на `confirm-request` от телефона наравне с CLI.
6. **Хранилище и поиск для `Notebook` / `Source` / `LibraryFile` — РЕШЕНО (v1):**
   - Метаданные хранятся в JSON-файлах в `~/.devx/`, локальная индексация `Source` выполняется на чистом JS FTS/BM25 (без нативных аддонов SQLite на этапах 1–5).
