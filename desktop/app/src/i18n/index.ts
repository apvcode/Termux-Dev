import { useEffect, useState } from 'react';
import { TRANSLATIONS } from './translations';

export type LangId = 'en' | 'ru' | 'uk' | 'de' | 'es' | 'fr' | 'pt' | 'zh' | 'ja';

export const LANGUAGES: Array<{ id: LangId; name: string }> = [
  { id: 'en', name: 'English' },
  { id: 'ru', name: 'Русский' },
  { id: 'uk', name: 'Українська' },
  { id: 'de', name: 'Deutsch' },
  { id: 'es', name: 'Español' },
  { id: 'fr', name: 'Français' },
  { id: 'pt', name: 'Português' },
  { id: 'zh', name: '中文' },
  { id: 'ja', name: '日本語' },
];

const LOCALES: Record<LangId, string> = {
  en: 'en-US',
  ru: 'ru-RU',
  uk: 'uk-UA',
  de: 'de-DE',
  es: 'es-ES',
  fr: 'fr-FR',
  pt: 'pt-PT',
  zh: 'zh-CN',
  ja: 'ja-JP',
};

export interface UiStrings {
  chatMode: string;
  agentMode: string;
  newChat: string;
  newAgentSession: string;
  recentChats: string;
  agentSessions: string;
  searchSessions: string;
  settings: string;
  chooseFolder: string;
  coreConnected: string;
  coreConnecting: string;
  coreDetached: string;
  coreDisconnected: string;
  settingsTitle: string;
  tabAppearance: string;
  tabProviders: string;
  tabMcp: string;
  tabGeneral: string;
  quickThemes: string;
  otherThemes: string;
  configuredProviders: string;
  availableProviders: string;
  addCustomProvider: string;
  searchProviders: string;
  currentBadge: string;
  setCurrent: string;
  setKey: string;
  saveKey: string;
  remove: string;
  add: string;
  mcpServers: string;
  addMcpServer: string;
  languageLabel: string;
  maxIterationsLabel: string;
  maxContextLabel: string;
  autostartLabel: string;
  remoteLabel: string;
  computerNameLabel: string;
  enableRemote: string;
  save: string;
  close: string;
}

const en: UiStrings = {
  chatMode: 'Chat',
  agentMode: 'Agent',
  newChat: 'New chat',
  newAgentSession: 'New agent session',
  recentChats: 'Recent chats',
  agentSessions: 'Agent sessions',
  searchSessions: 'Search sessions…',
  settings: 'Settings',
  chooseFolder: 'Choose project folder',
  coreConnected: 'Core connected',
  coreConnecting: 'Connecting to core…',
  coreDetached: 'UI Preview',
  coreDisconnected: 'Core disconnected',
  settingsTitle: 'Settings',
  tabAppearance: 'Appearance',
  tabProviders: 'Providers',
  tabMcp: 'MCP',
  tabGeneral: 'General',
  quickThemes: 'Quick themes',
  otherThemes: 'Other themes',
  configuredProviders: 'Configured providers',
  availableProviders: 'All providers (170+)',
  addCustomProvider: 'Add custom provider',
  searchProviders: 'Search providers…',
  currentBadge: 'Current',
  setCurrent: 'Use',
  setKey: 'API Key',
  saveKey: 'Save key',
  remove: 'Remove',
  add: 'Add',
  mcpServers: 'MCP servers',
  addMcpServer: 'Add MCP server',
  languageLabel: 'Language',
  maxIterationsLabel: 'Max iterations per turn',
  maxContextLabel: 'Max context tokens (0 = auto)',
  autostartLabel: 'Start core with system',
  remoteLabel: 'Devx Remote (phone access)',
  computerNameLabel: 'Computer name for phone',
  enableRemote: 'Enable Remote',
  save: 'Save',
  close: 'Close',
};

