<div align="center">

<img src="assets/banner.svg" alt="DEVX" width="880" />

<br/>

Agent de programmation et espace de travail IA sur terminal, ordinateur et Android.

<p align="center">
  <a href="https://www.npmjs.com/package/termux-dev"><img src="https://img.shields.io/npm/v/termux-dev.svg?style=flat-square&labelColor=0a0c11&color=00c2d1&label=npm" alt="npm" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/apvcode/Termux-Dev/ci.yml?branch=main&style=flat-square&labelColor=0a0c11&label=CI" alt="CI" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0"><img src="https://img.shields.io/badge/Desktop-Windows%20%7C%20Linux-58a6ff?style=flat-square&labelColor=0a0c11" alt="Desktop" /></a>
  <a href="https://github.com/apvcode/Termux-Dev/releases/tag/android-app"><img src="https://img.shields.io/badge/Android-app%20(APK)-3ddc84?style=flat-square&labelColor=0a0c11" alt="Android app (APK)" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-3fb950?style=flat-square&labelColor=0a0c11" alt="Node.js >=20" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4f8cff?style=flat-square&labelColor=0a0c11" alt="License: MIT" /></a>
</p>

[English](README.md) &nbsp;•&nbsp; [Русский](README_ru.md) &nbsp;•&nbsp; [Українська](README_uk.md) &nbsp;•&nbsp; [Deutsch](README_de.md) &nbsp;•&nbsp; [Español](README_es.md) &nbsp;•&nbsp; **Français** &nbsp;•&nbsp; [Português](README_pt.md) &nbsp;•&nbsp; [Chinese](README_zh.md) &nbsp;•&nbsp; [Japanese](README_ja.md)

<br/>

<table>
<tr>
<td valign="top" width="33%" align="left">
<b>CLI</b><br/>
Termux, Linux, macOS, Windows<br/><br/>
<code>npm install -g termux-dev</code><br/>
<code>devx</code><br/><br/>
Sur Termux, exécutez d’abord <code>pkg install nodejs-lts</code>.<br/>
<a href="https://www.npmjs.com/package/termux-dev">Paquet npm →</a>
</td>
<td valign="top" width="33%" align="left">
<b>Desktop</b><br/>
Windows (<code>.exe</code> / <code>.msi</code>) et Linux (<code>.AppImage</code> / <code>.deb</code>)<br/><br/>
Application native Tauri v2 avec Agent, Chat, MCP Hub, Council, Navigateur et Explorateur de dépôts.<br/><br/>
<a href="https://github.com/apvcode/Termux-Dev/releases/tag/desktop-v3.0.0">Versions Desktop (<code>desktop-v*</code>) →</a>
</td>
<td valign="top" width="33%" align="left">
<b>Android</b><br/>
Android 8.0+ (<code>arm64-v8a</code> / <code>x86_64</code>)<br/><br/>
Application IA autonome (Chat, Carnets, carte des notions, Voix, Bibliothèque, MCP, Skills) + contrôle chiffré du PC via <code>devx remote</code>.<br/><br/>
<a href="https://github.com/apvcode/Termux-Dev/releases/tag/android-app">Télécharger l’APK (<code>android-app</code>) →</a>
</td>
</tr>
</table>

<br/>

<a href="assets/demo.mp4"><img src="assets/demo.webp" alt="Démo de DevX 3.0 : Desktop, Agent, CLI et synchronisation Android" width="880" /></a>

<br/>

<img src="assets/preview.svg" alt="L’interface terminal de devx" width="880" />

</div>

---

## Nouveautés de la v3.0.0

- **DevX Desktop (Tauri v2) :** application native pour Windows (`nsis`, `msi`) et Linux (`AppImage`, `deb`, `x86_64` et `aarch64`) avec les modes **Chat** et **Agent**, Projets, Carnets et Carte des notions, Bibliothèque, Recherche globale, **Navigateur de l’agent** intégré (CDP), **Explorateur de dépôts** avec diff Git, **Workspace Studio**, **Contrôle de l’ordinateur**, 12 thèmes (`system` + 11 palettes), voix hors ligne (`tinyasr` ASR et `sherpa-onnx` TTS), synchronisation chiffrée de bout en bout (Dossier / WebDAV) et mises à jour en arrière-plan dans l’application.
- **Mode Council (`/council`) :** délibération multi-modèles avec jusqu’à 5 membres, de 1 à 3 tours, synthèse par le président, nouvelle tentative automatique (jusqu’à 5 essais sur les erreurs transitoires des fournisseurs) et raisonnement rendu en Markdown.
- **Orchestra et essaims de sous-agents :** orchestration Meneur + Ouvrier et sous-agents en parallèle (`/orchestra`, `/worker`, `/swarm`, `/subagents`), volets d’inspection en direct et chat latéral `/btw` en lecture seule.
- **Points de contrôle persistants par tour et volet de révision :** les modifications de l’agent sont enregistrées immédiatement sur le disque (jamais perdues à l’envoi du prompt suivant ni à la fermeture de l’app), tandis que les points de contrôle git persistent après redémarrage avec un volet de révision **Tout accepter / Tout refuser** et une annulation par tour en 1 clic.
- **MCP Hub étendu :** 27 préréglages intégrés répartis en 5 catégories sur Desktop et CLI : **OAuth** (9 : Notion, Linear, Figma, Supabase, Cloudflare Docs, Stripe, Vercel, Sentry, Slack), **GameDev & 3D** (5 : Roblox Studio, Unity, Unreal Engine, Godot, Blender), **Dev** (5 : GitHub, Context7, Brave Search, Firecrawl, Sequential Thinking), **Local** (5 : Playwright, Chrome DevTools, Filesystem, Docker, Obsidian) et **Data** (3 : PostgreSQL, Knowledge Memory, SQLite), plus 15 préréglages cloud sur Android (dont Vercel, Sentry, Linear, Notion, Supabase, Stripe).
- **Skills unifiées entre modes :** passerelle bidirectionnelle entre `~/.devx/skills/` et `~/.devx/skills.json` sur CLI, Desktop Agent, Desktop Chat et Android Sync, avec l’outil `skill_install` dans chaque mode et l’importation `.zip` multi-skills dans les Réglages sur Desktop comme sur Android.
- **Fournisseurs d’agents externes (ACP) :** déléguez aux agents CLI installés : Antigravity (`agy acp`), ChatGPT / Codex (`codex app-server`), Gemini CLI (`gemini --acp`) et Claude Code (`claude-code-acp`), avec consultation du quota d’abonnement.
- **DevX Android 3.0 :** localisation complète en 9 langues, 15 préréglages MCP cloud, importation `.zip` multi-skills et `skill_install`, ainsi qu’un outil intégré de mise à jour d’APK (Réglages → À propos) qui récupère la dernière version sur `android-app` et lance l’installeur système.

---

## Points forts

