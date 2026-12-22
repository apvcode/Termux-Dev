# DevX Desktop

Десктопное приложение для **DevX** на базе **Tauri 2 + React (Vite + TypeScript + Zustand)** для **Linux** и **Windows**.

## Архитектура

- **`desktop/app/`** — React-интерфейс (режимы «Чат» и «Агент», Markdown/KaTeX/Mermaid, `highlight.js`, темы, i18n).
- **`desktop/src-tauri/`** — оболочка Tauri 2 (системный трей, deep-link `devx://`, single-instance, autostart, нативные диалоги, drag-and-drop, голосовой ввод `tinyasr`, bridge для computer use, управление sidecar-процессом).
- **`resources/core/` (sidecar)** — минифицированные ESM-бандлы (`esbuild`) для `devx serve` и воркера сессий, запускаемые через Portable Node.js 22 LTS.

Терминальный `devx` CLI и `DevX Desktop` используют общее ядро `devx serve` и общее хранилище `~/.devx/`.

## Разработка и сборка

Из корня репозитория:

```bash
# Установка зависимостей
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# Подготовка Node.js sidecar (использует системный node для локальной разработки)
npm --prefix desktop run fetch:node

# Сборка sidecar + проверка TypeScript + сборка фронтенда
npm --prefix desktop run build

# Проверка Rust-оболочки Tauri
cargo check --manifest-path desktop/src-tauri/Cargo.toml

# Запуск dev-сервера фронтенда
npm --prefix desktop run dev
```

## Релизы и автообновления

Сборка установщиков (Linux AppImage / `.deb`, Windows NSIS / `.msi`) выполняется workflow `.github/workflows/desktop-release.yml` по тегу `desktop-v*` или `workflow_dispatch`.

Автообновления (Tauri Updater) **по умолчанию отключены** до настройки подписи:
- В `desktop/src-tauri/tauri.conf.json` задано `bundle.createUpdaterArtifacts: false` и пустой `plugins.updater.pubkey`.
- При пустом `pubkey` плагин `tauri-plugin-updater` не регистрируется в release-сборке.
- Чтобы включить автообновления, сгенерируйте пару ключей Tauri, пропишите публичный ключ в `plugins.updater.pubkey`, установите `bundle.createUpdaterArtifacts: true` и добавьте секреты `TAURI_SIGNING_PRIVATE_KEY` (и опционально `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) в GitHub Actions.

## Документация

Спецификация архитектуры и протоколов находится в [`spec/`](spec/).
Сторонние компоненты и лицензии перечислены в [`NOTICE`](NOTICE).