const ru: UiStrings = {
  chatMode: 'Чат',
  agentMode: 'Агент',
  newChat: 'Новый чат',
  newAgentSession: 'Новая сессия агента',
  recentChats: 'Недавние чаты',
  agentSessions: 'Сессии агента',
  searchSessions: 'Поиск сессий…',
  settings: 'Настройки',
  chooseFolder: 'Выбрать папку проекта',
  coreConnected: 'Ядро подключено',
  coreConnecting: 'Подключение к ядру…',
  coreDetached: 'Предпросмотр UI',
  coreDisconnected: 'Ядро не подключено',
  settingsTitle: 'Настройки',
  tabAppearance: 'Оформление',
  tabProviders: 'Провайдеры',
  tabMcp: 'MCP',
  tabGeneral: 'Общие и язык',
  quickThemes: 'Быстрый выбор',
  otherThemes: 'Другие темы',
  configuredProviders: 'Настроенные провайдеры',
  availableProviders: 'Все провайдеры (170+)',
  addCustomProvider: 'Добавить свой провайдер',
  searchProviders: 'Поиск провайдера…',
  currentBadge: 'Текущий',
  setCurrent: 'Выбрать',
  setKey: 'Ключ API',
  saveKey: 'Сохранить ключ',
  remove: 'Удалить',
  add: 'Добавить',
  mcpServers: 'MCP-серверы',
  addMcpServer: 'Добавить MCP-сервер',
  languageLabel: 'Язык интерфейса',
  maxIterationsLabel: 'Лимит шагов агента за ход',
  maxContextLabel: 'Лимит контекста (0 = авто)',
  autostartLabel: 'Автозапуск ядра с системой',
  remoteLabel: 'Devx Remote (доступ с телефона)',
  computerNameLabel: 'Имя компьютера на телефоне',
  enableRemote: 'Включить Remote',
  save: 'Сохранить',
  close: 'Закрыть',
};

const uk: UiStrings = {
  chatMode: 'Чат',
  agentMode: 'Агент',
  newChat: 'Новий чат',
  newAgentSession: 'Нова сесія агента',
  recentChats: 'Останні чати',
  agentSessions: 'Сесії агента',
  searchSessions: 'Пошук сесій…',
  settings: 'Налаштування',
  chooseFolder: 'Вибрати папку проєкту',
  coreConnected: 'Ядро підключено',
  coreConnecting: 'Підключення до ядра…',
  coreDetached: 'Попередній перегляд UI',
  coreDisconnected: 'Ядро не підключено',
  settingsTitle: 'Налаштування',
  tabAppearance: 'Оформлення',
  tabProviders: 'Провайдери',
  tabMcp: 'MCP',
  tabGeneral: 'Загальні та мова',
  quickThemes: 'Швидкий вибір',
  otherThemes: 'Інші теми',
  configuredProviders: 'Налаштовані провайдери',
  availableProviders: 'Усі провайдери (170+)',
  addCustomProvider: 'Додати власного провайдера',
  searchProviders: 'Пошук провайдера…',
  currentBadge: 'Поточний',
  setCurrent: 'Вибрати',
  setKey: 'Ключ API',
  saveKey: 'Зберегти ключ',
  remove: 'Видалити',
  add: 'Додати',
  mcpServers: 'MCP-сервери',
  addMcpServer: 'Додати MCP-сервер',
  languageLabel: 'Мова інтерфейсу',
  maxIterationsLabel: 'Ліміт кроків агента за хід',
  maxContextLabel: 'Ліміт контексту (0 = авто)',
  autostartLabel: 'Автозапуск ядра із системою',
  remoteLabel: 'Devx Remote (доступ із телефону)',
  computerNameLabel: 'Ім’я комп’ютера на телефоні',
  enableRemote: 'Увімкнути Remote',
  save: 'Зберегти',
  close: 'Закрити',
};

