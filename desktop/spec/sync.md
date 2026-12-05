# Спецификация протокола сквозной синхронизации DevX (Телефон ↔ ПК)

**Статус:** Draft v1  
**Область действия:** `devx serve` (Linux / Windows / macOS в будущем), `DevX Desktop` (Tauri 2 + React), `DevX Android`  
**Модель:** Serverless End-to-End Encrypted (E2EE) синхронизация **только между устройствами одного пользователя (Телефон ↔ ПК)** без собственного облачного сервера, через пользовательское хранилище (WebDAV, локальная папка, Google Drive `appDataFolder` в будущем) с опциональным live-ускорением через существующее MQTT-реле и прямой LAN WebSocket.

---

## Оглавление

1. [Архитектурные принципы и связь с текущим кодом](#1-архитектурные-принципы-и-связь-с-текущим-кодом)
2. [Канонический конверт записи и типы сущностей](#2-канонический-конверт-записи-и-типы-сущностей)
3. [Структура хранения, дельта-индексы, атомарность и гонки](#3-структура-хранения-дельта-индексы-атомарность-и-гонки)
4. [Гибридные логические часы (HLC) и разрешение конфликтов](#4-гибридные-логические-часы-hlc-и-разрешение-конфликтов)
5. [Бинарные вложения (Blob) и сборка мусора](#5-бинарные-вложения-blob-и-сборка-мусора)
6. [Криптография и управление ключами](#6-криптография-и-управление-ключами)
7. [Бэкенды синхронизации](#7-бэкенды-синхронизации)
8. [Живая синхронизация (Этап 7)](#8-живая-синхронизация-этап-7)
9. [Миграции `schemaVersion` и совместимость версий](#9-миграции-schemaversion-и-совместимость-версий)
10. [Модель угроз](#10-модель-угроз)
11. [Открытые вопросы](#11-открытые-вопросы)

---

## 1. Архитектурные принципы и связь с текущим кодом

### 1.1. Контекст исполнения

* **На ПК:** одно ядро `devx serve` (TypeScript / Node.js), работающее с каталогом `~/.devx`. Терминальный `devx` и `DevX Desktop` (Tauri 2 + React) являются клиентами этого ядра, поэтому движок синхронизации (планировщик, HLC, шифрование записей, WebDAV/FS/Drive адаптеры, локальная БД состояния синка) живёт в `devx serve`, а системная работа с keyring ОС на десктопе — в Tauri-оболочке или нативном биндинге с fallback для headless Linux.
* **На телефоне:** `DevX Android` (Kotlin), хранящий данные в `context.filesDir`, секреты в `Secrets` (`AndroidKeyStore`), корзину в `Trash`, а WebDAV/бэкап — в `WebDav.kt` / `Backup.kt` / `AutoBackup.kt`.
* **Отличие от `DevX Remote`:** протокол `devx/docs/remote-protocol.md` (`src/remote/`) — это интерактивное управление *запущенным* ПК с телефона в онлайне (стриминг событий сессии, подтверждение команд). Протокол **Sync** решает независимую автономную работу обоих устройств офлайн и слияние локальных баз данных (чаты, заметки, карточки, проекты, библиотека, настройки, провайдеры) без постоянно включённого ПК.

### 1.2. Базовые инварианты

1. **Zero-knowledge storage:** удалённый бэкенд (WebDAV, папка в облаке, Google Drive) видит только зашифрованные бинарные файлы с непрозрачными именами и метаданными маршрутизации.
2. **Независимость записи от чужих блокировок:** два устройства никогда не перезаписывают один и тот же индексный манифест друг друга — каждое устройство ведёт собственный append-only / курсорный дельта-индекс.
3. **Согласованность с 30-дневной корзиной Android (`Trash.kt`):** удаление сущности сначала переводит её в корзину (soft delete), и только после истечения 30 дней или явного «Удалить навсегда» превращается в tombstone.
4. **Переиспользование криптостека `devx`:** все примитивы (`P-256 ECDH/ECDSA`, `HKDF-SHA256`, `AES-256-GCM`, `SHA-256`, `PBKDF2-HMAC-SHA256`) уже присутствуют в `devx/src/remote/crypto.ts` и `devx-android/.../remote/Crypto.kt` + `Backup.kt`.

---

## 2. Канонический конверт записи и типы сущностей

Каждая синхронизируемая сущность приводится к единому каноническому JSON-конверту до сериализации и шифрования.

### 2.1. Схема конверта

```json
{
  "id": "0194f3a2-7c1b-7000-8a11-4b2e9f0c1122",
  "type": "Chat",
  "hlc": "1733416151000-0001-a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "deviceId": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "deleted": false,
  "deletedAt": null,
  "schemaVersion": 1,
  "payload": { ... }
}
```

| Поле | Тип | Описание |
| --- | --- | --- |
| `id` | `string` | Стабильный уникальный идентификатор сущности (для новых — UUIDv7 / 128-bit; для унаследованных — нормализованный детерминированный id в пределах `(type, id)`). Допустимы символы `[A-Za-z0-9_.:-]`, длина ≤ 128. |
| `type` | `RecordType` | Одно из 14 канонических имён типов (см. §2.2). |
| `hlc` | `string` | Каноническая строка HLC последнего изменения записи (формат описан в §4.1). |
| `deviceId` | `string` | 32-символьный hex (`16` случайных байт), идентичный `did` из `docs/remote-protocol.md` и `secure.ts`. Указывает устройство-автора последнего обновления конверта. |
| `deleted` | `boolean` | `true` только для **hard delete (tombstone)**. Для нахождения в 30-дневной корзине используется `deleted: false` + `payload.trashedAt` (см. §4.4). |
| `deletedAt` | `number \| undefined` | Epoch milliseconds UTC, когда был создан tombstone (обязателен при `deleted: true`, отсутствует при `deleted: false`). Используется для GC tombstone. |
| `schemaVersion` | `number` | Целое число `>= 1` — версия схемы `payload` для данного `type` (см. §9). |
| `payload` | `object \| null` | Содержимое сущности, включая карту по-полевых HLC `_fh` (см. §4.2) и опциональный словарь неизвестных полей `_extra` (см. §9.2). При `deleted: true` равно `null`. |

> **Правило идентификации:** уникальным первичным ключом записи в хранилище является пара `(type, id)`.

### 2.2. Канонические типы (`type`) и их `payload`

Всего определено **13 основных канонических типов** записей (плюс отдельные `Attachment` / `TrashItem` при необходимости нормализации и слой контент-адресуемых **бинарных объектов `Blob`**, см. §5). Сущность `AgentSession` объединена с `Chat` через поле `kind: "chat" | "agent"`.

| `type` | Источник в коде | Ключевые поля `payload` и особенности |
| --- | --- | --- |
| `Chat` | Android `Domain.kt` (`Chat`), CLI `session.ts` (`ChatSession`), `host.ts` (`OpenSession`) | `kind` (`"chat" \| "agent"`), `title`, `titleFinal`, `spaceKind` (`"project" \| "ideas" \| "study" \| null`), `spaceId`, `spaceName`, `pinned`, `archived`, `createdAt`, `updatedAt`, `model` (`{providerId, modelId}`), `locked` (PIN локально не синкается), `selectedChildren` (`Map<parentId \| "root", msgId>`), `compactionSummary`, `libraryFileIds` (`string[]`), `agent` (опциональные синкуемые поля агентского режима: `mode`, `planMode`, `yolo`, `extra`, `status`, `effort`, `costUsd`, `costEstimated`, `ctxUsed`, `ctxLimit`, `mcp` — **без `agent.deviceLocal`**, т.к. `cwd`, `trusted`, `checkpoints`, `backgroundTasks` локальны для хоста), `deletedAt`, `trashExpiresAt`. **Временные чаты (`temporary = true`) не синхронизируются.** |
| `Message` | Android `Msg` (`Domain.kt`), CLI `Message` (`types.ts`) | `chatId`, `parentId` (`string \| null`, `null` = `"root"`), `role` (`system \| user \| assistant \| tool`), `text`, `createdAt`, `reasoning`, `thoughtSeconds`, `thinkingBlocks` (подписанные блоки Anthropic), `toolCalls` / `toolCallId` / `toolName`, `steps` (`ToolActivity[]`), `sources` (`Source[]`), `mentions` (`string[]`), `attachments` (`BlobRef[]` + `isQuote`), `error`, `errorDetail`, `stopped`, `finalized` (`boolean`), `tokensIn`, `tokensOut`, `contextTokens`, `cost`, `checkpointRef`. |
| `Project` | Android `Projects.kt` (`ProjectInfo` с `kind == "project"`), CLI `.devx/memory.md` (контекст проекта) | `name`, `description`, `instructions`, `icon`, `color`, `useNotes`, `archived`, `pinned`, `defaultModel`, `defaultReasoning`, `workspaceHint`, `trashedAt`. |
| `Notebook` | Android `Projects.kt` (`ProjectInfo` с `kind == "ideas" \| "study"`), `StudyPlan` | `kind` (`"ideas" \| "study"`), `name`, `description`, `instructions`, `icon`, `color`, `goal`, `deadline` (epoch day), `useNotes`, `archived`, `pinned`, `defaultModel`, `defaultReasoning`, `cheatsheet`, `disabledSourceIds` (`string[]`), `lessons` (`Array<{id, title, status, note, doneDay}>`), `trashedAt`. |
| `Source` | Android `ProjectInfo.sources`, `NotebookTools.kt` | `notebookId` (или `projectId`), `kind` (`File \| Url \| Text \| Image \| Pdf`), `name`, `mime`, `size`, `url`, `blobRef` (`BlobRef \| null`), `originalBlobRef` (`BlobRef \| null`), `extractedTextBlobRef` (`BlobRef \| null`), `createdAt`, `trashedAt`. Вынесено из массива `ProjectInfo.sources` в отдельный тип, чтобы добавление/удаление источников с двух устройств не конфликтовало. |
| `Flashcard` | Android `Projects.kt` (`Flashcard`) | `notebookId`, `front`, `back`, `topic`, `imageBlobRef` (`BlobRef \| null`), `srs`: `{ due, interval, ease, reps, lapses }` (обновляется как атомарная группа полей, см. §4.2), `createdAt`. |
| `ConceptMap` | Android `MapTools.kt` / графы понятий блокнота | `notebookId`, `title`, `nodes` (`Array<{id, label, note, x?, y?, group?}>`), `edges` (`Array<{id, from, to, label?}>`), `layoutSeed`, `updatedAt`. (Хранится как целостный документ карты или с per-node/per-edge мапами `Record<nodeId, Node>` для безболезненного мержа узлов). |
| `LibraryFile` | Android `Library.kt` (`LibraryEntry`, `LibraryMeta`) | `name`, `mime`, `realMime`, `size`, `kind` (`LibKind`), `origin` (`Sent \| Made \| Source`), `firstSeenAt`, `blobRef` (`BlobRef \| null`), `originalBlobRef` (`BlobRef \| null`), `url`, `summary`, `uses` (`Array<{chatId, messageId, at}>`), `notebookIds` (`string[]`), `trashedAt`. |
| `MemoryNote` | Android `Memory.kt` (`MemoryNote`), CLI `memory.ts` (`MemoryManager`) | `scope` (`"global" \| "project:<id>" \| "notebook:<id>"`), `text`, `createdAt`, `updatedAt`, `expiresAt` (`0` = бессрочно), `kind` (`"note" \| "summary"` — при `"summary"` дополнительно хранит `stale`, `manual`, `prev`). |
| `Skill` | Android `Skills.kt` (`SkillStore`), CLI `~/.devx/skills/` | `name` (уникальный slug/имя), `description`, `enabled`, `builtinOverride` (`boolean`), `files` (`Array<{relativePath, blobRef, size}>` — обязательно включает `SKILL.md` и ресурсы навыка). |
| `Persona` | Android `Persona.kt` | `id` (обычно `"default"` или id профиля), `name`, `styleId`, `traits` (`Record<traitKey, 0 \| 1 \| 2>`), `customInstructions`. |
| `Provider` | Android `Domain.kt` (`Provider`, `CustomModel`), CLI `custom-providers.ts` | `name`, `kind` (`OpenAI \| Anthropic`), `baseUrl`, `listedModels`, `anthropicModels`, `modelsUpdatedAt`, `reasoningInfo`, `customModels` (`CustomModel[]`), `enabled`. **API-ключ НЕ хранится в `Provider.payload`!** Ключ привязан через `secretKeyId` к отдельному шифрованному уровню секретов (см. §6.5). |
| `Settings` | Android `PrefFiles.backedUp`, CLI `~/.devxrc.json` | Разделяется на логические подсекции (`syncable` / `deviceLocal` по [data-model.md](./data-model.md)): `defaultModel` (`ModelRef`), `efforts` (`Record<modelKey, effort>`), `language`, `ui` (`theme`, `diffColors`), `memoryEnabled`, `maxContextTokens`, `maxIterations`, `mcpServers` (только не-секретные описания; токены — в `SecretEnvelope`). Локальные системные пути и `AUTO_BACKUP` / `EARCON` / `DND` / `APP_LOCK` исключаются. |

**Отдельно: `Blob`** — не конверт с HLC, а неизменяемый контент-адресуемый бинарный объект (вложение чата, PDF-источник, сгенерированный файл, картинка карточки, файлы внутри `Skill`, превью). Подробно описан в §5.

---

## 3. Структура хранения, дельта-индексы, атомарность и гонки

### 3.1. Раскладка файлов в хранилище (`devx-sync/v1/`)

Протокол использует **единую раскладку директорий** для WebDAV, локальной папки и будущего Google Drive:

```text
devx-sync/
└── v1/
    ├── vault.json                       # Несекретный заголовок хранилища: formatVersion, vaultId, epoch, kdfParams, recoveryWrap?
    ├── devices/
    │   ├── <deviceId>.enc               # Профиль устройства (имя, P-256 pubKey, epoch, status: active|revoked, createdAt)
    │   └── keys/
    │       └── <deviceId>.keywrap.enc   # Экземпляр SRK новой эпохи, обёрнутый P-256 ECDH для конкретного активного устройства
    ├── indices/
    │   └── <deviceId>/
    │       ├── head.enc                 # Текущий курсор устройства: { lastSeq, snapshotSeq, activeSegSeq, updatedAt, hlc }
    │       ├── seg-000001.enc           # Иммутабельный сегмент дельта-журнала (до 256 записей или 256 КБ)
    │       ├── seg-000002.enc
    │       └── snapshot-000001.enc      # Свёрнутый базовый индекс состояния (после компакции старых seg-*)
    ├── records/
    │   └── <type>/
    │       └── <shard2>/                # Первые 2 hex-символа sha256(id) -> до 256 подпапок
    │           └── <recordOpaqueId>.enc # 1 зашифрованный файл на запись: AEAD(K_file, canonicalEnvelope)
    ├── secrets/
    │   └── <secretId>.sec.enc           # Выделенный слой API-ключей/токенов с доп. обёрткой (см. §6.5)
    ├── blobs/
    │   └── <shard2>/                    # Первые 2 hex-символа opaqueBlobId
    │       ├── <opaqueBlobId>.meta.enc  # Рецепт чанкованного блоба (если > 4 МиБ)
    │       └── <opaqueBlobId>.<idx>.enc # Зашифрованный байтовый чанк (idx = 0 для моноблоба)
    └── staging/                         # Временные файлы загрузки (<deviceId>-<uuid>.tmp), игнорируются при чтении
```

**Почему имена записей и блобов непрозрачные?**
- `<recordOpaqueId> = hex(HMAC-SHA256(K_blob_id, utf8(type + ":" + id))).slice(0, 32)` (128 бит — достаточно для отсутствия коллизий в личной БД и скрывает от провайдера WebDAV даже типы и ID чатов; при желании отладки допустимо хранить `records/<shard2>/<recordOpaqueId>.enc`, однако для структуры по типам допустим и вариант `records/<type>/<shard2>/<id>.enc` — **рекомендуется непрозрачный `<shard2>/<recordOpaqueId>.enc`**, а `type` и `id` лежат внутри зашифрованного `seg-*.enc` и внутри самого `.enc`!).
  *Компромисс для спецификации:* в пути `records/<type>/<shard2>/<recordOpaqueId>.enc` сохраняется удобная группировка на сервере (легко инспектировать объёмы по типам), а сам `<id>` скрыт за `HMAC-SHA256`. Если требуется максимальная приватность метаданных, `<type>` также заменяется общим каталогом `records/<shard2>/`. В v1 выбираем **`records/<type>/<shard2>/<recordOpaqueId>.enc`** (баланс между диагностируемостью квот и скрытием ID/названий; шардирование `<shard2>` критично, чтобы WebDAV не держал 50 000 файлов в одной папке).

### 3.2. Почему per-device дельта-индекс вместо единого `manifest.json`

Если оба устройства будут перезаписывать один общий `manifest.json` при каждом сообщении:
1. На WebDAV и особенно в Syncthing/Dropbox возникают постоянные гонки перезаписи и `conflicted copy`.
2. При 10 000+ записях полный манифест раздувается до мегабайт на каждый чих.

Вместо этого используется **Per-device Delta Index**:
* Каждое устройство `D` пишет **только** в `indices/<D>/`.
* Запись в индексе (`seg-<seq>.enc`) — это компактный список изменений, сделанных устройством `D`:
  ```json
  {
    "deviceId": "...",
    "seq": 42,
    "hlcRange": ["...", "..."],
    "entries": [
      {
        "type": "Message",
        "id": "...",
        "opaqueId": "...",
        "hlc": "...",
        "deleted": false,
        "fileRev": "randHex16"
      }
    ]
  }
  ```
* **Быстрый sync-цикл (`pull`):**
  1. Устройство читает `vault.json` (проверка `epoch` и состояния).
  2. Делает `GET indices/<peerId>/head.enc` для всех известных активных устройств (и периодически `LIST indices/` для обнаружения нового спаренного устройства).
  3. Если `peerHead.lastSeq === localCursor[peerId]` и `peerHead.snapshotSeq` не изменился — **изменений нет, 0 лишних `PROPFIND` и 0 скачиваний записей!**
  4. Если `peerHead.lastSeq > localCursor[peerId]`: скачивает только недостающие `seg-<k>.enc` (или `snapshot-*.enc`, если сильно отстал), собирает уникальные `(type, id)` и качает только нужные `records/.../*.enc` параллельно.
* **Компакция индекса:** когда у устройства `D` накапливается более `N` сегментов (например, `20` сегментов или `> 2000` записей в дельтах), устройство `D` атомарно записывает новый `snapshot-<seq>.enc` и обновляет `head.enc` (`snapshotSeq = seq`), после чего старые `seg-*` удаляются с grace period (например, через 7 дней или после подтверждения всеми активными устройствами).

### 3.3. Атомарность записи

#### A. На локальной папке (Syncthing, Nextcloud/Dropbox desktop client, USB)
Опирается на паттерны `devx/src/core/atomic-file.ts` и `Trash.kt`:
1. Пишем зашифрованные байты во временный файл `staging/<deviceId>-<uuid>.tmp` (или `.devx-tmp-<deviceId>-<uuid>` рядом с целевым файлом; предпочтительнее `staging/` внутри `v1/`, а клиенты синка настраиваются игнорировать `*.tmp` / `.stignore`).
   > **Примечание для Syncthing / Dropbox:** чтобы Syncthing не синхронизировал недописанный `staging/*.tmp` (и не тратил трафик впустую), устройство может писать сначала во временный файл вне синхронизируемого корня (если это один том — например, на USB/локальном диске) либо использовать префикс `.devxtmp-` + поставляемый `.stignore` шаблон `(?d)*.tmp` и `.devxtmp-*`. Внутри `devx` чтение **всегда** игнорирует `*.tmp`, `.*` и `staging/`.
2. Выполняем `fsync(fd)` файла, затем `rename(tmp, target)` (с ретраями из `atomic-file.ts`: `RETRY_CODES = {'EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EAGAIN'}`, 6 попыток с экспоненциальной задержкой от 40 мс — критично для Windows с антивирусами и десктопными клиентами облаков).
3. Выполняем `fsync(parentDir)` (где поддерживается ОС).

#### B. На WebDAV
1. **Иммутабельные объекты** (`blobs/.../*.enc`, `seg-<seq>.enc`, `snapshot-*.enc`):
   * Если сервер поддерживает `PUT` + `If-None-Match: *` — можно писать напрямую (или через `staging/<uuid>.tmp` + `MOVE` с `Overwrite: F`, если `PUT` не атомарен на прокси).
   * Уточнение: для больших чанков блобов (до 4 МиБ) загрузка в `staging/<deviceId>-<uuid>.tmp` с последующим `MOVE` в `blobs/...` гарантирует, что второе устройство никогда не увидит оборванный при разрыве связи файл. Если WebDAV-сервер возвращает `403/405/501` на `MOVE` (встречается у урезанных серверов) — клиент помечает способность сервера `supportsMove = false` в профиле подключения и использует прямой `PUT` с проверкой целостности AEAD-тегом при чтении (недозагруженный файл всегда не пройдёт AES-GCM auth tag).
2. **Мутабельные объекты** (`records/.../*.enc`, `indices/<D>/head.enc`, `vault.json`):
   * Загрузка в `staging/<deviceId>-<uuid>.tmp` методом `PUT`.
   * Перемещение методом `MOVE` с заголовком `Destination: <targetUrl>` и `Overwrite: T` (для `head.enc`) или проверкой условной записи (`If-Match: <lastKnownETag>`, если `supportsIfMatch = true`).
   * **Очистка мусора:** файлы в `staging/` старше `1 часа` удаляются при очередном sync-цикле.

### 3.4. Обработка гонок двух устройств

Разделяем два класса гонок:

1. **Гонка на индексах:** исключена конструктивно — телефон пишет только в `indices/<phoneId>/`, ПК только в `indices/<pcId>/`.
2. **Одновременное изменение одной и той же записи `(type, id)` двумя устройствами (`A` и `B`):**
   * **Сценарий 1 (WebDAV с поддержкой `ETag` / `If-Match`):**
     - `A` и `B` оба скачали версию с `ETag = E1`, отредактировали разные поля (или одно поле) офлайн.
     - `A` пушит первым: `PUT` / `MOVE` с `If-Match: E1` -> успех (`ETag = E2`).
     - `B` пушит вторым с `If-Match: E1` -> сервер отвечает `412 Precondition Failed`.
     - `B` делает `GET` текущей удалённой записи (`E2`), расшифровывает, выполняет **детерминированный HLC-merge** (`merged = merge(local_B, remote_A)`), обновляет свой локальный кэш, шифрует `merged` и повторяет запись с `If-Match: E2` -> успех (`ETag = E3`), затем публикует дельту в `indices/<B>/`.
   * **Сценарий 2 (WebDAV без `If-Match` или локальная папка Syncthing / Dropbox):**
     - **Никогда не делается «слепой push без предварительного pull»:** перед тем как залить изменившуюся локально запись `id`, устройство обязано выполнить быстрый `pull` новых дельт от пира (`indices/<peer>/head.enc`). Если пир тоже изменил `id`, слияние происходит **до** записи файла.
     - **Если гонка всё же произошла в узком окне (TOCTOU) или Syncthing/Nextcloud создал файл-конфликт (`*.sync-conflict-*`, `*conflicted copy*`):**
       1. Если файл перезаписался на бэкенде последним `PUT` без merge: как только `A` читает индекс `B` (где `B.hlc` либо отличается, либо `fileRev` не равен `A.fileRev` при несовпадающем `hlc`), `A` скачивает удалённый файл, видит, что часть его локальных полей по per-field HLC новее (или удалённые поля новее), выполняет `merge(local_A, remote_B)` и пушит объединённый файл с новым `fileRev`! Таким образом, **ни одно изменение не теряется навсегда**, пока оба устройства хранят свою локальную копию в локальной БД до следующего sync-раунда.
       2. При работе с локальной папкой сканер каталогов **специально ищет конфликтные файлы** (`*.sync-conflict-*`, `*conflicted copy*` и т.п.) рядом с `records/` и `blobs/`: расшифровывает их, мержит содержимое в каноническое состояние по HLC, записывает результат в основной файл `<recordOpaqueId>.enc` и удаляет файл-конфликт (если расшифровка не удалась — игнорирует или логирует).

---

## 4. Гибридные логические часы (HLC) и разрешение конфликтов

### 4.1. Формат и алгоритм HLC

Чтобы не зависеть от рассинхронизации часов телефона и ПК, используется **Hybrid Logical Clock (HLC)**:

- Компоненты:
  - `pt` — физическое время в миллисекундах (48 бит без знака, `0..281474976710655`, хватает до 10889 года).
  - `lc` — логический счётчик (16 бит, `0..65535`).
  - `deviceId` — 32 hex-символа (`16` байт) как детерминированный tie-breaker при полном равенстве `(pt, lc)`.
- **Каноническое строковое представление (лексикографически сортируемое):**
  ```text
  <pt_12hex>-<lc_4hex>-<deviceId_32hex>
  Пример: 0193d4a8c120-0003-a1b2c3d4e5f60718293a4b5c6d7e8f90
  ```
  Благодаря фиксированной ширине hex-полей (`12` символов для `pt`, `4` символа для `lc`, lowercase hex) сравнение HLC сводится к простому лексикографическому сравнению строк!

- **Правила обновления (по Кулкарни и др.):**
  - Инициализация локального состояния: `(pt_local, lc_local) = (0, 0)`.
  - **Локальное событие (`hlcTick(wallNowMs)`):**
    ```ts
    const prevPt = state.pt;
    state.pt = Math.max(prevPt, wallNowMs);
    state.lc = (state.pt === prevPt) ? state.lc + 1 : 0;
    // Защита от переполнения lc (если > 0xFFFF за 1 мс -> state.pt++, state.lc = 0)
    ```
  - **Приём удалённого HLC (`hlcRecv(remote, wallNowMs)`):**
    - **Drift guard:** если `remote.pt - wallNowMs > MAX_DRIFT_MS` (`600_000` мс = 10 минут; критично при сбитых часах одного из устройств), событие помечается предупреждением, а `pt` не задирается в далёкое будущее (либо ограничивается `wallNowMs + MAX_DRIFT_MS`, чтобы часы второго устройства не «улетели» в 2099 год).
    - Иначе:
      ```ts
      const nextPt = Math.max(state.pt, remote.pt, wallNowMs);
      if (nextPt === state.pt && nextPt === remote.pt) {
        state.lc = Math.max(state.lc, remote.lc) + 1;
      } else if (nextPt === state.pt) {
        state.lc = state.lc + 1;
      } else if (nextPt === remote.pt) {
        state.lc = remote.lc + 1;
      } else {
        state.lc = 0;
      }
      state.pt = nextPt;
      ```

### 4.2. По-полевое LWW (Per-Field HLC) для редактируемых сущностей

Для сущностей `Chat`, `Project`, `Notebook`, `Source`, `Flashcard`, `ConceptMap`, `LibraryFile`, `MemoryNote`, `Skill`, `Persona`, `Provider`, `Settings` используется **per-field LWW**:

Внутри `payload` хранится системный словарь `_fh: Record<string, string>` (ключ — имя поля или логической группы полей, значение — строка HLC):

```json
{
  "title": "Архитектура sync",
  "pinned": true,
  "archived": false,
  "_fh": {
    "title": "0193d4a8c120-0000-pc...",
    "pinned": "0193d4a91000-0000-phone...",
    "archived": "0193d4a00000-0000-pc..."
  }
}
```

**Правила слияния `mergeEntity(local, remote)`:**
1. Если одна из версий имеет `deleted === true` (hard delete tombstone), см. §4.4.
2. Для каждого ключа поля `k` (кроме `_fh` и специальных merge-коллекций):
   * Берём `hlcL = local.payload._fh[k] ?? local.hlc`, `hlcR = remote.payload._fh[k] ?? remote.hlc`.
   * Побеждает значение с большим `HLC` (`hlcR > hlcL` -> берём значение и `_fh[k]` из `remote`, иначе из `local`).
3. **Специальные атомарные группы полей и коллекции:**
   * **`Chat.selectedChildren` (`Map<parentId, childMsgId>`):** мержится **по ключам** `parentId`: `_fh["selectedChildren." + parentId]`. Если на ПК выбрана ветка А от узла `m1`, а на телефоне ветка Б от узла `m5`, сохранятся оба выбора.
   * **`Notebook.disabledSourceIds` / списки тегов / `Skill.files`:** вместо перезаписи всего массива используется **LWW-Element-Set** (каждый элемент/ID имеет HLC добавления/удаления, либо карта `Record<id, { present: boolean, hlc: string }>`).
   * **`Flashcard.srs` (`due, interval, ease, reps, lapses`):** вся структура `srs` привязана к **одному** ключу `_fh["srs"]`, чтобы избежать гибрида `interval` от одного повторения и `reps` от другого. (Дополнительная эвристика при равных по времени/офлайн-конфликтах повторения: при желании можно предпочесть большее `reps`, но строгий `_fh["srs"]` LWW гарантирует конвергенцию CRDT без аномалий).
   * **`ConceptMap`:** узлы (`nodes`) и рёбра (`edges`) хранятся по `nodeId`/`edgeId` с индивидуальным HLC (либо удалением через локальный маркер `deleted: true` внутри карты на 30 дней) — добавление узлов на двух устройствах сливается без потерь.
4. Итоговый конверт получает `hlc = max(local.hlc, remote.hlc)` (или `hlcTick` при новом локальном коммите результата слияния).

### 4.3. Append-only объединение для `Message` (учёт дерева веток)

В Android (`Domain.kt`) сообщения чата образуют **дерево**: у каждого `Msg` есть `id` и `parentId` (`null` для корня `"root"`), а `Chat.selected` хранит выбранного ребёнка на каждом уровне ветвления. В CLI `devx` линейный список сообщений однозначно преобразуется в цепочку `parentId = prevMsg.id` (а `/rewind` создаёт альтернативную ветку от того же `parentId`).

1. **Добавление сообщений:** каждое `Message` имеет глобально уникальный `id` (UUIDv7) и неизменяемый `parentId`. Поэтому сообщения разных устройств **никогда не конфликтуют** по `id`: если ПК и телефон продолжили один чат офлайн от одного `msg_5`, на обоих устройствах появятся две валидные ветки (`msg_6_pc` и `msg_6_phone`, обе с `parentId = msg_5`).
2. **Редактирование / перегенерация:** в модели DevX редактирование пользовательского сообщения или «Повторить ответ» создаёт **нового соседа (sibling)** с тем же `parentId`, оставляя старую ветку целой.
3. **Обновление потокового/незавершённого ответа:**
   * Пока модель на одном из устройств генерирует ответ (`inflight: true` / `finalized: false`), черновик **не пушится** на каждый токен — пушится только при завершении хода (`turn_end`, `stopped`, `error`) или периодическим чекпоинтом (например, раз в 5–10 с при очень длинной генерации).
   * Поля сообщения (`text`, `reasoning`, `steps`, `sources`, `error`, `stopped`, `finalized`, `tokensIn/Out`) защищены per-field HLC внутри `Message.payload._fh`, причём состояние `finalized: true` (или наличие непустого финального ответа при `inflight: false` vs `ErrorKind.Interrupted`) имеет приоритет над незавершённым черновиком.
4. **Выбор активной ветки:** `Chat.activePath()` на обоих устройствах детерминированно строит путь, опираясь на смерженную карту `Chat.selected` (per-key HLC по `parentId`).

### 4.4. Удаления, 30-дневная корзина (`Trash.kt`) и GC tombstone

В Android реализована 30-дневная корзина (`Trash.KEEP_DAYS = 30`), где удалённые чаты и проекты/блокноты (вместе со своими сообщениями/памятью) хранятся 30 дней с возможностью восстановления.

Чтобы удаление в корзину синхронизировалось корректно между телефоном и ПК:

1. **Уровень 1 — Soft Delete (Корзина, 30 дней):**
   * Когда пользователь удаляет `Chat`, `Project`, `Notebook`, `LibraryFile` или `Source` в корзину:
     - Конверт **остаётся** `deleted: false`.
     - В `payload` проставляется `trashedAt: <epochMs>` и обновляется `_fh["trashedAt"] = hlcTick()`.
     - Для `Project`/`Notebook` дочерние чаты могут наследоваться в корзину (через связь `projectId`) или получать собственный `trashedAt` с тем же временем, как в `Trash.putProject`.
   * **Восстановление из корзины:** на любом устройстве ставится `trashedAt: null` и новый `_fh["trashedAt"]`. По per-field HLC побеждает более свежее действие («удалено в корзину» vs «восстановлено» vs «отредактировано»).
   * **Конфликт «удалено в корзину на телефоне vs добавлено новое сообщение в чат на ПК»:**
     - Если новое сообщение в чат добавлено **позже** `trashedAt` (`maxMessageHlc > _fh["trashedAt"]`), клиент может либо автоматически восстановить чат из корзины (`trashedAt = null`), либо пометить конфликт; **рекомендуемое правило:** если добавлено сообщение с `hlc > _fh["trashedAt"]`, чат автоматически восстанавливается из корзины на обоих устройствах (пользователь не потеряет новый диалог).

2. **Уровень 2 — Hard Delete (Tombstone):**
   * Происходит в двух случаях:
     - Нажато «Удалить навсегда» в корзине (или удаление сущности без корзины, например `MemoryNote`, `Flashcard`, `Provider`).
     - Истекло `KEEP_DAYS = 30` дней: `now - trashedAt >= 30 * 86_400_000`.
   * Создаётся **tombstone-конверт**:
     ```json
     {
       "id": "...",
       "type": "Chat",
       "hlc": "0193f1000000-0000-...",
       "deviceId": "...",
       "deleted": true,
       "deletedAt": 1736008151000,
       "schemaVersion": 1,
       "payload": null
     }
     ```
   * При удалении `Chat` или `Notebook`/`Project` навсегда удаляющее устройство также выставляет tombstone на дочерних `Message` / `Source` / `Flashcard` / `ConceptMap` (пакетно в одном сегменте дельта-индекса).
   * **Конфликт Hard Delete vs Edit:**
     - Если `tombstone.hlc > local.hlc` -> локальная запись удаляется и заменяется tombstone.
     - Если `local.hlc > tombstone.hlc` (например, устройство было офлайн и отредактировало запись после удаления на другом устройстве, но **до** получения tombstone): для защищённых пользовательских данных (`Chat`, `Message`, `Project`, `Notebook`, `MemoryNote`) edit побеждает (`deleted: false`), если изменение строго новее по HLC; для `Provider` / `Skill` / `Settings` также соблюдается строгий порядок по HLC (`max(hlc)` побеждает), что сохраняет коммутативность и ассоциативность слияния (CRDT).

3. **Garbage Collection (GC) старых tombstone:**
   * Нельзя удалять tombstone сразу, иначе давно не синхронизировавшееся устройство при подключении загрузит запись обратно как новую («воскрешение зомби»).
   * **Условие безопасного GC tombstone:**
     - Прошло минимум `TOMBSTONE_MIN_TTL = 90 дней` с `deletedAt`; **И**
     - Либо **все** активные (не `revoked`) устройства из `devices/` зафиксировали в своём `head.enc` `hlc >= tombstone.hlc` (то есть уже гарантированно применили этот tombstone),
     - Либо прошёл жёсткий предел `TOMBSTONE_HARD_MAX_TTL = 180 дней` (если устройство было полностью офлайн >180 дней, при возвращении оно обязано выполнить `full resync` от актуальных снимков и текущего состояния бэкенда, а не инкрементально пушить устаревшие удалённые записи).
   * При срабатывании GC файл `records/<type>/<shard2>/<recordOpaqueId>.enc` удаляется с бэкенда, а при следующей компакции дельта-индекса запись убирается и из `snapshot-*.enc`.

---

## 5. Бинарные вложения (Blob) и сборка мусора

### 5.1. Контент-адресация и защита от утечки хешей

В `devx/src/remote/media.ts` сейчас используется локальный идентификатор `sha1(absPath:size).slice(0,12)`, привязанный к пути на ПК. Для межустройственной синхронизации он не подходит — нужен детерминированный контентный хеш:

1. Вычисляется криптографический хеш открытых байтов:
   $$\text{plainSha256} = \text{SHA-256}(\text{plaintextBytes})$$
2. **Защита от корреляции на сервере (Opaque Blob ID):** чтобы администратор WebDAV или облачный провайдер не мог проверить наличие известного файла (например, стандартного PDF или APK) путём вычисления SHA-256 и поиска имени файла, имя файла на бэкенде вычисляется через HMAC под секретным ключом эпохи `K_blob_id`:
   $$\text{opaqueBlobId} = \text{hex}(\text{HMAC-SHA256}(K_{\text{blob\_id}}, \text{plainSha256}))$$
   * Два устройства одного пользователя, независимо загрузившие один и тот же файл, получат **одинаковый `opaqueBlobId`** -> **полная дедупликация**!
   * Внешний наблюдатель, не знающий `K_blob_id`, не сможет сопоставить `opaqueBlobId` ни с каким открытым файлом.

### 5.2. Метаданные `BlobRef` в записях

В конвертах `Message`, `Source`, `LibraryFile`, `Flashcard`, `Skill` вложения описываются структурой `BlobRef`:

```json
{
  "plainSha256": "e3b0c44298fc1c149afbf4c8996fb924...",
  "opaqueBlobId": "9f86d081884c7d659a2feaa0c55ad015...",
  "epoch": 1,
  "size": 12485760,
  "mime": "application/pdf",
  "name": "spec.pdf",
  "chunkSize": 4194304,
  "chunkCount": 3,
  "thumb": {
    "plainSha256": "...",
    "opaqueBlobId": "...",
    "size": 18432,
    "mime": "image/webp"
  }
}
```

### 5.3. Чанкирование и докачка

* **Размер чанка:** `BLOB_CHUNK_SIZE = 4 MiB` (`4 * 1024 * 1024` байт), максимальный размер файла — `MAX_MEDIA_BYTES = 5 GiB` (согласовано с `media.ts`).
* Если `size <= 4 MiB`:
  - Создаётся один объект `blobs/<shard2>/<opaqueBlobId>.0.enc` (без отдельного `.meta.enc`).
* Если `size > 4 MiB`:
  - Файл режется на чанки $0 \dots N-1$ по `4 MiB`.
  - Для каждого чанка вычисляется его `chunkPlainSha256` и `chunkOpaqueId = HMAC-SHA256(K_blob_id, chunkPlainSha256)` — это даёт **дедупликацию на уровне 4 MiБ-чанков** и позволяет грузить/качать чанки параллельно и с докачкой (при обрыве связи уже залитые чанки проверяются через `HEAD` / наличие в индексе и не загружаются повторно).
  - Рецепт блоба `blobs/<shard2>/<opaqueBlobId>.meta.enc` хранит упорядоченный список `{ index, chunkPlainSha256, chunkOpaqueId, size }`.
  - Каждый чанк шифруется отдельным ключом через `HKDF(K_blob, salt=nonce16, info="devx-sync-v1-blob" || opaqueId || index)` (см. §6.2) и проверяется после расшифровки на совпадение с `chunkPlainSha256` и итоговым `plainSha256`.

### 5.4. Ленивая загрузка (`lazy fetch`)

1. В основном цикле синка скачиваются **только** записи (`records/`) и при наличии Wi-Fi/безлимита — миниатюры (`thumb`, ≤ 64 КБ) и лёгкие текстовые/кодовые файлы (порог настраивается, по умолчанию: автозагрузка превью до `256 КБ`, полные файлы до `2 МБ` на мобильной сети / до `25 МБ` на Wi-Fi; на ПК — опционально полная или до `100 МБ`).
2. Крупные файлы (`PDF`, видео, архивы, большие исходники) отображаются в UI как метаданные с размером и кнопкой загрузки.
3. При открытии пользователем или обращении агента файл скачивается по чанкам в локальный `.part`-кэш (аналогично описанию в `remote-protocol.md`), проверяется по `SHA-256` и атомарно переносится в локальное хранилище (`attachments/` или `artifacts/`).
4. На телефонах с ограниченной памятью разрешена локальная очистка LRU-кэша уже синхронизированных на бэкенд блобов (локально остаётся `BlobRef` + превью, байты при необходимости снова подтягиваются с бэкенда).

### 5.5. Сборка мусора неиспользуемых блобов (Refcount + Grace Period)

Удаление блоба на бэкенде — опасная операция из-за асинхронной дедупликации (устройство B может сослаться на уже существующий `opaqueBlobId`, ещё не успев запушить свою запись).

Поэтому используется консервативный протокол GC блобов:
1. **Локальный подсчёт ссылок:** устройство строит множество `referencedBlobs` по всем своим локальным живым записям + записям в корзине (`trashedAt` < 30 дней) + последним известным состояниям из индексов **всех** активных устройств (`indices/<peer>/`).
2. **Кандидат на удаление:** блоб в `blobs/` попадает в кандидаты, только если:
   - Он отсутствует в `referencedBlobs`; **И**
   - Возраст файла блоба (или время последнего снятия последней локальной ссылки) ≥ **`BLOB_GC_GRACE_DAYS = 14 дней`** (плюс 30 дней корзины для удалённых в корзину записей — итого 44 дня с момента нажатия «Удалить»).
3. **Защита от гонки «GC vs новая ссылка»:** перед физическим `DELETE` чанка с WebDAV устройство повторно читает `head.enc` всех пиров; если никто не обновился — удаляет неиспользуемые `.meta.enc` и `.enc` чанки (учитывая refcount чанков, если чанк используется другим рецептом).

---

## 6. Криптография и управление ключами

### 6.1. Переиспользование примитивов из `src/remote/crypto.ts` и `Crypto.kt`

Обе кодовые базы (`Node.js crypto` в `devx/src/remote/crypto.ts` и `JCA / AndroidKeyStore` в `devx-android/.../remote/Crypto.kt` + `Backup.kt`) уже реализуют идентичный, проверенный набор криптографических примитивов:

| Примитив | В `devx/src/remote/crypto.ts` | В `devx-android` (`Crypto.kt`, `Backup.kt`) | Использование в Sync |
| --- | --- | --- | --- |
| **ECDH / ECDSA P-256** (`prime256v1` / `secp256r1`) | `newIdentity()`, `newEphemeral()`, `sign()`, `verify()` | `KeystoreSigner`, `RemoteCrypto.newEphemeral()`, `SHA256withECDSA` | Идентификация устройств, спаривание (QR + SAS), обёртка `SRK` при ротации (`keywrap`). |
| **HKDF-SHA256** (RFC 5869) | `crypto.hkdfSync('sha256', ...)` (`deriveKeys`) | `RemoteCrypto.hkdf(...)` | Иерархия ключей из `SRK`, вывод уникального per-file ключа шифрования. |
| **AES-256-GCM** (tag 128 bit) | `Sealer`, `Opener` (`aes-256-gcm`) | `AES/GCM/NoPadding` (`GCMParameterSpec(128, iv)`) | Шифрование всех файлов покоя (at-rest) и каналов живой синхронизации. |
| **SHA-256 / HMAC-SHA256** | `sha256()`, `fingerprint()`, `hostIdOf()` | `RemoteCrypto.sha256()`, `Mac("HmacSHA256")` | Контент-адресация блобов, непрозрачные имена файлов, `vaultTopic`. |
| **PBKDF2-HMAC-SHA256** (`600 000` раундов) | `crypto.pbkdf2Sync` | `Backup.kt`: `PBKDF2WithHmacSHA256`, `ROUNDS = 600_000` | Опциональная парольная защита Recovery Key, секретов (`Secrets Passphrase`) и headless-хранилища. |

### 6.2. AEAD для файлов покоя (at-rest): выбор и формат

**Выбор:** **AES-256-GCM с HKDF-выводом уникального ключа на каждый файл/ревизию** (вместо XChaCha20-Poly1305).

**Обоснование:**
1. **100% нативная совместимость без сторонних криптобиблиотек:** `AES-256-GCM` и `HKDF-SHA256` встроены в Node.js (`crypto`) и Android JCA (`javax.crypto`), с аппаратным ускорением (AES-NI на x86_64, ARMv8 Crypto на телефонах). `XChaCha20-Poly1305` отсутствует в стандартном Android JCA и Node `crypto` (в Node есть только 96-битный `ChaCha20-Poly1305`, без XChaCha).
2. **Устранение проблемы 96-битного nonce в AES-GCM:** при прямом шифровании тысяч файлов случайным 96-битным IV на одном ключе существует риск коллизии IV (birthday bound ~ $2^{32}$). Мы полностью исключаем эту проблему тем, что **каждый зашифрованный файл генерирует случайную 128-битную `fileSalt` (16 байт)** и выводит одноразовый 256-битный ключ шифрования:
   $$K_{\text{file}} = \text{HKDF-SHA256}(\text{ikm} = K_{\text{domain}}, \text{salt} = \text{fileSalt}_{16}, \text{info} = \text{"devx-sync-v1"} \| \text{domainTag} \| \text{epoch}_{u32be})$$
   Поскольку `K_file` уникален для каждого шифротекста, 96-битный IV может быть фиксирован (`0x00 * 12`) или счётчиком `0` (или `fileSalt[0..12]` / отдельный `iv_12`), но явная передача `fileSalt(16)` + `iv(12)` проще при аудите и сохраняет стандартный парсер.

**Бинарный формат каждого `.enc`-файла:**

```text
+--------+--------+---------+----------+--------+--------------------+----------+
| magic  | ver    | epoch   | fileSalt | iv     | ciphertext (gzip?) | gcmTag   |
| 4 B    | 1 B    | 4 B BE  | 16 B     | 12 B   | N B                | 16 B     |
+--------+--------+---------+----------+--------+--------------------+----------+
"DXS1"     0x01     uint32
```

* **Сжатие + Padding (защита от утечки размера):**
  - Перед шифрованием JSON (записи и индексы) сжимается `gzip` (или `deflate` / флаг `flags: 1 B` в заголовке, либо внутри plaintext байта заголовка: `[flags(1B) | payloadBytes | zeroPadding]`).
  - Мелкие записи (`records/`, `secrets/`) выравниваются (PKCS#7-подобный padding внутри plaintext: `padLen` до ближайших `256` байт для обычных записей и `512` байт для `secrets/`), чтобы длина зашифрованного файла не выдавала точную длину API-ключа или коротких сообщений «да»/«нет».
* **AAD (Additional Authenticated Data):**
  ```text
  AAD = "DXS1" || ver(1) || epoch(4) || domainTag(utf8) || targetPathOrOpaqueId(utf8) || fileSalt(16)
  ```
  Привязка `targetPathOrOpaqueId` и `epoch` к AAD гарантирует, что атакующий на WebDAV **не сможет переставить** зашифрованный файл из одного пути в другой или подменить эпоху без провала проверки тега `gcmTag`.

### 6.3. Иерархия ключей (Key Hierarchy)

При создании нового хранилища генерируется **Sync Root Key (`SRK`)** — `32` криптостойких случайных байта (`CSPRNG`).

Из `SRK` и текущей эпохи `epoch` (`uint32 >= 1`) через `HKDF-SHA256` выводятся независимые доменные ключи (`salt = "devx-sync-epoch-" + epoch` в ASCII):

| Ключ | `info` | Назначение |
| --- | --- | --- |
| `K_vault_auth` | `"devx-sync-v1/vault-auth"` | Вычисление публичного идентификатора `vaultId = hex(SHA256(K_vault_auth)).slice(0, 32)` и топика реле. |
| `K_data` | `"devx-sync-v1/data"` | Шифрование `records/`, `indices/`, `devices/`. |
| `K_blob_id` | `"devx-sync-v1/blob-id"` | HMAC-SHA256 для генерации `opaqueId` записей и блобов. |
| `K_blob` | `"devx-sync-v1/blob"` | Шифрование байтов вложений и чанков в `blobs/`. |
| `K_secrets_wrap` | `"devx-sync-v1/secrets"` | Базовый ключ конверта API-ключей (`secrets/`). |
| `K_notify` | `"devx-sync-v1/notify"` | Шифрование и аутентификация wake-up пакетов через MQTT-реле. |

### 6.4. Спаривание (QR + 6 цифр SAS), передача `SRK`, отзыв и ротация

#### А. Инициализация на первом устройстве
1. Устройство генерирует `SRK` (`32` байта), устанавливает `epoch = 1`, вычисляет `vaultId`, создаёт свою P-256 `Identity` (если её ещё нет) и сохраняет `SRK` в системном хранилище ключей.
2. Записывает `vault.json`, свой профиль `devices/<deviceId>.enc` и **опционально** предлагает пользователю сохранить **Recovery Key / Passphrase** (включающую `vault-recovery.enc` на бэкенде, где `SRK` обёрнут через `PBKDF2-HMAC-SHA256(600_000)` от мастер-пароля). В настройках синхронизации при отсутствии recovery-фразы показывается явное предупреждение: *«без неё потеря всех устройств означает потерю синхронизированных данных»*.

#### Б. Подключение второго устройства (QR + 6 цифр SAS)
Протокол напрямую расширяет схему `devx1:` из `docs/remote-protocol.md` и `host.ts`:
1. Инициатор (уже настроенное устройство — телефон или ПК) запускает временный listener (LAN WebSocket как `listenDirect` и/или временную пару топиков на MQTT-реле `relay.ts`), генерирует одноразовый `token` (16 байт, TTL 5 минут) и формирует QR-код:
   ```text
   devx-sync1:<base64url(JSON)>
   JSON = {
     "v": 1,
     "hp": "<P-256 pubKey инициатора, 65B, base64url>",
     "t": "<token, 16B, base64url>",
     "n": "<имя устройства>",
     "vid": "<vaultId>",
     "a": ["192.168.1.10:47821", ...],
     "r": [0, 1]
   }
   ```
2. Второе устройство сканирует QR, устанавливает `Link` (LAN или `dialRelay`) и выполняет **4-шаговое рукопожатие из `secure.ts` / `Secure.kt`**:
   - Эфемерный `ECDH P-256` + подпись `ECDSA P-256` идентичности (`"devx1-host"` / `"devx1-client"`).
   - Вычисление `c2s`, `s2c` и **6-значного SAS** (`deriveKeys`).
3. **Оба экрана показывают 6 цифр SAS.** Пользователь сравнивает их глазами и нажимает «Подтвердить» на обоих (или подтверждает на инициаторе, а на втором видит совпадение SAS).
4. **Только после подтверждения SAS** инициатор отправляет по шифрованному `AES-256-GCM` каналу сообщение `sync.provision`:
   ```json
   {
     "k": "sync.provision",
     "srk": "<base64 32B>",
     "epoch": 1,
     "vaultId": "...",
     "backend": { "type": "webdav", "url": "...", "user": "...", "password": "..." },
     "secretsEnabled": false
   }
   ```
   *(Передача пароля WebDAV опциональна и может требовать отдельного чекбокса; для локальной папки передаётся только `vaultId` + `SRK`, а путь к папке пользователь выбирает локально на новом устройстве).*
5. Новое устройство сохраняет `SRK` в свой Keystore/Credential Manager, записывает свой `devices/<newDeviceId>.enc` на бэкенд, а инициатор пиннит `pubKey` нового устройства в своём списке доверенных устройств.

#### В. Отзыв устройства (`revoke`) и ротация ключа (`epoch -> epoch + 1`)
Когда устройство утеряно или пользователь нажимает «Отозвать устройство X»:
1. Активное устройство `A` генерирует **новый `SRK_{epoch+1}`** (32 случайных байта) и увеличивает `epoch = epoch + 1`.
2. Обновляется запись отозванного устройства `devices/<X>.enc` -> `status: "revoked"`, `revokedAt`, `revokedBy`.
3. Для каждого оставшегося **активного** устройства `U` (`devices/<U>.enc` с `status === "active"`, включая `A`):
   - `A` генерирует эфемерную пару P-256 `eph` и вычисляет общий секрет `ECDH(eph.priv, U.pubKey)` -> `HKDF-SHA256(..., info="devx-sync-v1-keywrap" || epoch || U.deviceId)` -> `K_wrap`.
   - Шифрует `SRK_{epoch+1}` на `K_wrap` с помощью `AES-256-GCM` (и подписывает своим P-256 ключом `Identity`, чтобы никто не мог подсунуть ложный `SRK`) и кладёт в `devices/keys/<U>.keywrap.enc`.
   - **Отозванное устройство `X` не получает `keywrap.enc` для `epoch + 1`.**
4. `A` обновляет `vault.json` (`epoch = epoch + 1`) и начинает писать все новые записи и дельта-индексы под `epoch + 1`.
5. **Фоновая перешифровка (`re-keying`):**
   - `A` в фоне перешифровывает существующие активные записи и блобы со старой эпохи на `epoch + 1` (обновляя `head.enc` и переименовывая блобы под новый `K_blob_id_{epoch+1}`), удаляя файлы старой эпохи.
   - Во время миграции клиенты умеют читать файлы как текущей `epoch`, так и кэшированных предыдущих эпох (`epoch - 1` до завершения re-keying), но пишут строго в `epoch + 1`.
   - Отозванное устройство при попытке синхронизации видит `status: "revoked"` / отсутствие своего `keywrap.enc` и очищает локальную конфигурацию синка (или останавливает синхронизацию).

### 6.5. Хранение ключей на платформах

| Платформа | Механизм хранения `SRK`, пароля WebDAV и `Secrets` | Хранение P-256 `Identity` |
| --- | --- | --- |
| **Android** | `AndroidKeyStore` AES-256-GCM обёрточный ключ (как в `Storage.kt` — `Secrets`, алиас `devx_sync_wrap`), шифрующий `SRK` в `SharedPreferences(MODE_PRIVATE)`. | `AndroidKeyStore` EC P-256 (`KeystoreSigner` в `Crypto.kt`, неэкспортируемый). |
| **Windows** (Desktop / `devx serve`) | **Windows Credential Manager** (`CredWriteW` / `keyring` через Tauri / нативный модуль, либо DPAPI `CryptProtectData` с привязкой к текущему пользователю). | Credential Manager / DPAPI-защищённый `~/.devx/remote/identity.json.dpapi`. |
| **Linux Desktop** (Tauri / GUI) | **Linux Secret Service API** (`libsecret` / D-Bus `org.freedesktop.secrets`: GNOME Keyring / KWallet). | Secret Service или защищённый ключ в `~/.devx/` (разблокируется через Secret Service). |
| **macOS** (будущее) | **macOS Keychain** (`SecItemAdd` / Secure Enclave при доступности). | macOS Keychain. |
| **Fallback: Headless Linux** (нет D-Bus / `libsecret`, SSH, сервер, Termux) | **Два режима (выбирается пользователем при настройке `devx sync init`):**<br>1. **Защищённый паролем (рекомендуемый):** `~/.devx/sync/keystore.enc` шифруется через `PBKDF2-HMAC-SHA256` (`600 000` раундов) + `AES-256-GCM`; при старте `devx serve` ключ разблокируется в памяти (или передаётся через stdin/TTY / systemd credential / `keyctl` session keyring).<br>2. **Автономный демон (unattended):** `~/.devx/sync/keystore.key` с правами `0600` в папке `0700`, обёрнутый локальным ключом (например, HKDF от `/etc/machine-id` + UID + локальной соли, или TPM 2.0 sealing, если `/dev/tpmrm0` доступен). В UI и CLI явно предупреждается, что при отсутствии TPM/пароля защита файла зависит от прав ОС пользователя. | `~/.devx/remote/identity.json` (права `0600`, или внутри `keystore.enc`). |

### 6.6. API-ключи провайдеров — отдельный уровень шифрования

API-ключи (`OpenAI`, `Anthropic`, `Gemini`, 2GIS и токены MCP) никогда не помещаются в обычные записи `Provider` или `Settings`.

1. **Изолированный контейнер `secrets/<secretOpaqueId>.sec.enc`:**
   - Содержит `{ providerId, keyType: "apiKey" | "mcpToken", value, updatedAt, hlc }`.
   - Имена и тело скрыты отдельным ключом секретов `K_secrets`.
2. **Двухфакторная деривация `K_secrets`:**
   - По умолчанию: `K_secrets = K_secrets_wrap` (из `SRK`).
   - **Опциональная парольная фраза секретов (`Secrets Passphrase`):** если пользователь включает дополнительный пароль для API-ключей (аналогично парольной защите `secrets.enc` в `Backup.kt`):
     $$K_{\text{secrets}} = \text{HKDF-SHA256}(\text{ikm} = K_{\text{secrets\_wrap}} \| \text{PBKDF2}(\text{passphrase}, \text{vaultSecretsSalt}_{16}, 600\_000), \text{info} = \text{"devx-sync-v1/secrets-2fa"})$$
     Соль `vaultSecretsSalt` и маркер `secretsPassphraseProtected: true` хранятся внутри зашифрованного `vault`-метаописания (не открыто). При подключении нового устройства без ввода этой фразы синхронизируются чаты, заметки и список провайдеров, **но API-ключи остаются недоступны**.
3. **Локальный переключатель `syncSecrets` (`boolean`):**
   - **По умолчанию (`opt-in`):** `syncSecrets` выключен до момента спаривания; при первом спаривании телефона и ПК пользователю один раз задаётся вопрос, нужно ли синхронизировать API-ключи (отдельная `Secrets Passphrase` остаётся опциональной). Пользователь также может в любой момент переключить `syncSecrets` на конкретном устройстве.
   - **Приём изменений `Provider` (`baseUrl` / ключ) по каналу синхронизации:** принимаются на ПК **автоматически** без блокирующего диалога подтверждения (доверие установлено при спаривании QR + 6-значный SAS). Ядро при этом публикует локальное событие `g: { e: 'provider.changed', id, by: deviceId, fields }` для показа уведомления и отметки в Desktop UI. *(Важно: живые Remote-RPC вызовы `provider.add` / `provider.key` / `provider.remove` с телефона по-прежнему требуют `confirm-request`, как описано в `core-api.md`.)*

---

## 7. Бэкенды синхронизации

Ядро `devx serve` и Android реализуют минимальный унифицированный интерфейс `SyncBackend`:

```ts
interface SyncBackend {
  stat(path: string): Promise<{ exists: boolean; size?: number; etag?: string; mtimeMs?: number }>;
  get(path: string): Promise<{ data: Buffer; etag?: string } | null>;
  putAtomic(path: string, data: Buffer, opts?: { ifMatch?: string; ifNoneMatch?: boolean }): Promise<{ etag?: string }>;
  list(dirPrefix: string): Promise<Array<{ name: string; isDir: boolean; size?: number; mtimeMs?: number; etag?: string }>>;
  delete(path: string): Promise<void>;
  ensureDir(dirPrefix: string): Promise<void>;
}
```

### 7.1. WebDAV (Nextcloud, Yandex.Disk, Synology, ownCloud)

Опирается на `devx-android/.../data/WebDav.kt`:
* **Транспорт и безопасность:** только `https://` (`allowInsecure = true` исключительно в автотестах для `localhost`). Авторизация `Basic` или `Bearer`/App-Password (пароль хранится в системном Keystore/Credential Manager, в Android — `WEBDAV_PASSWORD_ID`).
* **Инициализация каталогов:** рекурсивный `MKCOL` при первом создании (`405 Method Not Allowed` или `301` если папка уже есть -> считать нормой).
* **Атомарная запись:**
  - `PUT` в `staging/<deviceId>-<uuid>.tmp` с явным `Content-Length` (избегать `Transfer-Encoding: chunked` для совместимости со старыми WebDAV/Nginx-прокси, включая Yandex/Synology).
  - `MOVE` с заголовком `Destination` (полный URL) и `Overwrite: T` (или `If-Match`).
  - Fallback для серверов с отключённым `MOVE`: прямой `PUT` (при чтении целостность защищена AES-GCM тегом и magic `DXS1`).
* **Листинг и масштабирование:**
  - `PROPFIND` с `Depth: 1` (как в `WebDav.list`) применяется **только** при инициализации/обнаружении новых устройств в `indices/` или при GC.
  - Обычный sync-цикл обращается по прямым путям `GET indices/<peerId>/head.enc` и `GET records/...`, что даёт $O(\text{число изменений})$ HTTP-запросов вместо сканирования всей базы!
  - Парсинг XML ответа `PROPFIND` должен поддерживать namespace-префиксы (`D:response`, `d:href`, `lp1:getetag`, как уже сделано в `WebDav.kt` через regex-шаблоны, плюс парсинг `getetag` и `resourcetype/collection`).
* **Обработка ошибок сети и квот:**
  - `401/403` -> статус `BadLogin` (остановка фонового синка с уведомлением пользователя).
  - `412 Precondition Failed` -> конфликт оптимистичной блокировки (запуск цикла `pull -> merge -> retry put`, см. §3.4).
  - `429 / 503 / 507` -> уважение `Retry-After`, экспоненциальный backoff (от 2 с до 15 мин), при `507 Insufficient Storage` уведомление о нехватке места.
  - Рекомендуемый интервал фонового опроса при отсутствии live-сигнала: 60–300 с на активном десктопе, по триггерам жизненного цикла + `WorkManager` / alarm (как в `AutoBackup.kt`) на Android.

### 7.2. Локальная папка (Syncthing, Nextcloud/Dropbox desktop client, USB)

* **Использование на ПК:** прямой путь в ФС (например, `~/Syncthing/DevXSync`). Запись строго через `writeFileAtomic` из `atomic-file.ts` (`staging/` -> `fsync` -> `rename` с ретраями `EPERM/EBUSY` на Windows).
* **Использование на Android:** доступ через Storage Access Framework (`DocumentsContract` / `ACTION_OPEN_DOCUMENT_TREE` с `takePersistableUriPermission`, как в `AutoBackup.kt`) или через локальный каталог Syncthing/приложения.
* **Особенности работы с внешними синк-движками:**
  - В корень `devx-sync/` автоматически кладётся шаблон `.stignore` (для Syncthing: игнорировать `v1/staging/*` и `*.tmp`), чтобы временные файлы не уходили в сеть.
  - Читатель игнорирует `*.tmp` и файлы в `staging/`.
  - **Разбор конфликтов файлового уровня:** при сканировании (или при обнаружении в `list()`) файлов по маске `*.sync-conflict-*` (Syncthing), `* (*conflicted copy*)` (Dropbox / Nextcloud) устройство расшифровывает конфликтную копию, сливает с канонической записью по per-field HLC и удаляет конфликтный дубликат.
  - Для USB-флешки: перед отмонтированием / по завершении синка гарантируется сброс буферов (`fsync`) и закрытие дескрипторов.

### 7.3. Google Drive (`appDataFolder`) — архитектура на будущее

* **Scope:** `https://www.googleapis.com/auth/drive.appdata` (скрытая папка приложения `spaces=appDataFolder`, недоступная пользователю в обычном интерфейсе Drive и другим приложениям).
* **Виртуальная адресация:** Google Drive адресует файлы по `fileId`, а не по пути. Поэтому адаптер `GoogleDriveBackend`:
  1. Хранит виртуальный путь в метаданных файла Drive: `name = <opaqueName>`, `appProperties = { "devxPath": "v1/records/...", "devxEpoch": "1" }`.
  2. Поддерживает локальный кэш маппинга `devxPath -> { fileId, headRevisionId, md5Checksum }` (в локальной SQLite/JSON БД устройства).
  3. Инкрементальная проверка изменений вместо обхода папок: использует Drive Changes API (`changes.list` с сохранённым `startPageToken` для `spaces=appDataFolder`), мгновенно узнавая о любых новых `head.enc` или `records/` за 1 HTTP-запрос!
* **Атомарность и конкурентность:** загрузка чанками (resumable upload URL) сразу создаёт файл атомарно на стороне Drive; при обновлении существующего `fileId` проверяется `headRevisionId` или делается `merge` при несовпадении, без ручных `staging/*.tmp`.

---

## 8. Живая синхронизация (Этап 7)

Когда оба устройства одновременно онлайн, ожидание фонового интервала WebDAV/Syncthing (десятки секунд или минуты) заменяется **мгновенной доставкой изменений**.

### 8.1. Сигнал «есть изменения» через текущее реле (`relay.ts`)

Переиспользуются публичные MQTT-брокеры из `devx/src/remote/relay.ts` (`wss://broker.hivemq.com:8884/mqtt`, `wss://test.mosquitto.org:8081`, `wss://broker.emqx.io:8084/mqtt`) с лёгким протоколом уведомлений:

* **Топик:**
  ```text
  devx/v1/sync/<vaultTopic>
  где vaultTopic = hex(SHA256("notify:" || K_vault_auth)).slice(0, 24)
  ```
  *(В отличие от `devx/v1/<hostId>/up`, топик симметричный: оба устройства подписываются на один `vaultTopic` с QoS 0 и игнорируют сообщения от собственного `deviceId`).*
* **Полезная нагрузка (укладывается в 1 MQTT-пакет < 256 байт, без Chunking):**
  - Шифруется ключом `K_notify` через `AES-256-GCM`:
    `[magic "DXN1"(4B) | iv(12B) | ciphertext | tag(16B)]`
  - Расшифрованный JSON:
    ```json
    {
      "v": 1,
      "from": "<deviceId>",
      "seq": 104,
      "hlc": "0193d4a8c120-0001-...",
      "hint": "delta",
      "lan": ["192.168.1.10:47821"]
    }
    ```
* **Реакция получателя:**
  1. Проверка AEAD-тега (`K_notify`) и анти-replay (`seq > lastSeenNotifySeq[from]` с учётом перезапуска — тогда сравнение по `hlc`).
  2. Немедленный запуск `pull` с основного бэкенда (WebDAV / локальная папка / Drive) — с дебаунсом `300–500 мс`, чтобы пачка быстрых правок вызвала один sync.
  3. **Опциональное пробуждение Android:** при закрытом/спящем приложении сигнал приходит только пока приложение активно или держит foreground/remote-сессию; в фоне используется стандартный `WorkManager` + pull при открытии экрана (чтобы не держать постоянный MQTT-сокет ради экономии батареи, если не включён Remote).

### 8.2. Прямой P2P/LAN-обмен дельтами

Когда оба устройства онлайн и находятся в одной локальной сети (или Tailscale/VPN, адреса известны из `lan` в `notify` или из `ComputerStore` в Remote), либо между ними уже открыт зашифрованный канал `DevX Remote` (`SecureChannel` / `Peer` из `secure.ts`):

1. **Транспорт:** переиспользуется `listenDirect` / `dialDirect` (`links.ts`, WebSocket, бинарные фреймы до 4 МБ) и рукопожатие P-256 `connectLink` / `acceptLink` (`secure.ts`) с проверкой pinned `pubKey` устройства.
2. **Если уже открыт `DevX Remote` канал:** синхронизация работает как **мультиплексированный набор RPC/событий поверх существующего `SecureChannel`** — не нужно второе соединение.
3. **Протокол прямого обмена дельтами:**
   - `sync.hello { deviceId, vaultId, epoch, cursors: Record<peerId, lastSeq>, hlc }`
   - Ответ `sync.offer { needRecords: [{type, id, hlc}], deltas: [...] }` — пиры обмениваются недостающими конвертами записей напрямую по локальной сети за миллисекунды!
   - Для вложений: `sync.blob.get { opaqueBlobId, index, offset, len }` (переиспользование `MEDIA_CHUNK_BYTES = 1 MB` из `media.ts`, с тем же SHA-256 контролем).
4. **Инвариант консистентности с storage-бэкендом:** записи, полученные напрямую по P2P/LAN, сохраняются в локальной БД немедленно и **всё равно асинхронно пушатся/учитываются в индексе основного бэкенда** (тем устройством, которое их породило, либо с дедупликацией по `hlc`), чтобы третье устройство (или переустановленное приложение) всегда имело полное состояние в WebDAV/папке. Если прямой канал недоступен — обмен полностью откатывается на storage-бэкенд по сигналу `notify`.

---

## 9. Миграции `schemaVersion` и совместимость версий

Так как телефон (Google Play / APK) и ПК (`devx serve` / `DevX Desktop`) обновляются не одновременно, протокол обязан поддерживать разноверсионную работу.

### 9.1. Два уровня версионирования

1. **`formatVersion` (в `vault.json` и заголовке `"DXS1"`):** версия криптоконтейнера и структуры каталогов `devx-sync/v1/`. Изменяется крайне редко, при несовместимых изменениях шифрования.
2. **`schemaVersion` (в каждом конверте записи):** целое число `>= 1`, независимое для каждого `type` (например, `Chat` v2 и `Flashcard` v1).

### 9.2. Forward Compatibility (старое устройство читает запись нового)

1. **Сохранение неизвестных полей (`_extra`):**
   - При десериализации `payload` клиент отделяет известные ему поля от неизвестных.
   - Все неизвестные поля сохраняются в локальной БД в словаре `_extra` (вместе с их записями в `_fh`).
   - Если старый клиент редактирует другое поле (например, меняет `Chat.title`), при сериализации обратно он **включает сохранённые `_extra` поля и их `_fh`** в новый конверт. Новые поля более новой версии приложения не теряются!
2. **Несовместимая мажорная `schemaVersion`:**
   - В критичных изменениях структуры (если нельзя безопасно редактировать запись старой логикой) в `payload` может присутствовать поле `minReaderVersion: number` (по умолчанию `1`).
   - Если `clientSupportedSchema[type] < (payload.minReaderVersion ?? 1)`:
     - Клиент **не применяет** запись в рабочую БД и **не перезаписывает** её на бэкенде.
     - Запись помещается в локальный карантин (`sync_quarantine`) с пометкой «Требуется обновление DevX для открытия этой сущности».
     - После обновления приложения карантин автоматически перепроигрывается без повторного скачивания с бэкенда.

### 9.3. Backward Compatibility (новое устройство читает запись старого)

1. **Read-time Upcasters:** для каждого `type` существует чистая детерминированная цепочка функций `upgrade_v1_to_v2(payload) -> payload`, применяемая **в памяти при чтении** старой записи.
2. **Lazy Write-back (без лавины перезаписей):**
   - Новый клиент **не** переписывает все старые файлы на бэкенде в момент обновления приложения.
   - Запись получает новый `schemaVersion` на бэкенде только тогда, когда пользователь реально изменит её на новом клиенте.
   - При слиянии `v1` и `v2` обе версии сначала прогоняются через upcaster до `v2` в памяти, сливаются по per-field HLC и сохраняются.

---

## 10. Модель угроз

| Угроза | Что видит/может атакующий | Защита в протоколе и остаточный риск |
| --- | --- | --- |
| **1. Компрометация WebDAV / облачного провайдера / Syncthing-узла** | Пассивный атакующий видит дерево каталогов, количество файлов по типам, приблизительные размеры, время модификации, `vault.json` (без ключей). Активный атакующий может удалять, откатывать или подменять местами `.enc`-файлы. | **Конфиденциальность:** весь контент и даже ID/хеши вложений зашифрованы (`AES-256-GCM` + `HMAC(K_blob_id)` + padding до 256/512 Б).<br>**Целостность и подмена путей:** привязка `targetPathOrOpaqueId` и `epoch` к AAD делает невозможной перестановку файлов.<br>**Откат (Rollback):** клиенты хранят локально последний увиденный `head.seq` и HLC каждого пира; откат сервера назад вызывает предупреждение о неконсистентности индекса.<br>**Остаточный риск:** метаданные частоты активности и грубые объёмы данных вложений видны провайдеру. |
| **2. Компрометация публичного MQTT-реле (`relay.ts`)** | Метаданные подключения (IP-адрес, `vaultTopic`, тайминги, размер ~150 Б), возможность слать мусорные пакеты или блокировать доставку. | **Zero trust к реле:** содержимое `notify` зашифровано `K_notify` и защищено `seq`/HLC; подделка уведомления невозможна, перехват не раскрывает данные. DoS через реле приводит лишь к откату на периодический polling WebDAV/папки. Реальные данные синхронизации (или P2P-дельты) защищены E2EE. |
| **3. Потеря или кража одного устройства** | Если устройство разблокировано — доступ к локальной БД и сохранённому `SRK` до момента отзыва. | **На устройстве:** ключи защищены аппаратным Keystore (Android) / Credential Manager / libsecret / AppLock.<br>**Отзыв (`revoke`):** второе устройство переводит `SRK` в `epoch + 1`, раздаёт `keywrap.enc` только активным устройствам и в фоне перешифровывает хранилище.<br>**Остаточный риск:** данные, уже скопированные на украденное устройство до отзыва, а также старые серверные снапшоты Nextcloud (до перешифровки и удаления истории на сервере) остаются доступными взломщику устройства. |
| **4. Атака подмены (MITM) при спаривании** | Перехват трафика LAN или подмена через скомпрометированное реле во время передачи `SRK`; кража сфотографированного QR-кода. | **P-256 ECDH + ECDSA + SAS:** одноразовый 16-байтный `token` (5 мин) + визуальная сверка **6-значного SAS** (производного от ECDH-секрета и обеих эфемерных ключей) гарантирует отсутствие MITM. Без подтверждения SAS `SRK` не отправляется. |
| **5. Компрометация одного из устройств / нежелательная утечка API-ключей** | Попытка получить платные API-ключи провайдеров (OpenAI/Anthropic) из общего хранилища синка. | **Изолированный уровень секретов (§6.6):** API-ключи лежат в отдельном слое `secrets/`, синхронизация ключей по умолчанию выключена (opt-in вопрос при спаривании, `syncSecrets`), поддерживается опциональная `Secrets Passphrase` (600 000 раундов PBKDF2 поверх `K_secrets_wrap`), так что даже доступ к `SRK` без фразы не открывает API-ключи. |
| **6. Автоприём изменений `Provider` с потерянного/украденного телефона** | Украденный разблокированный телефон может по каналу синхронизации изменить `baseUrl` или API-ключ провайдера и перенаправить запросы ПК на сторонний эндпоинт до отзыва устройства. | **Смягчение:** при автоматическом применении синк-изменений `Provider` ядро отправляет `g: { e: 'provider.changed', id, by: deviceId, fields }`, а `DevX Desktop` показывает уведомление и индикатор изменившего устройство; отзыв устройства (`revoke`) на ПК прекращает доверие и запускает ротацию `SRK` (`epoch + 1`). Живой Remote-RPC `provider.add`/`provider.key` по-прежнему защищён через `confirm-request`. |

---

## 11. Принятые решения и открытые вопросы

1. **Политика синхронизации API-ключей по умолчанию (`syncSecrets`) — РЕШЕНО:** при первом спаривании один раз запрашивать согласие пользователя (opt-in); отдельная `Secrets Passphrase` опциональна.
2. **Recovery Key / Passphrase для `SRK` — РЕШЕНО:** опциональна; в настройках синхронизации выводится явное предупреждение «без неё потеря всех устройств = потеря синхронизированных данных».
3. **Разделение `Settings` между телефоном и ПК — уточнено в [data-model.md](./data-model.md) (§3.15):** поля жёстко разделены на `syncable` и `deviceLocal`; детали по отдельным ключам финализируются на этапе 6.
4. **Гранулярность хранения `Message` на WebDAV (технический выбор на этап 6):** хранить **1 файл на каждое сообщение** (текущий дизайн с шардированием `<shard2>`) либо при нагрузочном тестировании WebDAV объединять финализированные сообщения в immutable pack-файлы.
5. **Хранение Android-сущностей в `devx serve` — РЕШЕНО:** на этапах 1–5 `devx serve` хранит `Notebook`, `Flashcard`, `ConceptMap`, `Project` и др. в JSON-файлах внутри `~/.devx/` (без SQLite), а рендер/редактирование реализуется в `DevX Desktop` (Tauri + React).
6. **Изменения `baseUrl` / `provider` при автосинке — РЕШЕНО:** изменения `Provider` по каналу синхронизации принимаются на ПК **автоматически** (доверие установлено спариванием QR + SAS), с уведомлением `g: { e: 'provider.changed', id, by: deviceId, fields }` в Desktop UI и учётом в модели угроз (§10). При этом Remote-RPC `provider.add` / `provider.key` с телефона по-прежнему проходит через `confirm-request`.
