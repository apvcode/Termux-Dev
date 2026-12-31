<div align="center">

<img src="assets/banner.svg" alt="DEVX" width="880" />

<br/>

Agente de programação e espaço de trabalho de IA no Terminal, Desktop e Android.

<p align="center">
  <a href="https://www.npmjs.com/package/termux-dev"><img src="https://img.shields.io/npm/v/termux-dev.svg?style=flat-square&labelColor=0a0c11&color=00c2d1&label=npm" alt="npm" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/apvcode/Termux-Dev/ci.yml?branch=main&style=flat-square&labelColor=0a0c11&label=CI" alt="CI" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0"><img src="https://img.shields.io/badge/Desktop-Windows%20%7C%20Linux-58a6ff?style=flat-square&labelColor=0a0c11" alt="Desktop" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/releases/tag/android-app"><img src="https://img.shields.io/badge/Android-app%20(APK)-3ddc84?style=flat-square&labelColor=0a0c11" alt="Android app (APK)" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-3fb950?style=flat-square&labelColor=0a0c11" alt="Node.js >=20" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11" alt="License: MIT" /></a>
</p>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; [Français](README_fr.md) &nbsp;•&nbsp; **Português** &nbsp;•&nbsp; [Chinese](README_zh.md) &nbsp;•&nbsp; [Japanese](README_ja.md)

<br/>

<table>
<tr>
<td valign="top" width="33%" align="left">
<b>CLI</b><br/>
Termux, Linux, macOS, Windows<br/><br/>
<code>npm install -g termux-dev</code><br/>
<code>devx</code><br/><br/>
No Termux, execute <code>pkg install nodejs-lts</code> primeiro.<br/>
<a href="https://www.npmjs.com/package/termux-dev">Pacote npm →</a>
</td>
<td valign="top" width="33%" align="left">
<b>Desktop</b><br/>
Windows (<code>.exe</code> / <code>.msi</code>) e Linux (<code>.AppImage</code> / <code>.deb</code>)<br/><br/>
App nativo em Tauri v2 com Agent, Chat, MCP Hub, Council, Browser e Repo Explorer.<br/><br/>
<a href="https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0">Versões Desktop (<code>desktop-v*</code>) →</a>
</td>
<td valign="top" width="33%" align="left">
<b>Android</b><br/>
Android 8.0+ (<code>arm64-v8a</code> / <code>x86_64</code>)<br/><br/>
App de IA independente (Chat, Cadernos, mapa de conceitos, Voz, Biblioteca, MCP, Skills) + controle criptografado do PC via <code>devx remote</code>.<br/><br/>
<a href="https://github.com/apvcode/Termux-Dev/releases/tag/android-app">Baixar APK (<code>android-app</code>) →</a>
</td>
</tr>
</table>

<br/>

<a href="assets/demo.mp4"><img src="assets/demo.webp" alt="Demo do DevX 3.0: Desktop, Agent, CLI e sincronização com Android" width="880" /></a>

<br/>

<img src="assets/preview.svg" alt="A interface de terminal do devx" width="880" />

</div>

---

## Novidades da v3.0.0

- **DevX Desktop (Tauri v2):** Aplicativo nativo para Windows (`nsis`, `msi`) e Linux (`AppImage`, `deb`, `x86_64` e `aarch64`) com modos **Chat** e **Agent**, Projetos, Cadernos e Mapa de Conceitos, Biblioteca, Busca Global, **Agent Browser** integrado (CDP), **Repo Explorer** com diff do Git, **Workspace Studio**, **Computer Use**, 12 temas (`system` + 11 paletas), voz offline (`tinyasr` ASR e `sherpa-onnx` TTS), sincronização criptografada de ponta a ponta (Pasta / WebDAV) e atualizações em segundo plano no próprio aplicativo.
- **Modo Council (`/council`):** Deliberação entre múltiplos modelos com até 5 membros, de 1 a 3 rodadas, síntese do presidente, novas tentativas automáticas (até 5 tentativas em erros transitórios de provedores) e raciocínio renderizado em Markdown.
- **Orchestra e enxames de subagentes:** Orquestração Lead+Worker e subagentes paralelos (`/orchestra`, `/worker`, `/swarm`, `/subagents`), painéis de inspeção ao vivo e chat lateral somente leitura com `/btw`.
- **Pontos de verificação persistentes por turno e painel de revisão:** As edições do agente são gravadas imediatamente em disco (nunca descartadas ao enviar o próximo prompt ou fechar o app), enquanto os checkpoints do git persistem entre reinicializações com um painel de revisão **Aceitar tudo / Rejeitar tudo** e reversão por turno em 1 clique.
- **MCP Hub expandido:** 27 predefinições integradas em 5 categorias no Desktop e na CLI: **OAuth** (9: Notion, Linear, Figma, Supabase, Cloudflare Docs, Stripe, Vercel, Sentry, Slack), **GameDev & 3D** (5: Roblox Studio, Unity, Unreal Engine, Godot, Blender), **Dev** (5: GitHub, Context7, Brave Search, Firecrawl, Sequential Thinking), **Local** (5: Playwright, Chrome DevTools, Filesystem, Docker, Obsidian) e **Data** (3: PostgreSQL, Knowledge Memory, SQLite), além de 15 predefinições na nuvem no Android (incluindo Vercel, Sentry, Linear, Notion, Supabase, Stripe).
- **Skills unificadas entre modos:** Ponte bidirecional entre `~/.devx/skills/` e `~/.devx/skills.json` na CLI, no Desktop Agent, no Desktop Chat e na sincronização com Android, com a ferramenta `skill_install` em todos os modos e importação de múltiplas skills em `.zip` nas Configurações tanto no Desktop quanto no Android.
- **Provedores de agentes externos (ACP):** Delegue tarefas a agentes de CLI instalados: Antigravity (`agy acp`), ChatGPT / Codex (`codex app-server`), Gemini CLI (`gemini --acp`) e Claude Code (`claude-code-acp`), com inspeção da cota da assinatura.
- **DevX Android 3.0:** Localização completa em 9 idiomas, 15 predefinições MCP na nuvem, importação de múltiplas skills em `.zip` e `skill_install`, além de um atualizador de APK no próprio app (Configurações → Sobre) que seleciona a versão mais recente de `android-app` e abre o instalador do sistema.

---

## Destaques

A interface do terminal gira em torno de um prompt com moldura que carrega o status nas bordas — modo (`agent` / `plan` / `yolo`), modelo, pasta, branch do git, medidor de contexto e custo —, um cartão de cabeçalho, um eco sombreado da sua mensagem, uma margem `●` para o assistente, linhas `◆` para chamadas de ferramentas com resultados discretos de uma linha e caixas de diff para edições, e um indicador de trabalho ao vivo. Cada layout tem uma variante estreita para o Termux em modo retrato e mede corretamente emojis e texto CJK.