const de: UiStrings = {
  chatMode: 'Chat',
  agentMode: 'Agent',
  newChat: 'Neuer Chat',
  newAgentSession: 'Neue Agent-Sitzung',
  recentChats: 'Letzte Chats',
  agentSessions: 'Agent-Sitzungen',
  searchSessions: 'Sitzungen suchen…',
  settings: 'Einstellungen',
  chooseFolder: 'Projektordner wählen',
  coreConnected: 'Core verbunden',
  coreConnecting: 'Verbinde mit Core…',
  coreDetached: 'UI-Vorschau',
  coreDisconnected: 'Core getrennt',
  settingsTitle: 'Einstellungen',
  tabAppearance: 'Darstellung',
  tabProviders: 'Anbieter',
  tabMcp: 'MCP',
  tabGeneral: 'Allgemein',
  quickThemes: 'Schnellauswahl',
  otherThemes: 'Weitere Designs',
  configuredProviders: 'Konfigurierte Anbieter',
  availableProviders: 'Alle Anbieter (170+)',
  addCustomProvider: 'Eigenen Anbieter hinzufügen',
  searchProviders: 'Anbieter suchen…',
  currentBadge: 'Aktiv',
  setCurrent: 'Verwenden',
  setKey: 'API-Schlüssel',
  saveKey: 'Schlüssel speichern',
  remove: 'Entfernen',
  add: 'Hinzufügen',
  mcpServers: 'MCP-Server',
  addMcpServer: 'MCP-Server hinzufügen',
  languageLabel: 'Sprache',
  maxIterationsLabel: 'Max. Schritte pro Zug',
  maxContextLabel: 'Max. Kontext-Tokens (0 = Auto)',
  autostartLabel: 'Core mit System starten',
  remoteLabel: 'Devx Remote (Handy-Zugriff)',
  computerNameLabel: 'Computername für das Handy',
  enableRemote: 'Remote aktivieren',
  save: 'Speichern',
  close: 'Schließen',
};

const es: UiStrings = {
  chatMode: 'Chat',
  agentMode: 'Agente',
  newChat: 'Nuevo chat',
  newAgentSession: 'Nueva sesión',
  recentChats: 'Chats recientes',
  agentSessions: 'Sesiones del agente',
  searchSessions: 'Buscar sesiones…',
  settings: 'Ajustes',
  chooseFolder: 'Elegir carpeta del proyecto',
  coreConnected: 'Núcleo conectado',
  coreConnecting: 'Conectando al núcleo…',
  coreDetached: 'Vista previa UI',
  coreDisconnected: 'Núcleo desconectado',
  settingsTitle: 'Ajustes',
  tabAppearance: 'Apariencia',
  tabProviders: 'Proveedores',
  tabMcp: 'MCP',
  tabGeneral: 'General',
  quickThemes: 'Temas rápidos',
  otherThemes: 'Otros temas',
  configuredProviders: 'Proveedores configurados',
  availableProviders: 'Todos los proveedores (170+)',
  addCustomProvider: 'Añadir proveedor propio',
  searchProviders: 'Buscar proveedor…',
  currentBadge: 'Actual',
  setCurrent: 'Usar',
  setKey: 'Clave API',
  saveKey: 'Guardar clave',
  remove: 'Eliminar',
  add: 'Añadir',
  mcpServers: 'Servidores MCP',
  addMcpServer: 'Añadir servidor MCP',
  languageLabel: 'Idioma',
  maxIterationsLabel: 'Máx. pasos por turno',
  maxContextLabel: 'Máx. tokens de contexto (0 = auto)',
  autostartLabel: 'Iniciar núcleo con el sistema',
  remoteLabel: 'Devx Remote (acceso desde el móvil)',
  computerNameLabel: 'Nombre del PC en el móvil',
  enableRemote: 'Activar Remote',
  save: 'Guardar',
  close: 'Cerrar',
};

const fr: UiStrings = {
  chatMode: 'Chat',
  agentMode: 'Agent',
  newChat: 'Nouveau chat',
  newAgentSession: 'Nouvelle session',
  recentChats: 'Chats récents',
  agentSessions: 'Sessions agent',
  searchSessions: 'Rechercher des sessions…',
  settings: 'Paramètres',
  chooseFolder: 'Choisir le dossier du projet',
  coreConnected: 'Noyau connecté',
  coreConnecting: 'Connexion au noyau…',
  coreDetached: 'Aperçu UI',
  coreDisconnected: 'Noyau déconnecté',
  settingsTitle: 'Paramètres',
  tabAppearance: 'Apparence',
  tabProviders: 'Fournisseurs',
  tabMcp: 'MCP',
  tabGeneral: 'Général',
  quickThemes: 'Thèmes rapides',
  otherThemes: 'Autres thèmes',
  configuredProviders: 'Fournisseurs configurés',
  availableProviders: 'Tous les fournisseurs (170+)',
  addCustomProvider: 'Ajouter un fournisseur',
  searchProviders: 'Rechercher un fournisseur…',
  currentBadge: 'Actif',
  setCurrent: 'Utiliser',
  setKey: 'Clé API',
  saveKey: 'Enregistrer la clé',
  remove: 'Supprimer',
  add: 'Ajouter',
  mcpServers: 'Serveurs MCP',
  addMcpServer: 'Ajouter un serveur MCP',
  languageLabel: 'Langue',
  maxIterationsLabel: 'Itérations max. par tour',
  maxContextLabel: 'Tokens de contexte max. (0 = auto)',
  autostartLabel: 'Démarrer le noyau avec le système',
  remoteLabel: 'Devx Remote (accès mobile)',
  computerNameLabel: 'Nom du PC sur mobile',
  enableRemote: 'Activer Remote',
  save: 'Enregistrer',
  close: 'Fermer',
};

