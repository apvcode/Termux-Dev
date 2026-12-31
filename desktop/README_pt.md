<div align="center">

# DevX Desktop

**Aplicativo de desktop nativo para o DevX no Windows e Linux.**  
Feito com **Tauri 2 + React (Vite + TypeScript + Zustand)**, compartilhando o mesmo núcleo `devx serve` e armazenamento `~/.devx/` com a CLI e o app Android.

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; **Português** &nbsp;•&nbsp; [中文](README_zh.md) &nbsp;•&nbsp; [日本語](README_ja.md)

</div>

---

## Visão geral

<table>
<tr>
<td valign="top" width="25%"><b>Agente e Chat</b><br/>Dois modos, raciocínio em streaming, Council Mode (até 5 modelos, até 5 tentativas em erro), Orquestra e subagentes, ACP (Antigravity, Codex, Gemini CLI, Claude Code), checkpoints persistentes e rollback em 1 clique.</td>
<td valign="top" width="25%"><b>Espaço e ferramentas</b><br/>Repo Explorer + Git diff, Workspace Studio, navegador integrado do agente (CDP), Computer Use, MCP Hub (27 presets), Skills unificadas em todos os modos.</td>
<td valign="top" width="25%"><b>Conhecimento e voz</b><br/>Cadernos, Mapa conceitual, Biblioteca, busca global, Markdown/KaTeX/Mermaid, voz offline (<code>tinyasr</code>) e TTS, 12 temas, 9 idiomas de interface.</td>
<td valign="top" width="25%"><b>Núcleo compartilhado</b><br/>Sidecar <code>devx serve</code> e armazenamento <code>~/.devx/</code> compartilhados com a CLI <code>devx</code>, além de sincronização criptografada com o DevX Android.</td>
</tr>
</table>

## Download e instalação

Baixe os instaladores mais recentes diretamente no GitHub Releases:

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`):** `.exe` (instalador NSIS) ou `.msi`
- **Linux (`amd64` e `arm64`):** `.AppImage` ou `.deb`

O DevX Desktop verifica atualizações em segundo plano ao iniciar via `desktop-latest/latest.json`. Quando uma nova versão está disponível, uma notificação aparece no canto superior direito e você pode baixar e instalar pelo app em **Configurações → Sobre**.

## Arquitetura

- **`desktop/app/`** — Interface React + Vite + TypeScript + Zustand (modos Agente e Chat, Markdown/KaTeX/Mermaid, `highlight.js`, 12 temas, 9 idiomas de interface).
- **`desktop/src-tauri/`** — Camada Rust do Tauri 2 (bandeja do sistema, deep links `devx://`, instância única, inicialização automática, diálogos nativos, drag-and-drop, voz offline `tinyasr`, ponte Computer Use, atualizador do GitHub Releases e ciclo de vida do sidecar).
- **`resources/core/` (sidecar)** — Bundles ESM minificados (`esbuild`) para `devx serve` e o worker de sessões rodando no Portable Node.js 22 LTS embutido.

A CLI `devx` e o `DevX Desktop` compartilham o mesmo núcleo `devx serve` e armazenamento `~/.devx/`, e suportam sincronização remota criptografada com o **DevX Android**.

## Desenvolvimento e build

A partir da raiz do repositório:

```bash
# Instalar dependências
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# Preparar o sidecar Node.js (usa o node do sistema em desenvolvimento local)
npm --prefix desktop run fetch:node

# Build do sidecar + verificação TypeScript + bundle do frontend
npm --prefix desktop run build

# Executar testes unitários do frontend
npx vitest run --root desktop/app --config vite.config.ts

# Executar testes unitários do atualizador em Rust
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# Iniciar servidor de desenvolvimento do frontend
npm --prefix desktop run dev
```

## Releases e atualizações automáticas

O workflow `.github/workflows/desktop-release.yml` compila instaladores para Linux (`.AppImage`, `.deb`) e Windows (`.exe`, `.msi`) em tags `desktop-v*` ou `workflow_dispatch`, e atualiza `desktop-latest/latest.json`.

O atualizador embutido verifica `desktop-latest/latest.json` ao abrir e instala atualizações em **Configurações → Sobre**.

O plugin de atualização assinada do Tauri é opcional e vem desativado por padrão:
- `desktop/src-tauri/tauri.conf.json` define `bundle.createUpdaterArtifacts: false` e deixa `plugins.updater.pubkey` vazio.
- Com `pubkey` vazio, o `tauri-plugin-updater` não é registrado nos builds de release.
- Para ativar artefatos assinados do Tauri Updater, gere um par de chaves Tauri, defina `plugins.updater.pubkey`, mude `bundle.createUpdaterArtifacts` para `true` e adicione `TAURI_SIGNING_PRIVATE_KEY` (e opcionalmente `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) nos secrets do GitHub Actions.

## Documentação

- Especificações de arquitetura e protocolos: [`spec/`](spec/)
- Componentes de terceiros e licenças: [`NOTICE`](NOTICE)
- README principal do projeto: [Português](../README_pt.md)