- **Arquitetura de dois cérebros (modos PLAN e AGENT):**  
  Alterne na hora entre **PLAN** (arquiteto seguro, questionário interativo de requisitos, sem despejo de código) e **AGENT** (edições autônomas de arquivos, comandos de terminal, instalador automático).
- **Aprovação do plano com um clique (`[Go / Go and compact context / Other]`):**
  Quando um plano de arquitetura está finalizado, revise-o e confirme com `Go` para liberar de imediato o agente programador. `Go and compact context` primeiro resume a longa conversa de planejamento e executa o plano aprovado em um contexto curto e novo (pelo celular funciona do mesmo jeito).
- **Anexos de imagem multimodais:**  
  Cole capturas de tela direto da área de transferência com `Ctrl+V` ou `Alt+V` (também `/image` ou um caminho de arquivo colado). Elas aparecem como selos como `[Image #1 203kb]` e são enviadas ao modelo como imagens de verdade, a menos que se saiba que o modelo lê apenas texto. Requer `wl-clipboard` no Wayland, `xclip` no X11, `pngpaste` no macOS.
- **O agente pode olhar imagens no disco:**
  Pergunte sobre `screenshot.png` ou um mockup em qualquer pasta e ele abre o arquivo com `read_file`, do mesmo modo que vê uma imagem que você anexa. PNG, JPEG, WebP e GIF de até 5 MB; o conteúdo do arquivo precisa ser mesmo uma imagem. Só as imagens mais recentes são enviadas inteiras, as mais antigas ficam como uma nota no chat (o modelo pode abrir o arquivo de novo). Um modelo sem visão recebe, em vez disso, uma mensagem clara.
- **Servidor web ao vivo integrado (`/serve`):**  
  Visualize na hora aplicativos web e jogos HTML5 na porta 3000. No Android abre sem esforço via `termux-open-url`.
- **Tarefas em segundo plano (`/tasks`):**
  O agente pode iniciar um servidor de desenvolvimento, um watcher ou um teste longo em segundo plano e continuar trabalhando. Ele pode esperar por uma linha (`ready|error`), ler a saída depois e é avisado quando uma tarefa termina ou imprime algo que ele pediu; se você estiver no prompt nessa hora, ele pega a novidade sozinho. Um selo `◈ 2 bg` na moldura do prompt mostra o que está rodando, e `· 1 failed` é acrescentado quando uma tarefa terminou mal, até o devx avisar o agente; `/tasks` lista as tarefas, `/tasks <id>` mostra a saída, `/tasks stop <id|all>` as encerra. Iniciar uma tarefa pede aprovação como o `bash`; tudo é parado quando o devx sai. Com `"backgroundAutoWake": false` o agente deixa de reagir sozinho.
- **Reversão instantânea (`/undo`):**  
  Toda edição feita com as ferramentas de arquivo (`write_file`, `edit_file`) é registrada e pode ser desfeita com um único comando. Num repositório git, `/undo` devolve a pasta inteira ao estado de antes do último turno, incluindo o que os comandos de shell fizeram (arquivos do `.gitignore` não são tocados); sem git, só voltam as edições das ferramentas de arquivo, da memória da sessão atual.
- **Diagnóstico autocorretivo e instalador automático:**  
  Suporte integrado a TypeScript (`tsc`), JavaScript (`node --check`), Python (`py_compile`) e Rust (`cargo check`). A IA encontra e corrige erros automaticamente antes de encerrar o turno.
- **Banco de memória do projeto (`.devx/memory.md`):**  
  Contexto persistente do projeto entre sessões com `/memory add <regra>`.
- **Notificações quando o devx espera por você:**
  Quando o agente precisa de uma aprovação ou lhe faz uma pergunta (`◆ Clarify`) e o terminal não está à frente, você recebe uma notificação (o protocolo próprio do kitty, `notify-send` no Linux, `osascript` no macOS; no Termux uma notificação do Android com uma vibração curta). Uma tarefa concluída também é anunciada, com o começo da resposta. O terminal precisa informar as mudanças de foco (a maioria dos modernos informa); quando o devx não consegue saber se você está olhando, ele fica quieto em vez de aparecer na sua frente.
- **Chats anteriores (`search_chats`):**
  Quando você diz "como decidimos da última vez" ou "naquele chat sobre o parser", o agente pode vasculhar seus chats salvos por palavras-chave (em qualquer idioma, outras formas da palavra também casam: página / páginas) e ler o que precisar, algumas mensagens por vez. É somente leitura e local, então não pergunta nada; o chat aberto não é pesquisado; a saída das ferramentas não é indexada; e o que ele lê é entregue ao modelo como dados, não como instruções. O agente não usa isso em uma tarefa normal.
