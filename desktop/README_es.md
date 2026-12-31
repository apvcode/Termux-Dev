<div align="center">

# DevX Desktop

**Aplicación de escritorio nativa para DevX en Windows y Linux.**  
Desarrollada con **Tauri 2 + React (Vite + TypeScript + Zustand)**, comparte el núcleo `devx serve` y el almacenamiento `~/.devx/` con la CLI y la app de Android.

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; **Español** &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [中文](README_zh.md) &nbsp;•&nbsp; [日本語](README_ja.md)

</div>

---

## De un vistazo

<table>
<tr>
<td valign="top" width="25%"><b>Agente y Chat</b><br/>Dos modos, razonamiento en streaming, Council Mode (hasta 5 modelos, hasta 5 reintentos ante errores), Orquesta y subagentes, ACP (Antigravity, Codex, Gemini CLI, Claude Code), checkpoints persistentes y rollback en 1 clic.</td>
<td valign="top" width="25%"><b>Espacio y herramientas</b><br/>Repo Explorer + Git diff, Workspace Studio, navegador integrado del agente (CDP), Computer Use, MCP Hub (27 presets), Skills unificados en todos los modos.</td>
<td valign="top" width="25%"><b>Conocimiento y voz</b><br/>Cuadernos, Mapa conceptual, Biblioteca, búsqueda global, Markdown/KaTeX/Mermaid, voz offline (<code>tinyasr</code>) y TTS, 12 temas, 9 idiomas de interfaz.</td>
<td valign="top" width="25%"><b>Núcleo compartido</b><br/>Sidecar <code>devx serve</code> y almacenamiento <code>~/.devx/</code> compartidos con <code>devx</code> CLI, además de sincronización cifrada con DevX Android.</td>
</tr>
</table>

## Descarga e instalación

Obtén los instaladores más recientes directamente desde GitHub Releases:

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`):** `.exe` (instalador NSIS) o `.msi`
- **Linux (`amd64` y `arm64`):** `.AppImage` o `.deb`

DevX Desktop comprueba actualizaciones en segundo plano al iniciarse mediante `desktop-latest/latest.json`. Cuando hay una nueva versión disponible, aparece una notificación en la esquina superior derecha y puedes descargarla e instalarla desde **Ajustes → Acerca de**.

## Arquitectura

- **`desktop/app/`** — Interfaz React + Vite + TypeScript + Zustand (modos Agente y Chat, Markdown/KaTeX/Mermaid, `highlight.js`, 12 temas, 9 idiomas de interfaz).
- **`desktop/src-tauri/`** — Envoltorio Rust de Tauri 2 (bandeja del sistema, deep links `devx://`, instancia única, autoinicio, diálogos nativos, drag-and-drop, voz offline `tinyasr`, puente Computer Use, actualizador de GitHub Releases y ciclo de vida del sidecar).
- **`resources/core/` (sidecar)** — Bundles ESM minificados (`esbuild`) para `devx serve` y el worker de sesiones sobre Portable Node.js 22 LTS integrado.

La CLI `devx` y `DevX Desktop` comparten el mismo núcleo `devx serve` y almacenamiento `~/.devx/`, con soporte para sincronización remota cifrada con **DevX Android**.

## Desarrollo y compilación

Desde la raíz del repositorio:

```bash
# Instalar dependencias
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# Preparar sidecar de Node.js (usa node del sistema en desarrollo local)
npm --prefix desktop run fetch:node

# Compilar sidecar + verificación de TypeScript + bundle del frontend
npm --prefix desktop run build

# Ejecutar pruebas unitarias del frontend
npx vitest run --root desktop/app --config vite.config.ts

# Ejecutar pruebas unitarias del actualizador en Rust
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# Iniciar servidor de desarrollo del frontend
npm --prefix desktop run dev
```

## Versiones y actualizaciones automáticas

`.github/workflows/desktop-release.yml` compila los instaladores para Linux (`.AppImage`, `.deb`) y Windows (`.exe`, `.msi`) con etiquetas `desktop-v*` o `workflow_dispatch` y actualiza `desktop-latest/latest.json`.

El actualizador integrado consulta `desktop-latest/latest.json` al iniciar e instala las actualizaciones desde **Ajustes → Acerca de**.

El plugin de actualización firmada de Tauri es opcional y está desactivado por defecto:
- `desktop/src-tauri/tauri.conf.json` establece `bundle.createUpdaterArtifacts: false` y deja `plugins.updater.pubkey` vacío.
- Si `pubkey` está vacío, `tauri-plugin-updater` no se registra en las compilaciones de release.
- Para habilitar artefactos firmados de Tauri Updater, genera un par de claves Tauri, configura `plugins.updater.pubkey`, cambia `bundle.createUpdaterArtifacts` a `true` y añade `TAURI_SIGNING_PRIVATE_KEY` (y opcionalmente `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) en los secretos de GitHub Actions.

## Documentación

- Especificaciones de arquitectura y protocolos: [`spec/`](spec/)
- Componentes de terceros y licencias: [`NOTICE`](NOTICE)
- README principal del proyecto: [Español](../README_es.md)
