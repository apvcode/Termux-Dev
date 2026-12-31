<div align="center">

# DevX Desktop

**Windows / Linux 向け DevX ネイティブデスクトップアプリ。**  
**Tauri 2 + React (Vite + TypeScript + Zustand)** で構築され、CLI および Android アプリと同じ `devx serve` コアと `~/.devx/` ストレージを共有します。

<br/>

[![Windows | Linux](https://img.shields.io/badge/Windows%20%7C%20Linux-x64%20%7C%20arm64-58a6ff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Download v3.0.0](https://img.shields.io/badge/download-v3.0.0-00c2d1?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)
[![Languages: 9](https://img.shields.io/badge/languages-9-4f8cff?style=flat-square&labelColor=0a0c11)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11)](https://github.com/apvcode/Termux-Dev/blob/main/LICENSE)

<br/>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [中文](README_zh.md) &nbsp;•&nbsp; **日本語**

</div>

---

## 概要

<table>
<tr>
<td valign="top" width="25%"><b>エージェント &amp; チャット</b><br/>2 モード、ストリーミング推論、評議会モード（最大 5 モデル、エラー時最大 5 回リトライ）、オーケストラ &amp; サブエージェント、ACP（Antigravity、Codex、Gemini CLI、Claude Code）、永続チェックポイント &amp; ワンクリックロールバック。</td>
<td valign="top" width="25%"><b>ワークスペース &amp; ツール</b><br/>Repo Explorer + Git diff、Workspace Studio、内蔵エージェントブラウザ（CDP）、Computer Use、MCP Hub（27 プリセット）、全モード共通の統合 Skills。</td>
<td valign="top" width="25%"><b>ナレッジ &amp; 音声</b><br/>ノートブック、コンセプトマップ、ライブラリ、グローバル検索、Markdown/KaTeX/Mermaid、オフライン音声（<code>tinyasr</code>）&amp; TTS、12 テーマ、9 言語 UI。</td>
<td valign="top" width="25%"><b>共通コア &amp; 同期</b><br/><code>devx</code> CLI と <code>devx serve</code> sidecar および <code>~/.devx/</code> を共有し、DevX Android との暗号化リモート同期に対応。</td>
</tr>
</table>

## ダウンロード & インストール

最新のインストーラーは GitHub Releases から直接取得できます：

**[Releases → DevX Desktop v3.0.0](https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0)**

- **Windows (`x64`):** `.exe`（NSIS インストーラー）または `.msi`
- **Linux (`amd64` / `arm64`):** `.AppImage` または `.deb`

DevX Desktop は起動時にバックグラウンドで `desktop-latest/latest.json` を確認します。新しいバージョンがある場合は右上に通知が表示され、**設定 → アプリについて** からアプリ内でダウンロード・インストールできます。

## アーキテクチャ

- **`desktop/app/`** — React + Vite + TypeScript + Zustand UI（エージェント / チャットモード、Markdown/KaTeX/Mermaid、`highlight.js`、12 テーマ、9 言語 UI）。
- **`desktop/src-tauri/`** — Tauri 2 Rust シェル（システムトレイ、`devx://` ディープリンク、シングルインスタンス、自動起動、ネイティブダイアログ、ドラッグ＆ドロップ、オフライン音声 `tinyasr`、Computer Use ブリッジ、GitHub Releases アップデーター、sidecar ライフサイクル管理）。
- **`resources/core/` (sidecar)** — `esbuild` で縮小された `devx serve` とセッションワーカーの ESM バンドル。同梱の Portable Node.js 22 LTS で実行されます。

ターミナル版 `devx` CLI と `DevX Desktop` は同じ `devx serve` コアと `~/.devx/` ストレージを共有し、**DevX Android** との暗号化リモート同期に対応しています。

## 開発とビルド

リポジトリのルートから実行します：

```bash
# 依存関係のインストール
npm ci
npm --prefix desktop ci
npm --prefix desktop/app ci

# Node.js sidecar の準備（ローカル開発ではシステム node を使用）
npm --prefix desktop run fetch:node

# sidecar ビルド + TypeScript チェック + フロントエンドバンドル
npm --prefix desktop run build

# フロントエンドのユニットテスト実行
npx vitest run --root desktop/app --config vite.config.ts

# Rust アップデーターのユニットテスト実行
cargo test --lib --manifest-path desktop/src-tauri/Cargo.toml

# フロントエンド開発サーバー起動
npm --prefix desktop run dev
```

## リリースと自動更新

`.github/workflows/desktop-release.yml` が `desktop-v*` タグまたは `workflow_dispatch` をトリガーに Linux（`.AppImage`、`.deb`）および Windows（`.exe`、`.msi`）のインストーラーをビルドし、`desktop-latest/latest.json` を更新します。

内蔵アップデーターは起動時に `desktop-latest/latest.json` をチェックし、**設定 → アプリについて** からアプリ内で更新をインストールします。

Tauri の署名付きアップデータープラグインはオプトインで、デフォルトでは無効です：
- `desktop/src-tauri/tauri.conf.json` では `bundle.createUpdaterArtifacts: false`、`plugins.updater.pubkey` は空に設定されています。
- `pubkey` が空の場合、リリースビルドで `tauri-plugin-updater` は登録されません。
- 署名付き Tauri Updater アーティファクトを有効にするには、Tauri キーペアを生成して `plugins.updater.pubkey` を設定し、`bundle.createUpdaterArtifacts` を `true` に変更して、`TAURI_SIGNING_PRIVATE_KEY`（任意で `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）を GitHub Actions のシークレットに追加してください。

## ドキュメント

- アーキテクチャ & プロトコル仕様：[`spec/`](spec/)
- サードパーティコンポーネント & ライセンス：[`NOTICE`](NOTICE)
- プロジェクトのメイン README：[日本語](../README_ja.md)