L’interface du terminal s’articule autour d’une invite encadrée qui porte l’état dans ses bordures — mode (`agent` / `plan` / `yolo`), modèle, dossier, branche git, jauge de contexte et coût —, d’une carte d’en-tête, d’un écho ombré de votre message, d’une gouttière `●` pour l’assistant, de lignes `◆` pour les appels d’outils avec des résultats discrets d’une ligne et des cadres de diff pour les modifications, et d’un indicateur de travail en direct. Chaque mise en page a une variante étroite pour Termux en portrait et mesure correctement les emoji et le texte CJK.

- **Architecture à deux cerveaux (modes PLAN et AGENT) :**  
  Basculez instantanément entre **PLAN** (architecte prudent, questionnaire interactif des besoins, pas de déversement de code) et **AGENT** (modifications de fichiers autonomes, commandes de terminal, installation automatique).
- **Validation du plan en un clic (`[Go / Go and compact context / Other]`) :**
  Quand un plan d'architecture est finalisé, relisez-le et confirmez avec `Go` pour lâcher aussitôt l'agent codeur. `Go and compact context` résume d'abord la longue conversation de planification et exécute le plan approuvé dans un contexte court et neuf (depuis le téléphone, cela fonctionne de la même façon).
- **Pièces jointes d’images multimodales :**  
  Collez des captures d’écran directement depuis le presse-papiers avec `Ctrl+V` ou `Alt+V` (aussi `/image`, ou un chemin de fichier collé). Elles apparaissent sous forme de badges comme `[Image #1 203kb]` et sont envoyées au modèle comme de vraies images, sauf si le modèle est connu pour ne lire que du texte. Nécessite `wl-clipboard` sous Wayland, `xclip` sous X11, `pngpaste` sous macOS.
- **L'agent peut regarder les images du disque :**
  Interrogez-le sur `screenshot.png` ou une maquette dans n'importe quel dossier : il ouvre le fichier avec `read_file`, comme il voit une image que vous joignez. PNG, JPEG, WebP et GIF jusqu'à 5 Mo ; le contenu du fichier doit réellement être une image. Seules les images les plus récentes sont envoyées en entier, les plus anciennes restent sous forme de note dans le chat (le modèle peut rouvrir le fichier). Un modèle sans vision reçoit à la place un message clair.
- **Serveur web en direct intégré (`/serve`) :**  
  Prévisualisez instantanément des applications web et des jeux HTML5 sur le port 3000. Sur Android, il s’ouvre sans effort via `termux-open-url`.
- **Tâches en arrière-plan (`/tasks`) :**
  L'agent peut lancer un serveur de dev, un watcher ou un long test en arrière-plan et continuer à travailler. Il peut attendre une ligne (`ready|error`), lire la sortie plus tard, et il est prévenu quand une tâche se termine ou affiche quelque chose qu'il a demandé ; si vous êtes alors au prompt, il reprend la nouvelle de lui-même. Un badge `◈ 2 bg` dans le cadre du prompt montre ce qui tourne, et `· 1 failed` s'y ajoute quand une tâche s'est mal terminée, jusqu'à ce que devx l'ait dit à l'agent ; `/tasks` liste les tâches, `/tasks <id>` montre la sortie, `/tasks stop <id|all>` les arrête. Lancer une tâche demande une approbation comme `bash` ; tout est arrêté quand devx se ferme. Avec `"backgroundAutoWake": false`, l'agent cesse de réagir de lui-même.
- **Retour arrière instantané (`/undo`) :**  
  Chaque modification faite avec les outils de fichiers (`write_file`, `edit_file`) est enregistrée et peut être annulée d’une seule commande. Dans un dépôt git, `/undo` remet tout le dossier dans l’état d’avant le dernier tour, commandes shell comprises (les fichiers de `.gitignore` ne sont pas touchés) ; sans git, seules les modifications des outils de fichiers reviennent, depuis la mémoire de la session en cours.
- **Diagnostic auto-réparateur et installeur automatique :**  
  Prise en charge intégrée de TypeScript (`tsc`), JavaScript (`node --check`), Python (`py_compile`) et Rust (`cargo check`). L’IA trouve et corrige les erreurs automatiquement avant de terminer un tour.
- **Banque de mémoire du projet (`.devx/memory.md`) :**  
  Contexte de projet persistant entre les sessions avec `/memory add <règle>`.
- **Notifications quand devx vous attend :**
  Quand l'agent a besoin d'une approbation ou vous pose une question (`◆ Clarify`) et que le terminal n'est pas au premier plan, vous recevez une notification (le protocole propre de kitty, `notify-send` sous Linux, `osascript` sous macOS ; sous Termux une notification Android avec une courte vibration). Une tâche terminée est aussi annoncée, avec le début de la réponse. Le terminal doit signaler les changements de focus (la plupart des terminaux modernes le font) ; quand devx ne peut pas savoir si vous regardez, il reste silencieux au lieu de surgir devant vous.
- **Anciens chats (`search_chats`) :**
  Quand vous dites « comme on l'a décidé la dernière fois » ou « dans ce chat sur le parser », l'agent peut parcourir vos chats enregistrés par mots-clés (dans toutes les langues, les autres formes du mot correspondent aussi : page / pages) et lire celui dont il a besoin, quelques messages à la fois. C'est en lecture seule et local, donc il ne demande rien ; le chat ouvert n'est pas fouillé ; la sortie des outils n'est pas indexée ; et ce qu'il lit est remis au modèle comme des données, pas comme des instructions. L'agent ne s'en sert pas pour une tâche ordinaire.
