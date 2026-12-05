# Упаковка, сборка и дистрибуция DevX Desktop (`desktop/spec/packaging.md`)

Документ фиксирует технические решения по упаковке ядра `devx` в sidecar для **Tauri 2**, CI/CD-пайплайну в GitHub Actions, интеграции с CLI (`devx app ...`) и обходу платформенных ограничений Linux и Windows.

> **Контекст целевых платформ:** на первом этапе поддерживаются **Linux (`x86_64`, `aarch64`)** и **Windows (`x86_64`)**. Поддержка macOS планируется на последующих этапах.

---

## 1. Анализ ядра `devx` и выбор формата sidecar для Tauri 2

### 1.1. Аудит текущего репозитория `devx`

Перед выбором способа упаковки проведён аудит `package.json`, `tsconfig.json`, `scripts/copy-assets.js` и исходников `src/`:

1. **Модульная система и версия Node.js:**
   - В `package.json` задано `"type": "module"` и `"engines": { "node": ">=20.0.0" }`.
   - В `tsconfig.json` используется `"target": "ES2022"`, `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`.
   - Матрица CI (`.github/workflows/ci.yml`) тестирует проект на **Node 20.x, 22.x и 24.x**.

2. **Зависимости и нативные аддоны (C++/N-API):**
   - В `package.json` перечислены ровно **9 runtime-зависимостей**:
     `@clack/prompts`, `@inquirer/prompts`, `commander`, `marked`, `marked-terminal`, `mqtt`, `picocolors`, `qrcode-terminal`, `ws`.
   - Проверка `package-lock.json` и `node_modules` подтверждает: **нативных `.node`-модулей и `binding.gyp` в production-зависимостях нет**. Нативные бинарники в локальном `node_modules` (`@rolldown/binding-*`, `lightningcss-*`) приходят исключительно из `devDependencies` (`vitest`). Пакет `ws` работает на чистом JS (опциональные нативные `bufferutil` / `utf-8-validate` не установлены и не требуются).
   - Более того, значительная часть runtime-зависимостей (`@clack/prompts`, `@inquirer/prompts`, `commander`, `marked`, `marked-terminal`, `picocolors`, `qrcode-terminal`) нужна только интерактивному TUI/CLI и не используется в серверной части (`devx serve` / `remote`), которой фактически требуются в основном стандартная библиотека Node (`node:http`, `node:net`, `node:crypto`, `node:child_process`, `node:fs`), `ws` и `mqtt`.

3. **Использование `import.meta.url`, динамических импортов и статических ресурсов:**
   - Обнаружены **8 точек** с `import.meta.url`:
     - 4 загрузчика JSON-каталогов (имеют fallback на `process.cwd()` и пользовательские обновления в `~/.devx/`):
       - `src/core/models.ts` → `model-limits.json` (~227 КБ)
       - `src/core/prices.ts` → `price-catalog.json` (~339 КБ)
       - `src/core/vision.ts` → `vision-catalog.json` (~113 КБ)
       - `src/core/capabilities.ts` → `reasoning-catalog.json` (~187 КБ)
     - `src/cli/updater.ts` → читает `../../package.json` для определения версии и проверяет `.git` в корне.
     - `src/remote/autostart.ts` и `src/remote/cli.ts` → вычисляют путь `../../bin/devx.js` для запуска `spawn(process.execPath, [entry, 'remote', 'daemon'])`.
     - **`src/remote/host.ts`** → `workerEntry = () => process.env.DEVX_WORKER_ENTRY || fileURLToPath(new URL('./worker-main.js', import.meta.url))`.
   - **Скрытая особенность данных:**
     - Список провайдеров `src/cli/providers.ts` (`ALL_PROVIDERS`) уже скомпилирован в TS-массив, поэтому `src/cli/providers.json` в рантайме не читается.
     - Локали `src/core/locales/*.ts` (9 языков, ~236 КБ исходников) подключены статическими импортами в `src/core/i18n.ts`.
     - Динамические `import()` встречаются только со статическими литералами путей (`../remote/cli.js`, `../remote/phones.js`, `../core/repomap.js`, `./daemon.js`) и полностью разрешаются бандлером.