const pt: UiStrings = {
  chatMode: 'Chat',
  agentMode: 'Agente',
  newChat: 'Novo chat',
  newAgentSession: 'Nova sessão',
  recentChats: 'Chats recentes',
  agentSessions: 'Sessões do agente',
  searchSessions: 'Pesquisar sessões…',
  settings: 'Configurações',
  chooseFolder: 'Escolher pasta do projeto',
  coreConnected: 'Núcleo conectado',
  coreConnecting: 'Conectando ao núcleo…',
  coreDetached: 'Pré-visualização UI',
  coreDisconnected: 'Núcleo desconectado',
  settingsTitle: 'Configurações',
  tabAppearance: 'Aparência',
  tabProviders: 'Provedores',
  tabMcp: 'MCP',
  tabGeneral: 'Geral',
  quickThemes: 'Temas rápidos',
  otherThemes: 'Outros temas',
  configuredProviders: 'Provedores configurados',
  availableProviders: 'Todos os provedores (170+)',
  addCustomProvider: 'Adicionar provedor personalizado',
  searchProviders: 'Buscar provedor…',
  currentBadge: 'Atual',
  setCurrent: 'Usar',
  setKey: 'Chave API',
  saveKey: 'Salvar chave',
  remove: 'Remover',
  add: 'Adicionar',
  mcpServers: 'Servidores MCP',
  addMcpServer: 'Adicionar servidor MCP',
  languageLabel: 'Idioma',
  maxIterationsLabel: 'Máx. iterações por turno',
  maxContextLabel: 'Máx. tokens de contexto (0 = auto)',
  autostartLabel: 'Iniciar núcleo com o sistema',
  remoteLabel: 'Devx Remote (acesso pelo celular)',
  computerNameLabel: 'Nome do PC no celular',
  enableRemote: 'Ativar Remote',
  save: 'Salvar',
  close: 'Fechar',
};

const zh: UiStrings = {
  chatMode: '聊天',
  agentMode: '智能体',
  newChat: '新聊天',
  newAgentSession: '新智能体会话',
  recentChats: '最近聊天',
  agentSessions: '智能体会话',
  searchSessions: '搜索会话…',
  settings: '设置',
  chooseFolder: '选择项目文件夹',
  coreConnected: '核心已连接',
  coreConnecting: '正在连接核心…',
  coreDetached: '界面预览',
  coreDisconnected: '核心未连接',
  settingsTitle: '设置',
  tabAppearance: '外观',
  tabProviders: '提供商',
  tabMcp: 'MCP',
  tabGeneral: '常规与语言',
  quickThemes: '快速主题',
  otherThemes: '更多主题',
  configuredProviders: '已配置提供商',
  availableProviders: '全部提供商 (170+)',
  addCustomProvider: '添加自定义提供商',
  searchProviders: '搜索提供商…',
  currentBadge: '当前',
  setCurrent: '使用',
  setKey: 'API 密钥',
  saveKey: '保存密钥',
  remove: '移除',
  add: '添加',
  mcpServers: 'MCP 服务器',
  addMcpServer: '添加 MCP 服务器',
  languageLabel: '界面语言',
  maxIterationsLabel: '每轮最大步数',
  maxContextLabel: '最大上下文 Token (0 = 自动)',
  autostartLabel: '开机启动核心',
  remoteLabel: 'Devx Remote（手机访问）',
  computerNameLabel: '手机上显示的电脑名称',
  enableRemote: '启用 Remote',
  save: '保存',
  close: '关闭',
};