- **18 thèmes de couleurs sur fond noir pur (`#0a0a0c`) :**  
  Un noir OLED profond pour coder dans le terminal sans distraction, avec des palettes complètes plutôt qu’un seul accent : Cyan Cyber, Synthwave Purple, Matrix Hacker, Solar Amber, Ruby Crimson, Pure Monochrome, Nord Frost, Dracula, Tokyo Night, Gruvbox, Catppuccin Mocha, Solarized Dark, Rose Pine, Monokai, GitHub Dark, Deep Ocean, Sunset Glow et Forest Moss. Voir [Thèmes](#thèmes).
- **Historique de sessions intelligent (`/resume` et `/session`) :**  
  Reprenez des sessions avec les 20 derniers messages rendus en Markdown complet et suivez des ID de session uniques (`#a8f9z`).
- **Éditeur multiligne intelligent (`edit_file 2.0`) :**  
  Édition de code sans collision, avec les numéros de ligne dans les erreurs en cas de correspondances en double et prise en charge de `replaceAll`.
- **Suite de tests complète (Vitest) :**  
  Couverture de tests de la boucle de l’agent, des systèmes de fichiers, du garde de sécurité, des instantanés et de l’historique de contexte, avec CI automatisée.
- **Interface en 9 langues :**  
  English (par défaut), Русский, Українська, Deutsch, Español, Français, Português, 中文 et 日本語. Choisissez dans `/settings` → `Language` ; le choix s’applique aussitôt et est mémorisé. Les messages, les conseils et l’écran des réglages sont traduits ; le code, les noms d’outils et les réponses du modèle ne le sont pas.
- **Prise en charge universelle des fournisseurs d’IA :**  
  **OpenRouter**, **Google** (Gemini), **DeepSeek**, **Groq**, **Mistral**, **OpenAI**, **Alibaba**, **MiniMax**, **Z.AI**, les modèles locaux (**Ollama**, **LM Studio**), et **319** fournisseurs intégrés au total. L’API propre d’Anthropic ne figure pas dans cette liste : ajoutez-la comme fournisseur personnel avec `https://api.anthropic.com/v1` (devx parle le format natif d’Anthropic), ou passez par OpenRouter ou une passerelle compatible Anthropic.
- **Ollama local :**  
  La fenêtre de contexte par défaut d’Ollama (4096 jetons) est plus petite que le prompt de devx, donc Ollama supprime silencieusement les messages précédents et le modèle « oublie » la conversation. Lancez-le avec `OLLAMA_CONTEXT_LENGTH=16384 ollama serve` (8192 si la mémoire manque). `/doctor` vérifie la fenêtre et vous avertit.
- **Vos propres fournisseurs :**  
  `/provider` → **Ajouter un fournisseur** : donnez-lui un nom, une adresse (toute API compatible OpenAI ou Anthropic) et une clé. Il est enregistré dans `~/.devxrc.json` et apparaît dans la liste à côté des fournisseurs connus ; choisissez-le de nouveau pour l’utiliser, changer son nom, son adresse ou sa clé, ou le supprimer. Un serveur de votre propre machine (LM Studio, une passerelle locale) peut être ajouté sans clé.

---

## Installation et mise en route

### Prérequis
- **Node.js** : `v20.0.0` ou supérieur
- **npm**, **pnpm** ou **yarn**

### Installer Node.js et npm

devx nécessite Node.js 20 ou plus récent (npm est inclus). Choisissez votre système :

```bash
# Windows (PowerShell)
winget install OpenJS.NodeJS.LTS

# macOS (Homebrew)
brew install node

# Ubuntu / Debian (NodeSource : la version du dépôt de la distribution est souvent antérieure à la 20)
curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
sudo apt-get install -y nodejs

# Fedora
sudo dnf install -y nodejs

# Arch Linux
sudo pacman -S nodejs npm

# Android (Termux)
pkg update && pkg install -y nodejs-lts
```

Rouvrez le terminal et vérifiez : `node -v` (doit être `v20` ou supérieur) et `npm -v`. Tout système : l’installeur sur [nodejs.org](https://nodejs.org/en/download) ou [nvm](https://github.com/nvm-sh/nvm).

### Installation globale rapide (recommandée)

```bash
npm install -g termux-dev
```

### Android (Termux)

```bash
# 1. Mettre à jour les paquets et installer NodeJS
pkg update && pkg install -y nodejs-lts

# 2. Installer devx globalement avec npm
npm install -g termux-dev

# 3. Lancer devx n’importe où !
devx
```

### Compiler depuis les sources (développeurs)

```bash
git clone https://github.com/apvcode/Termux-Dev.git
cd Termux-Dev
npm install
npm run build
npm link
```

### Désinstallation complète

Pour supprimer entièrement `devx` avec la configuration, les sessions enregistrées et les données :

```bash
# 1. Désinstaller le paquet npm global
npm uninstall -g termux-dev

# 2. Supprimer la configuration et l’historique des sessions (Linux / macOS / Termux)
rm -rf ~/.devx ~/.devxrc.json

# (Windows PowerShell)
Remove-Item -Recurse -Force "$HOME\.devx", "$HOME\.devxrc.json" -ErrorAction SilentlyContinue
```

---

## Premiers pas

Lancez `devx` dans n’importe quel dossier de projet :

```bash
devx
```

* Au premier lancement, `devx` ouvre un assistant interactif pour configurer votre fournisseur d’IA et votre clé d’API.
* Démarrer directement en **mode PLAN** :
  ```bash
  devx --plan
  ```
* **Mode headless à tâche unique** (scripts, CI/CD, Termux:Widget) :
  ```bash
  devx -p "review latest git diff and find security bugs"
  devx -p "fix build errors" --yolo
  ```

---

## Application DevX Android (IA autonome & contrôle du PC)

**Obtenir l'app :** l'application Android a sa propre page sur Termux-Dev : **[Releases → devx for Android](https://github.com/apvcode/Termux-Dev/releases/tag/android-app)**. Chaque version y est un fichier `devx-android-X.Y.Z.apk` (ouvrez le plus récent sur le téléphone et autorisez l'installation depuis cette source) ; les nouvelles versions s'ajoutent à côté des anciennes. Le code source de l'app et son propre README sont dans la [branche `android`](https://github.com/apvcode/Termux-Dev/tree/android). Les mises à jour sont intégrées dans **Paramètres → À propos**.

**DevX Android est une application IA complète et autonome** : elle fonctionne entièrement sans PC, sans compte et sans serveur de notre part :

- **Chat** avec n'importe quel fournisseur que vous ajoutez (compatible OpenAI ou Anthropic) : niveaux de raisonnement, photos et fichiers, projets, mémoire, 15 préréglages MCP cloud, import de skills en `.zip` et `skill_install`.
- **Voix** : définissez-la comme assistant du téléphone et le bouton d'alimentation l'ouvre. Elle règle des réveils, des minuteurs et des rappels, ouvre des apps, trouve des contacts, prépare des appels et des messages, et contrôle la luminosité, Ne pas déranger, la musique et le volume. Une voix naturelle de votre fournisseur peut lire les réponses à la place de la voix robotique du téléphone.
- **Lieux et météo** d'OpenStreetMap, sans clés ; elle peut aussi regarder vos photos et vos notifications quand vous le demandez.
- **Tâches planifiées** : « chaque matin, envoie-moi les actualités sur l'IA ».
- **Réponses en cartes** : tableaux, graphiques, cartes, météo, minuteurs, listes de contrôle, schémas et cartes d'apps de Google Play et F-Droid.
- **Carnets** : un lieu pour apprendre ou réunir des idées sur un sujet, avec ses propres sources (fichiers, photos, pages web ; partagez un lien depuis n'importe quelle appli). Un carnet d'étude a un objectif et un plan de leçons, des questions sous forme de formulaires, des cartes à répétition espacée (écran dédié, widget, rappel), des statistiques d'étude, un résumé audio à écouter et des réponses qui citent leurs sources par des pastilles cliquables. Les cartes peuvent avoir des images et arrivent d'Anki ou de CSV (et repartent en paquet Anki) ; une carte des notions vivante (comme dans Obsidian : on peut déplacer les notions, les chercher et les modifier à la main, dans les carnets d'étude comme dans les carnets d'idées) montre comment les idées se relient ; l'assistant peut aussi retirer, renommer et modifier des sources.
- **`@` dans le message** désigne un carnet, un projet, un fichier ou une tâche planifiée ; l'assistant reçoit ce qu'ils contiennent. Une seule recherche couvre discussions, carnets, fichiers et le texte qu'ils contiennent.
- **Bibliothèque, sauvegarde et corbeille** : chaque fichier que vous avez joint ou que l'assistant a créé, avec une visionneuse intégrée pour PDF, Word, diaporamas et tableurs ; tout (discussions, carnets, mémoire, réglages) dans un seul fichier de sauvegarde, avec les clés seulement sous mot de passe, montré avant la restauration ; une copie hebdomadaire automatique dans un dossier de votre choix ou un dossier WebDAV (Nextcloud, un NAS) ; les discussions et carnets supprimés attendent 30 jours dans la corbeille.
- **Votre apparence et caractère** : douze thèmes (noir, gris foncé, clair et d'autres) qui peuvent suivre l'heure de la journée, avec un flou désactivable ; la manière et le nom de l'assistant, verrouillage de l'appli par le verrouillage d'écran ou la biométrie, et verrous sur des discussions précises. Les discussions peuvent être épinglées, archivées et ajoutées à l'écran d'accueil ; quatre widgets et deux tuiles de réglages rapides.
- **Neuf langues**, les mêmes que devx.

### Contrôle à distance de votre PC

En plus de fonctionner de façon autonome, l'app peut piloter `devx 3.0` sur votre ordinateur. Un petit hôte tourne en arrière-plan ; le téléphone s'y connecte, et voit et contrôle les mêmes sessions : chaque chat, les réponses et le raisonnement en direct, les cartes d'approbation, les questions, le plan, les modes plan/agent/YOLO, le modèle et le fournisseur, le contexte et le coût, `/compact` et les autres commandes. Des fichiers et des photos peuvent être envoyés depuis le téléphone, et l'agent peut renvoyer des fichiers et des images : ils apparaissent dans le chat du téléphone sous forme de cartes. Tout fonctionne terminal fermé. Un téléphone associé est retiré de l'ordinateur avec `/phones` dans devx ou `devx remote revoke <name>`.

```
devx remote start     # démarre l'hôte (continue sans terminal)
devx remote pair      # affiche un code QR : scannez-le dans l'app, confirmez les six chiffres ici
devx remote status    # qui est connecté, quelles sessions sont ouvertes
devx remote devices   # téléphones associés    devx remote revoke <name>   # en retirer un
devx remote service   # démarre avec l'ordinateur (systemd / launchd / dossier Démarrage) ; aussi dans /settings. `service off` le désactive
```

Comment le téléphone atteint l'ordinateur, sans aucun serveur de notre part : d'abord directement (même Wi-Fi, un VPN comme Tailscale ou un port redirigé 47821), et quand c'est impossible (internet mobile, NAT de l'opérateur) via un relais MQTT public et gratuit. Le téléphone essaie les deux en même temps et continue d'essayer ; le relais ne voit jamais que des paquets chiffrés. Le format sur le réseau et sa sécurité sont décrits dans [docs/remote-protocol.md](docs/remote-protocol.md).

Sécurité : un téléphone n'est ajouté qu'avec un code à usage unique de `devx remote pair` (valable 5 minutes) **et** votre confirmation ici, où les deux écrans affichent les mêmes six chiffres. Les clés sont P-256 (celle du téléphone ne quitte jamais son Keystore), chaque connexion est signée et chiffrée (AES-256-GCM) avec des clés neuves. L'accès à distance est un accès shell à cet ordinateur : par défaut chaque commande demande l'approbation du téléphone, et le mode « Everything » est désactivé tant que vous ne l'activez pas pour une session.

Si le téléphone a activé la mémoire de devx, son nom accompagne le chat et l'agent d'ici reçoit un outil `phone_memory` qui demande ses notes au téléphone : rien n'est copié sur cet ordinateur.

## Commandes slash

Tapez `/` dans l’invite pour ouvrir la palette de commandes avec autocomplétion :

| Commande | Description |
| :--- | :--- |
| **`/plan`** | Passer en mode **PLAN** (architecte et planificateur des besoins) |
| **`/agent`** | Passer en mode **AGENT** (codeur et exécutant autonome) |
| **`/council`** | Lancer une délibération multi-modèles Council (jusqu’à 5 modèles, 1–3 tours, synthèse par le président, 5 essais) |
| **`/orchestra`** | Activer ou désactiver le mode d’orchestration Meneur + Ouvrier |
| **`/worker`** | Configurer ou changer le modèle ouvrier du mode Orchestra |
| **`/swarm`** | Lancer des sous-agents en parallèle pour des sous-tâches indépendantes |
| **`/subagents`** | Inspecter, gérer ou arrêter les sous-agents actifs |
| **`/btw`** | Poser une question annexe en lecture seule sans modifier les fichiers ni le contexte |
| **`/mcp`** | Gérer les serveurs Model Context Protocol (MCP) et les outils externes (`/mcp reload`) |
| **`/usage`** | Un panneau (fermer avec `Esc`) : ce qui remplit la fenêtre de contexte (prompt système, schémas d’outils, messages, résultats d’outils, images), le coût de la session et sa fiabilité, ce qui a été payé (entrée, entrée en cache, écritures en cache, sortie : jetons et montant), le trafic |
| **`/export`** | Exporter la conversation de la session en une transcription GitHub-Flavored Markdown propre |
| **`/theme [name]`** | Changer le thème de l’interface : liste filtrable de 18 palettes avec aperçu en direct (voir [Thèmes](#thèmes)) |
| **`/doctor`** | Diagnostic de l’environnement (Node, Termux, compilateurs, clés d’API) |
| **`/image`** | Coller l’image du presse-papiers (comme `Ctrl+V` / `Alt+V`) |
| **`/serve [port]`** | Démarrer un serveur HTTP local pour l’aperçu web / jeux (`/serve stop` l’arrête) |
| **`/memory`** | Voir, ajouter (`/memory add <fait>`) ou vider la banque de mémoire du projet |
| **`/copy`** | Copier la **dernière réponse** de l’IA en entier dans le presse-papiers (aussi par ssh) |
| **`/rename`** | Renommer le chat : `/rename <nom>`, sans nom l’IA le renomme (`/title` est identique) |
| **`/permissions`** | Ce qui est autorisé sans demander (« Session » / « Always » sur une carte d’approbation) ; `/permissions clear` réinitialise |
| **`/phones`** | Les téléphones associés à devx Remote : choisissez-en un pour le retirer, il est déconnecté aussitôt et ne peut plus se connecter tant qu'il n'est pas de nouveau associé |
| **`/rewind`** | Revenir à l’un de **vos messages** : la conversation après lui est supprimée (le modèle l’oublie aussi), le message revient dans la ligne de saisie pour être modifié ; les fichiers peuvent revenir aussi (avec git) |
| **`/tasks`** | Tâches en arrière-plan : liste, `/tasks <id>` pour la sortie, `/tasks stop <id\|all>`, `/tasks clear` |
| **`/undo`** | Annuler toutes les modifications de fichiers du dernier tour de l’IA |
| **`/diff`** | Voir le diff git coloré des fichiers modifiés du projet |
| **`/commit`** | Message de commit sémantique généré par l’IA et git commit |
| **`/status`** | Voir l’état du dépôt git |
| **`/session`** | Voir l’ID de la session active, les statistiques et les métadonnées |
| **`/resume`** | Parcourir et reprendre les sessions de chat enregistrées |
| **`/session del`** | Supprimer des sessions enregistrées, une par une ou en masse |
| **`/settings`** | Régler le thème, l’auto-approbation YOLO, la limite d’étapes, la mémoire du projet, la vérification des mises à jour, la limite de coût, le démarrage automatique de devx Remote et la langue de l’interface |
| **`/update`** | Chercher une nouvelle version : une carte avec les nouveautés, puis **Mettre à jour maintenant**, **Plus tard** ou (au démarrage) **Ignorer cette version**. L’installation se déroule étape par étape sur un écran en direct, vérifie que npm a bien la version et redémarre devx. En cas d’échec, vous voyez la raison et la commande à lancer à la main |
| **`/model`** | Changer le modèle du fournisseur actif avec recherche en direct |
| **`/effort [level]`** | Définir l’effort de raisonnement. Seuls les niveaux que le modèle actuel prend en charge sont proposés (voir [Effort de raisonnement](#effort-de-raisonnement)) |
| **`/provider`** | Changer de fournisseur : les connus, les vôtres, ou en ajouter un |
| **`/compact`** | Compacter et résumer les tokens du contexte du chat (le chat compacté est enregistré aussitôt, donc `/resume` donne le court) |
| **`/new [demande]`** | Commencer un nouveau chat au contexte vide (l’ancien reste enregistré) ; avec une demande, devx la traite tout de suite |
| **`/clear`** | Vider le contexte et commencer une nouvelle session (l’ancienne reste enregistrée, voir `/resume`) |
| **`/config`** | Afficher la configuration actuelle, clés d’API masquées |
| **`/init`** | Générer le guide développeur `AGENTS.md` à la racine du projet |
| **`/help`** | Afficher toutes les commandes disponibles |
| **`/exit`** | Quitter devx proprement |

---

## Raccourcis clavier

- **`Tab`** — bascule instantanément entre les modes **PLAN** et **AGENT** sans perdre votre brouillon.
- **`Ctrl+V`** / **`Alt+V`** — colle une image du presse-papiers directement dans l’invite.
- **`@filename`** — autocomplétion rapide et approximative des fichiers, et intégration complète du fichier.
- **`Backspace`** — supprime d’un coup des badges entiers comme `[Pasted text #1]` et `[1.png 203kb]`.
- **`Ctrl+Backspace`** / **`Alt+Backspace`** — efface le texte mot par mot (aussi pendant que l’agent travaille).
- **`Ctrl+Enter`** — En saisie : nouvelle ligne (nouveau paragraphe) au lieu d'envoyer. `Alt+Enter` et `Shift+Enter` font de même là où le terminal les signale ; sur un terminal qui ne sait pas les distinguer de `Enter` (un clavier de téléphone, par exemple), tapez `\` avant `Enter`. devx demande au terminal de les distinguer seulement là où l'on sait que cela marche (kitty, Ghostty, WezTerm, iTerm2, foot, Alacritty) ; Termux et d'autres terminaux qui lisent cette demande comme un code de curseur ou de style ne la reçoivent jamais. `DEVX_EXTENDED_KEYS=1` (ou `0`) l'impose (ou la désactive).
- **`Ctrl+P`** / **`Ctrl+O`** — déplie ou replie la réflexion du modèle (`Ctrl+P`) et les commandes avec leur sortie (`Ctrl+O`) dans tout le chat, y compris ce qui est déjà plus haut. Tout est replié par défaut ; fonctionne pendant que l’agent travaille et dans l’invite.
- **`Esc`** — arrête la réponse en cours et ce qu’elle a lancé (une commande en cours) ; ce que vous avez tapé attend dans l’invite suivante. Esc ferme aussi toute liste et toute carte.
- **`Ctrl+C`** — arrête immédiatement la génération en cours ou quitte.

---

## Effort de raisonnement

`/effort` règle combien le modèle réfléchit avant de répondre : `off`, `low`, `normal`, `high`, `xhigh`, `max` ou `auto` (la valeur propre au modèle, rien n’est envoyé). Les modèles diffèrent, donc le menu propose **uniquement les niveaux que le modèle actuel prend en charge** :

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

- `/effort` ouvre le menu, `/effort high` définit directement un niveau (`medium`, `none`, `maximum` et similaires fonctionnent comme alias), `/effort auto` revient à la valeur du modèle, `/effort refresh` met à jour les données dont le menu est construit (voir plus bas).
- Le choix est mémorisé **par modèle**. Après un passage à un modèle qui ne propose pas le niveau enregistré, rien n’est envoyé. Le niveau actuel s’affiche à côté du nom du modèle (`gpt-5.5 · think high` ; `think auto` signifie la valeur propre au modèle). Pendant que l’agent travaille, la ligne d’état montre combien de jetons le modèle a écrits pour votre demande (`↓ 364 tokens`), et la ligne après le tour en fait le total (`18.1k in · 59 out`).
- `devx -p "task" --effort high` définit un niveau pour une seule exécution (jamais enregistré).
- Si un point d’accès répond 400 en se plaignant du paramètre de raisonnement, devx répète la requête une fois sans lui, vous le dit et cesse de l’envoyer.

**D’où viennent les niveaux** (la première source qui connaît le modèle l’emporte ; le menu indique laquelle) :

1. **Votre propre profil** dans `~/.devxrc.json` (`reasoningProfiles`, ci-dessous).
2. **Le point d’accès lui-même.** OpenRouter liste les métadonnées de raisonnement de chaque modèle (quels niveaux il accepte, s’il peut être désactivé) ; Ollama signale une capacité « thinking » ; LiteLLM et beaucoup de passerelles ajoutent des indicateurs à leur liste de modèles. Un **fournisseur personnalisé ou tiers est interrogé une fois** : quelques petites requêtes vers *sa propre* base URL avec la clé que vous avez configurée (`GET /models`, sur une machine locale aussi `POST /api/show`, pour LiteLLM `GET /model/info`). La réponse est mise en cache un jour dans `~/.devx/capabilities.json`. Les grands éditeurs (OpenAI, Anthropic, Google...) ne sont pas interrogés, leurs listes ne disent rien du raisonnement. Désactivez avec `"probeEndpoints": false` dans `~/.devxrc.json`.
3. **Le catalogue [models.dev](https://models.dev)** : options de raisonnement de **7 458** modèles chez **304** fournisseurs (niveaux, bascule, budgets de jetons). Un instantané est fourni avec devx, donc rien n’est téléchargé par défaut. `/effort refresh` télécharge le catalogue actuel dans `~/.devx/` et réinterroge le point d’accès ; c’est la seule fois où devx contacte models.dev, et seulement parce que vous avez lancé cette commande. Le même téléchargement met à jour les prix utilisés pour l’affichage du coût (voir Coût).
4. **Règles par nom de modèle**, le recours pour tout ce que les sources ne décrivent pas (tableau ci-dessous).

La façon dont un niveau est écrit dans la requête dépend encore de l’API de votre base URL ; cette partie est intégrée à devx.

Règles par nom de modèle (le recours) :

| Modèle | Niveaux | Envoyé comme |
| :--- | :--- | :--- |
| OpenAI série o, gpt-oss | low, normal, high | `reasoning_effort` (`reasoning.effort` sur OpenRouter) |
| GPT-5 à GPT-6.3 (sol, luna, terra, astra, codex) | off (minimal sur GPT-5), low, normal, high, plus xhigh à partir de 5.2 | `reasoning_effort` |
| Grok 3 mini | low, high | `reasoning_effort` |
| Grok 4.3 à 4.7 (et plus récents) | low, normal, high, xhigh | `reasoning_effort` |
| Claude 3.7 / 4.x / 5.x (Opus, Sonnet, Haiku, Fable, Mythos) | off, low, normal, high, xhigh, max (Opus 4 et 4.1 sans max) | `thinking.budget_tokens` (Anthropic), `reasoning.max_tokens` (OpenRouter) |
| Gemini 3.x / 4.x Pro et série 4.x (argon, carbon, helium, hydrogen, neon) | low, normal, high, xhigh, max | `reasoning_effort` |
| Gemini 3.x / 4.x Flash et Flash-Lite | low, normal, high | `reasoning_effort` |
| Gemini 2.5 Pro / Flash | de low à max (Flash aussi off) | `thinking_budget` (Google), `reasoning.max_tokens` (OpenRouter) |
| Qwen3 à Qwen4 (3.5–3.8, 4) | off, low, normal, high, max | `enable_thinking` / `thinking_budget` (DashScope) |
| DeepSeek V3.1+, V4 / V4.1, GLM 4.5–5.3 | off, normal | `reasoning.enabled`, `thinking.type` |
| DeepSeek-R1, QwQ, Grok 4.0–4.2, Grok 4.20 multi-agent, Magistral | aucun : ils raisonnent toujours | rien |

Un modèle qu’aucune source ne décrit n’a aucun niveau plutôt qu’une supposition. Si vous savez comment il accepte un réglage de raisonnement, décrivez-le dans `~/.devxrc.json` :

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

`param` peut être imbriqué (`"reasoning.effort"`). Un profil remplace aussi le tableau intégré pour cet ID de modèle.

---

## Écrire pendant que l’agent travaille

Le cadre du prompt reste en bas du terminal pendant une tâche (avec le contexte et le coût en direct), et le travail de l'agent défile au-dessus. Tapez dedans pendant que l'agent lit des fichiers, exécute des commandes ou réfléchit, puis appuyez sur Entrée : le message est mis en file et l'agent le reçoit **à son prochain pas**, entre deux appels d'outils ; il poursuit donc son travail mais tient compte de votre remarque. Un message tapé pendant que le modèle écrit sa réponse finale reçoit une réponse à part au lieu d'être jeté. `Ctrl+Enter` commence une nouvelle ligne dans votre message au lieu de l'envoyer (`Alt+Enter` et `Shift+Enter` aussi ; un `\` avant `Entrée` le fait sur les terminaux qui ne savent pas les distinguer). `Ctrl+Backspace` efface un mot. Tapez `/` et la liste de toutes les commandes s'ouvre (les flèches défilent, `Tab` complète, `Entrée` exécute) : celles qui ne font qu'afficher ou changer un réglage (`/settings`, `/model`, `/theme`, `/usage`, `/mcp`, `/tasks`, `/help` et d'autres) s'ouvrent aussitôt pendant que l'agent travaille, et il attend ; celles qui modifient la conversation (`/compact`, `/new`, `/undo`, `/plan` ...) s'exécutent quand l'agent a fini. Les flèches haut et bas rappellent les lignes envoyées auparavant, y compris dans d'anciens chats (conservées dans `~/.devx/history.jsonl`). `↓` reprend un message en attente dans la ligne pour le modifier ; `Entrée` sur une ligne vide l'envoie **maintenant** (la réponse en cours est arrêtée). Les flèches fonctionnent aussi avec Verr. Maj et Verr. Num activés. Un message qui commence par un chemin de fichier (`/home/me/boot.img flash this`) est un message, pas une commande. `Échap` (ou `Ctrl+C`) arrête l'agent et remet ce que vous avez tapé dans le prompt suivant. Les mentions `@file` fonctionnent aussi dans ces messages. Tant qu'une carte d'approbation ou une question est à l'écran, la ligne s'efface, de sorte que votre `y` / `n` n'atterrit jamais dans le message. Désactivez-le avec `"ui": { "typeAhead": false }` dans `~/.devxrc.json`.

---

## Fenêtre de contexte

La taille de la fenêtre est recherchée, pas inventée. Dans cet ordre : `contextLimits` dans `~/.devxrc.json` (votre propre nombre par ID de modèle), le catalogue [models.dev](https://models.dev) (le nombre du fabricant pour **14 244** modèles ; un instantané est fourni avec devx, `/effort refresh` télécharge le catalogue actuel), la valeur enregistrée au choix du modèle, la table de modèles de devx, une règle par nom de modèle, et seulement ensuite une valeur par défaut de 128k. `/usage` indique laquelle a servi et avertit quand c’est une supposition. Les anciens messages sont abandonnés au-delà de 85 % de la fenêtre : une fenêtre trop petite fait oublier devx trop tôt, une trop grande fait refuser la requête par le fournisseur (devx raccourcit alors l’historique et réessaie).

```json
{ "contextLimits": { "my-model": 65536 } }
```

---

## Formats d’API (OpenAI et Anthropic)

Deux formats d’échange existent : **OpenAI** (`/v1/chat/completions`) et **Anthropic** (`/v1/messages`). Le format Anthropic natif porte des blocs de raisonnement signés, la mise en cache des prompts et une comptabilité exacte du cache, donc les modèles Claude fonctionnent mieux avec lui. devx parle les deux et choisit le format **pour chaque modèle, tout seul, avec une seule clé** :

- `api.anthropic.com` et les base URL avec un chemin `/anthropic/` (MiniMax, Z.ai et similaires) utilisent le format Anthropic.
- Pour toute autre passerelle personnalisée, devx demande deux fois la liste des modèles (quelques petites requêtes `GET {root}/v1/models` vers votre propre base URL avec votre propre clé) : une fois comme client OpenAI et une fois comme client Anthropic. Les modèles que seule la seconde liste contient (typiquement Claude) passent par le format Anthropic, tout le reste par le format OpenAI. `/model` montre les deux listes dans un seul sélecteur et marque celles d’Anthropic. Définissez la base URL une fois (`https://gateway.example.com/v1` ou sans `/v1`) ; rien n’est à configurer par modèle.
- La réponse est mise en cache un jour dans `~/.devx/formats.json` (ID de modèles uniquement, jamais la clé). `"probeEndpoints": false` désactive l’interrogation, `"apiFormat": "openai"` ou `"anthropic"` dans `~/.devxrc.json` impose un format pour tout.
- Les niveaux de raisonnement (`/effort`) sont écrits comme l’API Anthropic l’attend (`thinking.budget_tokens`) chaque fois que le format Anthropic est utilisé, même derrière une passerelle. Les blocs de raisonnement sont conservés et renvoyés avec la requête suivante, pour que le modèle ne perde pas le fil entre les appels d’outils. Si une passerelle les rejette, ou rejette les marqueurs de cache, un `max_tokens` trop grand ou le réglage de raisonnement, devx réessaie une fois sans la partie fautive et vous le dit.

## Coût

Chaque requête renvoie toute la conversation, et le nombre à côté de l'indicateur de contexte additionne ce qu'a coûté chacune de ces requêtes (l'entrée en cache est moins chère et facturée comme telle). L'indicateur de contexte lui-même affiche 0 pour un chat vide et, dès le premier message, tout ce que la requête suivante transporte : prompt système et schémas d'outils compris.

Le nombre à côté de la jauge de contexte est l’argent dépensé dans cette session. Il indique le degré de certitude de devx :

| Affiché | Signification |
| :--- | :--- |
| `$0.0123` | exact : rapporté par le fournisseur, ou calculé d’après la grille tarifaire de l’éditeur |
| `~$0.0123` | une estimation : calculée avec le prix [models.dev](https://models.dev) du même modèle (une passerelle peut facturer autrement) |
| `$0.0123+` | au moins ce montant : certaines requêtes n’ont pas de prix connu et ne sont pas comptées |
| `n/a` | aucun prix connu pour le modèle |

Les prix sont cherchés dans cet ordre, la première source qui connaît le modèle l'emporte : le coût que le fournisseur a mis dans sa réponse (OpenRouter `usage.cost`, LiteLLM) – vos propres `prices` dans `~/.devxrc.json` – la liste de prix propre du point d'accès (OpenRouter, LiteLLM) – le catalogue models.dev (**9 898** modèles chez **317** fournisseurs ; un instantané est fourni avec devx, `/effort refresh` télécharge l'actuel). Les tokens d'entrée en cache, les écritures en cache et les paliers de long contexte sont facturés séparément, comme le font les éditeurs. Une requête partie mais restée sans réponse (annulée avec Ctrl+C, connexion perdue, délai dépassé d'une passerelle sur un modèle lent) est généralement facturée quand même par le fournisseur, et une nouvelle tentative renvoie toute la conversation : ces requêtes sont comptées aussi, comme une estimation (`~`). Les petites tâches annexes (titre du chat, message de `/commit`, résumé de `/compact`) s'exécutent avec le niveau de raisonnement le plus léger que le modèle propose, et leur coût fait partie du total. Un modèle introuvable n'est jamais affiché comme gratuit : seuls les modèles `:free` et les serveurs locaux ne coûtent rien. `/usage` liste aussi l'entrée en cache et le nombre de requêtes qui n'ont pas pu être chiffrées.

```json
{
  "prices": {
    "my-model": { "input": 0.5, "output": 2.0, "cacheRead": 0.05 }
  }
}
```

Les valeurs sont en USD par million de jetons.

---

## Thèmes

`/theme` ouvre une liste que vous pouvez filtrer en tapant ; le thème surligné est prévisualisé dans ses propres couleurs sous la liste. `/theme nord` (ou un alias comme `tokyo`, `mocha`, `gh`) change directement, et le choix est enregistré.

Un thème est une palette complète : accent, une seconde couleur pour le mode plan, couleurs de succès / avertissement / erreur, une couleur pour le mode YOLO, quatre niveaux de gris pour le texte, le texte secondaire, les conseils et les bordures, et le fond de l’écho de votre message. Chaque thème est vérifié dans les tests pour un contraste lisible sur fond sombre.

| Thème | Caractère |
| :--- | :--- |
| `cyan` Cyan Cyber (par défaut) | cyan électrique et obsidienne |
| `purple` Synthwave Purple | magenta néon, violet rétro |
| `matrix` Matrix Hacker | vert phosphore |
| `amber` Solar Amber | or chaud de CRT |
| `crimson` Ruby Crimson | rouge écarlate |
| `monochrome` Pure Monochrome | uniquement blanc et gris |
| `nord` Nord Frost | bleus arctiques |
| `dracula` Dracula | violet avec rose et vert |
| `tokyonight` Tokyo Night | indigo et bleu |
| `gruvbox` Gruvbox | jaune et orange rétro |
| `catppuccin` Catppuccin Mocha | mauve pastel |
| `solarized` Solarized Dark | sarcelle et olive peu éblouissantes |
| `rosepine` Rose Pine | rose doux et or |
| `monokai` Monokai | citron vert et magenta |
| `github` GitHub Dark | bleu et vert nets |
| `ocean` Deep Ocean | cyan des grands fonds |
| `sunset` Sunset Glow | corail et violet |
| `forest` Forest Moss | verts de mousse |

Les couleurs sont exactes sur les terminaux compatibles truecolor (`COLORTERM=truecolor`) ; sur les terminaux 256 couleurs, chaque couleur est ramenée à l’entrée de palette la plus proche. Définissez `DEVX_COLOR=256` ou `DEVX_COLOR=truecolor` pour forcer l’un des deux.

---

## Hooks, limites et permissions

- **Limite de coût.** `/settings` → `Cost limit` (ou `"maxCostPerSession": 5` dans `~/.devxrc.json`, USD). À 80 %, devx vous avertit ; à la limite, il arrête la tâche, et avant le message suivant il demande s'il faut dépenser plus (continuer relève la limite de cette session seulement).
- **Autorisé sans demander.** Sur une carte d'approbation, `Session` autorise une commande (par programme et sous-commande, comme `npm test`) ou un outil MCP jusqu'à la fermeture de devx ; `Always` la garde dans `~/.devxrc.json` (`bashAllowlist`, `allowedTools`). Les commandes dangereuses, les lectures de secrets, les chaînes (`&&`, `;`, `|`) et les redirections ne sont jamais retenues. `/permissions` les liste, `/permissions clear` les efface.
- **Une carte sans réponse dit non.** La carte d’approbation décompte une minute (`auto-deny 0:58` dans son cadre) ; si personne ne répond, la carte est effacée, l’action est refusée (jamais autorisée) et le chat garde `no answer in 60s: the action was denied`. La carte sur le téléphone attend la même minute.
- **Hooks.** Des commandes exécutées autour des outils de l'agent, définies dans `~/.devxrc.json` :

  ```json
  {
    "hooks": {
      "PreToolUse":  [{ "matcher": "bash", "command": "./check-command.sh" }],
      "PostToolUse": [{ "matcher": "write_file|edit_file", "command": "npx prettier --write ." }]
    }
  }
  ```

  `matcher` est une expression régulière pour le nom de l'outil (aucune ou `*` : tous les outils). La commande reçoit l'appel en JSON sur stdin (`event`, `tool_name`, `tool_input` et, pour `PostToolUse`, `tool_result`) et `DEVX_HOOK_EVENT` / `DEVX_TOOL_NAME` dans l'environnement. Le code de sortie `2` d'un hook `PreToolUse` arrête l'outil et dit au modèle ce que la commande a écrit sur stderr ; le code de sortie `2` d'un hook `PostToolUse` ajoute ce texte au résultat. Les hooks d'un projet (`.devx.json`) ne comptent que dans un espace de travail de confiance ; un hook dispose de 10 secondes.
- **Secrets dans la sortie.** Les clés et les jetons dans la sortie d'un outil (`sk-…`, `ghp_…`, `Bearer …`, `"apiKey": "…"`, clés privées) sont remplacés par `[hidden secret]` avant que le modèle, le chat et la session enregistrée ne les voient.
- **Annuler pour tout.** Avec git, `/undo` remet tout le dossier dans l'état d'avant le dernier tour, y compris ce qu'ont fait les commandes shell (les fichiers de `.gitignore` ne sont pas touchés).
- **Le plan approuvé** est enregistré dans `.devx/plan.md` et donné à l'agent pendant 24 heures. **La mémoire du projet** de plus de ~4000 caractères est réduite aux faits les plus récents pour le modèle.
- **MCP.** `/mcp add <name> <command> [args]` ou `/mcp add <name> <https-url>` (un serveur distant en HTTP ; mettez un jeton dans `headers` sous la forme `"Bearer ${TOKEN}"`), `/mcp remove <name>`, `/mcp import` (depuis Claude Code).
- **Outils MCP à la demande.** Le schéma de chaque outil MCP est envoyé à chaque requête, et un gros serveur (Notion a ~80 outils) peut coûter 100k tokens avant même que vous tapiez quoi que ce soit. Aussi devx envoie-t-il d'emblée les outils des petits serveurs et retient ceux des gros : l'agent voit la liste des serveurs dans son outil `mcp_search`, trouve et charge seulement les outils dont une tâche a besoin (`mcp_search` avec des mots-clés, des noms d'outils ou simplement un nom de serveur), et les appelle dès son pas suivant. Les outils chargés restent pour le chat (un chat repris retrouve ceux qu'il a utilisés). Les serveurs qui attendent sont déterminés par la taille (tous les outils envoyés ensemble restent sous ~4k tokens) ; forcez-le par serveur avec `"lazy": true` ou `"lazy": false` dans `mcp.json`.

## Modèle de sécurité

`devx` exécute des commandes et modifie des fichiers sur votre machine pour le compte d’un modèle d’IA ; il est donc prudent par défaut :

- **Confiance dans l’espace de travail.** La première fois que vous ouvrez un dossier, on vous demande si vous lui faites confiance (par défaut : non). Dans un dossier non fiable, `provider`, `apiKey`, `baseUrl`, `autoApprove` et `bashAllowlist` du `.devx.json` du projet sont **ignorés**. Un dépôt cloné ne peut pas rediriger votre clé d’API vers son propre serveur ni activer YOLO.
- **Les serveurs MCP du projet demandent une approbation.** Les serveurs MCP déclarés par un projet (`.mcp.json`, `.devx/mcp.json`, `.claude/mcp.json`, `.devx.json`) sont des programmes qui s’exécuteraient sur votre machine. Vous examinez une fois les commandes exactes ; si elles changent, on vous redemande. En mode headless (`-p`), les serveurs de projet non approuvés sont ignorés. Les serveurs de `~/.devxrc.json` et `~/.devx/mcp.json` démarrent toujours.
- **Confirmations.** En mode sûr, `bash`, `install_package`, les outils MCP, le serveur d’aperçu et chaque lecture ou écriture **hors du dossier du projet** demandent une confirmation.
- **YOLO (`--yolo`) n’est pas un bac à sable.** Il saute les confirmations courantes, mais demande encore avant les commandes shell dangereuses (suppressions récursives hors du projet, `find -delete` sur de larges chemins, `curl … | sh`, `sudo`, `git push --force`, …) et avant de toucher aux identifiants (`~/.ssh`, `~/.aws`, `~/.devxrc.json`, `.env`, clés privées). La vérification du shell analyse les commandes jeton par jeton, mais une commande volontairement obscurcie peut encore passer ; n’utilisez donc YOLO que dans des dossiers et des environnements que vous pouvez vous permettre de perdre. En mode headless, ces confirmations ne peuvent pas être affichées, l’action est donc refusée.
- **Extra (`--extra`, ou `/settings` quand YOLO est activé) ne demande absolument rien.** Ni les commandes dangereuses, ni les fichiers d’identifiants, ni un nouveau serveur MCP : l’agent peut exécuter n’importe quelle commande. Un avertissement s’affiche à l’activation, le cadre de l’invite indique `extra` et, comme YOLO, il est désactivé au prochain démarrage. À n’utiliser que dans un environnement que vous pouvez perdre.
- **`fetch_url`** refuse localhost, les réseaux privés et les adresses de métadonnées cloud (aussi après des redirections). Définissez `DEVX_ALLOW_PRIVATE_NETWORK=1` pour autoriser des serveurs de documentation locaux.
- **`/serve`** écoute sur votre réseau local (c’est ainsi que fonctionne le QR code du téléphone). Il ne sert jamais les dotfiles, les clés, `node_modules` ni les liens symboliques qui sortent du projet, n’envoie pas d’en-têtes CORS permissifs et rejette les requêtes adressées à un nom d’hôte public.
- **Secrets au repos.** `~/.devxrc.json`, `~/.devx/` et les sessions enregistrées sont créés lisibles par vous seul (`0600` / `0700`). Les fichiers de session contiennent toute la conversation, y compris le contenu des fichiers lus par l’agent.
- **Connexions silencieuses.** Une requête qui n'obtient ni réponse ni nouvelles données pendant 300 s est abandonnée et renvoyée (un téléphone peut perdre la connexion sans que l'app s'en aperçoive). `"requestTimeoutSeconds": 600` dans `~/.devxrc.json` change la durée, `0` la désactive. Un modèle qui réfléchit pendant des minutes sans envoyer un seul octet a besoin d'une valeur plus grande.
- **Les images des chats enregistrés** sont conservées dans des fichiers à côté du chat (`~/.devx/sessions/<id>.images/`), pas dans son JSON, de sorte que l'enregistrement reste rapide et que `/resume` s'ouvre vite. Elles sont supprimées avec le chat.
- **Un chat survit à une coupure.** Pendant que l'agent travaille, chaque nouveau message est ajouté à un journal à côté du chat (`~/.devx/sessions/<id>.jsonl`) et écrit sur le disque ; le chat entier est écrit une fois par tour, à côté puis renommé, la version précédente restant en `.bak`. Une coupure de courant coûte l'étape en cours, pas la conversation, et `/resume` ramène le chat.
- **Limites.** `bash` arrête les commandes après 120 s par défaut (le modèle peut passer `timeout_seconds`, maximum 1800) et ferme stdin. Une longue sortie garde son début et sa fin. `read_file` renvoie au plus ~60 000 caractères par appel et prend en charge `startLine` / `endLine`.

---

## Soutenir le projet

Si **devx** vous est utile, pensez à lui donner une étoile sur [GitHub](https://github.com/apvcode/Termux-Dev) — cela aide le projet à grandir et motive la suite du développement !

---

## License

Ce projet est distribué sous [licence MIT](LICENSE).

---

<div align="center">

Réalisé par [ApvCode](https://github.com/ApvCode) pour les développeurs, les vibe coders et les hackers Termux.

</div>
