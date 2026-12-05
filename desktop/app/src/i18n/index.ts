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

const uk: Partial<UiStrings> = {
  chatMode: 'Чат',
  agentMode: 'Агент',
  newChat: 'Новий чат',
  newAgentSession: 'Нова сесія агента',
  recentChats: 'Останні чати',
  agentSessions: 'Сесії агента',
  searchSessions: 'Пошук сесій…',
  settings: 'Налаштування',
  chooseFolder: 'Вибрати папку проєкту',
  settingsTitle: 'Налаштування',
  tabAppearance: 'Оформлення',
  tabProviders: 'Провайдери',
  tabMcp: 'MCP',
  tabGeneral: 'Загальні та мова',
  languageLabel: 'Мова інтерфейсу',
  save: 'Зберегти',
  close: 'Закрити',
};

const de: Partial<UiStrings> = {
  chatMode: 'Chat',
  agentMode: 'Agent',
  newChat: 'Neuer Chat',
  newAgentSession: 'Neue Agent-Sitzung',
  settings: 'Einstellungen',
  chooseFolder: 'Projektordner wählen',
  settingsTitle: 'Einstellungen',
  tabAppearance: 'Darstellung',
  tabProviders: 'Anbieter',
  tabGeneral: 'Allgemein',
  languageLabel: 'Sprache',
  save: 'Speichern',
  close: 'Schließen',
};

const es: Partial<UiStrings> = {
  chatMode: 'Chat',
  agentMode: 'Agente',
  newChat: 'Nuevo chat',
  newAgentSession: 'Nueva sesión',
  settings: 'Ajustes',
  chooseFolder: 'Elegir carpeta del proyecto',
  settingsTitle: 'Ajustes',
  tabAppearance: 'Apariencia',
  tabProviders: 'Proveedores',
  tabGeneral: 'General',
  languageLabel: 'Idioma',
  save: 'Guardar',
  close: 'Cerrar',
};

const fr: Partial<UiStrings> = {
  chatMode: 'Chat',
  agentMode: 'Agent',
  newChat: 'Nouveau chat',
  newAgentSession: 'Nouvelle session',
  settings: 'Paramètres',
  chooseFolder: 'Choisir le dossier',
  settingsTitle: 'Paramètres',
  tabAppearance: 'Apparence',
  tabProviders: 'Fournisseurs',
  tabGeneral: 'Général',
  languageLabel: 'Langue',
  save: 'Enregistrer',
  close: 'Fermer',
};

const pt: Partial<UiStrings> = {
  chatMode: 'Chat',
  agentMode: 'Agente',
  newChat: 'Novo chat',
  newAgentSession: 'Nova sessão',
  settings: 'Configurações',
  chooseFolder: 'Escolher pasta do projeto',
  settingsTitle: 'Configurações',
  tabAppearance: 'Aparência',
  tabProviders: 'Provedores',
  tabGeneral: 'Geral',
  languageLabel: 'Idioma',
  save: 'Salvar',
  close: 'Fechar',
};

const zh: Partial<UiStrings> = {
  chatMode: '聊天',
  agentMode: '智能体',
  newChat: '新聊天',
  newAgentSession: '新智能体会话',
  settings: '设置',
  chooseFolder: '选择项目文件夹',
  settingsTitle: '设置',
  tabAppearance: '外观',
  tabProviders: '提供商',
  tabGeneral: '常规与语言',
  languageLabel: '界面语言',
  save: '保存',
  close: '关闭',
};

const ja: Partial<UiStrings> = {
  chatMode: 'チャット',
  agentMode: 'エージェント',
  newChat: '新しいチャット',
  newAgentSession: '新しいセッション',
  settings: '設定',
  chooseFolder: 'プロジェクトフォルダを選択',
  settingsTitle: '設定',
  tabAppearance: '外観',
  tabProviders: 'プロバイダー',
  tabGeneral: '一般・言語',
  languageLabel: '言語',
  save: '保存',
  close: '閉じる',
};

const DICT: Record<LangId, Partial<UiStrings>> = { en, ru, uk, de, es, fr, pt, zh, ja };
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

export function saveLang(id: LangId): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
}

export function stringsFor(lang: LangId): UiStrings {
  return { ...en, ...DICT[lang] };
}
