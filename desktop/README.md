<div align="center">

# DevX Desktop

**Native desktop app for DevX on Windows & Linux.**  
Built with **Tauri 2 + React (Vite + TypeScript + Zustand)**, sharing one `devx serve` core and `~/.devx/` storage with the CLI and Android app.

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

**English** &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [中文](README_zh.md) &nbsp;•&nbsp; [日本語](README_ja.md)

</div>

---

## At a glance

<table>
<tr>
<td valign="top" width="25%"><b>Agent &amp; Chat</b><br/>Dual modes, streaming reasoning, Council Mode (up to 5 models, 5-attempt retry), Orchestra &amp; Subagents, ACP (Antigravity, Codex, Gemini CLI, Claude Code), persistent turn checkpoints &amp; 1-click rollback.</td>
<td valign="top" width="25%"><b>Workspace &amp; Tools</b><br/>Repo Explorer + Git diff, Workspace Studio, Embedded Agent Browser (CDP), Computer Use, MCP Hub (27 presets), Unified Cross-Mode Skills.</td>
<td valign="top" width="25%"><b>Knowledge &amp; Voice</b><br/>Notebooks, Concept Map, Library, Global Search, Markdown/KaTeX/Mermaid, offline voice (<code>tinyasr</code>) &amp; TTS, 12 themes, 9 UI languages.</td>
<td valign="top" width="25%"><b>Shared Core &amp; Sync</b><br/>Shared <code>devx serve</code> sidecar and <code>~/.devx/</code> storage with <code>devx</code> CLI, plus encrypted remote sync with DevX Android.</td>
</tr>
</table>

## Download & Install

Grab the latest installers directly from GitHub Releases:

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`):** `.exe` (NSIS installer) or `.msi`
- **Linux (`amd64` & `arm64`):** `.AppImage` or `.deb`

DevX Desktop checks for updates in the background on startup via `desktop-latest/latest.json`. When a new version is available, a toast notification appears in the top-right corner and you can download and install it in-app from **Settings → About**.

## Architecture

- **`desktop/app/`** — React + Vite + TypeScript + Zustand UI (Agent & Chat modes, Markdown/KaTeX/Mermaid, `highlight.js`, 12 themes, 9 UI languages).
- **`desktop/src-tauri/`** — Tauri 2 Rust shell (system tray, `devx://` deep links, single-instance, autostart, native dialogs, drag-and-drop, offline voice `tinyasr`, Computer Use bridge, GitHub Releases updater, sidecar lifecycle).
- **`resources/core/` (sidecar)** — minified ESM bundles (`esbuild`) for `devx serve` and the session worker running on bundled Portable Node.js 22 LTS.

The terminal `devx` CLI and `DevX Desktop` share the same `devx serve` core and `~/.devx/` storage, and support encrypted remote sync with **DevX Android**.

## Development & Build

From the repository root:

```bash
# Install dependencies
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# Prepare Node.js sidecar (uses system node for local development)
npm --prefix desktop run fetch:node

# Build sidecar + TypeScript check + frontend bundle
npm --prefix desktop run build

# Run frontend unit tests
npx vitest run --root desktop/app --config vite.config.ts

# Run Rust updater unit tests
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# Start frontend dev server
npm --prefix desktop run dev
```

## Releases & Auto-Updates

`.github/workflows/desktop-release.yml` builds Linux (`.AppImage`, `.deb`) and Windows (`.exe`, `.msi`) installers on `desktop-v*` tags or `workflow_dispatch`, and updates `desktop-latest/latest.json`.

The built-in updater checks `desktop-latest/latest.json` on launch and installs updates in-app from **Settings → About**.

Tauri's signed updater plugin is opt-in and disabled by default:
- `desktop/src-tauri/tauri.conf.json` sets `bundle.createUpdaterArtifacts: false` and leaves `plugins.updater.pubkey` empty.
- When `pubkey` is empty, `tauri-plugin-updater` is not registered in release builds.
- To enable signed Tauri updater artifacts, generate a Tauri keypair, set `plugins.updater.pubkey`, switch `bundle.createUpdaterArtifacts` to `true`, and add `TAURI_SIGNING_PRIVATE_KEY` (and optionally `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) in GitHub Actions secrets.

## Documentation

- Architecture & protocol specs: [`spec/`](spec/)
- Third-party components & licenses: [`NOTICE`](NOTICE)
- Main project README: [English](../README.md)