4. **Критическая архитектурная особенность: `child_process.fork()` на каждую сессию:**
   - В `src/remote/host.ts` функция `spawnProcessWorker` запускает **отдельный дочерний процесс** на каждую открытую сессию агента:
     ```ts
     fork(workerEntry(), [], {
       cwd,
       stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
       env: { ...process.env, DEVX_REMOTE_WORKER: '1' },
     });
     ```
   - Это принципиальное требование безопасности и изоляции: каждая сессия работает в собственном `cwd` проекта с изолированным `SessionRuntime` и общается с хостом по Node IPC (`process.send` / `process.on('message')`).
   - Следовательно, любой формат sidecar обязан корректно поддерживать запуск изолированного worker-процесса с Node IPC и передачей произвольного `cwd`.

---

### 1.2. Сравнение вариантов упаковки sidecar

| Критерий | Вариант A: Portable Node.js (`externalBin`) + бандл JS (`resources/`) | Вариант B: Node.js SEA (Single Executable Application) | Вариант C: `bun build --compile` | Вариант D: `pkg` / `@yao-pkg/pkg` |
| --- | --- | --- | --- | --- |
| **Совместимость с `devx`** | **100%** — тот же V8 и Node API, что и в CLI/CI | **Высокая** (~98%), но требует рефакторинга `fork()` и `import.meta.url` | **Средняя** — возможны расхождения в IPC `fork()`, named pipes (`\\.\pipe\...`), `mqtt`/`ws` | **Низкая** — `vercel/pkg` заброшен; `@yao-pkg/pkg` конфликтует с ESM и `import.meta.url` |
| **`fork(worker)` с IPC** | Работает из коробки через `DEVX_WORKER_ENTRY=<resources>/worker.mjs` | `fork('./worker-main.js')` падает; нужен self-fork (`--worker`) или извлечение во временный файл | `fork()` работает только через self-fork; IPC в compiled-бинарнике исторически менее стабилен | Ломается на виртуальной ФС `/__snapshot__/` при ESM |
| **Работа с JSON-каталогами (~866 КБ)** | Лежат в `resources/` рядом с `serve.mjs` либо встроены в бандл | Нужен `node:sea` `getAsset()` или статический импорт при бандлинге | Встраиваются бандлером при замене `readFileSync` на статический `import` | Виртуальная ФС с патченным `fs` |
| **Размер на диске (не сжатый)** | ~95–110 МБ (`node` Linux) / ~75–85 МБ (`node.exe` Win) + ~2.5 МБ бандл/JSON | ~95–110 МБ (Linux) / ~75–90 МБ (Windows) | **~55–70 МБ** (всё в одном файле) | ~90–110 МБ |
| **Добавка к установщику (сжатый)** | **~35–42 МБ** | ~35–45 МБ | **~25–30 МБ** | ~35–45 МБ |
| **RAM (host + 3 активных worker'а)** | ~180–240 МБ RSS (~45–60 МБ на процесс) | ~180–240 МБ RSS | **~120–170 МБ RSS** (JSC легче V8 на ~20–35%) | ~180–240 МБ RSS |
| **Кросс-сборка Linux ARM64** | **Тривиальная** — скачать официальный архив `node-v22-linux-arm64` | Сложнее — без `useCodeCache` или нужен нативный ARM64-раннер | **Тривиальная** (`--target=bun-linux-arm64`) | Нужны prebuilt-базы под ARM64 |
| **Подпись кода Windows (SmartScreen)** | **`node.exe` уже подписан OpenJS Foundation** — подпись сохраняется | **`postject` ломает подпись `node.exe`** — sidecar становится неподписанным | Генерируется неподписанный `.exe` | Генерируется неподписанный `.exe` |
| **Риски сопровождения** | Минимальные (один рантайм в CLI и Desktop) | Умеренные (особенности `postject` + SEA API) | Высокие (два разных JS-рантайма; Bun не тестируется в `ci.yml`) | Высокие (зависимость от неофициального форка) |

### 1.3. Итоговая рекомендация по sidecar

**Рекомендация для DevX Desktop: Вариант A — Portable Node.js 22 LTS (`externalBin`) + минифицированный JS-бандл через `esbuild` (`resources/`).**

Почему это лучший инженерный выбор на данном этапе:
1. **Нулевой риск рассинхронизации с CLI:** `devx` тестируется и работает на Node.js LTS. Наличие единого рантайма исключает ситуацию, когда `mqtt`, `ws`, `AbortSignal.timeout` или Windows named pipes (`\\.\pipe\devx-remote-<user>`) ведут себя по-разному в терминале и в Desktop.
2. **Нативная поддержка `spawnProcessWorker`:** в `src/remote/host.ts` уже предусмотрена переменная `DEVX_WORKER_ENTRY`. Tauri-оболочка запускает `node <resources>/core/serve.mjs` с `DEVX_WORKER_ENTRY=<resources>/core/worker.mjs` — изоляция сессий по рабочим каталогам работает без костылей с распаковкой скриптов в `/tmp`.
3. **Сохранение Authenticode-подписи на Windows:** официальный бинарник `node.exe` от OpenJS Foundation имеет доверенную цифровую подпись. При использовании Node.js SEA (`postject`) или `bun build --compile` подпись либо удаляется, либо отсутствует, что вызывает срабатывание Windows Defender / SmartScreen на вложенном sidecar-процессе.
4. **Простая кросс-подготовка под Linux `aarch64`:** в CI не нужно запускать код на ARM64 только ради генерации V8 code cache; достаточно положить официальный бинарник `node` для `linux-arm64` в `src-tauri/binaries/node-aarch64-unknown-linux-gnu`.

> **Когда пересматривать выбор:**
> - **Node.js SEA** имеет смысл рассмотреть позже только для отдельной задачи — распространения standalone-бинарника `devx` CLI без установленного Node.js (при условии замены `fork(workerEntry())` на self-re-exec `fork(process.execPath, ['--worker'])` и перехода `updater.ts` на `DEVX_VERSION`).
> - **`bun build --compile`** несовместим с текущим принципом «единый рантайм с минимальными рисками» до тех пор, пока Bun не будет добавлен в основную матрицу тестов `ci.yml` (включая e2e-тесты `remote` IPC и Windows named pipes).
> - **`pkg` / `@yao-pkg/pkg`** отвергнут как устаревший и несовместимый с ESM-архитектурой `devx`.

### 1.4. Необходимые доработки при сборке бандла ядра

Чтобы JS-бандл в `resources/core/` корректно работал и в CLI-режиме, и внутри Desktop sidecar (не меняя поведение CLI):
1. **Две точки входа для `esbuild` (формат ESM `.mjs`):**
   - `serve.mjs` — сервер ядра (`devx serve`), включающий хост-логику (`src/remote/host.ts`), локальный RPC/WS-шлюз, управление сессиями, чатами и синхронизацией.
   - `worker.mjs` — точка входа `src/remote/worker-main.ts` для изолированных дочерних сессий.
   - При желании 4 JSON-каталога (`model-limits.json`, `price-catalog.json`, `vision-catalog.json`, `reasoning-catalog.json`) копируются в `resources/core/` рядом с `serve.mjs` и `worker.mjs` — тогда существующий `path.dirname(fileURLToPath(import.meta.url))` в `models.ts`, `prices.ts`, `vision.ts`, `capabilities.ts` находит их без изменения кода.
2. **Определение версии без `../../package.json`:**
   - В `src/cli/updater.ts` функция `getCurrentVersion()` читает `../../package.json` через `import.meta.url`. При работе из `resources/core/serve.mjs` этот файл отсутствует (либо будет возвращён fallback `'1.0.0'`). Необходимо добавить fallback на константу `DEVX_VERSION` из `src/core/types.ts` (который `scripts/check-release.js` и так проверяет на совпадение с `package.json`).
3. **Изоляция самообновления CLI:**
   - При наличии переменной окружения `DEVX_DESKTOP=1` sidecar не должен запускать `npm install -g termux-dev` / `git pull` из `updater.ts` — обновления Desktop полностью управляются Tauri Updater (и CLI-командой `devx app update`).
4. **Конфигурация `tauri.conf.json` (Tauri 2):**
   - `bundle.externalBin`: `["binaries/node"]` (Tauri автоматически ожидает суффиксы target triple: `node-x86_64-unknown-linux-gnu`, `node-aarch64-unknown-linux-gnu`, `node-x86_64-pc-windows-msvc.exe`).
   - `bundle.resources`: `["resources/core/*"]`.

5. **Токен ядра и политика хранения (сведено со спецификациями `core-api.md` и `sync.md`):**
   - `devx serve` записывает порт, PID и 256-битный токен в `~/.devx/serve.json` (права `0600` / DACL текущего пользователя); Rust-оболочка передаёт `{ wsUrl, token }` в React по Tauri IPC.
   - **API-ключи провайдеров** остаются в `~/.devxrc.json` (`0600`), чтобы терминальный `devx` работал по SSH и без GUI-keyring; системный keyring хранит мастер-ключ синхронизации (`SRK`).
   - **Хранилище режима чата и поиск (v1):** JSON-файлы в `~/.devx/` + чистый JS-поиск без SQLite.

---

## 2. Сборки, релизы и CI/CD (GitHub Actions)

### 2.1. Изоляция от релизного цикла CLI

Сейчас в `.github/workflows/` работают два workflow:
- `ci.yml` — сборка, тесты и `check-release.js` на push/PR в `main`.
- `publish.yml` — публикация npm-пакета `termux-dev` по тегам **`v*`** через OIDC Trusted Publishing.

Чтобы разработка и релизы Desktop не ломали цикл CLI:
1. **Отдельный workflow проверки Desktop (`.github/workflows/desktop-ci.yml`):**
   - Триггер `on: push` / `pull_request` (ветки `desktop`, `main`) с фильтром **`paths`**:
     ```yaml
     paths:
       - 'desktop/**'
       - 'src/core/**'
       - 'src/remote/**'
       - 'src/providers/**'
       - 'src/tools/**'
       - 'src/mcp/**'
       - 'src/permissions/**'
       - 'src/prompts/**'
       - '.github/workflows/desktop-ci.yml'
     ```
   - Запускает `npm ci && npm test` (в корне, для проверки ядра), `cargo check` / `cargo test` в `desktop/src-tauri`, `tsc --noEmit && vite build` в `desktop/app`, а также сборку sidecar-бандла.
2. **Отдельный релизный workflow Desktop (`.github/workflows/desktop-release.yml`):**
   - Триггер **только на теги `desktop-v*`** (например, `desktop-v0.1.0`) и `workflow_dispatch`:
     ```yaml
     on:
       workflow_dispatch:
       push:
         tags:
           - 'desktop-v*'
     ```
   - Таким образом, теги `v*` по-прежнему публикуют только CLI в npm, а теги `desktop-v*` собирают только DevX Desktop.

### 2.2. Матрица сборки и артефакты

| Платформа / Runner | Target Triple | Выходные пакеты | Примечания по сборке |
| --- | --- | --- | --- |
| **Linux x64** (`ubuntu-22.04`) | `x86_64-unknown-linux-gnu` | **AppImage** (`.AppImage` + `.AppImage.tar.gz` + `.sig`), **`.deb`** | Использовать **Ubuntu 22.04** (glibc 2.35), а не `ubuntu-latest` (24.04, glibc 2.39), иначе собранный бинарник и AppImage не запустятся на Debian 12, Ubuntu 22.04 и многих стабильных дистрибутивах. |
| **Linux ARM64** (`ubuntu-24.04-arm` или кросс-таргет) | `aarch64-unknown-linux-gnu` | **AppImage**, **`.deb`** | Использовать GitHub-hosted ARM64 runner (`ubuntu-24.04-arm`) либо Docker-контейнер на базе Debian Bookworm / Ubuntu 22.04 arm64 с QEMU для сохранения совместимости по `glibc`. |
| **Windows x64** (`windows-latest`) | `x86_64-pc-windows-msvc` | **NSIS (`.exe` installer)** + **`.msi`** + `.sig` | Оба формата собираются в одном шаге через `--bundles nsis,msi`. |

Системные пакеты, устанавливаемые в Linux-job до запуска Tauri:
```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  build-essential \
  curl \
  wget \
  file \
  libxdo-dev \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  patchelf
```

### 2.3. Автообновление Tauri 2 (`updater`) и проблема коллизии тегов

В Tauri 2 механизм автообновления работает через плагин `tauri-plugin-updater` и подписанный манифест `latest.json` (ключи генерируются командой `tauri signer generate`).

**Критическая проблема общего репозитория:**
В `apvcode/Termux-Dev` уже публикуются релизы CLI с тегами `v2.x.x`. Если в `tauri.conf.json` указать стандартный URL GitHub `https://github.com/apvcode/Termux-Dev/releases/latest/download/latest.json`, то **любой новый CLI-релиз `v2.1.6` переключит GitHub-указатель `/releases/latest` на себя**, где нет `latest.json`, и автообновление Desktop сломается.

**Решение:**
- Публиковать релиз Desktop как GitHub Release под тегом `desktop-vX.Y.Z`, но при каждом релизе Desktop **дополнительно обновлять фиксированный служебный тег/релиз `desktop-latest`** (либо загружать единый `latest.json` в релиз `desktop-latest` с прямыми URL на ассеты в `desktop-vX.Y.Z`, либо хостить `latest.json` на GitHub Pages ветки `gh-pages`).
- В `desktop/src-tauri/tauri.conf.json`:
  ```json
  {
    "bundle": {
      "createUpdaterArtifacts": true
    },
    "plugins": {
      "updater": {
        "pubkey": "<PUBLIC_SIGNING_KEY>",
        "endpoints": [
          "https://github.com/apvcode/Termux-Dev/releases/download/desktop-latest/latest.json"
        ]
      }
    }
  }
  ```
- Секреты GitHub Actions: `TAURI_SIGNING_PRIVATE_KEY` и `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Без `TAURI_SIGNING_PRIVATE_KEY` `tauri-action` не создаст `.sig`-файлы и updater отклонит пакет.
- Формат `latest.json` включает платформы `linux-x86_64`, `linux-aarch64`, `windows-x86_64` с полями `url` (на `.AppImage.tar.gz` / `-setup.nsis.zip` / `.msi.zip` или прямые бинарные апдейтеры Tauri 2) и `signature` (содержимое `.sig`).

### 2.4. Публикация в AUR (`devx-desktop-bin`)

После успешного создания GitHub Release `desktop-vX.Y.Z` отдельный шаг CI (только при `startsWith(github.ref, 'refs/tags/desktop-v')` и наличии секрета `AUR_SSH_PRIVATE_KEY`) обновляет пакет **`devx-desktop-bin`** в AUR.

Использование `-bin` (распаковка готового `.deb` для `x86_64` и `aarch64`) избавляет пользователей Arch Linux от долгой компиляции Rust + Node/Vite локально.

**Шаблон `desktop/packaging/aur/PKGBUILD`:**
```bash
pkgname=devx-desktop-bin
pkgver=0.1.0
pkgrel=1
pkgdesc="Desktop UI for DevX AI coding assistant and chat workspace"
arch=('x86_64' 'aarch64')
url="https://github.com/apvcode/Termux-Dev"
license=('MIT')
depends=('webkit2gtk-4.1' 'gtk3' 'libayatana-appindicator' 'libnotify' 'openssl')
provides=('devx-desktop')
conflicts=('devx-desktop')
options=('!strip')

source_x86_64=("${pkgname}-${pkgver}-amd64.deb::https://github.com/apvcode/Termux-Dev/releases/download/desktop-v${pkgver}/DevX-Desktop_${pkgver}_amd64.deb")
source_aarch64=("${pkgname}-${pkgver}-arm64.deb::https://github.com/apvcode/Termux-Dev/releases/download/desktop-v${pkgver}/DevX-Desktop_${pkgver}_arm64.deb")
sha256sums_x86_64=('SKIP')
sha256sums_aarch64=('SKIP')

package() {
  bsdtar -xf data.tar.* -C "${pkgdir}/"
}
```
*(В CI `pkgver` и `sha256sums_*` подставляются автоматически по скачанным `.deb`, генерируется `.SRCINFO` через `makepkg --printsrcinfo` в контейнере Arch Linux, после чего коммит пушится в `ssh://aur@aur.archlinux.org/devx-desktop-bin.git`.)*

---

## 3. Интеграция с CLI (`devx app ...`)

В `src/cli/index.ts` (рядом с перехватом `process.argv[2] === 'remote'`) добавляется обработчик `devx app <subcommand>`, делегирующий в лениво загружаемый модуль `src/cli/app.ts` (чтобы не замедлять обычный старт терминального `devx`).

### 3.1. Подкоманды

| Команда | Назначение | Поведение |
| --- | --- | --- |
| `devx app status` | Проверка установки | Показывает установленную версию Desktop, путь к бинарнику, способ установки (`deb`, `appimage`, `aur`, `nsis`, `msi`), наличие обновлений (по `latest.json`) и статус подключения к `devx serve`. |
| `devx app install` | Установка Desktop из терминала | Загружает последний релиз из `desktop-latest/latest.json` (или GitHub Release `desktop-v*`) для текущей ОС/архитектуры, проверяет SHA-256 / подпись, устанавливает (на Windows по умолчанию NSIS `*-setup.exe` per-user без UAC; `.msi` остаётся для ручного скачивания) и регистрирует `.desktop` / `devx://`. На Arch Linux может предложить `yay -S devx-desktop-bin` / `paru -S devx-desktop-bin`. |
| `devx app open [path]` | Запуск / открытие папки | Разрешает `[path]` (по умолчанию `.`) в абсолютный путь (`path.resolve`), проверяет наличие установленного `DevX Desktop` и открывает проект в приложении (или предлагает `devx app install`, если не установлено). |
| `devx app update` | Обновление Desktop | Сверяет текущую версию с `desktop-latest/latest.json`. При пользовательском AppImage / NSIS выполняет обновление; при системном `.deb` / AUR скачивает `.deb` (с `pkexec apt install` / `sudo dpkg -i`) или подсказывает команду пакетного менеджера (`paru -Syu devx-desktop-bin`). |
| `devx app uninstall` | Удаление Desktop | Удаляет пользовательскую установку (`~/.local/opt/devx-desktop`, `~/.local/bin/devx-desktop`, `.desktop`) или запускает деинсталлятор NSIS/MSI (`UninstallString` из реестра Windows); при `.deb`/AUR выводит команду `sudo apt remove` / `sudo pacman -R`. Папка `~/.devx` с чатами и настройками **не затрагивается**. |

### 3.2. Расположение установленного бинарника и обнаружение

#### Linux
1. **Системная установка (`.deb` / AUR `devx-desktop-bin`):**
   - Бинарник: `/usr/bin/devx-desktop`
   - Ресурсы и sidecar (если настроено в Tauri bundle): `/usr/lib/DevX Desktop/` (или `/usr/lib/devx-desktop/`)
   - Ярлык и URL-схема: `/usr/share/applications/devx-desktop.desktop`
2. **Пользовательская установка (`devx app install`, без `sudo`):**
   - AppImage: `~/.local/opt/devx-desktop/DevX-Desktop.AppImage` (`chmod +x`)
   - CLI-обёртка / симлинк: `~/.local/bin/devx-desktop` (при необходимости с передачей env-переменных совместимости)
   - Ярлык и `devx://`: `~/.local/share/applications/devx-desktop.desktop` (плюс `update-desktop-database ~/.local/share/applications` и `xdg-mime default devx-desktop.desktop x-scheme-handler/devx`)
   - Иконка: `~/.local/share/icons/hicolor/256x256/apps/devx-desktop.png`
3. **Порядок поиска CLI:** `which devx-desktop` → `/usr/bin/devx-desktop` → `~/.local/bin/devx-desktop` → `~/.local/opt/devx-desktop/DevX-Desktop.AppImage`. Метаданные пользовательской установки кэшируются в `~/.devx/desktop-install.json`.

#### Windows
1. **NSIS (по умолчанию в Tauri 2, per-user без UAC):**
   - Каталог установки: `%LOCALAPPDATA%\DevX Desktop\` (`devx-desktop.exe`, `uninstall.exe`, `resources\`)
   - Реестр: `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\DevX Desktop` (`DisplayVersion`, `InstallLocation`, `UninstallString`)
   - Deep-link схема `devx://`: `HKCU\Software\Classes\devx\shell\open\command`
2. **MSI (per-machine, требует UAC):**
   - Каталог установки: `%ProgramFiles%\DevX Desktop\devx-desktop.exe`
   - Реестр: `HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\{GUID}`
3. **Порядок поиска CLI:** чтение `HKCU` / `HKLM` через `reg query` (или PowerShell без окна) → проверка `%LOCALAPPDATA%\DevX Desktop\devx-desktop.exe` → `%ProgramFiles%\DevX Desktop\devx-desktop.exe`.

### 3.3. Передача аргументов и `devx app open .`

Для надёжной работы в обоих сценариях (холодный старт и уже запущенное окно, в том числе свёрнутое в системный трей) применяется **двойной механизм** на базе Tauri-плагинов **`tauri-plugin-single-instance`** + **`tauri-plugin-deep-link`**:

1. **Прямой запуск с CLI-аргументами (основной способ для `devx app open [path]`):**
   - `devx app open .` запускает найденный бинарник (detached, `stdio: 'ignore'`) с флагом:
     `devx-desktop --open-cwd /abs/path/to/project`
   - Если `DevX Desktop` ещё не запущен — Rust-оболочка парсит `--open-cwd` при старте и передаёт его во фронтенд.
   - Если `DevX Desktop` уже запущен (или свернут в трей) — `tauri-plugin-single-instance` перехватывает второй запуск, передаёт `argv` первому экземпляру, разворачивает/фокусирует главное окно и отправляет событие `desktop://open-cwd` во фронтенд.
   - **Преимущество перед чистым `xdg-open devx://...`:** не зависит от работоспособности D-Bus/XDG-порталов на минимальных оконных менеджерах Linux (i3, Sway, Hyprland) и передаёт путь с произвольными Unicode/пробелами без потерь.
2. **Deep-link URI `devx://` (для браузера, терминальных гиперссылок, уведомлений и QR):**
   - Поддерживаемые маршруты:
     - `devx://open?cwd=<encodeURIComponent(path)>`
     - `devx://session/<sessionId>`
     - `devx://chat/<chatId>`
   - Настраивается в `tauri.conf.json` (`plugins.deep-link.desktop.schemes = ["devx"]`) и перехватывается тем же `tauri-plugin-single-instance` (`deep-link` integration).

---

## 4. Платформенные подводные камни

### 4.1. Windows: SmartScreen и подпись кода

При скачивании неподписанного `.exe`/`.msi` браузер помечает файл флагом **Mark-of-the-Web (MotW)**, и Windows SmartScreen показывает блокирующий экран *"Windows protected your PC"*.

**Поэтапная стратегия:**
1. **Этап разработки и ранних релизов (без сертификата):**
   - В документации и выводе `devx app install` явно предупредить о первом запуске через *"More info → Run anyway"*.
   - Примечание: установка через CLI (`devx app install` с `fetch` в Node.js) не добавляет Zone.Identifier (MotW), в отличие от скачивания через браузер, поэтому пользователь, ставящий приложение через `devx app install`, не сталкивается с блокировкой браузерного MotW на самом установщике (хотя Windows Defender SmartScreen при первом запуске неизвестного `.exe` всё равно может проверять репутацию бинарника).
   - **Важный плюс Portable `node.exe`:** сам sidecar-рантайм `node.exe` уже подписан OpenJS Foundation, поэтому внутренние вызовы sidecar не вызовут подозрений у SmartScreen/AV.
2. **Этап 8 (релизная полировка — внедрение подписи кода):**
   - Локальные `.pfx`-сертификаты с exportable-ключом больше не выдаются стандартными УЦ (требуется HSM / облачная подпись). Актуальные варианты для Tauri:
     - **SignPath Foundation** (*рекомендуется для open-source, у `devx` лицензия MIT*): бесплатная облачная HSM-подпись для OSS-проектов через GitHub Actions (`signpath/github-action-submit-signing-request`). Минус: в UAC отображается издатель *SignPath Foundation*.
     - **Azure Trusted Signing** (ранее Artifact Signing): низкая подписка (~$9.99/мес), показывает имя собственной организации/разработчика, простая интеграция через `azure/trusted-signing-action` или `signCommand` в `tauri.conf.json`. Ограничение: строгая верификация личности/юрлица (для компаний часто требуют от 3 лет истории, для индивидуальных разработчиков доступ зависит от региона).
   - **Обязательное правило пайплайна подписи:** собирать без бандла (`tauri build --no-bundle`), подписывать `devx-desktop.exe` (при необходимости — и внешние бинарники), затем собирать `.msi`/NSIS-установщик и подписывать сам итоговый установщик.

### 4.2. Linux: Wayland, WebKitGTK, NVIDIA и системные зависимости

Начиная с WebKitGTK 2.42+, включён аппаратный рендерер **DMA-BUF**. На системах с **Wayland** (Hyprland, KDE Plasma, GNOME) и **проприетарными драйверами NVIDIA** это массово вызывает критические сбои:
- полностью белый/пустой экран при запуске;
- падение с `Gdk-Message: Error 71 (Protocol error) dispatching to Wayland display`;
- ошибки `AcceleratedSurfaceDMABuf was unable to construct a complete framebuffer` или `DRM_IOCTL_NVIDIA_GEM_ALLOC_NVKMS_MEMORY failed`;
- артефакты рендеринга GTK4/GSK (`GSK_RENDERER`).

**Защитный механизм в `desktop/src-tauri/src/main.rs`:**
Не стоит безусловно отключать DMA-BUF всем пользователям (на Intel/AMD под Wayland это снижает плавность скролла). Вместо этого в самом начале `main()`, **до вызова `tauri::Builder` и инициализации GTK/WebKit**, выполняется точечная проверка среды:

1. **Автодетект проблемной конфигурации (NVIDIA + Linux):**
   - Проверить наличие файла `/proc/driver/nvidia/version`, `/sys/module/nvidia` или `/dev/nvidia0`.
   - Если обнаружен проприетарный драйвер NVIDIA и пользователь не задал переменную вручную (`std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()`):
     - Установить `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
     - Если активен Wayland (`WAYLAND_DISPLAY` задан) — при необходимости также выставить `__NV_DISABLE_EXPLICIT_SYNC=1` (или `GSK_RENDERER=gl` при артефактах GTK).
2. **Аварийный CLI-флаг `--software-render` (и пункт в CLI `devx app open --software-render`):**
   - Выставляет `WEBKIT_DISABLE_DMABUF_RENDERER=1`, `WEBKIT_DISABLE_COMPOSITING_MODE=1` и `GSK_RENDERER=cairo`, что гарантирует запуск окна даже на экзотических драйверах/ВМ.
3. **Системные зависимости и трей:**
   - В `.deb` Tauri 2 автоматически прописывает зависимость на `libwebkit2gtk-4.1-0`, `libgtk-3-0` и `libayatana-appindicator3-1`.
   - Для **AppImage**: в отличие от старых версий `linuxdeploy`, системные `libwebkit2gtk-4.1` и драйверы Mesa/GL не запаковываются внутрь AppImage (ожидаются от хост-ОС). Документировать это в README для пользователей минимальных дистрибутивов.
   - **Системный трей на GNOME:** в GNOME Shell по умолчанию отключена поддержка AppIndicator; иконка в трее отображается только при установленном расширении *AppIndicator and KStatusNotifierItem Support*. При отсутствии трея (или ошибке его создания) приложение **не должно падать** — закрытие окна в этом случае должно корректно завершать процесс или оставлять понятный статус, а ошибка `TrayIconBuilder` должна логироваться без `panic!`.
