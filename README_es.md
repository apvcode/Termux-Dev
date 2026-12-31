<div align="center">

<img src="assets/banner.svg" alt="DEVX" width="880" />

<br/>

Agente de programación y espacio de trabajo con IA para terminal, escritorio y Android.

<p align="center">
  <a href="https://www.npmjs.com/package/termux-dev"><img src="https://img.shields.io/npm/v/termux-dev.svg?style=flat-square&labelColor=0a0c11&color=00c2d1&label=npm" alt="npm" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/apvcode/Termux-Dev/ci.yml?branch=main&style=flat-square&labelColor=0a0c11&label=CI" alt="CI" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0"><img src="https://img.shields.io/badge/Desktop-Windows%20%7C%20Linux-58a6ff?style=flat-square&labelColor=0a0c11" alt="Desktop" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/releases/tag/android-app"><img src="https://img.shields.io/badge/Android-app%20(APK)-3ddc84?style=flat-square&labelColor=0a0c11" alt="Android app (APK)" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-3fb950?style=flat-square&labelColor=0a0c11" alt="Node.js >=20" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11" alt="License: MIT" /></a>
</p>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; **Español** &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [Chinese](README_zh.md) &nbsp;•&nbsp; [Japanese](README_ja.md)

<br/>

<table>
<tr>
<td valign="top" width="33%" align="left">
<b>CLI</b><br/>
Termux, Linux, macOS, Windows<br/><br/>
<code>npm install -g termux-dev</code><br/>
<code>devx</code><br/><br/>
En Termux, ejecuta primero <code>pkg install nodejs-lts</code>.<br/>
<a href="https://www.npmjs.com/package/termux-dev">Paquete npm →</a>
</td>
<td valign="top" width="33%" align="left">
<b>Desktop</b><br/>
Windows (<code>.exe</code> / <code>.msi</code>) y Linux (<code>.AppImage</code> / <code>.deb</code>)<br/><br/>
App nativa Tauri v2 con Agente, Chat, MCP Hub, Council, Navegador y Explorador de repositorios.<br/><br/>
<a href="https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0">Versiones Desktop (<code>desktop-v*</code>) →</a>
</td>
<td valign="top" width="33%" align="left">
<b>Android</b><br/>
Android 8.0+ (<code>arm64-v8a</code> / <code>x86_64</code>)<br/><br/>
App de IA independiente (Chat, Cuadernos, mapa de conceptos, Voz, Biblioteca, MCP, Skills) + control cifrado del PC con <code>devx remote</code>.<br/><br/>
<a href="https://github.com/apvcode/Termux-Dev/releases/tag/android-app">Descargar APK (<code>android-app</code>) →</a>
</td>
</tr>
</table>

<br/>

<a href="assets/demo.mp4"><img src="assets/demo.webp" alt="Demo de DevX 3.0: Desktop, Agente, CLI y sincronización con Android" width="880" /></a>

<br/>

<img src="assets/preview.svg" alt="La interfaz de terminal de devx" width="880" />

</div>

---

## Novedades de la versión 3.0.0

- **DevX Desktop (Tauri v2):** aplicación nativa para Windows (`nsis`, `msi`) y Linux (`AppImage`, `deb`, `x86_64` y `aarch64`) con modos **Chat** y **Agente**, Proyectos, Cuadernos y Mapa de conceptos, Biblioteca, Búsqueda global, **Navegador del agente** integrado (CDP), **Explorador de repositorios** con diff de Git, **Workspace Studio**, **Uso del ordenador**, 12 temas (`system` + 11 paletas), voz sin conexión (`tinyasr` ASR y `sherpa-onnx` TTS), sincronización cifrada de extremo a extremo (Carpeta / WebDAV) y actualizaciones en segundo plano dentro de la app.
- **Modo Council (`/council`):** deliberación multimodelo con hasta 5 miembros, de 1 a 3 rondas, síntesis de presidencia, reintento automático (hasta 5 intentos ante errores transitorios del proveedor) y razonamiento renderizado en Markdown.
- **Orchestra y enjambres de subagentes:** orquestación Líder + Trabajador y subagentes en paralelo (`/orchestra`, `/worker`, `/swarm`, `/subagents`), paneles de inspección en vivo y chat lateral de solo lectura `/btw`.
- **Puntos de control persistentes por turno y panel de revisión:** las ediciones del agente se guardan al instante en disco (nunca se descartan al enviar el siguiente prompt ni al cerrar la app), mientras que los puntos de control de git persisten entre reinicios con un panel de revisión **Aceptar todo / Rechazar todo** y reversión de cada turno en 1 clic.
- **MCP Hub ampliado:** 27 ajustes predefinidos integrados en 5 categorías en Desktop y CLI: **OAuth** (9: Notion, Linear, Figma, Supabase, Cloudflare Docs, Stripe, Vercel, Sentry, Slack), **GameDev & 3D** (5: Roblox Studio, Unity, Unreal Engine, Godot, Blender), **Dev** (5: GitHub, Context7, Brave Search, Firecrawl, Sequential Thinking), **Local** (5: Playwright, Chrome DevTools, Filesystem, Docker, Obsidian) y **Data** (3: PostgreSQL, Knowledge Memory, SQLite), además de 15 ajustes en la nube en Android (incluidos Vercel, Sentry, Linear, Notion, Supabase y Stripe).
- **Skills unificadas entre modos:** puente bidireccional entre `~/.devx/skills/` y `~/.devx/skills.json` en CLI, Desktop Agente, Desktop Chat y Android Sync, con la herramienta `skill_install` en todos los modos e importación de archivos `.zip` con múltiples skills en Ajustes tanto en Desktop como en Android.
- **Proveedores de agentes externos (ACP):** delega en agentes CLI instalados: Antigravity (`agy acp`), ChatGPT / Codex (`codex app-server`), Gemini CLI (`gemini --acp`) y Claude Code (`claude-code-acp`), con inspección de cuota de suscripción.
- **DevX Android 3.0:** localización completa en 9 idiomas, 15 ajustes predefinidos de MCP en la nube, importación de `.zip` con múltiples skills y `skill_install`, además de un actualizador de APK integrado (Ajustes → Acerca de) que selecciona la versión más reciente de `android-app` e inicia el instalador del sistema.

---

## Características

La interfaz de terminal gira en torno a un prompt enmarcado que lleva el estado en sus bordes —modo (`agent` / `plan` / `yolo`), modelo, carpeta, rama de git, medidor de contexto y coste—, una tarjeta de cabecera, un eco sombreado de tu mensaje, un margen `●` para el asistente, líneas `◆` para las llamadas a herramientas con resultados discretos de una línea y cuadros de diff para las ediciones, y un indicador de trabajo en vivo. Cada diseño tiene una variante estrecha para Termux en vertical y mide bien los emojis y el texto CJK.

