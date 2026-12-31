<div align="center">

# DevX Desktop

**适用于 Windows 和 Linux 的 DevX 原生桌面应用。**  
基于 **Tauri 2 + React (Vite + TypeScript + Zustand)** 构建，与 CLI 和 Android 应用共享同一个 `devx serve` 核心及 `~/.devx/` 存储。

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; **中文** &nbsp;•&nbsp; [日本語](README_ja.md)

</div>

---

## 一览

<table>
<tr>
<td valign="top" width="25%"><b>Agent 与聊天</b><br/>双模式、流式推理、议会模式（最多 5 个模型，出错自动重试最多 5 次）、编排器与子代理、ACP（Antigravity、Codex、Gemini CLI、Claude Code）、持久化回合检查点与一键回滚。</td>
<td valign="top" width="25%"><b>工作区与工具</b><br/>Repo Explorer + Git diff、Workspace Studio、内置代理浏览器（CDP）、Computer Use、MCP Hub（27 个预设）、跨模式统一 Skills。</td>
<td valign="top" width="25%"><b>知识与语音</b><br/>笔记本、概念图、资源库、全局搜索、Markdown/KaTeX/Mermaid、离线语音（<code>tinyasr</code>）与 TTS、12 套主题、9 种界面语言。</td>
<td valign="top" width="25%"><b>共享核心与同步</b><br/>与 <code>devx</code> CLI 共享 <code>devx serve</code> sidecar 和 <code>~/.devx/</code> 存储，并支持与 DevX Android 加密远程同步。</td>
</tr>
</table>

## 下载与安装

直接从 GitHub Releases 获取最新安装包：

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`)：** `.exe`（NSIS 安装器）或 `.msi`
- **Linux (`amd64` 和 `arm64`)：** `.AppImage` 或 `.deb`

DevX Desktop 会在启动时通过 `desktop-latest/latest.json` 在后台检查更新。发现新版本时，右上角会显示通知，可在 **设置 → 关于** 中直接下载并安装。

## 架构

- **`desktop/app/`** — React + Vite + TypeScript + Zustand 前端界面（Agent 与聊天模式、Markdown/KaTeX/Mermaid、`highlight.js`、12 套主题、9 种界面语言）。
- **`desktop/src-tauri/`** — Tauri 2 Rust 外壳（系统托盘、`devx://` 深链接、单实例、开机自启、原生对话框、拖拽、离线语音 `tinyasr`、Computer Use 桥接、GitHub Releases 更新器、sidecar 生命周期管理）。
- **`resources/core/` (sidecar)** — 使用 `esbuild` 压缩的 ESM 打包产物，包含 `devx serve` 与会话 worker，运行在内置的 Portable Node.js 22 LTS 上。

终端 `devx` CLI 与 `DevX Desktop` 共享同一套 `devx serve` 核心和 `~/.devx/` 存储，并支持与 **DevX Android** 进行加密远程同步。

## 开发与构建

在仓库根目录执行：

```bash
# 安装依赖
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# 准备 Node.js sidecar（本地开发使用系统 node）
npm --prefix desktop run fetch:node

# 构建 sidecar + TypeScript 检查 + 前端打包
npm --prefix desktop run build

# 运行前端单元测试
npx vitest run --root desktop/app --config vite.config.ts

# 运行 Rust 更新器单元测试
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# 启动前端开发服务器
npm --prefix desktop run dev
```

## 发布与自动更新

`.github/workflows/desktop-release.yml` 会在 `desktop-v*` 标签或 `workflow_dispatch` 时构建 Linux（`.AppImage`、`.deb`）与 Windows（`.exe`、`.msi`）安装包，并更新 `desktop-latest/latest.json`。

内置更新器在启动时检查 `desktop-latest/latest.json`，并可在 **设置 → 关于** 中完成应用内更新。

Tauri 签名更新插件为可选功能，默认关闭：
- `desktop/src-tauri/tauri.conf.json` 中设置了 `bundle.createUpdaterArtifacts: false` 且 `plugins.updater.pubkey` 为空。
- 当 `pubkey` 为空时，发布构建不会注册 `tauri-plugin-updater`。
- 如需启用签名更新产物，请生成 Tauri 密钥对，填入 `plugins.updater.pubkey`，将 `bundle.createUpdaterArtifacts` 设为 `true`，并在 GitHub Actions secrets 中添加 `TAURI_SIGNING_PRIVATE_KEY`（可选 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）。

## 文档

- 架构与协议规范：[`spec/`](spec/)
- 第三方组件与许可证：[`NOTICE`](NOTICE)
- 项目主 README：[中文](../README_zh.md)
