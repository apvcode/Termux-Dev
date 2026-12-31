<div align="center">

# DevX Desktop

**Native Desktop-App für DevX unter Windows & Linux.**  
Entwickelt mit **Tauri 2 + React (Vite + TypeScript + Zustand)**, nutzt denselben `devx serve`-Kern und `~/.devx/`-Speicher wie die CLI- und Android-App.

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; **Deutsch** &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [中文](README_zh.md) &nbsp;•&nbsp; [日本語](README_ja.md)

</div>

---

## Auf einen Blick

<table>
<tr>
<td valign="top" width="25%"><b>Agent &amp; Chat</b><br/>Zwei Modi, gestreamtes Reasoning, Council Mode (bis zu 5 Modelle, 5 Wiederholungen bei Fehlern), Orchestra &amp; Subagenten, ACP (Antigravity, Codex, Gemini CLI, Claude Code), persistente Turn-Checkpoints &amp; 1-Klick-Rollback.</td>
<td valign="top" width="25%"><b>Workspace &amp; Tools</b><br/>Repo Explorer + Git diff, Workspace Studio, integrierter Agent-Browser (CDP), Computer Use, MCP Hub (27 Presets), einheitliche Skills über alle Modi hinweg.</td>
<td valign="top" width="25%"><b>Wissen &amp; Sprache</b><br/>Notizbücher, Concept Map, Bibliothek, globale Suche, Markdown/KaTeX/Mermaid, Offline-Spracheingabe (<code>tinyasr</code>) &amp; TTS, 12 Themes, 9 UI-Sprachen.</td>
<td valign="top" width="25%"><b>Gemeinsamer Kern</b><br/>Gemeinsamer <code>devx serve</code>-Sidecar und <code>~/.devx/</code>-Speicher mit der <code>devx</code>-CLI sowie verschlüsselte Remote-Synchronisierung mit DevX Android.</td>
</tr>
</table>

## Download & Installation

Die aktuellen Installer findest du direkt bei GitHub Releases:

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`):** `.exe` (NSIS-Installer) oder `.msi`
- **Linux (`amd64` & `arm64`):** `.AppImage` oder `.deb`

DevX Desktop prüft beim Start im Hintergrund über `desktop-latest/latest.json` auf Updates. Sobald eine neue Version verfügbar ist, erscheint oben rechts eine Benachrichtigung; Download und Installation erfolgen direkt unter **Einstellungen → Über**.

## Architektur

- **`desktop/app/`** — React + Vite + TypeScript + Zustand Oberfläche (Modi Agent & Chat, Markdown/KaTeX/Mermaid, `highlight.js`, 12 Themes, 9 UI-Sprachen).
- **`desktop/src-tauri/`** — Tauri 2 Rust-Shell (System-Tray, `devx://`-Deep-Links, Single-Instance, Autostart, native Dialoge, Drag-and-Drop, Offline-Spracheingabe `tinyasr`, Computer-Use-Bridge, GitHub-Releases-Updater, Sidecar-Lifecycle).
- **`resources/core/` (Sidecar)** — minifizierte ESM-Bundles (`esbuild`) für `devx serve` und den Session-Worker auf Basis von gebündeltem Portable Node.js 22 LTS.

Die Terminal-CLI `devx` und `DevX Desktop` teilen sich den `devx serve`-Kern sowie den Speicher `~/.devx/` und unterstützen verschlüsselte Remote-Synchronisierung mit **DevX Android**.

## Entwicklung & Build

Aus dem Projektverzeichnis:

```bash
# Abhängigkeiten installieren
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# Node.js-Sidecar vorbereiten (nutzt System-Node für lokale Entwicklung)
npm --prefix desktop run fetch:node

# Sidecar bauen + TypeScript-Prüfung + Frontend-Bundle
npm --prefix desktop run build

# Frontend-Unit-Tests ausführen
npx vitest run --root desktop/app --config vite.config.ts

# Rust-Updater-Unit-Tests ausführen
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# Frontend-Dev-Server starten
npm --prefix desktop run dev
```

## Releases & Auto-Updates

`.github/workflows/desktop-release.yml` baut Linux- (`.AppImage`, `.deb`) und Windows-Installer (`.exe`, `.msi`) bei `desktop-v*`-Tags oder `workflow_dispatch` und aktualisiert `desktop-latest/latest.json`.

Der integrierte Updater prüft `desktop-latest/latest.json` beim Start und installiert Updates direkt über **Einstellungen → Über**.

Das signierte Tauri-Updater-Plugin ist optional und standardmäßig deaktiviert:
- In `desktop/src-tauri/tauri.conf.json` sind `bundle.createUpdaterArtifacts: false` und ein leerer `plugins.updater.pubkey` gesetzt.
- Bei leerem `pubkey` wird `tauri-plugin-updater` in Release-Builds nicht registriert.
- Um signierte Tauri-Updater-Artefakte zu aktivieren, erstelle ein Tauri-Schlüsselpaar, trage `plugins.updater.pubkey` ein, setze `bundle.createUpdaterArtifacts` auf `true` und hinterlege `TAURI_SIGNING_PRIVATE_KEY` (sowie optional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) als GitHub-Actions-Secrets.

## Dokumentation

- Architektur- & Protokollspezifikation: [`spec/`](spec/)
- Drittanbieter-Komponenten & Lizenzen: [`NOTICE`](NOTICE)
- Haupt-README des Projekts: [Deutsch](../README_de.md)
