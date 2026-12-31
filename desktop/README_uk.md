<div align="center">

# DevX Desktop

**Нативний десктопний застосунок для DevX на Windows і Linux.**  
Побудований на **Tauri 2 + React (Vite + TypeScript + Zustand)**, використовує спільне ядро `devx serve` та сховище `~/.devx/` разом із CLI й Android-застосунком.

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; **Українська** &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [中文](README_zh.md) &nbsp;•&nbsp; [日本語](README_ja.md)

</div>

---

## Коротко

<table>
<tr>
<td valign="top" width="25%"><b>Агент і Чат</b><br/>Два режими, потокові міркування, Консиліум (до 5 моделей, до 5 повторів при помилці), Оркестр і субагенти, ACP (Antigravity, Codex, Gemini CLI, Claude Code), постійні чекпоїнти та відкат ходу в 1 клік.</td>
<td valign="top" width="25%"><b>Робочий простір</b><br/>Repo Explorer + Git diff, Workspace Studio, вбудований браузер агента (CDP), Computer Use, MCP Hub (27 пресетів), єдині скіли в усіх режимах.</td>
<td valign="top" width="25%"><b>Знання та голос</b><br/>Блокноти, Карта понять, Бібліотека, Глобальний пошук, Markdown/KaTeX/Mermaid, офлайн-голос (<code>tinyasr</code>) і TTS, 12 тем, 9 мов інтерфейсу.</td>
<td valign="top" width="25%"><b>Спільне ядро і синк</b><br/>Спільний sidecar <code>devx serve</code> і сховище <code>~/.devx/</code> з <code>devx</code> CLI, плюс зашифрована синхронізація з DevX Android.</td>
</tr>
</table>

## Завантажити та встановити

Останню версію інсталяторів можна завантажити на GitHub Releases:

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`):** `.exe` (інсталятор NSIS) або `.msi`
- **Linux (`amd64` і `arm64`):** `.AppImage` або `.deb`

Під час запуску DevX Desktop у фоні перевіряє оновлення через `desktop-latest/latest.json`. Коли доступна нова версія, праворуч угорі з'являється сповіщення — завантажити та встановити її можна прямо в **Налаштування → Про застосунок**.

## Архітектура

- **`desktop/app/`** — React + Vite + TypeScript + Zustand інтерфейс (режими «Агент» і «Чат», Markdown/KaTeX/Mermaid, `highlight.js`, 12 тем, 9 мов інтерфейсу).
- **`desktop/src-tauri/`** — оболонка Tauri 2 на Rust (системний трей, deep-link `devx://`, single-instance, autostart, нативні діалоги, drag-and-drop, офлайн-голос `tinyasr`, міст Computer Use, апдейтер GitHub Releases, керування життєвим циклом sidecar).
- **`resources/core/` (sidecar)** — мініфіковані ESM-бандли (`esbuild`) для `devx serve` і воркера сесій на вбудованому Portable Node.js 22 LTS.

Термінальний `devx` CLI та `DevX Desktop` використовують спільне ядро `devx serve`, спільне сховище `~/.devx/` і підтримують зашифровану синхронізацію з **DevX Android**.

## Розробка та збірка

Із кореня репозиторію:

```bash
# Встановлення залежностей
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# Підготовка Node.js sidecar (використовує системний node для локальної розробки)
npm --prefix desktop run fetch:node

# Збірка sidecar + перевірка TypeScript + збірка фронтенду
npm --prefix desktop run build

# Запуск юніт-тестів фронтенду
npx vitest run --root desktop/app --config vite.config.ts

# Запуск юніт-тестів Rust-апдейтера
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# Запуск dev-сервера фронтенду
npm --prefix desktop run dev
```

## Релізи та автооновлення

Workflow `.github/workflows/desktop-release.yml` збирає інсталятори для Linux (`.AppImage`, `.deb`) і Windows (`.exe`, `.msi`) за тегом `desktop-v*` або `workflow_dispatch` та оновлює `desktop-latest/latest.json`.

Вбудований апдейтер перевіряє `desktop-latest/latest.json` під час запуску й встановлює оновлення з **Налаштування → Про застосунок**.

Підписаний плагін Tauri Updater за замовчуванням вимкнений (opt-in):
- У `desktop/src-tauri/tauri.conf.json` задано `bundle.createUpdaterArtifacts: false` і порожній `plugins.updater.pubkey`.
- Якщо `pubkey` порожній, плагін `tauri-plugin-updater` не реєструється в релізних збірках.
- Щоб увімкнути підписані артефакти Tauri Updater, згенеруйте пару ключів Tauri, вкажіть `plugins.updater.pubkey`, змініть `bundle.createUpdaterArtifacts` на `true` і додайте `TAURI_SIGNING_PRIVATE_KEY` (та за бажанням `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) у секрети GitHub Actions.

## Документація

- Специфікація архітектури та протоколів: [`spec/`](spec/)
- Сторонні компоненти та ліцензії: [`NOTICE`](NOTICE)
- Головний README проєкту: [Українська](../README_uk.md)
