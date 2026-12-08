import {
  IconAtom,
  IconBolt,
  IconBook,
  IconBooks,
  IconBrain,
  IconBriefcase,
  IconBulb,
  IconCalculator,
  IconChartBar,
  IconCode,
  IconCoffee,
  IconCompass,
  IconCpu,
  IconCurrencyDollar,
  IconDatabase,
  IconDeviceGamepad2,
  IconFlask,
  IconFolder,
  IconGlobe,
  IconHeart,
  IconLanguage,
  IconMusic,
  IconNews,
  IconPalette,
  IconPaw,
  IconPlane,
  IconRocket,
  IconSchool,
  IconShoppingCart,
  IconSparkles,
  IconStar,
  IconTargetArrow,
  IconTerminal2,
  IconTool,
  IconWriting,
} from '@tabler/icons-react';

export const SPACE_COLORS = [
  '#8b5cf6',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#ef4444',
  '#6366f1',
  '#14b8a6',
];

export const SPACE_ICONS: Array<{ id: string; label: string; Icon: typeof IconBook }> = [
  { id: 'book', label: 'Книга', Icon: IconBook },
  { id: 'bulb', label: 'Идея', Icon: IconBulb },
  { id: 'folder', label: 'Папка', Icon: IconFolder },
  { id: 'school', label: 'Учёба', Icon: IconSchool },
  { id: 'brain', label: 'Мозг', Icon: IconBrain },
  { id: 'code', label: 'Код', Icon: IconCode },
  { id: 'terminal', label: 'Терминал', Icon: IconTerminal2 },
  { id: 'language', label: 'Язык', Icon: IconLanguage },
  { id: 'math', label: 'Математика', Icon: IconCalculator },
  { id: 'science', label: 'Наука', Icon: IconFlask },
  { id: 'atom', label: 'Физика', Icon: IconAtom },
  { id: 'globe', label: 'Мир', Icon: IconGlobe },
  { id: 'compass', label: 'Навигация', Icon: IconCompass },
  { id: 'rocket', label: 'Запуск', Icon: IconRocket },
  { id: 'target', label: 'Цель', Icon: IconTargetArrow },
  { id: 'briefcase', label: 'Работа', Icon: IconBriefcase },
  { id: 'chart', label: 'Аналитика', Icon: IconChartBar },
  { id: 'database', label: 'Данные', Icon: IconDatabase },
  { id: 'cpu', label: 'Системы', Icon: IconCpu },
  { id: 'writing', label: 'Текст', Icon: IconWriting },
  { id: 'books', label: 'Библиотека', Icon: IconBooks },
  { id: 'palette', label: 'Дизайн', Icon: IconPalette },
  { id: 'music', label: 'Аудио', Icon: IconMusic },
  { id: 'sparkles', label: 'ИИ', Icon: IconSparkles },
  { id: 'heart', label: 'Здоровье', Icon: IconHeart },
  { id: 'plane', label: 'Путешествия', Icon: IconPlane },
  { id: 'tool', label: 'Инструменты', Icon: IconTool },
  { id: 'paw', label: 'Питомцы', Icon: IconPaw },
  { id: 'gamepad', label: 'Игры', Icon: IconDeviceGamepad2 },
  { id: 'cart', label: 'Покупки', Icon: IconShoppingCart },
  { id: 'dollar', label: 'Финансы', Icon: IconCurrencyDollar },
  { id: 'news', label: 'Новости', Icon: IconNews },
  { id: 'bolt', label: 'Энергия', Icon: IconBolt },
  { id: 'star', label: 'Избранное', Icon: IconStar },
  { id: 'coffee', label: 'Отдых', Icon: IconCoffee },
];

const ICON_ALIASES: Record<string, typeof IconBook> = {
  flask: IconFlask,
};

export function SpaceGlyph({
  icon,
  size = 18,
  color = 'currentColor',
}: {
  icon?: string;
  size?: number;
  color?: string;
}) {
  const found = SPACE_ICONS.find((entry) => entry.id === icon);
  const Icon = found?.Icon ?? (icon ? ICON_ALIASES[icon] : undefined) ?? IconBook;
  return <Icon size={size} stroke={1.9} style={{ color }} />;
}

export function hexToTint(hex: string | undefined, alpha = 0.14): string {
  const clean = (hex || '#8b5cf6').replace('#', '').trim();
  if (clean.length !== 6) return `rgba(139, 92, 246, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return `rgba(139, 92, 246, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
