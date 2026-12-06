import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  IconAdjustmentsHorizontal,
  IconAlignLeft,
  IconArrowUp,
  IconBriefcase,
  IconBulb,
  IconChevronDown,
  IconChevronRight,
  IconCircleDot,
  IconCompass,
  IconConfetti,
  IconCopy,
  IconDotsVertical,
  IconEdit,
  IconFileDescription,
  IconFlame,
  IconFlask,
  IconHeart,
  IconHeartHandshake,
  IconHelpCircle,
  IconList,
  IconListDetails,
  IconMessageDots,
  IconMoodHappy,
  IconMoodHeart,
  IconMoodSmile,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconRestore,
  IconSchool,
  IconScissors,
  IconSparkles,
  IconSpeakerphone,
  IconStairsUp,
  IconTarget,
  IconTargetArrow,
  IconTie,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { MarkdownView } from '../../components/MarkdownView';
import {
  AndroidModal,
  AndroidSwitch,
  DevxField,
  PillButton,
  SubScreenHeader,
} from './SettingsPrimitives';

type TraitLevel = 0 | 1 | 2;

interface PersonaTraits {
  length: TraitLevel;
  approach: TraitLevel;
  expertise: TraitLevel;
  examples: TraitLevel;
  structure: TraitLevel;
  warmth: TraitLevel;
  enthusiasm: TraitLevel;
  formality: TraitLevel;
  humor: TraitLevel;
  emoji: TraitLevel;
  directness: TraitLevel;
  opinions: TraitLevel;
  questions: TraitLevel;
}

interface PersonaData {
  assistantName: string;
  stylePreset: string | null;
  traits: PersonaTraits;
  customInstructions: string;
}

interface MemoryItem {
  id: string;
  shortId: string;
  scope: 'person' | 'project' | 'notebook';
  spaceId: string | null;
  text: string;
  expiresAt: number | null;
  updatedAt: number;
}

interface MemorySummaryData {
  text: string;
  at: number;
  stale: boolean;
  manual: boolean;
  prev: string;
  seen: boolean;
  newLines: string[];
}

interface SkillItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  slashCommand: string | null;
  builtin: boolean;
  enabled: boolean;
  scope: 'builtin' | 'user' | 'project';
  instructionsMarkdown: string;
}

const DEFAULT_TRAITS: PersonaTraits = {
  length: 1,
  approach: 1,
  expertise: 1,
  examples: 1,
  structure: 1,
  warmth: 1,
  enthusiasm: 1,
  formality: 1,
  humor: 1,
  emoji: 1,
  directness: 1,
  opinions: 1,
  questions: 1,
};

const PERSONA_PRESETS: Array<{
  id: string;
  title: string;
  hint: string;
  icon: React.ComponentType<{ size?: number; stroke?: number }>;
  traits: Partial<PersonaTraits>;
}> = [
  {
    id: 'default',
    title: 'Обычный',
    hint: 'Спокойная манера самого ассистента.',
    icon: IconCircleDot,
    traits: {},
  },
  {
    id: 'concise',
    title: 'Без воды',
    hint: 'Коротко и по делу, ничего лишнего.',
    icon: IconScissors,
    traits: {
      length: 0,
      approach: 0,
      examples: 0,
      warmth: 0,
      enthusiasm: 0,
      humor: 0,
      emoji: 0,
      questions: 0,
    },
  },
  {
    id: 'detailed',
    title: 'Подробный',
    hint: 'Развёрнуто, с доводами, примерами и структурой.',
    icon: IconFileDescription,
    traits: { length: 2, approach: 2, examples: 2, structure: 2 },
  },
  {
    id: 'friendly',
    title: 'Дружелюбный',
    hint: 'Тёплый, на «ты», поддерживает.',
    icon: IconHeartHandshake,
    traits: { warmth: 2, enthusiasm: 2, formality: 0, directness: 0 },
  },
  {
    id: 'pro',
    title: 'Деловой',
    hint: 'Формально, аккуратно и чётко.',
    icon: IconBriefcase,
    traits: {
      formality: 2,
      warmth: 0,
      enthusiasm: 0,
      humor: 0,
      emoji: 0,
      structure: 2,
    },
  },
  {
    id: 'blunt',
    title: 'Прямой',
    hint: 'Без лести: скажет, если вы неправы.',
    icon: IconTargetArrow,
    traits: {
      length: 0,
      warmth: 0,
      enthusiasm: 0,
      directness: 2,
      opinions: 2,
      emoji: 0,
      questions: 0,
    },
  },
  {
    id: 'mentor',
    title: 'Наставник',
    hint: 'По шагам, чтобы было понятно почему.',
    icon: IconSchool,
    traits: {
      length: 2,
      approach: 2,
      expertise: 0,
      examples: 2,
      warmth: 2,
      questions: 2,
    },
  },
  {
    id: 'expert',
    title: 'Технарь',
    hint: 'Точные термины, код и твёрдые советы.',
    icon: IconFlask,
    traits: {
      expertise: 2,
      examples: 2,
      structure: 2,
      opinions: 2,
      humor: 0,
      emoji: 0,
    },
  },
  {
    id: 'playful',
    title: 'Весёлый',
    hint: 'Бодро, с юмором и эмодзи.',
    icon: IconConfetti,
    traits: {
      warmth: 2,
      enthusiasm: 2,
      formality: 0,
      humor: 2,
      emoji: 2,
    },
  },
];

export function matchPersonaPreset(traits: PersonaTraits): string | null {
  for (const preset of PERSONA_PRESETS) {
    let matches = true;
    for (const k of Object.keys(DEFAULT_TRAITS) as Array<keyof PersonaTraits>) {
      const target = preset.traits[k] ?? 1;
      if (traits[k] !== target) {
        matches = false;
        break;
      }
    }
    if (matches) return preset.id;
  }
  return null;
}

export function presetTitleFor(traits: PersonaTraits): string {
  const id = matchPersonaPreset(traits);
  return PERSONA_PRESETS.find((p) => p.id === id)?.title ?? 'Свой';
}

interface TraitMeta {
  key: keyof PersonaTraits;
  label: string;
  icon: React.ComponentType<{ size?: number; stroke?: number }>;
  levels: [string, string, string];
  hints: [string, string, string];
}

