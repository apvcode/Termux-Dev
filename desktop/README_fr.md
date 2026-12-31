<div align="center">

# DevX Desktop

**Application de bureau native pour DevX sur Windows et Linux.**  
Conçue avec **Tauri 2 + React (Vite + TypeScript + Zustand)**, elle partage le cœur `devx serve` et le stockage `~/.devx/` avec la CLI et l'application Android.

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; **Français** &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [中文](README_zh.md) &nbsp;•&nbsp; [日本語](README_ja.md)

</div>

---

## En un coup d'œil

<table>
<tr>
<td valign="top" width="25%"><b>Agent et Chat</b><br/>Double mode, raisonnement en streaming, Council Mode (jusqu'à 5 modèles, 5 tentatives en cas d'erreur), Orchestre et sous-agents, ACP (Antigravity, Codex, Gemini CLI, Claude Code), checkpoints persistants et rollback en 1 clic.</td>
<td valign="top" width="25%"><b>Espace et outils</b><br/>Repo Explorer + Git diff, Workspace Studio, navigateur d'agent intégré (CDP), Computer Use, MCP Hub (27 presets), Skills unifiés entre tous les modes.</td>
<td valign="top" width="25%"><b>Savoir et voix</b><br/>Carnets, Carte conceptuelle, Bibliothèque, recherche globale, Markdown/KaTeX/Mermaid, voix hors ligne (<code>tinyasr</code>) et TTS, 12 thèmes, 9 langues d'interface.</td>
<td valign="top" width="25%"><b>Cœur partagé</b><br/>Sidecar <code>devx serve</code> et stockage <code>~/.devx/</code> partagés avec <code>devx</code> CLI, plus synchronisation chiffrée avec DevX Android.</td>
</tr>
</table>

## Télécharger et installer

Téléchargez les derniers installateurs directement depuis GitHub Releases :

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`) :** `.exe` (installateur NSIS) ou `.msi`
- **Linux (`amd64` et `arm64`) :** `.AppImage` ou `.deb`

DevX Desktop vérifie les mises à jour en arrière-plan au démarrage via `desktop-latest/latest.json`. Lorsqu'une nouvelle version est disponible, une notification apparaît en haut à droite et vous pouvez la télécharger et l'installer depuis **Paramètres → À propos**.

## Architecture

- **`desktop/app/`** — Interface React + Vite + TypeScript + Zustand (modes Agent et Chat, Markdown/KaTeX/Mermaid, `highlight.js`, 12 thèmes, 9 langues d'interface).
- **`desktop/src-tauri/`** — Enveloppe Rust Tauri 2 (icône système, deep links `devx://`, instance unique, démarrage automatique, dialogues natifs, glisser-déposer, voix hors ligne `tinyasr`, pont Computer Use, mise à jour GitHub Releases et cycle de vie du sidecar).
- **`resources/core/` (sidecar)** — Bundles ESM minifiés (`esbuild`) pour `devx serve` et le worker de session exécutés avec Portable Node.js 22 LTS intégré.

La CLI `devx` et `DevX Desktop` partagent le même cœur `devx serve` et le stockage `~/.devx/`, et prennent en charge la synchronisation distante chiffrée avec **DevX Android**.

## Développement et compilation

Depuis la racine du dépôt :

```bash
# Installer les dépendances
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# Préparer le sidecar Node.js (utilise node du système en local)
npm --prefix desktop run fetch:node

# Compiler le sidecar + vérification TypeScript + bundle frontend
npm --prefix desktop run build

# Lancer les tests unitaires du frontend
npx vitest run --root desktop/app --config vite.config.ts

# Lancer les tests unitaires Rust du module de mise à jour
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# Démarrer le serveur de développement frontend
npm --prefix desktop run dev
```

## Releases et mises à jour automatiques

`.github/workflows/desktop-release.yml` compile les installateurs Linux (`.AppImage`, `.deb`) et Windows (`.exe`, `.msi`) sur les tags `desktop-v*` ou via `workflow_dispatch`, puis met à jour `desktop-latest/latest.json`.

Le module de mise à jour intégré interroge `desktop-latest/latest.json` au lancement et installe les mises à jour depuis **Paramètres → À propos**.

Le plugin Tauri Updater signé est optionnel et désactivé par défaut :
- `desktop/src-tauri/tauri.conf.json` définit `bundle.createUpdaterArtifacts: false` et laisse `plugins.updater.pubkey` vide.
- Lorsque `pubkey` est vide, `tauri-plugin-updater` n'est pas enregistré dans les builds de release.
- Pour activer les artefacts signés Tauri Updater, générez une paire de clés Tauri, renseignez `plugins.updater.pubkey`, passez `bundle.createUpdaterArtifacts` à `true` et ajoutez `TAURI_SIGNING_PRIVATE_KEY` (ainsi que `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` si besoin) dans les secrets GitHub Actions.

## Documentation

- Spécifications d'architecture et de protocoles : [`spec/`](spec/)
- Composants tiers et licences : [`NOTICE`](NOTICE)
- README principal du projet : [Français](../README_fr.md)