const ja: UiStrings = {
  chatMode: 'チャット',
  agentMode: 'エージェント',
  newChat: '新しいチャット',
  newAgentSession: '新しいセッション',
  recentChats: '最近のチャット',
  agentSessions: 'エージェントセッション',
  searchSessions: 'セッションを検索…',
  settings: '設定',
  chooseFolder: 'プロジェクトフォルダを選択',
  coreConnected: 'コア接続済み',
  coreConnecting: 'コアに接続中…',
  coreDetached: 'UI プレビュー',
  coreDisconnected: 'コア未接続',
  settingsTitle: '設定',
  tabAppearance: '外観',
  tabProviders: 'プロバイダー',
  tabMcp: 'MCP',
  tabGeneral: '一般・言語',
  quickThemes: 'クイックテーマ',
  otherThemes: 'その他のテーマ',
  configuredProviders: '設定済みプロバイダー',
  availableProviders: 'すべてのプロバイダー (170+)',
  addCustomProvider: 'カスタムプロバイダーを追加',
  searchProviders: 'プロバイダーを検索…',
  currentBadge: '使用中',
  setCurrent: '使う',
  setKey: 'API キー',
  saveKey: 'キーを保存',
  remove: '削除',
  add: '追加',
  mcpServers: 'MCP サーバー',
  addMcpServer: 'MCP サーバーを追加',
  languageLabel: '言語',
  maxIterationsLabel: '1ターンあたりの最大ステップ数',
  maxContextLabel: '最大コンテキストトークン (0 = 自動)',
  autostartLabel: 'システム起動時にコアを開始',
  remoteLabel: 'Devx Remote（スマホアクセス）',
  computerNameLabel: 'スマホ上のPC名',
  enableRemote: 'Remote を有効化',
  save: '保存',
  close: '閉じる',
};

export const DICT: Record<LangId, UiStrings> = { en, ru, uk, de, es, fr, pt, zh, ja };
const STORAGE_KEY = 'devx.lang';

export function normalizeLang(raw?: string): LangId {
  return raw && raw in DICT ? (raw as LangId) : 'ru';
}

export function getSavedLang(): LangId {
  try {
    return normalizeLang(localStorage.getItem(STORAGE_KEY) ?? undefined);
  } catch {
    return 'ru';
  }
}

export function syncTrayLanguage(id: LangId): void {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('set_tray_language', { lang: id }))
    .catch(() => {});
}

export function saveLang(id: LangId): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
  syncTrayLanguage(id);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('devx:lang-changed'));
  }
}

export function useAppLang(): LangId {
  const [lang, setLang] = useState<LangId>(() => getSavedLang());
  useEffect(() => {
    const sync = () => setLang(getSavedLang());
    syncTrayLanguage(getSavedLang());
    window.addEventListener('devx:lang-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('devx:lang-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return lang;
}

export function localeFor(lang: LangId): string {
  return LOCALES[lang] ?? 'en-US';
}

function interpolate(text: string, args: Array<string | number>): string {
  if (args.length === 0) return text;
  return text.replace(/\{(\d+)\}/g, (m, i) => {
    const idx = Number(i);
    return idx < args.length ? String(args[idx]) : m;
  });
}

export function tr(lang: LangId, ruText: string, ...args: Array<string | number>): string {
  const resolved =
    lang === 'ru'
      ? ruText
      : TRANSLATIONS[lang]?.[ruText] ?? TRANSLATIONS.en?.[ruText] ?? ruText;
  return interpolate(resolved, args);
}

export function trStatic(ruText: string, ...args: Array<string | number>): string {
  return tr(getSavedLang(), ruText, ...args);
}

export function tx(lang: LangId, enText: string, ruText: string): string {
  if (lang === 'ru') return ruText;
  return TRANSLATIONS[lang]?.[ruText] ?? TRANSLATIONS.en?.[ruText] ?? enText;
}

export function stringsFor(lang: LangId): UiStrings {
  return DICT[lang] ?? en;
}
