<div align="center">

# DevX Desktop

**Нативное десктопное приложение для DevX на Windows и Linux.**  
Построено на **Tauri 2 + React (Vite + TypeScript + Zustand)**, использует общее ядро `devx serve` и хранилище `~/.devx/` вместе с CLI и Android-приложением.

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

[English](README.md) &nbsp;•&nbsp; **Русский** &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [中文](README_zh.md) &nbsp;•&nbsp; [日本語](README_ja.md)

</div>

---

## Коротко

<table>
<tr>
<td valign="top" width="25%"><b>Агент и Чат</b><br/>Два режима, потоковые рассуждения, Консилиум (до 5 моделей, до 5 повторов при ошибке), Оркестр и субагенты, ACP (Antigravity, Codex, Gemini CLI, Claude Code), постоянные чекпоинты и откат хода в 1 клик.</td>
<td valign="top" width="25%"><b>Рабочее пространство</b><br/>Repo Explorer + Git diff, Workspace Studio, встроенный браузер агента (CDP), Computer Use, MCP Hub (27 пресетов), единые скиллы во всех режимах.</td>
<td valign="top" width="25%"><b>Знания и голос</b><br/>Блокноты, Карта понятий, Библиотека, Глобальный поиск, Markdown/KaTeX/Mermaid, офлайн-голос (<code>tinyasr</code>) и TTS, 12 тем, 9 языков интерфейса.</td>
<td valign="top" width="25%"><b>Общее ядро и синк</b><br/>Общий sidecar <code>devx serve</code> и хранилище <code>~/.devx/</code> с <code>devx</code> CLI, плюс зашифрованная синхронизация с DevX Android.</td>
</tr>
</table>

## Скачать и установить

Последнюю версию установщиков можно скачать на GitHub Releases:

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`):** `.exe` (установщик NSIS) или `.msi`
- **Linux (`amd64` и `arm64`):** `.AppImage` или `.deb`

При запуске DevX Desktop в фоне проверяет обновления через `desktop-latest/latest.json`. Если вышла новая версия, справа сверху появляется уведомление — скачать и установить её можно прямо в **Настройки → О приложении**.

## Архитектура

- **`desktop/app/`** — React + Vite + TypeScript + Zustand интерфейс (режимы «Агент» и «Чат», Markdown/KaTeX/Mermaid, `highlight.js`, 12 тем, 9 языков интерфейса).
- **`desktop/src-tauri/`** — оболочка Tauri 2 на Rust (системный трей, deep-link `devx://`, single-instance, autostart, нативные диалоги, drag-and-drop, офлайн-голос `tinyasr`, мост Computer Use, апдейтер GitHub Releases, управление жизненным циклом sidecar).
- **`resources/core/` (sidecar)** — минифицированные ESM-бандлы (`esbuild`) для `devx serve` и воркера сессий на встроенном Portable Node.js 22 LTS.

Терминальный `devx` CLI и `DevX Desktop` используют общее ядро `devx serve`, общее хранилище `~/.devx/` и поддерживают зашифрованную синхронизацию с **DevX Android**.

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

# Запуск юнит-тестов фронтенда
npx vitest run --root desktop/app --config vite.config.ts

# Запуск юнит-тестов Rust-апдейтера
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# Запуск dev-сервера фронтенда
npm --prefix desktop run dev
```

## Релизы и автообновления

Workflow `.github/workflows/desktop-release.yml` собирает установщики для Linux (`.AppImage`, `.deb`) и Windows (`.exe`, `.msi`) по тегу `desktop-v*` или `workflow_dispatch` и обновляет `desktop-latest/latest.json`.

Встроенный апдейтер проверяет `desktop-latest/latest.json` при запуске и устанавливает обновления из **Настройки → О приложении**.

Подписанный плагин Tauri Updater по умолчанию отключён (opt-in):
- В `desktop/src-tauri/tauri.conf.json` задано `bundle.createUpdaterArtifacts: false` и пустой `plugins.updater.pubkey`.
- При пустом `pubkey` плагин `tauri-plugin-updater` не регистрируется в релизных сборках.
- Чтобы включить подписанные артефакты Tauri Updater, сгенерируйте пару ключей Tauri, укажите `plugins.updater.pubkey`, переведите `bundle.createUpdaterArtifacts` в `true` и добавьте `TAURI_SIGNING_PRIVATE_KEY` (и опционально `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) в секреты GitHub Actions.

## Документация

- Спецификация архитектуры и протоколов: [`spec/`](spec/)
- Сторонние компоненты и лицензии: [`NOTICE`](NOTICE)
- Главный README проекта: [Русский](../README_ru.md)