const TRAIT_GROUPS: Array<{
  id: string;
  title: string;
  icon: React.ComponentType<{ size?: number; stroke?: number }>;
  items: TraitMeta[];
}> = [
  {
    id: 'answers',
    title: 'Ответы',
    icon: IconMessageDots,
    items: [
      {
        key: 'length',
        label: 'Длина ответов',
        icon: IconAlignLeft,
        levels: ['Коротко', 'Обычно', 'Подробно'],
        hints: [
          'Только суть: ответ и пара важных вещей, без вступлений.',
          'Как требует вопрос.',
          'Развёрнуто: доводы, нюансы и детали.',
        ],
      },
      {
        key: 'approach',
        label: 'Объяснения',
        icon: IconBulb,
        levels: ['Ответ', 'Обычно', 'Учить'],
        hints: [
          'Сразу ответ, без объяснений, как к нему пришёл.',
          'Объясняет, когда это помогает.',
          'Учит по шагам и объясняет, почему именно так.',
        ],
      },
      {
        key: 'expertise',
        label: 'Уровень знаний',
        icon: IconStairsUp,
        levels: ['Новичок', 'Обычно', 'Эксперт'],
        hints: [
          'Простыми словами, без жаргона, термины поясняет.',
          'Обычный язык, термины по необходимости.',
          'Точные термины, без азов.',
        ],
      },
      {
        key: 'examples',
        label: 'Примеры',
        icon: IconListDetails,
        levels: ['Без', 'Обычно', 'Много'],
        hints: [
          'Без примеров, пока не попросите.',
          'Примеры там, где они нужны.',
          'Конкретные примеры и короткий рабочий код.',
        ],
      },
      {
        key: 'structure',
        label: 'Заголовки и списки',
        icon: IconList,
        levels: ['Текстом', 'Обычно', 'Много'],
        hints: [
          'Сплошным текстом, без списков и заголовков.',
          'Списки и заголовки, когда к месту.',
          'Заголовки, списки, таблицы и жирные акценты.',
        ],
      },
    ],
  },
  {
    id: 'tone',
    title: 'Тон',
    icon: IconMoodHeart,
    items: [
      {
        key: 'warmth',
        label: 'Теплота',
        icon: IconHeart,
        levels: ['Сухо', 'Обычно', 'Тепло'],
        hints: [
          'Сухо и по делу, без любезностей.',
          'Спокойно и вежливо.',
          'Тепло и по-дружески, поддерживает.',
        ],
      },
      {
        key: 'enthusiasm',
        label: 'Энтузиазм',
        icon: IconFlame,
        levels: ['Ровно', 'Обычно', 'Бодро'],
        hints: [
          'Ровно, без восклицательных знаков.',
          'Умеренно.',
          'С огоньком, радуется вашим идеям.',
        ],
      },
      {
        key: 'formality',
        label: 'Обращение',
        icon: IconTie,
        levels: ['На «ты»', 'Обычно', 'На «вы»'],
        hints: [
          'На «ты», простыми словами.',
          'Нейтрально.',
          'На «вы», официально и строго.',
        ],
      },
      {
        key: 'humor',
        label: 'Юмор',
        icon: IconMoodSmile,
        levels: ['Без', 'Иногда', 'Много'],
        hints: [
          'Без шуток.',
          'Изредка, если к месту.',
          'Шутит и подкалывает, когда уместно.',
        ],
      },
      {
        key: 'emoji',
        label: 'Эмодзи',
        icon: IconMoodHappy,
        levels: ['Нет', 'Редко', 'Часто'],
        hints: [
          'Ни одного эмодзи.',
          'Редко, по настроению.',
          'Много эмодзи для живости.',
        ],
      },
    ],
  },
  {
    id: 'manner',
    title: 'Поведение',
    icon: IconCompass,
    items: [
      {
        key: 'directness',
        label: 'Прямота',
        icon: IconTarget,
        levels: ['Мягко', 'Обычно', 'В лоб'],
        hints: [
          'Мягко: сначала хорошее, критика осторожно.',
          'Честно, но тактично.',
          'В лоб: скажет, если вы неправы, без лести.',
        ],
      },
      {
        key: 'opinions',
        label: 'Своё мнение',
        icon: IconSpeakerphone,
        levels: ['Нет', 'Иногда', 'Всегда'],
        hints: [
          'Показывает варианты, выбор оставляет вам.',
          'Советует, когда спрашивают.',
          'Всегда говорит, что выбрал бы сам и почему.',
        ],
      },
      {
        key: 'questions',
        label: 'Уточнения',
        icon: IconHelpCircle,
        levels: ['Нет', 'По делу', 'Часто'],
        hints: [
          'Не переспрашивает: предполагает и идёт дальше.',
          'Уточняет, если без этого никак.',
          'Сначала уточняет, если задача большая или неясная.',
        ],
      },
    ],
  },
];

const QUICK_TIPS = [
  'Всегда отвечай на русском.',
  'Не пересказывай мой вопрос.',
  'Длинные ответы заканчивай кратким итогом.',
  'Если не уверен — так и скажи.',
  'Предлагай следующий шаг.',
  'Комментарии в коде пиши на моём языке.',
];

function buildPersonaPreview(t: PersonaTraits): {
  opening: string | null;
  heading: string | null;
  bullets: Array<{ label: string; text: string }> | null;
  paragraph: string | null;
  after: string[];
} {
  let opening: string | null = null;
  if (t.warmth === 2 || t.enthusiasm === 2) {
    const base =
      t.formality === 2
        ? 'С удовольствием помогу.'
        : t.formality === 0
          ? 'Сейчас расскажу!'
          : 'С радостью помогу.';
    opening = base + (t.emoji === 2 ? ' 👋' : '');
  }

  let heading: string | null = null;
  let bullets: Array<{ label: string; text: string }> | null = null;
  let paragraph: string | null = null;

  if (t.structure === 2) {
    if (t.length !== 0) {
      heading = 'Зелёный чай' + (t.emoji === 2 ? ' 🍵' : '');
    }
    bullets = [
      { label: 'Вода:', text: 'около 80 °C, не кипяток' },
      { label: 'Чай:', text: '1 ч. л. на чашку' },
      { label: 'Время:', text: '2–3 минуты' },
    ];
  } else {
    paragraph =
      (t.length === 0
        ? '80 °C, ложка на чашку, 2–3 минуты.'
        : 'Нужна вода около 80 °C, не кипяток, и чайная ложка листьев на чашку. Заваривать 2–3 минуты.') +
      (t.emoji === 2 ? ' 🍵' : '');
  }

  const after: string[] = [];
  if (t.directness === 2) {
    after.push('Кипяток — самая частая ошибка: он просто портит чай.');
  } else if (t.directness === 0 && t.length !== 0) {
    after.push('Если раньше чай горчил — ничего страшного, дело почти всегда в воде.');
  }

  if (t.approach === 2 || (t.length === 2 && t.approach !== 0)) {
    if (t.expertise === 0) {
      after.push('Почему не кипяток: от слишком горячей воды чай горчит.');
    } else if (t.expertise === 1) {
      after.push('Почему не кипяток: при 100 °C из листа быстро выходят дубильные вещества, и чай горчит.');
    } else {
      after.push('Почему не кипяток: выше 85 °C резко растёт экстракция катехинов и кофеина — отсюда горечь и терпкость.');
    }
  }

  if (t.length === 2 && t.approach !== 0) {
    after.push('Лист можно заварить ещё 2–3 раза, прибавляя по 30 секунд.');
  }
  if (t.examples === 2) {
    after.push('Например: сенча — 1–1,5 минуты, лунцзин — 2–3 минуты.');
  }
  if (t.opinions === 2) {
    after.push('Мой выбор — листовой: пакетики заметно уступают по вкусу.');
  } else if (t.opinions === 0 && t.length !== 0) {
    after.push('Листовой или в пакетиках — дело вкуса, у каждого свои плюсы.');
  }
  if (t.humor === 2) {
    after.push('А кипяток пусть остаётся для пельменей.' + (t.emoji === 2 ? ' 😄' : ''));
  }

  if (t.questions === 2) {
    after.push(
      t.formality === 0
        ? 'А у тебя какой чай — листовой или в пакетиках?'
        : 'А какой у вас чай — листовой или в пакетиках?',
    );
  } else if (t.warmth === 2) {
    after.push('Приятного чаепития' + (t.enthusiasm === 0 ? '.' : '!') + (t.emoji === 2 ? ' ☕' : ''));
  }

  return { opening, heading, bullets, paragraph, after };
}