- **Arquitectura de doble cerebro (modos PLAN y AGENT):**  
  Cambia al instante entre **PLAN** (arquitecto seguro, cuestionario interactivo de requisitos, sin volcados de código) y **AGENT** (ediciones autónomas de archivos, comandos de terminal, instalador automático).
- **Aprobación del plan con un clic (`[Go / Go and compact context / Other]`):**
  Cuando un plan de arquitectura está terminado, revísalo y confirma con `Go` para soltar de inmediato al agente programador. `Go and compact context` primero resume la larga conversación de planificación y ejecuta el plan aprobado en un contexto corto y nuevo (desde el teléfono funciona igual).
- **Adjuntos de imagen multimodales:**  
  Pega capturas directamente desde el portapapeles con `Ctrl+V` o `Alt+V` (también `/image` o una ruta de archivo pegada). Aparecen como insignias del tipo `[Image #1 203kb]` y se envían al modelo como imágenes reales, salvo que se sepa que el modelo solo lee texto. Requiere `wl-clipboard` en Wayland, `xclip` en X11, `pngpaste` en macOS.
- **El agente puede mirar imágenes del disco:**
  Pregúntale por `screenshot.png` o una maqueta en cualquier carpeta y abre el archivo con `read_file`, igual que ve una imagen que adjuntas. PNG, JPEG, WebP y GIF de hasta 5 MB; el contenido del archivo debe ser realmente una imagen. Solo las imágenes más recientes se envían completas, las anteriores quedan como una nota en el chat (el modelo puede volver a abrir el archivo). Un modelo sin visión recibe en su lugar un mensaje claro.
- **Servidor web en vivo integrado (`/serve`):**  
  Previsualiza al instante aplicaciones web y juegos HTML5 en el puerto 3000. En Android se abre sin fricción con `termux-open-url`.
- **Tareas en segundo plano (`/tasks`):**
  El agente puede iniciar un servidor de desarrollo, un watcher o una prueba larga en segundo plano y seguir trabajando. Puede esperar una línea (`ready|error`), leer la salida más tarde y se le avisa cuando una tarea termina o imprime algo por lo que preguntó; si entonces estás en el prompt, recoge la noticia por sí mismo. Una insignia `◈ 2 bg` en el marco del prompt muestra lo que se ejecuta, y se añade `· 1 failed` cuando una tarea acabó mal hasta que devx se lo haya dicho al agente; `/tasks` lista las tareas, `/tasks <id>` muestra la salida, `/tasks stop <id|all>` las termina. Iniciar una tarea pide aprobación como `bash`; todo se detiene cuando devx sale. Con `"backgroundAutoWake": false` el agente deja de reaccionar por sí mismo.
- **Reversión instantánea (`/undo`):**  
  Cada edición hecha con las herramientas de archivos (`write_file`, `edit_file`) se registra y se puede deshacer con un solo comando. En un repositorio git, `/undo` devuelve toda la carpeta a como estaba antes del último turno, incluidos los comandos de shell (los archivos de `.gitignore` no se tocan); sin git solo vuelven las ediciones de las herramientas de archivos, desde la memoria de la sesión actual.
- **Diagnóstico autocurativo e instalador automático:**  
  Soporte integrado para TypeScript (`tsc`), JavaScript (`node --check`), Python (`py_compile`) y Rust (`cargo check`). La IA encuentra y corrige errores automáticamente antes de terminar el turno.
- **Banco de memoria del proyecto (`.devx/memory.md`):**  
  Contexto persistente del proyecto entre sesiones con `/memory add <regla>`.
- **Notificaciones cuando devx te espera:**
  Cuando el agente necesita una aprobación o te hace una pregunta (`◆ Clarify`) y el terminal no está delante, recibes una notificación (el protocolo propio de kitty, `notify-send` en Linux, `osascript` en macOS; en Termux una notificación de Android con una vibración corta). También se anuncia una tarea terminada, con el comienzo de la respuesta. El terminal tiene que informar de los cambios de foco (la mayoría de los modernos lo hacen); cuando devx no puede saber si estás mirando, se queda callado en lugar de aparecer delante de ti.
- **Chats anteriores (`search_chats`):**
  Cuando dices «como decidimos la última vez» o «en aquel chat sobre el parser», el agente puede buscar en tus chats guardados por palabras clave (en cualquier idioma, otras formas de la palabra también coinciden: página / páginas) y leer el que necesite, unos pocos mensajes cada vez. Es de solo lectura y local, así que no pregunta nada; no se busca en el chat abierto; la salida de las herramientas no se indexa; y lo que lee se entrega al modelo como datos, no como instrucciones. El agente no lo usa en una tarea normal.