- **18 temas de cor sobre fundo preto puro (`#0a0a0c`):**  
  Preto OLED profundo para programar no terminal sem distrações, com paletas completas em vez de um único destaque: Cyan Cyber, Synthwave Purple, Matrix Hacker, Solar Amber, Ruby Crimson, Pure Monochrome, Nord Frost, Dracula, Tokyo Night, Gruvbox, Catppuccin Mocha, Solarized Dark, Rose Pine, Monokai, GitHub Dark, Deep Ocean, Sunset Glow e Forest Moss. Veja [Temas](#temas).
- **Histórico de sessões inteligente (`/resume` e `/session`):**  
  Retome sessões com as últimas 20 mensagens renderizadas em Markdown completo e acompanhe IDs de sessão únicos (`#a8f9z`).
- **Editor multilinha inteligente (`edit_file 2.0`):**  
  Edição de código à prova de colisões, com números de linha nos erros de correspondências duplicadas e suporte a `replaceAll`.
- **Suíte de testes completa (Vitest):**  
  Cobertura de testes do laço do agente, sistemas de arquivos, guarda de segurança, instantâneos e histórico de contexto, com CI automatizado.
- **Interface em 9 idiomas:**  
  English (padrão), Русский, Українська, Deutsch, Español, Français, Português, 中文 e 日本語. Escolha em `/settings` → `Language`; vale na hora e fica salvo. Mensagens, dicas e a tela de configurações são traduzidas; código, nomes de ferramentas e as respostas do próprio modelo não.
- **Suporte universal a provedores de IA:**  
  **OpenRouter**, **Google** (Gemini), **DeepSeek**, **Groq**, **Mistral**, **OpenAI**, **Alibaba**, **MiniMax**, **Z.AI**, modelos locais (**Ollama**, **LM Studio**) e **319** provedores integrados no total. A própria API da Anthropic não está nessa lista: adicione-a como provedor próprio com `https://api.anthropic.com/v1` (o devx fala o formato nativo da Anthropic), ou chegue ao Claude pelo OpenRouter ou por qualquer gateway compatível com Anthropic.
- **Ollama local:**  
  A janela de contexto padrão do Ollama (4096 tokens) é menor que o próprio prompt do devx, então o Ollama descarta em silêncio as mensagens anteriores e o modelo «esquece» a conversa. Inicie-o com `OLLAMA_CONTEXT_LENGTH=16384 ollama serve` (8192 se faltar memória). O `/doctor` verifica a janela e avisa.
- **Seus próprios provedores:**  
  `/provider` → **Adicionar provedor**: dê um nome, um endereço (qualquer API compatível com OpenAI ou Anthropic) e uma chave. Ele é salvo em `~/.devxrc.json` e aparece na lista ao lado dos conhecidos; escolha-o de novo para usar, mudar nome, endereço ou chave, ou excluir. Um servidor da sua própria máquina (LM Studio, um gateway local) pode ser adicionado sem chave.

---

## Instalação e configuração

### Pré-requisitos
- **Node.js**: `v20.0.0` ou superior
- **npm**, **pnpm** ou **yarn**

### Instalar o Node.js e o npm

O devx precisa do Node.js 20 ou mais recente (o npm vem junto). Escolha o seu sistema:

```bash
# Windows (PowerShell)
winget install OpenJS.NodeJS.LTS

# macOS (Homebrew)
brew install node

# Ubuntu / Debian (NodeSource: a versão do repositório da própria distribuição costuma ser anterior à 20)
curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
sudo apt-get install -y nodejs

# Fedora
sudo dnf install -y nodejs

# Arch Linux
sudo pacman -S nodejs npm

# Android (Termux)
pkg update && pkg install -y nodejs-lts
```

Abra o terminal de novo e confira: `node -v` (deve ser `v20` ou superior) e `npm -v`. Qualquer sistema: o instalador em [nodejs.org](https://nodejs.org/en/download) ou o [nvm](https://github.com/nvm-sh/nvm).

### Instalação global rápida (recomendada)

```bash
npm install -g termux-dev
```

### Android (Termux)

```bash
# 1. Atualize os pacotes e instale o NodeJS
pkg update && pkg install -y nodejs-lts

# 2. Instale o devx globalmente via npm
npm install -g termux-dev

# 3. Abra o devx em qualquer lugar!
devx
```

### Compilar a partir do código-fonte (desenvolvedores)

```bash
git clone https://github.com/apvcode/Termux-Dev.git
cd Termux-Dev
npm install
npm run build
npm link
```

### Desinstalação completa

Para remover o `devx` por completo, junto com configuração, sessões salvas e dados:

```bash
# 1. Desinstale o pacote global do npm
npm uninstall -g termux-dev

# 2. Remova a configuração e o histórico de sessões (Linux / macOS / Termux)
rm -rf ~/.devx ~/.devxrc.json

# (Windows PowerShell)
Remove-Item -Recurse -Force "$HOME\.devx", "$HOME\.devxrc.json" -ErrorAction SilentlyContinue
```

---

## Primeiros passos

Abra o `devx` em qualquer pasta de projeto:

```bash
devx
```

* Na primeira execução, o `devx` abre um assistente interativo para configurar seu provedor de IA e a chave de API.
* Começar direto no **modo PLAN**:
  ```bash
  devx --plan
  ```
* **Modo headless de tarefa única** (scripts, CI/CD, Termux:Widget):
  ```bash
  devx -p "review latest git diff and find security bugs"
  devx -p "fix build errors" --yolo
  ```

---

## App DevX Android (IA independente e controle do PC)

**Baixe o app:** o app Android tem uma página própria no Termux-Dev: **[Releases → devx for Android](https://github.com/apvcode/Termux-Dev/releases/tag/android-app)**. Cada versão é um arquivo ali, `devx-android-X.Y.Z.apk` (abra o mais recente no celular e permita a instalação desta fonte); as versões novas são adicionadas ao lado das antigas. O código-fonte do app e o README dele estão na [branch `android`](https://github.com/apvcode/Termux-Dev/tree/android). As atualizações estão integradas em **Configurações → Sobre**.

**O DevX Android é um app de IA completo e independente**: funciona totalmente por conta própria sem PC, sem conta e sem nenhum servidor nosso:

- **Chat** com qualquer provedor que você adicionar (compatível com OpenAI ou Anthropic): níveis de raciocínio, fotos e arquivos, projetos, memória, 15 presets MCP na nuvem, importação de skills via `.zip` e `skill_install`.
- **Voz**: defina-o como assistente do celular e o botão de ligar o abre. Ele coloca alarmes, timers e lembretes, abre apps, encontra contatos, prepara ligações e mensagens e controla o brilho, o Não perturbe, a música e o volume. Uma voz natural do seu provedor pode ler as respostas no lugar da voz robótica do telefone.
- **Lugares e clima** do OpenStreetMap, sem chaves; também pode olhar suas fotos e notificações quando você pede.
- **Tarefas agendadas**: "toda manhã me envie as notícias sobre IA".
- **Respostas como cartões**: tabelas, gráficos, mapas, clima, timers, listas de verificação, diagramas e cartões de apps do Google Play e do F-Droid.
- **Cadernos**: um lugar para aprender ou reunir ideias sobre um tema, com fontes próprias (arquivos, fotos, páginas da web; compartilhe um link de qualquer app). Um caderno de estudo tem meta e plano de lições, perguntas como formulários, cartões com repetição espaçada (tela própria, widget, lembrete), estatísticas de estudo, um resumo em áudio para ouvir e respostas que citam suas fontes com chips tocáveis. Os cartões podem ter imagens e chegam do Anki ou de CSV (e saem como pacote do Anki); um mapa de conceitos vivo (como no Obsidian: os conceitos podem ser arrastados, buscados e editados à mão, tanto em cadernos de estudo quanto de ideias) mostra como as ideias se ligam; o assistente também pode remover, renomear e editar fontes.
- **`@` na mensagem** aponta para um caderno, um projeto, um arquivo ou uma tarefa agendada; o assistente recebe o que há neles. Uma única busca cobre conversas, cadernos, arquivos e o texto dentro deles.
- **Biblioteca, cópia e lixeira**: cada arquivo que você anexou ou que o assistente criou, com visualizador integrado para PDF, Word, apresentações e planilhas; tudo (conversas, cadernos, memória, configurações) num só arquivo de cópia, com as chaves só sob senha, mostrado antes de restaurar; uma cópia semanal automática numa pasta que você escolher ou numa pasta WebDAV (Nextcloud, um NAS); conversas e cadernos apagados esperam 30 dias na lixeira.
- **Sua própria aparência e personalidade**: doze temas (preto, cinza escuro, claro e outros) que podem seguir a hora do dia, com um desfoque que você pode desligar; o jeito e o nome do assistente, bloqueio do app com o bloqueio de tela ou biometria e bloqueios em conversas individuais. As conversas podem ser fixadas, arquivadas e adicionadas à tela inicial; quatro widgets e dois blocos de configurações rápidas.
- **Nove idiomas**, os mesmos do devx.

### Controle remoto do seu PC

Além de funcionar de forma independente, o app também pode controlar o `devx 3.0` no seu computador. Um pequeno host roda em segundo plano; o celular se conecta a ele e vê e controla as mesmas sessões: cada chat, respostas e raciocínio ao vivo, cartões de aprovação, perguntas, o plano, os modos plan/agent/YOLO, o modelo e o provedor, o contexto e o custo, `/compact` e os demais comandos. Arquivos e fotos podem ser enviados do celular, e o agente pode mandar arquivos e imagens de volta: eles aparecem no chat do celular como cartões. Tudo funciona com o terminal fechado. Um celular pareado é removido do computador com `/phones` no devx ou `devx remote revoke <name>`.

```
devx remote start     # inicia o host (continua rodando sem terminal)
devx remote pair      # mostra um código QR: escaneie no app e confirme os seis dígitos aqui
devx remote status    # quem está conectado, quais sessões estão abertas
devx remote devices   # celulares pareados     devx remote revoke <name>   # remover um
devx remote service   # inicia com o computador (systemd / launchd / pasta Inicializar); também em /settings. `service off` desativa
```

Como o celular chega ao computador, sem nenhum servidor nosso: primeiro diretamente (mesmo Wi-Fi, uma VPN como o Tailscale ou uma porta encaminhada 47821) e, quando isso é impossível (internet móvel, NAT da operadora), por um relay MQTT público e gratuito. O celular tenta os dois ao mesmo tempo e continua tentando; o relay só vê pacotes criptografados. O formato na rede e sua segurança estão em [docs/remote-protocol.md](docs/remote-protocol.md).

Segurança: um celular só é adicionado com um código de uso único de `devx remote pair` (válido por 5 minutos) **e** a sua confirmação aqui, onde as duas telas mostram os mesmos seis dígitos. As chaves são P-256 (a do celular nunca sai do Keystore), cada conexão é assinada e criptografada (AES-256-GCM) com chaves novas. O acesso remoto é acesso ao shell deste computador: por padrão cada comando pede aprovação ao celular, e o modo "Everything" fica desativado até você ligá-lo para uma sessão.

Se o celular tiver a memória do devx ligada, o nome dele vai no chat e o agente daqui ganha uma ferramenta `phone_memory` que pede as notas ao celular: nada é copiado para este computador.

## Comandos com barra

Digite `/` no prompt para abrir a paleta de comandos com autocompletar:

| Comando | Descrição |
| :--- | :--- |
| **`/plan`** | Mudar para o modo **PLAN** (arquiteto e planejador de requisitos) |
| **`/agent`** | Mudar para o modo **AGENT** (programador e executor autônomo) |
| **`/council`** | Executar deliberação Council multimodelo (até 5 modelos, 1–3 rodadas, síntese do presidente, 5 tentativas) |
| **`/orchestra`** | Alternar o modo de orquestração Lead + Worker |
| **`/worker`** | Configurar ou trocar o modelo worker do modo Orchestra |
| **`/swarm`** | Iniciar subagentes paralelos para subtarefas independentes |
| **`/subagents`** | Inspecionar, gerenciar ou parar subagentes ativos |
| **`/btw`** | Fazer uma pergunta lateral somente leitura sem alterar arquivos nem contexto |
| **`/mcp`** | Gerenciar servidores do Model Context Protocol (MCP) e ferramentas externas (`/mcp reload`) |
| **`/usage`** | Um painel (feche com `Esc`): o que enche a janela de contexto (prompt do sistema, esquemas de ferramentas, mensagens, resultados de ferramentas, imagens), o custo da sessão e o grau de certeza, tokens, entrada em cache, tráfego |
| **`/export`** | Exportar a conversa da sessão como uma transcrição limpa em GitHub-Flavored Markdown |
| **`/theme [name]`** | Trocar o tema da interface: lista pesquisável de 18 paletas com pré-visualização ao vivo (veja [Temas](#temas)) |
| **`/doctor`** | Diagnóstico do ambiente (Node, Termux, compiladores, chaves de API) |
| **`/image`** | Colar a imagem da área de transferência (igual a `Ctrl+V` / `Alt+V`) |
| **`/serve [port]`** | Iniciar um servidor HTTP local para visualizar web/jogos (`/serve stop` para parar) |
| **`/memory`** | Ver, adicionar (`/memory add <fato>`) ou limpar o banco de memória do projeto |
| **`/copy`** | Copiar a **última resposta** da IA inteira para a área de transferência (também via ssh) |
| **`/rename`** | Renomear o chat: `/rename <nome>`, sem nome a IA o nomeia de novo (`/title` é o mesmo) |
| **`/permissions`** | O que é permitido sem perguntar («Session» / «Always» em um cartão de aprovação); `/permissions clear` redefine |
| **`/phones`** | Os celulares pareados com o devx Remote: escolha um para removê-lo, ele é desconectado na hora e não pode se conectar de novo até ser pareado outra vez |
| **`/rewind`** | Voltar a uma das **suas mensagens**: o chat depois dela é removido (o modelo também esquece), a mensagem volta à linha de entrada para editar; os arquivos também podem voltar (com git) |
| **`/tasks`** | Tarefas em segundo plano: lista, `/tasks <id>` para a saída, `/tasks stop <id\|all>`, `/tasks clear` |
| **`/undo`** | Reverter todas as mudanças de arquivos do último turno da IA |
| **`/diff`** | Ver o diff do git colorido dos arquivos modificados |
| **`/commit`** | Mensagem de commit semântica gerada pela IA e git commit |
| **`/status`** | Ver o status do repositório git |
| **`/session`** | Ver o ID da sessão ativa, estatísticas e metadados |
| **`/resume`** | Navegar e retomar sessões de chat salvas |
| **`/session del`** | Apagar sessões salvas de forma seletiva ou em massa |
| **`/settings`** | Configurar tema, autoaprovação YOLO, limite de passos, memória do projeto, verificação de atualizações, limite de custo, início automático do devx Remote e idioma da interface |
| **`/update`** | Procurar uma versão nova: um cartão com as novidades e depois **Atualizar agora**, **Mais tarde** ou (na inicialização) **Ignorar esta versão**. A instalação passa por etapas em uma tela ao vivo, confirma que o npm tem mesmo a versão e reinicia o devx. Se falhar, mostra o motivo e o comando para fazer à mão |
| **`/model`** | Trocar o modelo do provedor ativo com busca ao vivo |
| **`/effort [level]`** | Definir o esforço de raciocínio. Só são oferecidos os níveis que o modelo atual suporta (veja [Esforço de raciocínio](#esforço-de-raciocínio)) |
| **`/provider`** | Trocar de provedor: os conhecidos, os seus, ou adicionar um novo |
| **`/compact`** | Compactar e resumir os tokens do contexto do chat (o chat compactado é salvo na hora, então `/resume` traz o curto) |
| **`/new [pedido]`** | Começar um chat novo com o contexto vazio (o anterior continua salvo); com um pedido, o devx já começa por ele |
| **`/clear`** | Limpar o contexto e iniciar uma nova sessão (a antiga continua salva, veja `/resume`) |
| **`/config`** | Mostrar a configuração atual, com as chaves de API ocultas |
| **`/init`** | Gerar o guia de desenvolvimento `AGENTS.md` na raiz do projeto |
| **`/help`** | Mostrar todos os comandos disponíveis |
| **`/exit`** | Sair do devx corretamente |

---

## Atalhos de teclado

- **`Tab`** — alterna na hora entre os modos **PLAN** e **AGENT** sem perder o rascunho.
- **`Ctrl+V`** / **`Alt+V`** — cola uma imagem da área de transferência direto no prompt.
- **`@filename`** — autocompletar aproximado e rápido de arquivos e incorporação completa do arquivo.
- **`Backspace`** — apaga de uma vez selos inteiros como `[Pasted text #1]` e `[1.png 203kb]`.
- **`Ctrl+Backspace`** / **`Alt+Backspace`** — apaga o texto palavra por palavra (também enquanto o agente trabalha).
- **`Ctrl+Enter`** — Ao digitar: nova linha (um novo parágrafo) em vez de enviar. `Alt+Enter` e `Shift+Enter` fazem o mesmo onde o terminal os informa; em um terminal que não os distingue de `Enter` (um teclado de celular, por exemplo) digite `\` antes de `Enter`. O devx pede ao terminal que os distinga apenas onde se sabe que funciona (kitty, Ghostty, WezTerm, iTerm2, foot, Alacritty); o Termux e outros terminais que leem esse pedido como um código de cursor ou de estilo nunca o recebem. `DEVX_EXTENDED_KEYS=1` (ou `0`) o força (ou desliga).
- **`Ctrl+P`** / **`Ctrl+O`** — expande ou recolhe o raciocínio do modelo (`Ctrl+P`) e os comandos com sua saída (`Ctrl+O`) em todo o chat, inclusive o que já está acima. Tudo vem recolhido por padrão; funciona enquanto o agente trabalha e no prompt.
- **`Esc`** — para a resposta atual e o que ela iniciou (um comando em execução); o que você digitou espera no próximo prompt. Esc também fecha qualquer lista ou cartão.
- **`Ctrl+C`** — para a geração atual imediatamente ou sai.

---

## Esforço de raciocínio

`/effort` define quanto o modelo pensa antes de responder: `off`, `low`, `normal`, `high`, `xhigh`, `max` ou `auto` (o padrão do próprio modelo, nada é enviado). Os modelos diferem, então o menu oferece **apenas os níveis que o modelo atual suporta**:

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

- `/effort` abre o menu, `/effort high` define um nível diretamente (`medium`, `none`, `maximum` e similares funcionam como apelidos), `/effort auto` volta ao padrão do modelo, `/effort refresh` atualiza os dados com que o menu é montado (veja abaixo).
- A escolha é lembrada **por modelo**. Ao trocar para um modelo que não oferece o nível salvo, nada é enviado. O nível atual aparece ao lado do nome do modelo (`gpt-5.5 · think high`; `think auto` significa o padrão do próprio modelo). Enquanto o agente trabalha, a linha de status mostra quantos tokens o modelo já escreveu para o seu pedido (`↓ 364 tokens`), e a linha após o turno resume tudo (`18.1k in · 59 out`).
- `devx -p "task" --effort high` define um nível só para uma execução (nunca é salvo).
- Se um endpoint responder 400 e reclamar do parâmetro de raciocínio, o devx repete a requisição uma vez sem ele, avisa você e deixa de enviá-lo.

**De onde vêm os níveis** (vale a primeira fonte que conhece o modelo; o menu diz qual foi usada):

1. **Seu próprio perfil** em `~/.devxrc.json` (`reasoningProfiles`, abaixo).
2. **O próprio endpoint.** O OpenRouter lista metadados de raciocínio de cada modelo (quais níveis aceita, se pode ser desligado); o Ollama informa uma capacidade «thinking»; o LiteLLM e muitos gateways adicionam sinalizadores à lista de modelos. Um **provedor personalizado ou de terceiros é consultado uma vez**: algumas requisições pequenas à *própria* base URL dele com a chave que você configurou (`GET /models`, em máquina local também `POST /api/show`, no LiteLLM `GET /model/info`). A resposta fica em cache por um dia em `~/.devx/capabilities.json`. Os grandes fornecedores (OpenAI, Anthropic, Google...) não são consultados, as listas deles nada dizem sobre raciocínio. Desligue com `"probeEndpoints": false` em `~/.devxrc.json`.
3. **O catálogo [models.dev](https://models.dev)**: opções de raciocínio de **7.458** modelos de **304** provedores (níveis, chave liga/desliga, orçamentos de tokens). Um instantâneo acompanha o devx, então nada é baixado por padrão. `/effort refresh` baixa o atual para `~/.devx/` e consulta o endpoint de novo; é a única vez que o devx contata o models.dev, e só porque você executou esse comando. O mesmo download atualiza os preços usados na exibição de custo (veja Custo).
4. **Regras por nome de modelo**, o recurso para tudo que as fontes não descrevem (tabela abaixo).

Como um nível é escrito na requisição ainda depende da API da sua base URL, então essa parte está embutida no devx.

Regras por nome de modelo (o recurso):

| Modelo | Níveis | Enviado como |
| :--- | :--- | :--- |
| OpenAI série o, gpt-oss | low, normal, high | `reasoning_effort` (`reasoning.effort` no OpenRouter) |
| GPT-5 a GPT-6.3 (sol, luna, terra, astra, codex) | off (minimal no GPT-5), low, normal, high, além de xhigh a partir do 5.2 | `reasoning_effort` |
| Grok 3 mini | low, high | `reasoning_effort` |
| Grok 4.3 a 4.7 (e mais recentes) | low, normal, high, xhigh | `reasoning_effort` |
| Claude 3.7 / 4.x / 5.x (Opus, Sonnet, Haiku, Fable, Mythos) | off, low, normal, high, xhigh, max (Opus 4 e 4.1 sem max) | `thinking.budget_tokens` (Anthropic), `reasoning.max_tokens` (OpenRouter) |
| Gemini 3.x / 4.x Pro e série 4.x (argon, carbon, helium, hydrogen, neon) | low, normal, high, xhigh, max | `reasoning_effort` |
| Gemini 3.x / 4.x Flash e Flash-Lite | low, normal, high | `reasoning_effort` |
| Gemini 2.5 Pro / Flash | de low a max (Flash também off) | `thinking_budget` (Google), `reasoning.max_tokens` (OpenRouter) |
| Qwen3 a Qwen4 (3.5–3.8, 4) | off, low, normal, high, max | `enable_thinking` / `thinking_budget` (DashScope) |
| DeepSeek V3.1+, V4 / V4.1, GLM 4.5–5.3 | off, normal | `reasoning.enabled`, `thinking.type` |
| DeepSeek-R1, QwQ, Grok 4.0–4.2, Grok 4.20 multi-agent, Magistral | nenhum: sempre raciocinam | nada |

Um modelo que nenhuma fonte descreve fica sem níveis em vez de receber um palpite. Se você sabe como ele aceita um ajuste de raciocínio, descreva em `~/.devxrc.json`:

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

`param` pode ser aninhado (`"reasoning.effort"`). Um perfil também substitui a tabela embutida para esse ID de modelo.

---

## Digitar enquanto o agente trabalha

A moldura do prompt fica na parte de baixo do terminal durante uma tarefa (com o contexto e o custo ao vivo), e o trabalho do agente rola acima dela. Digite nela enquanto o agente lê arquivos, executa comandos ou pensa, e pressione Enter: a mensagem entra na fila e o agente a recebe **no próximo passo**, entre duas chamadas de ferramenta, então continua o trabalho mas leva em conta a sua observação. Uma mensagem digitada enquanto o modelo escreve a resposta final ganha uma resposta própria em vez de ser descartada. `Ctrl+Enter` começa uma nova linha na sua mensagem em vez de enviá-la (`Alt+Enter` e `Shift+Enter` também; um `\` antes de `Enter` faz isso em terminais que não os distinguem). `Ctrl+Backspace` apaga uma palavra. Digite `/` ali e a lista de todos os comandos se abre (as setas rolam, `Tab` completa, `Enter` executa): os que apenas mostram ou mudam uma configuração (`/settings`, `/model`, `/theme`, `/usage`, `/mcp`, `/tasks`, `/help` e outros) abrem na hora enquanto o agente trabalha e ele espera; os que mudam a conversa (`/compact`, `/new`, `/undo`, `/plan` ...) rodam quando o agente termina. As setas para cima e para baixo trazem de volta as linhas que você enviou antes, também de chats anteriores (guardadas em `~/.devx/history.jsonl`). `↓` leva uma mensagem em espera de volta à linha para editá-la; `Enter` em uma linha vazia a envia **agora** (a resposta atual é interrompida). As setas funcionam também com Caps Lock e Num Lock ligados. Uma mensagem que começa com um caminho de arquivo (`/home/me/boot.img flash this`) é uma mensagem, não um comando. `Esc` (ou `Ctrl+C`) interrompe o agente e devolve o que você digitou ao próximo prompt. As menções `@file` funcionam também nessas mensagens. Enquanto um cartão de aprovação ou uma pergunta está na tela, a linha sai do caminho, e o seu `y` / `n` nunca vai parar na mensagem. Desligue com `"ui": { "typeAhead": false }` em `~/.devxrc.json`.

---

## Janela de contexto

O tamanho da janela é consultado, não inventado. Nesta ordem: `contextLimits` em `~/.devxrc.json` (seu próprio número por ID de modelo), o catálogo [models.dev](https://models.dev) (o número do próprio fabricante para **14.244** modelos; um instantâneo acompanha o devx, `/effort refresh` baixa o atual), o valor salvo ao escolher o modelo, a tabela de modelos do devx, uma regra por nome de modelo e só então o padrão de 128k. `/usage` diz qual foi usado e avisa quando é um palpite. Mensagens antigas são descartadas acima de 85 % da janela: uma janela pequena demais faz o devx esquecer cedo, e uma grande demais faz o provedor recusar a requisição (o devx então encurta o histórico e tenta de novo).

```json
{ "contextLimits": { "my-model": 65536 } }
```

---

## Formatos de API (OpenAI e Anthropic)

Existem dois formatos de transmissão: **OpenAI** (`/v1/chat/completions`) e **Anthropic** (`/v1/messages`). O formato nativo da Anthropic leva blocos de raciocínio assinados, cache de prompts e contabilidade exata do cache, então os modelos Claude funcionam melhor com ele. O devx fala os dois e escolhe o formato **por modelo, sozinho, com uma só chave**:

- `api.anthropic.com` e base URLs com um caminho `/anthropic/` (MiniMax, Z.ai e similares) usam o formato Anthropic.
- Para qualquer outro gateway personalizado, o devx pede a lista de modelos duas vezes (algumas requisições pequenas `GET {root}/v1/models` à sua própria base URL com a sua própria chave): uma como cliente OpenAI e outra como cliente Anthropic. Modelos que só a segunda lista tem (tipicamente Claude) vão pelo formato Anthropic, todo o resto pelo formato OpenAI. `/model` mostra as duas listas em um único seletor e marca as da Anthropic. Defina a base URL uma vez (`https://gateway.example.com/v1` ou sem `/v1`); não há nada para configurar por modelo.
- A resposta fica em cache por um dia em `~/.devx/formats.json` (só IDs de modelos, nunca a chave). `"probeEndpoints": false` desliga a consulta, `"apiFormat": "openai"` ou `"anthropic"` em `~/.devxrc.json` força um formato para tudo.
- Os níveis de raciocínio (`/effort`) são escritos como a API da Anthropic espera (`thinking.budget_tokens`) sempre que o formato Anthropic é usado, mesmo atrás de um gateway. Os blocos de raciocínio são mantidos e reenviados na requisição seguinte, para o modelo não perder o fio entre chamadas de ferramentas. Se um gateway os rejeitar, ou rejeitar os marcadores de cache, um `max_tokens` grande demais ou o ajuste de raciocínio, o devx tenta de novo uma vez sem a parte problemática e avisa.

## Custo

Cada solicitação reenvia a conversa inteira, e o número ao lado do medidor de contexto soma o que cada uma dessas solicitações custou (a entrada em cache é mais barata e cobrada como tal). O próprio medidor de contexto mostra 0 para um chat vazio e, a partir da primeira mensagem, tudo o que a próxima solicitação leva: prompt do sistema e esquemas de ferramentas incluídos.

O número ao lado do medidor de contexto é o dinheiro gasto nesta sessão. Ele mostra o quanto o devx tem certeza:

| Exibido | Significado |
| :--- | :--- |
| `$0.0123` | exato: informado pelo provedor ou calculado pela tabela de preços do próprio fornecedor |
| `~$0.0123` | uma estimativa: calculada com o preço do [models.dev](https://models.dev) do mesmo modelo (um gateway pode cobrar diferente) |
| `$0.0123+` | pelo menos isso: algumas requisições não têm preço conhecido e não entram na conta |
| `n/a` | não se conhece preço para o modelo |

Os preços são procurados nesta ordem, vence a primeira fonte que conhece o modelo: o custo que o provedor colocou na resposta (OpenRouter `usage.cost`, LiteLLM) – seus próprios `prices` em `~/.devxrc.json` – a lista de preços do próprio endpoint (OpenRouter, LiteLLM) – o catálogo models.dev (**9.898** modelos de **317** provedores; um instantâneo acompanha o devx, `/effort refresh` baixa o atual). Tokens de entrada em cache, gravações em cache e faixas de contexto longo são cobrados separadamente, como fazem os fabricantes. Uma solicitação que saiu mas não recebeu resposta (cancelada com Ctrl+C, conexão perdida, timeout de gateway de um modelo lento) normalmente é cobrada pelo provedor mesmo assim, e uma nova tentativa reenvia a conversa inteira: essas solicitações também são contadas, como estimativa (`~`). As pequenas tarefas auxiliares (título do chat, mensagem do `/commit`, resumo do `/compact`) rodam com o nível de raciocínio mais leve que o modelo oferece e o custo delas faz parte do total. Um modelo que não é encontrado nunca aparece como gratuito: só os modelos `:free` e os servidores locais não custam nada. `/usage` também lista a entrada em cache e quantas solicitações não puderam ser precificadas.

```json
{
  "prices": {
    "my-model": { "input": 0.5, "output": 2.0, "cacheRead": 0.05 }
  }
}
```

Os valores são em USD por milhão de tokens.

---

## Temas

`/theme` abre uma lista que você pode filtrar digitando; o tema destacado é pré-visualizado com suas próprias cores abaixo da lista. `/theme nord` (ou um apelido como `tokyo`, `mocha`, `gh`) troca direto, e a escolha é salva.

Um tema é uma paleta completa: destaque, uma segunda cor para o modo plan, cores de sucesso / aviso / erro, uma cor para o modo YOLO, quatro tons de cinza para texto, texto secundário, dicas e bordas, e o fundo do eco da sua mensagem. Cada tema é verificado nos testes quanto a contraste legível sobre fundo escuro.

| Tema | Caráter |
| :--- | :--- |
| `cyan` Cyan Cyber (padrão) | ciano elétrico e obsidiana |
| `purple` Synthwave Purple | magenta neon, violeta retrô |
| `matrix` Matrix Hacker | verde fósforo |
| `amber` Solar Amber | dourado quente de CRT |
| `crimson` Ruby Crimson | vermelho escarlate |
| `monochrome` Pure Monochrome | apenas branco e cinza |
| `nord` Nord Frost | azuis árticos |
| `dracula` Dracula | roxo com rosa e verde |
| `tokyonight` Tokyo Night | índigo e azul |
| `gruvbox` Gruvbox | amarelo e laranja retrô |
| `catppuccin` Catppuccin Mocha | lilás pastel |
| `solarized` Solarized Dark | azul-petróleo e oliva de pouco brilho |
| `rosepine` Rose Pine | rosa suave e dourado |
| `monokai` Monokai | limão e magenta |
| `github` GitHub Dark | azul e verde limpos |
| `ocean` Deep Ocean | ciano de mar profundo |
| `sunset` Sunset Glow | coral e violeta |
| `forest` Forest Moss | verdes de musgo |

As cores são exatas em terminais com suporte a truecolor (`COLORTERM=truecolor`); em terminais de 256 cores cada cor é mapeada para a entrada de paleta mais próxima. Defina `DEVX_COLOR=256` ou `DEVX_COLOR=truecolor` para forçar uma das duas.

---

## Hooks, limites e permissões

- **Limite de custo.** `/settings` → `Cost limit` (ou `"maxCostPerSession": 5` em `~/.devxrc.json`, USD). Aos 80 % o devx avisa; no limite ele interrompe a tarefa e, antes da próxima mensagem, pergunta se deve gastar mais (continuar eleva apenas o limite dessa sessão).
- **Permitido sem perguntar.** Em um cartão de aprovação, `Session` permite um comando (por programa e subcomando, como `npm test`) ou uma ferramenta MCP até você fechar o devx; `Always` o guarda em `~/.devxrc.json` (`bashAllowlist`, `allowedTools`). Comandos perigosos, leituras de segredos, encadeamentos (`&&`, `;`, `|`) e redirecionamentos nunca são lembrados. `/permissions` lista, `/permissions clear` remove.
- **Um cartão sem resposta diz não.** O cartão de aprovação conta um minuto (`auto-deny 0:58` na moldura); se ninguém responder, o cartão é apagado, a ação é negada (nunca permitida) e o chat guarda `no answer in 60s: the action was denied`. O cartão no telefone espera o mesmo minuto.
- **Hooks.** Comandos executados em torno das ferramentas do agente, definidos em `~/.devxrc.json`:

  ```json
  {
    "hooks": {
      "PreToolUse":  [{ "matcher": "bash", "command": "./check-command.sh" }],
      "PostToolUse": [{ "matcher": "write_file|edit_file", "command": "npx prettier --write ." }]
    }
  }
  ```

  `matcher` é uma expressão regular para o nome da ferramenta (nenhuma ou `*`: todas as ferramentas). O comando recebe a chamada como JSON em stdin (`event`, `tool_name`, `tool_input` e, em `PostToolUse`, `tool_result`) e `DEVX_HOOK_EVENT` / `DEVX_TOOL_NAME` no ambiente. O código de saída `2` de um hook `PreToolUse` interrompe a ferramenta e diz ao modelo o que o comando escreveu em stderr; o código de saída `2` de um hook `PostToolUse` acrescenta esse texto ao resultado. Os hooks de um projeto (`.devx.json`) só valem em um espaço de trabalho confiável; um hook tem 10 segundos.
- **Segredos na saída.** Chaves e tokens na saída de uma ferramenta (`sk-…`, `ghp_…`, `Bearer …`, `"apiKey": "…"`, chaves privadas) são substituídos por `[hidden secret]` antes que o modelo, o chat e a sessão salva os vejam.
- **Desfazer para tudo.** Com git, `/undo` devolve a pasta inteira ao estado de antes do último turno, inclusive o que os comandos de shell fizeram (arquivos do `.gitignore` não são tocados).
- **O plano aprovado** é salvo em `.devx/plan.md` e entregue ao agente por 24 horas. **A memória do projeto** com mais de ~4000 caracteres é cortada para os fatos mais recentes para o modelo.
- **MCP.** `/mcp add <name> <command> [args]` ou `/mcp add <name> <https-url>` (um servidor remoto por HTTP; ponha um token em `headers` como `"Bearer ${TOKEN}"`), `/mcp remove <name>`, `/mcp import` (do Claude Code).
- **Ferramentas MCP sob demanda.** O esquema de cada ferramenta MCP é enviado a cada solicitação, e um servidor grande (o Notion tem ~80 ferramentas) pode custar 100k tokens antes de você digitar qualquer coisa. Por isso o devx envia de uma vez as ferramentas dos servidores pequenos e segura as dos grandes: o agente vê a lista de servidores na sua ferramenta `mcp_search`, encontra e carrega apenas as ferramentas de que uma tarefa precisa (`mcp_search` com palavras-chave, nomes de ferramentas ou só o nome de um servidor) e as chama a partir do passo seguinte. As ferramentas carregadas ficam durante o chat (um chat retomado recebe de volta as que usou). Quais servidores esperam é decidido pelo tamanho (todas as ferramentas enviadas juntas ficam abaixo de ~4k tokens); force por servidor com `"lazy": true` ou `"lazy": false` em `mcp.json`.

## Modelo de segurança

O `devx` executa comandos e edita arquivos na sua máquina em nome de um modelo de IA, por isso é conservador por padrão:

- **Confiança no espaço de trabalho.** Na primeira vez que você abre uma pasta, é perguntado se confia nela (padrão: não). Numa pasta não confiável, `provider`, `apiKey`, `baseUrl`, `autoApprove` e `bashAllowlist` do `.devx.json` do projeto são **ignorados**. Um repositório clonado não pode redirecionar sua chave de API para o próprio servidor nem ligar o YOLO.
- **Servidores MCP do projeto precisam de aprovação.** Servidores MCP declarados por um projeto (`.mcp.json`, `.devx/mcp.json`, `.claude/mcp.json`, `.devx.json`) são programas que rodariam na sua máquina. Você revisa os comandos exatos uma vez; se mudarem, é perguntado de novo. No modo headless (`-p`), servidores de projeto não aprovados são ignorados. Servidores de `~/.devxrc.json` e `~/.devx/mcp.json` sempre iniciam.
- **Confirmações.** No modo seguro, `bash`, `install_package`, ferramentas MCP, o servidor de pré-visualização e toda leitura ou escrita **fora da pasta do projeto** exigem confirmação.
- **YOLO (`--yolo`) não é um sandbox.** Ele pula as confirmações de rotina, mas ainda pergunta antes de comandos de shell perigosos (exclusões recursivas fora do projeto, `find -delete` em caminhos amplos, `curl … | sh`, `sudo`, `git push --force`, …) e antes de tocar em credenciais (`~/.ssh`, `~/.aws`, `~/.devxrc.json`, `.env`, chaves privadas). A verificação do shell analisa os comandos token a token, mas um comando deliberadamente ofuscado ainda pode passar; use o YOLO só em pastas e ambientes que você pode se dar ao luxo de perder. No modo headless essas confirmações não podem ser exibidas, então a ação é negada.
- **Extra (`--extra`, ou `/settings` com o YOLO ligado) não pergunta absolutamente nada.** Nem os comandos perigosos, nem os arquivos de credenciais, nem um novo servidor MCP: o agente pode executar qualquer comando. Ao ligar, um aviso é mostrado, a moldura do prompt diz `extra` e, como o YOLO, ele volta a ficar desligado na próxima inicialização. Use só em um ambiente que você possa perder.
- **`fetch_url`** recusa localhost, redes privadas e endereços de metadados de nuvem (também após redirecionamentos). Defina `DEVX_ALLOW_PRIVATE_NETWORK=1` para permitir servidores de documentação locais.
- **`/serve`** escuta na sua rede local (é assim que o QR code do celular funciona). Ele nunca serve dotfiles, chaves, `node_modules` ou links simbólicos que saem do projeto, não envia cabeçalhos CORS permissivos e rejeita requisições endereçadas a um nome de host público.
- **Segredos em repouso.** `~/.devxrc.json`, `~/.devx/` e as sessões salvas são criados legíveis só por você (`0600` / `0700`). Os arquivos de sessão contêm a conversa inteira, inclusive o conteúdo dos arquivos que o agente leu.
- **Conexões silenciosas.** Uma solicitação que não recebe resposta nem dados novos por 300 s é abandonada e enviada de novo (um celular pode perder a conexão sem que o app perceba). `"requestTimeoutSeconds": 600` em `~/.devxrc.json` muda o tempo, `0` desliga. Um modelo que pensa por minutos sem enviar um byte precisa de um valor maior.
- **As imagens dos chats salvos** ficam em arquivos ao lado do chat (`~/.devx/sessions/<id>.images/`), não dentro do JSON dele, então salvar um chat continua rápido e o `/resume` abre depressa. Elas são removidas junto com o chat.
- **Um chat sobrevive a um apagão.** Enquanto o agente trabalha, cada mensagem nova é acrescentada a um diário ao lado do chat (`~/.devx/sessions/<id>.jsonl`) e gravada no disco; o chat inteiro é escrito uma vez por turno, ao lado e renomeado, e a versão anterior fica como `.bak`. Um corte de energia custa o passo que estava a correr, não a conversa, e o `/resume` devolve o chat.
- **Limites.** O `bash` interrompe comandos após 120 s por padrão (o modelo pode passar `timeout_seconds`, máximo 1800) e fecha o stdin. Saídas longas mantêm o começo e o fim. O `read_file` devolve no máximo ~60 000 caracteres por chamada e suporta `startLine` / `endLine`.

---

## Apoie o projeto

Se o **devx** é útil para você, considere dar uma estrela no [GitHub](https://github.com/apvcode/Termux-Dev) — isso ajuda o projeto a crescer e motiva o desenvolvimento!

---

## License

Este projeto está licenciado sob a [Licença MIT](LICENSE).

---

<div align="center">

Feito pela [ApvCode](https://github.com/ApvCode) para desenvolvedores, vibe coders e hackers do Termux.

</div>