export function PersonaSection({
  client,
  connected,
  onError,
  onNotice,
  onMetaChange,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
  onMetaChange?: (presetTitle: string) => void;
}) {
  const [persona, setPersona] = useState<PersonaData>({
    assistantName: 'DevX',
    stylePreset: 'default',
    traits: { ...DEFAULT_TRAITS },
    customInstructions: '',
  });
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    answers: true,
    tone: true,
    manner: true,
  });
  const [resetOpen, setResetOpen] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  const fineTuningRef = useRef<HTMLDivElement | null>(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const scrollAnchorRef = useRef<{ el: HTMLElement; top: number } | null>(null);
  const lastPresetTitleRef = useRef<string | null>(null);

  const emitPresetMeta = useCallback(
    (traits: PersonaTraits) => {
      const title = presetTitleFor(traits);
      if (title !== lastPresetTitleRef.current) {
        lastPresetTitleRef.current = title;
        onMetaChange?.(title);
      }
    },
    [onMetaChange],
  );

  const load = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ persona: PersonaData }>('persona.get');
      if (res.persona) {
        setPersona(res.persona);
        emitPresetMeta(res.persona.traits);
      }
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось загрузить характер');
    }
  }, [client, connected, emitPresetMeta, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  useLayoutEffect(() => {
    const anchor = scrollAnchorRef.current;
    if (!anchor) return;
    scrollAnchorRef.current = null;
    const scroller = anchor.el.closest('.devx-settings-content') as HTMLElement | null;
    if (!scroller) return;
    const delta = anchor.el.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) > 0.5) {
      scroller.scrollTop += delta;
    }
  }, [persona.traits]);

  const persistPersona = useCallback(
    async (next: PersonaData, silent = true) => {
      if (!client || !connected) return;
      try {
        await client.call('persona.update', {
          assistantName: next.assistantName,
          stylePreset: next.stylePreset,
          traits: next.traits,
          customInstructions: next.customInstructions,
        });
        if (!silent) onNotice('Характер обновлён.');
      } catch (err: any) {
        onError(err?.message ?? 'Не удалось сохранить характер');
      }
    },
    [client, connected, onError, onNotice],
  );

  const scheduleSave = useCallback(
    (next: PersonaData) => {
      setPersona(next);
      emitPresetMeta(next.traits);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void persistPersona(next, true);
      }, 320);
    },
    [emitPresetMeta, persistPersona],
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const matchedPreset = matchPersonaPreset(persona.traits);
  const subtitle = presetTitleFor(persona.traits);
  const isDefault =
    matchedPreset === 'default' &&
    (!persona.assistantName.trim() || persona.assistantName.trim() === 'DevX') &&
    !persona.customInstructions.trim();

  const applyPreset = (id: string) => {
    const preset = PERSONA_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    const nextTraits: PersonaTraits = { ...DEFAULT_TRAITS, ...preset.traits };
    const next: PersonaData = { ...persona, stylePreset: id, traits: nextTraits };
    scheduleSave(next);
  };

  const resetAll = async () => {
    const next: PersonaData = {
      assistantName: 'DevX',
      stylePreset: 'default',
      traits: { ...DEFAULT_TRAITS },
      customInstructions: '',
    };
    setPersona(next);
    emitPresetMeta(next.traits);
    setResetOpen(false);
    await persistPersona(next, false);
  };

  const preview = useMemo(() => buildPersonaPreview(persona.traits), [persona.traits]);
  const remainingTips = QUICK_TIPS.filter((tip) => !persona.customInstructions.includes(tip));

  return (
    <div className="devx-settings-stack" style={{ gap: 16 }}>
      {/* Top header with preset subtitle & circular Reset */}
      <div className="devx-subhead">
        <div className="devx-subhead-mid">
          <h2 className="devx-settings-page-title">Характер</h2>
          <div className="devx-subhead-sub">{subtitle}</div>
        </div>
        {!isDefault && (
          <button
            type="button"
            className="devx-round-action"
            onClick={() => setResetOpen(true)}
            title="Сбросить"
            aria-label="Сбросить"
          >
            <IconRestore size={19} stroke={1.9} />
          </button>
        )}
      </div>

      {/* Live Preview Card */}
      <div className="devx-persona-preview">
        <div className="devx-persona-preview-head">
          <span className="devx-persona-preview-head-left">
            <IconSparkles size={15} stroke={1.9} />
            <span>Как будет звучать</span>
          </span>
          <span key={persona.assistantName.trim() || 'DevX'} style={{ color: 'var(--devx-text-disabled)' }}>
            {persona.assistantName.trim() || 'DevX'}
          </span>
        </div>

        <div className="devx-persona-user-bubble">Как заварить зелёный чай?</div>

        <div className="devx-persona-reply">
          {preview.opening && <p>{preview.opening}</p>}
          {preview.heading && <p style={{ fontWeight: 600 }}>{preview.heading}</p>}
          {preview.bullets && (
            <ul className="devx-persona-bullets">
              {preview.bullets.map((b) => (
                <li key={b.label}>
                  <strong>{b.label}</strong> {b.text}
                </li>
              ))}
            </ul>
          )}
          {preview.paragraph && <p>{preview.paragraph}</p>}
          {preview.after.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      </div>

      {/* Стиль — horizontal carousel */}
      <div className="devx-android-sec-label">Стиль</div>
      <div ref={carouselRef} className="devx-persona-carousel">
        {PERSONA_PRESETS.map((p) => {
          const Icon = p.icon;
          const selected = matchedPreset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              className={`devx-persona-card${selected ? ' selected' : ''}`}
              onClick={() => applyPreset(p.id)}
            >
              <div className="devx-persona-card-ico">
                <Icon size={20} stroke={1.85} />
              </div>
              <div>
                <div className="devx-persona-card-title">{p.title}</div>
                <div className="devx-persona-card-hint">{p.hint}</div>
              </div>
            </button>
          );
        })}
        <button
          type="button"
          className={`devx-persona-card${matchedPreset === null ? ' selected' : ''}`}
          onClick={() => fineTuningRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        >
          <div className="devx-persona-card-ico">
            <IconAdjustmentsHorizontal size={20} stroke={1.85} />
          </div>
          <div>
            <div className="devx-persona-card-title">Свой</div>
            <div className="devx-persona-card-hint">Ваше сочетание настроек ниже.</div>
          </div>
        </button>
      </div>

      {/* Тонкая настройка — 3 collapsible GroupCards */}
      <div ref={fineTuningRef} className="devx-android-sec-label">
        Тонкая настройка
      </div>
      {TRAIT_GROUPS.map((group) => {
        const GroupIcon = group.icon;
        const isOpen = openGroups[group.id] !== false;
        const modifiedCount = group.items.filter((it) => persona.traits[it.key] !== 1).length;
        return (
          <div key={group.id} className="devx-group-card">
            <button
              type="button"
              className="devx-group-card-head"
              onClick={() => setOpenGroups((prev) => ({ ...prev, [group.id]: !isOpen }))}
            >
              <GroupIcon size={20} stroke={1.85} />
              <span>{group.title}</span>
              {modifiedCount > 0 && <span className="devx-group-card-badge">{modifiedCount}</span>}
              <IconChevronDown
                size={18}
                stroke={1.9}
                className={`devx-group-card-chev${isOpen ? ' open' : ''}`}
              />
            </button>

            <div className={`devx-collapse-grid${isOpen ? ' open' : ''}`}>
              <div className="devx-collapse-inner">
                {group.items.map((item) => {
                  const ItemIcon = item.icon;
                  const val = persona.traits[item.key] ?? 1;
                  return (
                    <div key={item.key}>
                      <div className="devx-android-divider" />
                      <div className="devx-trait-block">
                        <div className="devx-trait-head">
                          <span className={`devx-trait-ico-badge${val !== 1 ? ' custom' : ''}`}>
                            <ItemIcon size={17} stroke={1.85} />
                          </span>
                          <span className="devx-android-row-title">{item.label}</span>
                        </div>

                        <div className="devx-seg3">
                          <div
                            className="devx-seg3-thumb"
                            style={{ transform: `translateX(${val * 100}%)` }}
                          />
                          {([0, 1, 2] as const).map((lvl, idx) => (
                            <button
                              key={lvl}
                              type="button"
                              className={`devx-seg3-btn${val === lvl ? ' active' : ''}`}
                              onClick={(e) => {
                                const block = e.currentTarget.closest('.devx-trait-block') as HTMLElement | null;
                                if (block) {
                                  scrollAnchorRef.current = {
                                    el: block,
                                    top: block.getBoundingClientRect().top,
                                  };
                                }
                                const nextTraits = { ...persona.traits, [item.key]: lvl };
                                const matched = matchPersonaPreset(nextTraits);
                                scheduleSave({
                                  ...persona,
                                  stylePreset: matched ?? 'custom',
                                  traits: nextTraits,
                                });
                              }}
                            >
                              {item.levels[idx]}
                            </button>
                          ))}
                        </div>

                        <div className="devx-trait-hint">{item.hints[val]}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}

      {/* Имя и инструкции */}
      <div className="devx-android-sec-label">Имя и инструкции</div>
      <div className="devx-settings-stack" style={{ gap: 14 }}>
        <DevxField
          label="Имя ассистента"
          placeholder="DevX"
          maxChars={30}
          value={persona.assistantName === 'DevX' ? '' : persona.assistantName}
          onChange={(v) =>
            scheduleSave({
              ...persona,
              assistantName: v.replace(/\r?\n/g, '').trim() || 'DevX',
            })
          }
        />

        <DevxField
          label="Свои инструкции"
          placeholder="Что ещё учитывать: привычки, запреты, любимые форматы."
          multiline
          rows={4}
          maxChars={1500}
          value={persona.customInstructions}
          onChange={(v) => scheduleSave({ ...persona, customInstructions: v })}
        />

        {remainingTips.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="devx-hint-caption" style={{ paddingLeft: 6 }}>
              Быстро добавить
            </div>
            <div className="devx-tip-chips">
              {remainingTips.map((tip) => (
                <button
                  key={tip}
                  type="button"
                  className="devx-tip-chip"
                  onClick={() => {
                    const cur = persona.customInstructions.trim();
                    const next = cur ? `${cur}\n${tip}` : tip;
                    if (next.length <= 1500) {
                      scheduleSave({ ...persona, customInstructions: next });
                    }
                  }}
                >
                  <IconPlus size={14} stroke={2} />
                  <span>{tip}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <AndroidModal open={resetOpen} title="Сбросить" onClose={() => setResetOpen(false)} width={380}>
        <div className="devx-hint-caption" style={{ padding: 0 }}>
          Вернуть всё по умолчанию? Стиль, настройки, имя и ваши тексты будут сброшены.
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
          <PillButton variant="primary" fullWidth onClick={() => void resetAll()}>
            Сбросить всё
          </PillButton>
          <PillButton variant="outline" fullWidth onClick={() => setResetOpen(false)}>
            Отмена
          </PillButton>
        </div>
      </AndroidModal>
    </div>
  );
}

// ───────── Memory (1:1 MemoryScreens.kt) ─────────

function formatTimeAgo(ts: number): string {
  if (!ts) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60_000);
  if (diffMin < 1) return 'Обновлено только что';
  if (diffMin < 60) return `Обновлено ${diffMin} мин назад`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `Обновлено ${diffH} ч назад`;
  const diffD = Math.floor(diffH / 24);
  return `Обновлено ${diffD} д назад`;
}

export function MemorySection({
  client,
  connected,
  onError,
  onNotice,
  onEnabledChange,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
  onEnabledChange?: (enabled: boolean) => void;
}) {
  const [sub, setSub] = useState<'root' | 'summary' | 'notes'>('root');
  const [memEnabled, setMemEnabled] = useState(true);
  const [summaryModel, setSummaryModel] = useState<{ provider: string; model: string } | null>(null);
  const [summary, setSummary] = useState<MemorySummaryData>({
    text: '',
    at: 0,
    stale: false,
    manual: false,
    prev: '',
    seen: true,
    newLines: [],
  });
  const [notes, setNotes] = useState<MemoryItem[]>([]);

  // Summary screen states
  const [summarizing, setSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState(false);
  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [reviseInput, setReviseInput] = useState('');

  // Model picker modal
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [allModels, setAllModels] = useState<Array<{ provider: string; model: string }>>([]);

  // Note editor modal
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<MemoryItem | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [forgetAllOpen, setForgetAllOpen] = useState(false);

  const loadAll = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const [notesRes, setRes, sumRes] = await Promise.all([
        client.call<{ notes: MemoryItem[] }>('memory.list', {}),
        client.call<{ settings: { enabled: boolean; summaryModel: { provider: string; model: string } | null } }>(
          'memory.settings.get',
        ),
        client.call<{ summary: MemorySummaryData }>('memory.summary.get'),
      ]);
      setNotes(notesRes.notes ?? []);
      setMemEnabled(setRes.settings?.enabled !== false);
      onEnabledChange?.(setRes.settings?.enabled !== false);
      setSummaryModel(setRes.settings?.summaryModel ?? null);
      setSummary(sumRes.summary);
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось загрузить память');
    }
  }, [client, connected, onEnabledChange, onError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openModelPicker = async () => {
    if (!client || !connected) return;
    setModelPickerOpen(true);
    try {
      const provRes = await client.call<{ providers: Array<{ id: string }> }>('providers.list');
      const items: Array<{ provider: string; model: string }> = [];
      for (const p of provRes.providers ?? []) {
        try {
          const mRes = await client.call<{ models: Array<{ id: string }> }>('models.list', {
            provider: p.id,
          });
          for (const m of mRes.models ?? []) {
            items.push({ provider: p.id, model: m.id });
          }
        } catch {}
      }
      setAllModels(items);
    } catch {}
  };

  const toggleMemoryEnabled = async (next: boolean) => {
    if (!client || !connected) return;
    setMemEnabled(next);
    onEnabledChange?.(next);
    try {
      await client.call('memory.settings.update', { enabled: next });
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось обновить настройку памяти');
    }
  };

  const pickSummaryModel = async (m: { provider: string; model: string } | null) => {
    if (!client || !connected) return;
    setSummaryModel(m);
    try {
      await client.call('memory.settings.update', { summaryModel: m });
      onNotice('Модель сводки сохранена.');
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось выбрать модель');
    }
  };

  const refreshSummary = async () => {
    if (!client || !connected || summarizing) return;
    setSummarizing(true);
    setSummaryError(false);
    setMenuOpen(false);
    try {
      const res = await client.call<{ summary: MemorySummaryData }>('memory.summary.refresh');
      setSummary(res.summary);
    } catch {
      setSummaryError(true);
    } finally {
      setSummarizing(false);
    }
  };

  const saveSummaryManual = async () => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ summary: MemorySummaryData }>('memory.summary.update', {
        text: summaryDraft,
        manual: Boolean(summaryDraft.trim()),
      });
      setSummary(res.summary);
      setEditingSummary(false);
      onNotice('Сводка сохранена.');
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось сохранить сводку');
    }
  };

  const reviseSummary = async () => {
    const q = reviseInput.trim();
    if (!q || !client || !connected || summarizing) return;
    setSummarizing(true);
    setSummaryError(false);
    try {
      const res = await client.call<{ summary: MemorySummaryData }>('memory.summary.revise', {
        instruction: q,
      });
      setSummary(res.summary);
      setReviseInput('');
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось поправить сводку');
    } finally {
      setSummarizing(false);
    }
  };

  const dismissChanges = async () => {
    if (!client || !connected) return;
    setSummary((prev) => ({ ...prev, seen: true, newLines: [] }));
    try {
      await client.call('memory.summary.update', { seen: true });
    } catch {}
  };

  const saveNote = async () => {
    const text = noteDraft.trim();
    if (!text || !client || !connected) return;
    try {
      if (editingNote) {
        await client.call('memory.update', { id: editingNote.id, text });
      } else {
        await client.call('memory.create', { text, scope: 'person' });
      }
      setNoteModalOpen(false);
      await loadAll();
      onNotice('Запись сохранена.');
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось сохранить запись');
    }
  };

  const deleteNote = async () => {
    if (!editingNote || !client || !connected) return;
    try {
      await client.call('memory.delete', { id: editingNote.id });
      setNoteModalOpen(false);
      await loadAll();
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось удалить запись');
    }
  };

  const clearAllNotes = async () => {
    if (!client || !connected) return;
    try {
      await client.call('memory.clear');
      setNotes([]);
      setForgetAllOpen(false);
      onNotice('Все записи удалены.');
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось очистить память');
    }
  };

  const modelModal = (
    <AndroidModal open={modelPickerOpen} title="Модель сводки" onClose={() => setModelPickerOpen(false)} width={420}>
      <div className="devx-choice-list">
        <button
          type="button"
          className={`devx-choice-row${!summaryModel ? ' selected' : ''}`}
          onClick={() => {
            void pickSummaryModel(null);
            setModelPickerOpen(false);
          }}
        >
          <span>Как в чате</span>
        </button>
        {allModels.map((m) => {
          const isSel = summaryModel?.provider === m.provider && summaryModel?.model === m.model;
          return (
            <button
              key={`${m.provider}:${m.model}`}
              type="button"
              className={`devx-choice-row${isSel ? ' selected' : ''}`}
              onClick={() => {
                void pickSummaryModel(m);
                setModelPickerOpen(false);
              }}
            >
              <div className="devx-choice-text">
                <span>{m.model}</span>
                <span className="devx-session-meta">{m.provider}</span>
              </div>
            </button>
          );
        })}
      </div>
    </AndroidModal>
  );

  // ── Sub-screen: Summary
  if (sub === 'summary') {
    const sumSubtitle = summarizing
      ? 'Обновляю…'
      : editingSummary
        ? 'Правка'
        : summary.manual
          ? 'Изменено вручную'
          : summary.text
            ? formatTimeAgo(summary.at)
            : undefined;

    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader
          title="Сводка памяти"
          subtitle={sumSubtitle}
          onBack={() => {
            setEditingSummary(false);
            setMenuOpen(false);
            setSub('root');
          }}
          right={
            <div className="devx-pop-menu">
              <button
                type="button"
                className="devx-round-action"
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Действия"
              >
                <IconDotsVertical size={19} stroke={1.9} />
              </button>
              {menuOpen && (
                <div className="devx-pop-menu-list">
                  <button
                    type="button"
                    className="devx-pop-menu-item"
                    disabled={summarizing}
                    onClick={() => {
                      setSummaryDraft(summary.text);
                      setEditingSummary(true);
                      setMenuOpen(false);
                    }}
                  >
                    <IconPencil size={16} stroke={1.8} />
                    <span>Править</span>
                  </button>
                  <button
                    type="button"
                    className="devx-pop-menu-item"
                    disabled={summarizing}
                    onClick={() => void refreshSummary()}
                  >
                    <IconRefresh size={16} stroke={1.8} />
                    <span>Обновить</span>
                  </button>
                  <button
                    type="button"
                    className="devx-pop-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      void openModelPicker();
                    }}
                  >
                    <IconBulb size={16} stroke={1.8} />
                    <span>Модель сводки</span>
                  </button>
                  <button
                    type="button"
                    className="devx-pop-menu-item"
                    disabled={!summary.text}
                    onClick={() => {
                      void navigator.clipboard?.writeText(summary.text);
                      setMenuOpen(false);
                      onNotice('Скопировано.');
                    }}
                  >
                    <IconCopy size={16} stroke={1.8} />
                    <span>Копировать</span>
                  </button>
                </div>
              )}
            </div>
          }
        />

        {editingSummary ? (
          <div className="devx-settings-stack" style={{ gap: 12 }}>
            <DevxField
              multiline
              rows={11}
              placeholder="Сводка в формате Markdown"
              value={summaryDraft}
              onChange={setSummaryDraft}
            />
            <div className="devx-hint-caption">
              Сохраняется как есть. Оставьте пустой, чтобы ассистент написал сводку заново.
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <PillButton variant="primary" onClick={() => void saveSummaryManual()}>
                Сохранить
              </PillButton>
              <PillButton variant="outline" onClick={() => setEditingSummary(false)}>
                Отмена
              </PillButton>
            </div>
          </div>
        ) : (
          <div className="devx-settings-stack" style={{ gap: 14 }}>
            {summary.manual && summary.text && (
              <div className="devx-hint-caption">
                Эту сводку написали вы. Сама она не перезаписывается: «Обновить» заменит её новой.
              </div>
            )}

            {!summary.seen && summary.newLines?.length > 0 && summary.text && (
              <div className="devx-diff-banner">
                <div className="devx-diff-banner-title">Новое с прошлого раза</div>
                {summary.newLines.map((line, i) => (
                  <div key={i} style={{ fontSize: 13, lineHeight: '19px' }}>
                    • {line}
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="devx-btn"
                    style={{ border: 'none', background: 'transparent', color: 'var(--devx-accent)' }}
                    onClick={() => void dismissChanges()}
                  >
                    Понятно
                  </button>
                </div>
              </div>
            )}

            {summaryError && (
              <div className="devx-hint-caption" style={{ color: 'var(--devx-danger)' }}>
                Не удалось обновить сводку. Проверьте провайдера и попробуйте ещё раз.
              </div>
            )}

            {summary.text ? (
              <div className="devx-android-group" style={{ padding: '16px 20px' }}>
                <MarkdownView text={summary.text} serif={false} />
              </div>
            ) : (
              <div className="devx-empty-note">
                {memEnabled
                  ? 'Пока ничего не запомнено. По ходу разговоров сюда попадает всё полезное.'
                  : 'Память выключена.'}
              </div>
            )}

            {!summary.text && memEnabled && (
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <PillButton variant="primary" disabled={summarizing} onClick={() => void refreshSummary()}>
                  <IconRefresh size={16} stroke={1.9} />
                  <span>{summarizing ? 'Обновляю…' : 'Собрать сводку'}</span>
                </PillButton>
              </div>
            )}

            {summary.text && (
              <div className="devx-ask-bar">
                <input
                  type="text"
                  placeholder="Попросить devx поправить…"
                  value={reviseInput}
                  onChange={(e) => setReviseInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void reviseSummary();
                    }
                  }}
                />
                <button
                  type="button"
                  className="devx-ask-send"
                  disabled={!reviseInput.trim() || summarizing}
                  onClick={() => void reviseSummary()}
                  title="Отправить"
                >
                  <IconArrowUp size={18} stroke={2.1} />
                </button>
              </div>
            )}
          </div>
        )}
        {modelModal}
      </div>
    );
  }

  // ── Sub-screen: Saved Notes
  if (sub === 'notes') {
    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader title="Сохранённые записи" onBack={() => setSub('root')} />

        <div className="devx-android-group">
          <button
            type="button"
            className="devx-android-row"
            onClick={() => {
              setEditingNote(null);
              setNoteDraft('');
              setNoteModalOpen(true);
            }}
          >
            <span className="devx-android-row-left">
              <span className="devx-android-row-icon">
                <IconPlus size={20} stroke={1.9} />
              </span>
              <span className="devx-android-row-title">Добавить запись</span>
            </span>
          </button>
        </div>

        {notes.length === 0 ? (
          <div className="devx-empty-note">Записей пока нет.</div>
        ) : (
          <>
            <div className="devx-android-group">
              {notes.map((n, idx) => (
                <div key={n.id}>
                  {idx > 0 && <div className="devx-android-divider" />}
                  <button
                    type="button"
                    className="devx-android-row"
                    onClick={() => {
                      setEditingNote(n);
                      setNoteDraft(n.text);
                      setNoteModalOpen(true);
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        className="devx-android-row-title"
                        style={{
                          display: '-webkit-box',
                          WebkitLineClamp: 3,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {n.text}
                      </div>
                      <div className="devx-session-meta" style={{ marginTop: 3 }}>
                        {new Date(n.updatedAt).toLocaleDateString('ru-RU', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </div>
                    </div>
                  </button>
                </div>
              ))}
            </div>

            <div className="devx-android-group">
              <button
                type="button"
                className="devx-android-row"
                onClick={() => setForgetAllOpen(true)}
              >
                <span className="devx-android-row-title" style={{ color: 'var(--devx-danger)' }}>
                  Забыть всё
                </span>
              </button>
            </div>
          </>
        )}

        <AndroidModal
          open={noteModalOpen}
          title={editingNote ? 'Запись' : 'Добавить запись'}
          onClose={() => setNoteModalOpen(false)}
          width={500}
        >
          <DevxField
            multiline
            rows={7}
            maxChars={4000}
            autoFocus
            placeholder="Что запомнить"
            value={noteDraft}
            onChange={setNoteDraft}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
            <span className="devx-session-meta">{noteDraft.length} / 4000</span>
            <div style={{ display: 'flex', gap: 8 }}>
              {editingNote && (
                <PillButton variant="danger" onClick={() => void deleteNote()}>
                  Удалить
                </PillButton>
              )}
              <PillButton
                variant="primary"
                disabled={!noteDraft.trim() || (editingNote ? noteDraft.trim() === editingNote.text : false)}
                onClick={() => void saveNote()}
              >
                Сохранить
              </PillButton>
            </div>
          </div>
        </AndroidModal>

        <AndroidModal open={forgetAllOpen} title="Забыть всё" onClose={() => setForgetAllOpen(false)} width={380}>
          <div className="devx-hint-caption" style={{ padding: 0 }}>
            Все сохранённые записи будут удалены навсегда.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
            <PillButton variant="danger" fullWidth onClick={() => void clearAllNotes()}>
              Забыть всё
            </PillButton>
            <PillButton variant="outline" fullWidth onClick={() => setForgetAllOpen(false)}>
              Отмена
            </PillButton>
          </div>
        </AndroidModal>
      </div>
    );
  }

  // ── Root Memory Screen (1:1 MemoryScreen.kt)
  return (
    <div className="devx-settings-stack" style={{ gap: 14 }}>
      <h2 className="devx-settings-page-title">Память</h2>

      <div className="devx-android-group">
        <div
          className="devx-android-row"
          role="button"
          tabIndex={0}
          onClick={() => void toggleMemoryEnabled(!memEnabled)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              void toggleMemoryEnabled(!memEnabled);
            }
          }}
        >
          <span className="devx-android-row-title">Включить память</span>
          <AndroidSwitch checked={memEnabled} onChange={(next) => void toggleMemoryEnabled(next)} label="Включить память" />
        </div>
      </div>
      <div className="devx-hint-caption">
        Позволяет ассистенту запоминать то, что о вас полезно знать, и просматривать прошлые чаты, чтобы отвечать лучше. Всё хранится на этом устройстве и уходит только провайдеру, которого вы выбрали, внутри запросов. Временные и закрытые чаты не используются.
      </div>

      <div className="devx-android-group">
        <button type="button" className="devx-android-row" onClick={() => setSub('summary')}>
          <span className="devx-android-row-title">Сводка памяти</span>
          <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
        </button>
      </div>
      <div className="devx-hint-caption">
        Обзор того, что ассистент узнал о вас. Чтобы изменить, что он помнит, попросите его в чате (например, «забудь, что…») или отредактируйте сохранённые записи.
      </div>

      <div className="devx-android-group">
        <button type="button" className="devx-android-row" onClick={() => void openModelPicker()}>
          <span className="devx-android-row-title">Модель сводки</span>
          <span className="devx-android-row-right">
            <span className="devx-android-row-val">{summaryModel?.model || 'Как в чате'}</span>
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>
      </div>
      <div className="devx-hint-caption">Модель, которая пишет сводку. Хватит небольшой и дешёвой.</div>

      <div className="devx-android-group">
        <button type="button" className="devx-android-row" onClick={() => setSub('notes')}>
          <span className="devx-android-row-title">Сохранённые записи</span>
          <span className="devx-android-row-right">
            {notes.length > 0 && <span className="devx-android-row-val">{notes.length}</span>}
            <IconChevronRight size={19} stroke={1.8} />
          </span>
        </button>
      </div>
      <div className="devx-hint-caption">
        Факты, которые записал ассистент. Каждый можно прочитать, изменить и удалить.
      </div>

      {modelModal}
    </div>
  );
}

// ───────── Skills (1:1 SkillsScreen.kt + 13 built-in skills) ─────────

function truncateDesc(text: string, max = 150): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function SkillsSection({
  client,
  connected,
  onError,
  onNotice,
  onCountChange,
}: {
  client: DesktopCoreClient | null;
  connected: boolean;
  onError: (msg: string | null) => void;
  onNotice: (msg: string | null) => void;
  onCountChange?: (enabledCount: number) => void;
}) {
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [sub, setSub] = useState<'list' | 'create' | 'view'>('list');
  const [viewing, setViewing] = useState<SkillItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [body, setBody] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    if (!client || !connected) return;
    try {
      const res = await client.call<{ skills: SkillItem[] }>('skills.list');
      const list = res.skills ?? [];
      setSkills(list);
      onCountChange?.(list.filter((s) => s.enabled).length);
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось загрузить навыки');
    }
  }, [client, connected, onCountChange, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleSkill = async (skill: SkillItem) => {
    if (!client || !connected) return;
    const nextEnabled = !skill.enabled;
    setSkills((prev) => {
      const updated = prev.map((s) => (s.id === skill.id ? { ...s, enabled: nextEnabled } : s));
      onCountChange?.(updated.filter((s) => s.enabled).length);
      return updated;
    });
    try {
      await client.call('skills.toggle', { id: skill.id, enabled: nextEnabled });
    } catch (err: any) {
      await load();
      onError(err?.message ?? 'Не удалось переключить навык');
    }
  };

  const deleteSkill = async (id: string) => {
    if (!client || !connected) return;
    try {
      await client.call('skills.delete', { id });
      await load();
      onNotice('Навык удалён.');
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось удалить навык');
    }
  };

  const createSkill = async () => {
    const trimmedBody = body.trim();
    if (!trimmedBody || !client || !connected || creating) return;
    setCreating(true);
    try {
      let finalName = name.trim();
      let finalDesc = description.trim();
      if (!finalName || !finalDesc) {
        try {
          const meta = await client.call<{ name: string; description: string }>('skills.suggestMeta', {
            instructionsMarkdown: trimmedBody,
          });
          if (!finalName) finalName = meta.name;
          if (!finalDesc) finalDesc = meta.description;
        } catch {}
      }
      if (!finalName) finalName = `skill-${Date.now().toString(36).slice(-4)}`;
      if (!finalDesc) finalDesc = truncateDesc(trimmedBody, 150);

      await client.call('skills.create', {
        name: finalName,
        description: finalDesc,
        instructionsMarkdown: trimmedBody,
      });
      setBody('');
      setName('');
      setDescription('');
      setSub('list');
      await load();
      onNotice(`Добавлен: ${finalName}`);
    } catch (err: any) {
      onError(err?.message ?? 'Не удалось создать навык');
    } finally {
      setCreating(false);
    }
  };

  const handleImportFile = async (file: File) => {
    if (!client || !connected) return;
    if (file.size > 20 * 1024 * 1024) {
      onError('Файл слишком большой.');
      return;
    }
    try {
      const raw = await file.text();
      let parsedName = file.name.replace(/\.(md|markdown|skill|txt)$/i, '').trim() || 'imported-skill';
      let parsedDesc = '';
      let parsedBody = raw.trim();

      const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      if (fm) {
        parsedBody = fm[2].trim();
        const nm = fm[1].match(/^name:\s*(.+)$/m);
        if (nm) parsedName = nm[1].trim().replace(/^['"]|['"]$/g, '');
        const dm = fm[1].match(/^description:\s*(.+)$/m);
        if (dm) parsedDesc = dm[1].trim().replace(/^['"]|['"]$/g, '');
      }
      if (!parsedBody) {
        onError('Это не навык: в файле нет SKILL.md с названием и описанием.');
        return;
      }
      if (!parsedDesc) parsedDesc = truncateDesc(parsedBody, 150);

      await client.call('skills.create', {
        name: parsedName,
        description: parsedDesc,
        instructionsMarkdown: parsedBody,
      });
      await load();
      onNotice(`Добавлен: ${parsedName}`);
    } catch {
      onError('Не удалось прочитать файл.');
    }
  };

  if (sub === 'create') {
    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader
          title="Новый навык"
          isClose
          backDisabled={creating}
          onBack={() => setSub('list')}
        />

        <div className="devx-hint-caption" style={{ padding: '0 4px' }}>
          Напишите или вставьте инструкцию. Название и описание можно оставить ассистенту.
        </div>

        <DevxField
          label="Инструкция"
          placeholder="Как ассистенту выполнять такую работу…"
          multiline
          rows={9}
          maxChars={30000}
          autoFocus
          value={body}
          onChange={setBody}
        />

        <DevxField
          label="Название"
          placeholder="Необязательно: ассистент придумает сам"
          maxChars={48}
          value={name}
          onChange={(v) => setName(v.replace(/\r?\n/g, ''))}
        />

        <DevxField
          label="Краткое описание"
          placeholder="Необязательно: что делает и когда применять"
          multiline
          rows={2}
          maxChars={300}
          value={description}
          onChange={setDescription}
        />

        <PillButton
          variant="primary"
          fullWidth
          disabled={!body.trim() || creating}
          onClick={() => void createSkill()}
        >
          {creating ? 'Создаю…' : 'Создать навык'}
        </PillButton>
      </div>
    );
  }

  const userSkills = skills.filter((s) => !s.builtin);
  const builtinSkills = skills.filter((s) => s.builtin);

  const renderSkillGroup = (list: SkillItem[], removable: boolean) => (
    <div className="devx-android-group">
      {list.map((sk, idx) => (
        <div key={sk.id}>
          {idx > 0 && <div className="devx-android-divider" />}
          <div
            className="devx-android-row"
            role="button"
            tabIndex={0}
            onClick={() => void toggleSkill(sk)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void toggleSkill(sk);
              }
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="devx-android-row-title">{sk.name}</div>
              <div className="devx-session-meta" style={{ marginTop: 3 }}>
                {truncateDesc(sk.description, 150)}
              </div>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              <button
                type="button"
                className="devx-icon-btn"
                title="Открыть инструкцию"
                onClick={(e) => {
                  e.stopPropagation();
                  setViewing(sk);
                  setSub('view');
                }}
              >
                <IconEdit size={16} stroke={1.8} />
              </button>
              {removable && (
                <button
                  type="button"
                  className="devx-icon-btn danger"
                  title="Удалить навык"
                  onClick={(e) => {
                    e.stopPropagation();
                    void deleteSkill(sk.id);
                  }}
                >
                  <IconX size={16} stroke={2} />
                </button>
              )}
              <AndroidSwitch
                checked={sk.enabled}
                onChange={() => void toggleSkill(sk)}
                label={sk.name}
              />
            </div>
          </div>
        </div>
      ))}
    </div>
  );

  if (sub === 'view' && viewing) {
    return (
      <div className="devx-subscreen-enter">
        <SubScreenHeader
          title={viewing.name}
          subtitle={viewing.builtin ? 'Встроенный навык' : 'Пользовательский навык'}
          onBack={() => {
            setViewing(null);
            setSub('list');
          }}
        />
        <div className="devx-android-group" style={{ padding: '16px 20px' }}>
          <div className="devx-session-meta" style={{ marginBottom: 12 }}>
            {viewing.description}
          </div>
          <MarkdownView text={viewing.instructionsMarkdown} serif={false} />
        </div>
      </div>
    );
  }

  return (
    <div className="devx-settings-stack" style={{ gap: 14 }}>
      <h2 className="devx-settings-page-title">Навыки</h2>

      <div className="devx-hint-caption">
        Навыки — это письменные инструкции, которые ассистент читает, когда задача подходит (тексты, обучение, дизайн, планирование…). Отключите те, которыми не хотите, чтобы он пользовался.
      </div>

      {userSkills.length > 0 && (
        <>
          <div className="devx-android-sec-label">Ваши</div>
          {renderSkillGroup(userSkills, true)}
        </>
      )}

      {builtinSkills.length > 0 && (
        <>
          <div className="devx-android-sec-label">Встроенные</div>
          {renderSkillGroup(builtinSkills, false)}
        </>
      )}

      <div className="devx-android-group">
        <button
          type="button"
          className="devx-android-row"
          onClick={() => setSub('create')}
        >
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconPencil size={19} stroke={1.85} />
            </span>
            <div>
              <div className="devx-android-row-title">Написать навык</div>
              <div className="devx-session-meta">
                Напишите или вставьте инструкцию. Название и описание можно оставить ассистенту.
              </div>
            </div>
          </span>
          <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
        </button>
        <div className="devx-android-divider" />
        <button
          type="button"
          className="devx-android-row"
          onClick={() => fileInputRef.current?.click()}
        >
          <span className="devx-android-row-left">
            <span className="devx-android-row-icon">
              <IconPlus size={19} stroke={1.9} />
            </span>
            <div>
              <div className="devx-android-row-title">Импортировать навык</div>
              <div className="devx-session-meta">Файл .md или SKILL.md.</div>
            </div>
          </span>
          <IconChevronRight size={19} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".md,.markdown,.txt,.skill"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleImportFile(f);
        }}
      />
    </div>
  );
}