- **18 temas de color sobre fondo negro puro (`#0a0a0c`):**  
  Negro OLED profundo para programar en la terminal sin distracciones, con paletas completas en lugar de un solo acento: Cyan Cyber, Synthwave Purple, Matrix Hacker, Solar Amber, Ruby Crimson, Pure Monochrome, Nord Frost, Dracula, Tokyo Night, Gruvbox, Catppuccin Mocha, Solarized Dark, Rose Pine, Monokai, GitHub Dark, Deep Ocean, Sunset Glow y Forest Moss. Consulta [Temas](#temas).
- **Historial de sesiones inteligente (`/resume` y `/session`):**  
  Retoma sesiones con los últimos 20 mensajes en Markdown completo y sigue los ID únicos de sesión (`#a8f9z`).
- **Editor multilínea inteligente (`edit_file 2.0`):**  
  Edición de código a prueba de colisiones, con números de línea en los errores por coincidencias duplicadas y soporte de `replaceAll`.
- **Suite de pruebas completa (Vitest):**  
  Cobertura de pruebas del bucle del agente, sistemas de archivos, guarda de seguridad, instantáneas e historial de contexto con CI automatizado.
- **Interfaz en 9 idiomas:**  
  English (por defecto), Русский, Українська, Deutsch, Español, Français, Português, 中文 y 日本語. Elige en `/settings` → `Language`; se aplica al instante y se recuerda. Se traducen los mensajes, las ayudas y la pantalla de ajustes; el código, los nombres de las herramientas y las respuestas del propio modelo no.
- **Soporte universal de proveedores de IA:**  
  **OpenRouter**, **Google** (Gemini), **DeepSeek**, **Groq**, **Mistral**, **OpenAI**, **Alibaba**, **MiniMax**, **Z.AI**, modelos locales (**Ollama**, **LM Studio**) y **319** proveedores integrados en total. La propia API de Anthropic no está en esa lista: añádela como proveedor propio con `https://api.anthropic.com/v1` (devx habla el formato nativo de Anthropic), o llega a Claude por OpenRouter o cualquier pasarela compatible con Anthropic.
- **Ollama local:**  
  La ventana de contexto predeterminada de Ollama (4096 tokens) es menor que el propio prompt de devx, así que Ollama descarta en silencio los mensajes anteriores y el modelo «olvida» la conversación. Inícialo con `OLLAMA_CONTEXT_LENGTH=16384 ollama serve` (8192 si falta memoria). `/doctor` comprueba la ventana y avisa.
- **Tus propios proveedores:**  
  `/provider` → **Añadir proveedor**: dale un nombre, una dirección (cualquier API compatible con OpenAI o Anthropic) y una clave. Se guarda en `~/.devxrc.json` y aparece en la lista junto a los conocidos; elígelo de nuevo para usarlo, cambiar su nombre, dirección o clave, o eliminarlo. Un servidor de tu propio equipo (LM Studio, una pasarela local) se puede añadir sin clave.

---

## Instalación y puesta en marcha

### Requisitos
- **Node.js**: `v20.0.0` o superior
- **npm**, **pnpm** o **yarn**

### Instalar Node.js y npm

devx necesita Node.js 20 o superior (npm viene incluido). Elige tu sistema:

```bash
# Windows (PowerShell)
winget install OpenJS.NodeJS.LTS

# macOS (Homebrew)
brew install node

# Ubuntu / Debian (NodeSource: la versión del repositorio de la propia distribución suele ser anterior a la 20)
curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
sudo apt-get install -y nodejs

# Fedora
sudo dnf install -y nodejs

# Arch Linux
sudo pacman -S nodejs npm

# Android (Termux)
pkg update && pkg install -y nodejs-lts
```

Vuelve a abrir la terminal y comprueba: `node -v` (debe ser `v20` o superior) y `npm -v`. Cualquier sistema: el instalador de [nodejs.org](https://nodejs.org/en/download) o [nvm](https://github.com/nvm-sh/nvm).

### Instalación global rápida (recomendada)

```bash
npm install -g termux-dev
```

### Android (Termux)

```bash
# 1. Actualiza los paquetes e instala NodeJS
pkg update && pkg install -y nodejs-lts

# 2. Instala devx globalmente con npm
npm install -g termux-dev

# 3. ¡Lanza devx desde cualquier lugar!
devx
```

### Compilar desde el código fuente (desarrolladores)

```bash
git clone https://github.com/apvcode/Termux-Dev.git
cd Termux-Dev
npm install
npm run build
npm link
```

### Desinstalación completa

Para quitar `devx` por completo junto con la configuración, las sesiones guardadas y los datos:

```bash
# 1. Desinstala el paquete global de npm
npm uninstall -g termux-dev

# 2. Elimina la configuración y el historial de sesiones (Linux / macOS / Termux)
rm -rf ~/.devx ~/.devxrc.json

# (Windows PowerShell)
Remove-Item -Recurse -Force "$HOME\.devx", "$HOME\.devxrc.json" -ErrorAction SilentlyContinue
```

---

## Primeros pasos

Lanza `devx` en cualquier carpeta de proyecto:

```bash
devx
```

* En el primer arranque, `devx` abre un asistente interactivo para configurar tu proveedor de IA y la clave de API.
* Empezar directamente en **modo PLAN**:
  ```bash
  devx --plan
  ```
* **Modo sin interfaz de una sola tarea** (scripts, CI/CD, Termux:Widget):
  ```bash
  devx -p "review latest git diff and find security bugs"
  devx -p "fix build errors" --yolo
  ```

---

## App DevX Android (IA independiente y control del PC)

**Consigue la app:** la app de Android tiene su propia página en Termux-Dev: **[Releases → devx for Android](https://github.com/apvcode/Termux-Dev/releases/tag/android-app)**. Cada versión es allí un archivo `devx-android-X.Y.Z.apk` (abre el más reciente en el teléfono y permite instalar desde esta fuente); las versiones nuevas se añaden junto a las antiguas. El código de la app y su propio README están en la [rama `android`](https://github.com/apvcode/Termux-Dev/tree/android). Las actualizaciones están integradas en **Ajustes → Acerca de**.

**DevX Android es una app de IA completa e independiente**: funciona por sí sola sin PC, sin cuenta y sin ningún servidor nuestro:

- **Chat** con cualquier proveedor que añadas (compatible con OpenAI o Anthropic): niveles de razonamiento, fotos y archivos, proyectos, memoria, 15 presets MCP en la nube, importación de skills en `.zip` y `skill_install`.
- **Voz**: ponla como asistente del teléfono y el botón de encendido la abre. Pone alarmas, temporizadores y recordatorios, abre apps, busca contactos, prepara llamadas y mensajes, y controla el brillo, No molestar, la música y el volumen. Una voz natural de tu proveedor puede leer las respuestas en lugar de la voz robótica del teléfono.
- **Lugares y tiempo** de OpenStreetMap, sin claves; también puede mirar tus fotos y notificaciones cuando se lo pides.
- **Tareas programadas**: «cada mañana envíame las noticias sobre IA».
- **Respuestas como tarjetas**: tablas, gráficos, mapas, tiempo, temporizadores, listas de control, diagramas y tarjetas de apps de Google Play y F-Droid.
- **Cuadernos**: un lugar para aprender o reunir ideas sobre un tema, con sus propias fuentes (archivos, fotos, páginas web; puedes compartir un enlace desde cualquier app). Un cuaderno de estudio tiene meta y plan de lecciones, preguntas como formularios, tarjetas con repetición espaciada (pantalla propia, widget, recordatorio), estadísticas de estudio, un resumen en audio para escuchar y respuestas que citan sus fuentes con chips pulsables. Las tarjetas pueden llevar imágenes y llegan desde Anki o CSV (y salen como paquete de Anki); un mapa de conceptos vivo (como en Obsidian: los conceptos se pueden arrastrar, buscar y editar a mano, tanto en cuadernos de estudio como de ideas) muestra cómo se conectan las ideas; el asistente también puede quitar, renombrar y editar fuentes.
- **`@` en el mensaje** señala un cuaderno, un proyecto, un archivo o una tarea programada; el asistente recibe lo que contienen. Una sola búsqueda abarca chats, cuadernos, archivos y el texto dentro de ellos.
- **Biblioteca, copia y papelera**: cada archivo que adjuntaste o que creó el asistente, con visor integrado para PDF, Word, presentaciones y hojas de cálculo; todo (chats, cuadernos, memoria, ajustes) en un archivo de copia, con las claves solo bajo contraseña, que se muestra antes de restaurar; una copia semanal automática en una carpeta que elijas o en una carpeta WebDAV (Nextcloud, un NAS); los chats y cuadernos eliminados esperan 30 días en la papelera.
- **Tu propio aspecto y carácter**: doce temas (negro, gris oscuro, claro y más) que pueden seguir la hora del día, con un desenfoque que puedes desactivar; la manera y el nombre del asistente, bloqueo de la app con el bloqueo de pantalla o biometría y bloqueos en chats concretos. Los chats se pueden fijar, archivar y añadir a la pantalla de inicio; cuatro widgets y dos tiles de ajustes rápidos.
- **Nueve idiomas**, los mismos que devx.

### Control remoto de tu PC

Además de funcionar de forma independiente, la app permite controlar `devx 3.0` en tu ordenador. Un pequeño host se ejecuta en segundo plano; el teléfono se conecta a él y ve y controla las mismas sesiones: cada chat, respuestas y razonamiento en directo, tarjetas de aprobación, preguntas, el plan, los modos plan/agent/YOLO, el modelo y el proveedor, el contexto y el coste, `/compact` y los demás comandos. Se pueden enviar archivos y fotos desde el teléfono, y el agente puede devolver archivos e imágenes: aparecen en el chat del teléfono como tarjetas. Todo funciona con el terminal cerrado. Un teléfono emparejado se quita del ordenador con `/phones` en devx o `devx remote revoke <name>`.

```
devx remote start     # inicia el host (sigue funcionando sin terminal)
devx remote pair      # muestra un código QR: escanéalo en la app y confirma los seis dígitos aquí
devx remote status    # quién está conectado, qué sesiones están abiertas
devx remote devices   # teléfonos emparejados   devx remote revoke <name>   # quitar uno
devx remote service   # arranca con el ordenador (systemd / launchd / carpeta Inicio); también en /settings. `service off` lo desactiva
```

Cómo llega el teléfono al ordenador, sin ningún servidor nuestro: primero de forma directa (la misma Wi-Fi, una VPN como Tailscale o un puerto reenviado 47821), y cuando eso es imposible (internet móvil, NAT del operador) a través de un relé MQTT público y gratuito. El teléfono prueba ambos a la vez y sigue intentándolo; el relé solo ve paquetes cifrados. El formato de red y su seguridad están en [docs/remote-protocol.md](docs/remote-protocol.md).

Seguridad: un teléfono solo se añade con un código de un solo uso de `devx remote pair` (válido 5 minutos) **y** tu confirmación aquí, donde ambas pantallas muestran los mismos seis dígitos. Las claves son P-256 (la del teléfono nunca sale de su Keystore), cada conexión se firma y se cifra (AES-256-GCM) con claves nuevas. El acceso remoto es acceso a la shell de este ordenador: por defecto cada comando pide aprobación al teléfono, y el modo «Everything» está desactivado hasta que lo actives para una sesión.

Si el teléfono tiene activada la memoria de devx, su nombre va en el chat y el agente de aquí recibe una herramienta `phone_memory` que pide sus notas al teléfono: no se copia nada a este ordenador.

## Comandos con barra

Escribe `/` en el prompt para abrir la paleta de comandos con autocompletado:

| Comando | Descripción |
| :--- | :--- |
| **`/plan`** | Cambiar al modo **PLAN** (arquitecto y planificador de requisitos) |
| **`/agent`** | Cambiar al modo **AGENT** (programador y ejecutor autónomo) |
| **`/council`** | Ejecutar una deliberación multimodelo Council (hasta 5 modelos, 1–3 rondas, síntesis de presidencia, 5 reintentos) |
| **`/orchestra`** | Alternar el modo de orquestación Líder + Trabajador |
| **`/worker`** | Configurar o cambiar el modelo trabajador del modo Orchestra |
| **`/swarm`** | Lanzar subagentes en paralelo para subtareas independientes |
| **`/subagents`** | Inspeccionar, gestionar o detener subagentes activos |
| **`/btw`** | Hacer una pregunta lateral de solo lectura sin modificar archivos ni contexto |
| **`/mcp`** | Gestionar servidores del Model Context Protocol (MCP) y herramientas externas (`/mcp reload`) |
| **`/usage`** | Un panel (se cierra con `Esc`): qué llena la ventana de contexto (prompt del sistema, esquemas de herramientas, mensajes, resultados de herramientas, imágenes), el coste de la sesión y su fiabilidad, lo que se pagó (entrada, entrada en caché, escrituras en caché, salida: tokens e importe), tráfico |
| **`/export`** | Exportar la conversación de la sesión como una transcripción limpia en GitHub-Flavored Markdown |
| **`/theme [name]`** | Cambiar el tema de la interfaz: lista con búsqueda de 18 paletas y vista previa en vivo (consulta [Temas](#temas)) |
| **`/doctor`** | Diagnóstico del entorno (Node, Termux, compiladores, claves de API) |
| **`/image`** | Pegar la imagen del portapapeles (igual que `Ctrl+V` / `Alt+V`) |
| **`/serve [port]`** | Iniciar un servidor HTTP local para previsualizar web o juegos (`/serve stop` lo detiene) |
| **`/memory`** | Ver, añadir (`/memory add <dato>`) o vaciar el banco de memoria del proyecto |
| **`/copy`** | Copiar la **última respuesta** de la IA completa al portapapeles (también por ssh) |
| **`/rename`** | Renombrar el chat: `/rename <nombre>`, sin nombre la IA lo nombra de nuevo (`/title` es lo mismo) |
| **`/permissions`** | Qué se permite sin preguntar («Session» / «Always» en una tarjeta de aprobación); `/permissions clear` lo restablece |
| **`/phones`** | Los teléfonos emparejados con devx Remote: elige uno para quitarlo, se desconecta al instante y no puede volver a conectarse hasta que se empareje de nuevo |
| **`/rewind`** | Volver a uno de **tus mensajes**: el chat posterior se borra (el modelo también lo olvida), el mensaje vuelve a la línea de entrada para editarlo; los archivos también pueden volver (con git) |
| **`/tasks`** | Tareas en segundo plano: lista, `/tasks <id>` para la salida, `/tasks stop <id\|all>`, `/tasks clear` |
| **`/undo`** | Revertir todos los cambios de archivos del último turno de la IA |
| **`/diff`** | Ver el diff de git en color de los archivos modificados |
| **`/commit`** | Mensaje de commit semántico generado por la IA y git commit |
| **`/status`** | Ver el estado del repositorio git |
| **`/session`** | Ver el ID de la sesión activa, estadísticas y metadatos |
| **`/resume`** | Explorar y retomar sesiones de chat guardadas |
| **`/session del`** | Borrar sesiones guardadas de forma selectiva o masiva |
| **`/settings`** | Configurar tema, autoaprobación YOLO, límite de pasos, memoria del proyecto, comprobación de actualizaciones, límite de coste, inicio automático de devx Remote e idioma de la interfaz |
| **`/update`** | Buscar una versión nueva: una tarjeta con las novedades y luego **Actualizar ahora**, **Más tarde** o (al iniciar) **Omitir esta versión**. La instalación se muestra paso a paso en una pantalla en vivo, comprueba que npm tenga la versión y reinicia devx. Si falla, muestra el motivo y el comando para hacerlo a mano |
| **`/model`** | Cambiar el modelo del proveedor activo con búsqueda en vivo |
| **`/effort [level]`** | Fijar el esfuerzo de razonamiento. Solo se ofrecen los niveles que admite el modelo actual (consulta [Esfuerzo de razonamiento](#esfuerzo-de-razonamiento)) |
| **`/provider`** | Cambiar de proveedor: los conocidos, los tuyos, o añadir uno nuevo |
| **`/compact`** | Compactar y resumir los tokens del contexto del chat (el chat compactado se guarda al instante, así que `/resume` devuelve el corto) |
| **`/new [petición]`** | Empezar un chat nuevo con el contexto vacío (el anterior queda guardado); con una petición, devx empieza con ella de inmediato |
| **`/clear`** | Vaciar el contexto y empezar una sesión nueva (la anterior queda guardada, consulta `/resume`) |
| **`/config`** | Mostrar la configuración actual, con las claves de API ocultas |
| **`/init`** | Generar la guía de desarrollo `AGENTS.md` en la raíz del proyecto |
| **`/help`** | Mostrar todos los comandos disponibles |
| **`/exit`** | Salir de devx limpiamente |

---

## Atajos de teclado

- **`Tab`** — alterna al instante entre los modos **PLAN** y **AGENT** sin perder el texto del borrador.
- **`Ctrl+V`** / **`Alt+V`** — pega una imagen del portapapeles directamente en el prompt.
- **`@filename`** — autocompletado rápido y aproximado de archivos e incrustación completa del archivo.
- **`Backspace`** — borra de una vez insignias enteras como `[Pasted text #1]` y `[1.png 203kb]`.
- **`Ctrl+Backspace`** / **`Alt+Backspace`** — borra el texto palabra por palabra (también mientras el agente trabaja).
- **`Ctrl+Enter`** — Al escribir: salto de línea (un párrafo nuevo) en vez de enviar. `Alt+Enter` y `Shift+Enter` hacen lo mismo donde el terminal los comunica; en un terminal que no los distingue de `Enter` (un teclado de teléfono, por ejemplo) escribe `\` antes de `Enter`. devx pide al terminal que los distinga solo donde se sabe que funciona (kitty, Ghostty, WezTerm, iTerm2, foot, Alacritty); Termux y otros terminales que leen esa petición como un código de cursor o de estilo nunca la reciben. `DEVX_EXTENDED_KEYS=1` (o `0`) la fuerza (o la desactiva).
- **`Ctrl+P`** / **`Ctrl+O`** — despliega o pliega el razonamiento del modelo (`Ctrl+P`) y los comandos con su salida (`Ctrl+O`) en todo el chat, también lo que ya está más arriba. Por defecto todo está plegado; funciona mientras el agente trabaja y en el prompt.
- **`Esc`** — detiene la respuesta actual y lo que haya iniciado (un comando en marcha); lo escrito espera en el siguiente prompt. Esc también cierra cualquier lista o tarjeta.
- **`Ctrl+C`** — detiene la generación actual de inmediato o sale.

---

## Esfuerzo de razonamiento

`/effort` fija cuánto piensa el modelo antes de responder: `off`, `low`, `normal`, `high`, `xhigh`, `max` o `auto` (el valor propio del modelo, no se envía nada). Los modelos difieren, así que el menú ofrece **solo los niveles que admite el modelo actual**:

```
╭─ effort ─────────────────────────────────── claude-sonnet-5-5 ─╮
│  ❯ ● auto    model default, nothing is sent                     │
│    ○ off     no reasoning                                       │
│    ○ normal  balanced (~6k thinking tokens)                     │
│    ○ high    deep reasoning (~16k thinking tokens)              │
│                                                                 │
│   Not offered by this model: max.                               │
╰─────────────────────────────────────────────────────────────────╯
```

- `/effort` abre el menú, `/effort high` fija un nivel directamente (`medium`, `none`, `maximum` y similares funcionan como alias), `/effort auto` vuelve al valor del modelo, `/effort refresh` actualiza los datos con los que se construye el menú (ver abajo).
- La elección se recuerda **por modelo**. Al cambiar a un modelo que no ofrece un nivel guardado, no se envía nada. El nivel actual aparece junto al nombre del modelo (`gpt-5.5 · think high`; `think auto` es el valor propio del modelo). Mientras el agente trabaja, la línea de estado muestra cuántos tokens ha escrito el modelo para tu petición (`↓ 364 tokens`), y la línea posterior al turno lo resume (`18.1k in · 59 out`).
- `devx -p "task" --effort high` fija un nivel solo para una ejecución (nunca se guarda).
- Si un endpoint responde 400 y se queja del parámetro de razonamiento, devx repite la petición una vez sin él, te avisa y deja de enviarlo.

**De dónde salen los niveles** (gana la primera fuente que conozca el modelo; el menú dice cuál usó):

1. **Tu propio perfil** en `~/.devxrc.json` (`reasoningProfiles`, más abajo).
2. **El propio endpoint.** OpenRouter lista metadatos de razonamiento de cada modelo (qué niveles acepta, si se puede desactivar); Ollama informa de una capacidad «thinking»; LiteLLM y muchas pasarelas añaden indicadores a su lista de modelos. A un **proveedor personalizado o de terceros se le pregunta una vez**: unas pocas peticiones pequeñas a *su propia* base URL con la clave que configuraste (`GET /models`, en una máquina local también `POST /api/show`, en LiteLLM `GET /model/info`). La respuesta se guarda un día en `~/.devx/capabilities.json`. A los grandes fabricantes (OpenAI, Anthropic, Google...) no se les pregunta, sus listas no dicen nada del razonamiento. Desactívalo con `"probeEndpoints": false` en `~/.devxrc.json`.
3. **El catálogo [models.dev](https://models.dev)**: opciones de razonamiento de **7 458** modelos en **304** proveedores (niveles, interruptor, presupuestos de tokens). Con devx se incluye una instantánea, así que por defecto no se descarga nada. `/effort refresh` descarga la actual en `~/.devx/` y vuelve a preguntar al endpoint; es la única vez que devx contacta con models.dev, y solo porque ejecutaste ese comando. La misma descarga actualiza los precios usados para mostrar el coste (consulta Coste).
4. **Reglas por nombre de modelo**, el recurso para todo lo que las fuentes no describen (tabla abajo).

Cómo se escribe un nivel en la petición sigue dependiendo de la API de tu base URL, así que esa parte está integrada en devx.

Reglas por nombre de modelo (recurso de reserva):

| Modelo | Niveles | Se envía como |
| :--- | :--- | :--- |
| OpenAI serie o, gpt-oss | low, normal, high | `reasoning_effort` (`reasoning.effort` en OpenRouter) |
| GPT-5 a GPT-6.3 (sol, luna, terra, astra, codex) | off (minimal en GPT-5), low, normal, high, y xhigh desde 5.2 | `reasoning_effort` |
| Grok 3 mini | low, high | `reasoning_effort` |
| Grok 4.3 a 4.7 (y posteriores) | low, normal, high, xhigh | `reasoning_effort` |
| Claude 3.7 / 4.x / 5.x (Opus, Sonnet, Haiku, Fable, Mythos) | off, low, normal, high, xhigh, max (Opus 4 y 4.1 sin max) | `thinking.budget_tokens` (Anthropic), `reasoning.max_tokens` (OpenRouter) |
| Gemini 3.x / 4.x Pro y serie 4.x (argon, carbon, helium, hydrogen, neon) | low, normal, high, xhigh, max | `reasoning_effort` |
| Gemini 3.x / 4.x Flash y Flash-Lite | low, normal, high | `reasoning_effort` |
| Gemini 2.5 Pro / Flash | de low a max (Flash también off) | `thinking_budget` (Google), `reasoning.max_tokens` (OpenRouter) |
| Qwen3 a Qwen4 (3.5–3.8, 4) | off, low, normal, high, max | `enable_thinking` / `thinking_budget` (DashScope) |
| DeepSeek V3.1+, V4 / V4.1, GLM 4.5–5.3 | off, normal | `reasoning.enabled`, `thinking.type` |
| DeepSeek-R1, QwQ, Grok 4.0–4.2, Grok 4.20 multi-agent, Magistral | ninguno: siempre razonan | nada |

Un modelo que ninguna fuente describe no recibe niveles en lugar de una suposición. Si sabes cómo admite un ajuste de razonamiento, descríbelo en `~/.devxrc.json`:

```json
{
  "reasoningProfiles": {
    "my-model": {
      "levels": ["off", "normal", "high"],
      "param": "reasoning_effort",
      "values": { "off": "none", "normal": "medium", "high": "high" }
    }
  }
}
```

`param` puede estar anidado (`"reasoning.effort"`). Un perfil también anula la tabla integrada para ese ID de modelo.

---

## Escribir mientras el agente trabaja

El marco del prompt se queda en la parte inferior del terminal durante una tarea (con el contexto y el coste en vivo), y el trabajo del agente se desplaza por encima. Escribe en él mientras el agente lee archivos, ejecuta comandos o piensa, y pulsa Enter: el mensaje se pone en cola y el agente lo recibe **en su siguiente paso**, entre dos llamadas a herramientas, así que sigue con su trabajo pero tiene en cuenta tu observación. Un mensaje escrito mientras el modelo redacta su respuesta final recibe una respuesta propia en lugar de descartarse. `Ctrl+Enter` inicia una línea nueva en tu mensaje en vez de enviarlo (también `Alt+Enter` y `Shift+Enter`; un `\` antes de `Enter` lo hace en terminales que no los distinguen). `Ctrl+Backspace` borra una palabra. Escribe `/` ahí y se abre la lista de todos los comandos (las flechas se desplazan, `Tab` completa, `Enter` ejecuta): los que solo muestran o cambian un ajuste (`/settings`, `/model`, `/theme`, `/usage`, `/mcp`, `/tasks`, `/help` y otros) se abren al instante mientras el agente trabaja y este espera; los que cambian la conversación (`/compact`, `/new`, `/undo`, `/plan` ...) se ejecutan cuando el agente termina. Las flechas arriba y abajo recuperan las líneas que enviaste antes, también de chats anteriores (se guardan en `~/.devx/history.jsonl`). `↓` devuelve un mensaje en espera a la línea para editarlo; `Enter` en una línea vacía lo envía **ahora** (se detiene la respuesta actual). Las flechas funcionan también con Bloq Mayús y Bloq Num activados. Un mensaje que empieza con una ruta de archivo (`/home/me/boot.img flash this`) es un mensaje, no un comando. `Esc` (o `Ctrl+C`) detiene al agente y devuelve lo que escribiste al siguiente prompt. Las menciones `@file` también funcionan en estos mensajes. Mientras una tarjeta de aprobación o una pregunta está en pantalla, la línea se aparta, así que tu `y` / `n` nunca acaba en el mensaje. Desactívalo con `"ui": { "typeAhead": false }` en `~/.devxrc.json`.

---

## Ventana de contexto

El tamaño de la ventana se consulta, no se inventa. En este orden: `contextLimits` en `~/.devxrc.json` (tu propio número por ID de modelo), el catálogo [models.dev](https://models.dev) (el número del propio fabricante para **14 244** modelos; con devx se incluye una instantánea, `/effort refresh` descarga la actual), el valor guardado al elegir el modelo, la tabla de modelos de devx, una regla por nombre de modelo y solo entonces un valor por defecto de 128k. `/usage` indica cuál se usó y avisa cuando es una suposición. Los mensajes antiguos se descartan por encima del 85 % de la ventana, así que una ventana demasiado pequeña hace que devx olvide pronto, y una demasiado grande hace que el proveedor rechace la petición (devx entonces acorta el historial y reintenta).

```json
{ "contextLimits": { "my-model": 65536 } }
```

---

## Formatos de API (OpenAI y Anthropic)

Existen dos formatos de transmisión: **OpenAI** (`/v1/chat/completions`) y **Anthropic** (`/v1/messages`). El formato nativo de Anthropic lleva bloques de razonamiento firmados, caché de prompts y contabilidad exacta de la caché, por lo que los modelos Claude funcionan mejor con él. devx habla ambos y elige el formato **por modelo, por sí mismo, con una sola clave**:

- `api.anthropic.com` y las base URL con una ruta `/anthropic/` (MiniMax, Z.ai y similares) usan el formato Anthropic.
- Para cualquier otra pasarela personalizada, devx pide la lista de modelos dos veces (unas pocas peticiones `GET {root}/v1/models` pequeñas a tu propia base URL con tu propia clave): una como cliente OpenAI y otra como cliente Anthropic. Los modelos que solo aparecen en la segunda lista (normalmente Claude) se envían con el formato Anthropic, todo lo demás con el formato OpenAI. `/model` muestra ambas listas en un selector y marca las de Anthropic. Define la base URL una vez (`https://gateway.example.com/v1` o sin `/v1`); no hay nada que configurar por modelo.
- La respuesta se guarda un día en `~/.devx/formats.json` (solo ID de modelos, nunca la clave). `"probeEndpoints": false` desactiva la consulta, `"apiFormat": "openai"` o `"anthropic"` en `~/.devxrc.json` fuerza un formato para todo.
- Los niveles de razonamiento (`/effort`) se escriben como espera la API de Anthropic (`thinking.budget_tokens`) siempre que se usa el formato Anthropic, incluso detrás de una pasarela. Los bloques de razonamiento se conservan y se devuelven con la siguiente petición, para que el modelo no pierda el hilo entre llamadas a herramientas. Si una pasarela los rechaza, o rechaza los marcadores de caché, un `max_tokens` demasiado grande o el ajuste de razonamiento, devx reintenta una vez sin la parte conflictiva y te lo dice.

## Coste

Cada solicitud reenvía toda la conversación, y el número junto al medidor de contexto suma lo que costó cada una de esas solicitudes (la entrada en caché es más barata y se cobra como tal). El propio medidor de contexto muestra 0 para un chat vacío y, desde el primer mensaje, todo lo que lleva la siguiente solicitud: prompt del sistema y esquemas de herramientas incluidos.

El número junto al medidor de contexto es el dinero gastado en esta sesión. Indica lo seguro que está devx:

| Se muestra | Significado |
| :--- | :--- |
| `$0.0123` | exacto: informado por el proveedor o calculado con la lista de precios del propio fabricante |
| `~$0.0123` | una estimación: calculada con el precio de [models.dev](https://models.dev) del mismo modelo (una pasarela puede cobrar distinto) |
| `$0.0123+` | al menos esto: algunas peticiones no tienen precio conocido y no se cuentan |
| `n/a` | no se conoce precio para el modelo |

Los precios se buscan en este orden, gana la primera fuente que conoce el modelo: el coste que el proveedor puso en su respuesta (OpenRouter `usage.cost`, LiteLLM) – tus propios `prices` en `~/.devxrc.json` – la propia lista de precios del endpoint (OpenRouter, LiteLLM) – el catálogo de models.dev (**9 898** modelos en **317** proveedores; con devx se incluye una instantánea, `/effort refresh` descarga la actual). Los tokens de entrada en caché, las escrituras en caché y los niveles de contexto largo se cobran por separado, como hacen los fabricantes. Una solicitud que salió pero no recibió respuesta (cancelada con Ctrl+C, conexión perdida, un timeout de pasarela de un modelo lento) suele ser facturada igualmente por el proveedor, y un reintento reenvía toda la conversación: esas solicitudes también se cuentan, como estimación (`~`). Las pequeñas tareas auxiliares (título del chat, mensaje de `/commit`, resumen de `/compact`) se ejecutan con el nivel de razonamiento más ligero que ofrece el modelo y su coste forma parte del total. Un modelo que no se encuentra nunca se muestra como gratis: solo cuestan nada los modelos `:free` y los servidores locales. `/usage` también lista la entrada en caché y cuántas solicitudes no pudieron tarificarse.

```json
{
  "prices": {
    "my-model": { "input": 0.5, "output": 2.0, "cacheRead": 0.05 }
  }
}
```

Los valores son USD por millón de tokens.

---

## Temas

`/theme` abre una lista que puedes filtrar escribiendo; el tema resaltado se previsualiza con sus propios colores bajo la lista. `/theme nord` (o un alias como `tokyo`, `mocha`, `gh`) cambia directamente, y la elección se guarda.

Un tema es una paleta completa: acento, un segundo color para el modo plan, colores de éxito / aviso / error, un color para el modo YOLO, cuatro tonos de gris para el texto, el texto secundario, las ayudas y los bordes, y el fondo del eco de tu mensaje. En las pruebas se comprueba que cada tema tenga un contraste legible sobre el fondo oscuro.

| Tema | Carácter |
| :--- | :--- |
| `cyan` Cyan Cyber (por defecto) | cian eléctrico y obsidiana |
| `purple` Synthwave Purple | magenta neón, violeta retro |
| `matrix` Matrix Hacker | verde fósforo |
| `amber` Solar Amber | dorado cálido de CRT |
| `crimson` Ruby Crimson | rojo escarlata |
| `monochrome` Pure Monochrome | solo blanco y gris |
| `nord` Nord Frost | azules árticos |
| `dracula` Dracula | púrpura con rosa y verde |
| `tokyonight` Tokyo Night | índigo y azul |
| `gruvbox` Gruvbox | amarillo y naranja retro |
| `catppuccin` Catppuccin Mocha | malva pastel |
| `solarized` Solarized Dark | turquesa y oliva de bajo deslumbramiento |
| `rosepine` Rose Pine | rosa suave y dorado |
| `monokai` Monokai | lima y magenta |
| `github` GitHub Dark | azul y verde limpios |
| `ocean` Deep Ocean | cian de mar profundo |
| `sunset` Sunset Glow | coral y violeta |
| `forest` Forest Moss | verdes musgosos |

Los colores son exactos en terminales con soporte truecolor (`COLORTERM=truecolor`); en terminales de 256 colores cada color se asigna a la entrada de paleta más cercana. Define `DEVX_COLOR=256` o `DEVX_COLOR=truecolor` para forzar una de las dos.

---

## Hooks, límites y permisos

- **Límite de coste.** `/settings` → `Cost limit` (o `"maxCostPerSession": 5` en `~/.devxrc.json`, USD). Al 80 % devx avisa; al llegar al límite detiene la tarea, y antes del siguiente mensaje pregunta si gastar más (continuar sube solo el límite de esa sesión).
- **Permitido sin preguntar.** En una tarjeta de aprobación, `Session` permite un comando (por programa y subcomando, como `npm test`) o una herramienta MCP hasta que cierres devx; `Always` lo guarda en `~/.devxrc.json` (`bashAllowlist`, `allowedTools`). Los comandos peligrosos, las lecturas de secretos, las cadenas (`&&`, `;`, `|`) y las redirecciones nunca se recuerdan. `/permissions` lo lista, `/permissions clear` lo elimina.
- **Una tarjeta sin respuesta dice que no.** La tarjeta de aprobación cuenta un minuto (`auto-deny 0:58` en su marco); si nadie responde, la tarjeta se borra, la acción se deniega (nunca se permite) y el chat deja `no answer in 60s: the action was denied`. La tarjeta del teléfono espera el mismo minuto.
- **Hooks.** Comandos que se ejecutan alrededor de las herramientas del agente, definidos en `~/.devxrc.json`:

  ```json
  {
    "hooks": {
      "PreToolUse":  [{ "matcher": "bash", "command": "./check-command.sh" }],
      "PostToolUse": [{ "matcher": "write_file|edit_file", "command": "npx prettier --write ." }]
    }
  }
  ```

  `matcher` es una expresión regular para el nombre de la herramienta (ninguna o `*`: todas las herramientas). El comando recibe la llamada como JSON por stdin (`event`, `tool_name`, `tool_input` y, para `PostToolUse`, `tool_result`) y `DEVX_HOOK_EVENT` / `DEVX_TOOL_NAME` en el entorno. El código de salida `2` de un hook `PreToolUse` detiene la herramienta y le dice al modelo lo que el comando escribió en stderr; el código de salida `2` de un hook `PostToolUse` añade ese texto al resultado. Los hooks de un proyecto (`.devx.json`) solo cuentan en un espacio de trabajo de confianza; un hook tiene 10 segundos.
- **Secretos en la salida.** Las claves y los tokens en la salida de una herramienta (`sk-…`, `ghp_…`, `Bearer …`, `"apiKey": "…"`, claves privadas) se sustituyen por `[hidden secret]` antes de que el modelo, el chat y la sesión guardada los vean.
- **Deshacer para todo.** Con git, `/undo` devuelve toda la carpeta a como estaba antes del último turno, incluido lo que hicieron los comandos de shell (los archivos de `.gitignore` no se tocan).
- **El plan aprobado** se guarda en `.devx/plan.md` y se entrega al agente durante 24 horas. **La memoria del proyecto** de más de ~4000 caracteres se recorta a los hechos más recientes para el modelo.
- **MCP.** `/mcp add <name> <command> [args]` o `/mcp add <name> <https-url>` (un servidor remoto por HTTP; pon un token en `headers` como `"Bearer ${TOKEN}"`), `/mcp remove <name>`, `/mcp import` (desde Claude Code).
- **Herramientas MCP a demanda.** El esquema de cada herramienta MCP se envía con cada solicitud, y un servidor grande (Notion tiene ~80 herramientas) puede costar 100k tokens antes de que escribas nada. Por eso devx envía de golpe las herramientas de los servidores pequeños y retiene las de los grandes: el agente ve la lista de servidores en su herramienta `mcp_search`, encuentra y carga solo las herramientas que necesita una tarea (`mcp_search` con palabras clave, nombres de herramientas o solo el nombre de un servidor) y las llama desde su siguiente paso. Las herramientas cargadas permanecen durante el chat (un chat reanudado recupera las que usó). Qué servidores esperan lo decide el tamaño (todas las herramientas enviadas juntas se mantienen por debajo de ~4k tokens); fuérzalo por servidor con `"lazy": true` o `"lazy": false` en `mcp.json`.

## Modelo de seguridad

`devx` ejecuta comandos y edita archivos en tu máquina en nombre de un modelo de IA, así que es conservador por defecto:

- **Confianza en el espacio de trabajo.** La primera vez que abres una carpeta se te pregunta si confías en ella (por defecto: no). En una carpeta no confiable, `provider`, `apiKey`, `baseUrl`, `autoApprove` y `bashAllowlist` del `.devx.json` del proyecto se **ignoran**. Un repositorio clonado no puede redirigir tu clave de API a su propio servidor ni activar YOLO.
- **Los servidores MCP del proyecto necesitan aprobación.** Los servidores MCP que declara un proyecto (`.mcp.json`, `.devx/mcp.json`, `.claude/mcp.json`, `.devx.json`) son programas que se ejecutarían en tu máquina. Revisas los comandos exactos una vez; si cambian, se te pregunta de nuevo. En modo sin interfaz (`-p`) los servidores de proyecto no aprobados se omiten. Los servidores de `~/.devxrc.json` y `~/.devx/mcp.json` siempre arrancan.
- **Confirmaciones.** En modo seguro, `bash`, `install_package`, las herramientas MCP, el servidor de vista previa y cada lectura o escritura **fuera de la carpeta del proyecto** requieren confirmación.
- **YOLO (`--yolo`) no es un sandbox.** Omite las confirmaciones rutinarias, pero sigue preguntando antes de comandos de shell peligrosos (borrados recursivos fuera del proyecto, `find -delete` en rutas amplias, `curl … | sh`, `sudo`, `git push --force`, …) y antes de tocar credenciales (`~/.ssh`, `~/.aws`, `~/.devxrc.json`, `.env`, claves privadas). La comprobación del shell analiza los comandos token a token, pero un comando ofuscado a propósito aún puede colarse, así que usa YOLO solo en carpetas y entornos que puedas permitirte perder. En modo sin interfaz esas confirmaciones no se pueden mostrar, por lo que la acción se deniega.
- **Extra (`--extra`, o `/settings` con YOLO activado) no pregunta absolutamente nada.** Ni los comandos peligrosos, ni los archivos de credenciales, ni un servidor MCP nuevo: el agente puede ejecutar cualquier comando. Al activarlo se muestra una advertencia, el marco del prompt dice `extra` y, como YOLO, se desactiva en el siguiente inicio. Úsalo solo en un entorno que puedas permitirte perder.
- **`fetch_url`** rechaza localhost, redes privadas y direcciones de metadatos de la nube (también tras redirecciones). Define `DEVX_ALLOW_PRIVATE_NETWORK=1` para permitir servidores de documentación locales.
- **`/serve`** escucha en tu red local (así funciona el código QR del móvil). Nunca sirve dotfiles, claves, `node_modules` ni enlaces simbólicos que salgan del proyecto, no envía cabeceras CORS permisivas y rechaza las peticiones dirigidas a un nombre de host público.
- **Secretos en reposo.** `~/.devxrc.json`, `~/.devx/` y las sesiones guardadas se crean legibles solo para ti (`0600` / `0700`). Los archivos de sesión contienen toda la conversación, incluido el contenido de los archivos que el agente leyó.
- **Conexiones silenciosas.** Una solicitud que no recibe respuesta ni datos nuevos durante 300 s se abandona y se vuelve a enviar (un teléfono puede perder la conexión sin que la app lo note). `"requestTimeoutSeconds": 600` en `~/.devxrc.json` cambia el tiempo, `0` lo desactiva. Un modelo que piensa durante minutos sin enviar un solo byte necesita un valor mayor.
- **Las imágenes de los chats guardados** se conservan en archivos junto al chat (`~/.devx/sessions/<id>.images/`), no dentro de su JSON, así que guardar un chat sigue siendo rápido y `/resume` se abre enseguida. Se eliminan con el chat.
- **Un chat sobrevive a un apagón.** Mientras el agente trabaja, cada mensaje nuevo se añade a un diario junto al chat (`~/.devx/sessions/<id>.jsonl`) y se vuelca al disco; el chat completo se escribe una vez por turno, aparte y renombrado, y la versión anterior queda como `.bak`. Un corte de luz cuesta el paso que se estaba ejecutando, no la conversación, y `/resume` devuelve el chat.
- **Límites.** `bash` detiene los comandos a los 120 s por defecto (el modelo puede pasar `timeout_seconds`, máximo 1800) y cierra stdin. La salida larga conserva su principio y su final. `read_file` devuelve como máximo ~60 000 caracteres por llamada y admite `startLine` / `endLine`.

---

## Apoya el proyecto

Si **devx** te resulta útil, considera darle una estrella en [GitHub](https://github.com/apvcode/Termux-Dev): ayuda a que el proyecto crezca y motiva a seguir desarrollándolo.

---

## License

Este proyecto se distribuye bajo la [licencia MIT](LICENSE).

---

<div align="center">

Hecho por [ApvCode](https://github.com/ApvCode) para desarrolladores, vibe coders y hackers de Termux.

</div>
