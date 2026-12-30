import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, localeFor, stringsFor, tr, type LangId } from '../../i18n';
import { TRANSLATIONS } from '../../i18n/translations';

const SRC_ROOT = path.resolve(__dirname, '../..');
const CYR = /[\u0400-\u04FF]/;
const RU_ONLY_CYR = /[ыэъёЫЭЪЁ]/;

const RAW_KEY_VARS = new Set([
  'SPACE_ICONS',
  'PALETTES',
  'THEME_LIST',
  'BUILTIN_COMMANDS',
  'MASTERY_META',
  'NB_TEMPLATES',
  'SEARCH_SERVICES',
  'TIMEOUT_LABELS',
  'PERSONA_PRESETS',
  'TRAIT_GROUPS',
  'QUICK_TIPS',
  'AGENT_EXEC_MODES',
  'LOCAL_ASR_LANGUAGES',
  'ERROR_CARD_META',
  'ORB_CATALOG',
  'ANCHOR_LABELS',
  'VISIBILITY_ITEMS',
  'FX_OPTIONS',
]);

const SKIP_ALL_VARS = new Set(['REGENERATE_MODIFIERS', 'DEMO_SCRIPT_RU']);
const RAW_KEY_FNS = new Set(['classifyToolStep']);
const NON_RU_LANGS = LANGUAGES.map((l) => l.id).filter((id): id is Exclude<LangId, 'ru'> => id !== 'ru');

function walkSrc(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'i18n' || ent.name === '__tests__') continue;
      out.push(...walkSrc(p));
    } else if (/\.(ts|tsx)$/.test(ent.name) && ent.name !== 'Ceremony.tsx') {
      out.push(p);
    }
  }
  return out.sort();
}

function getAncestors(node: ts.Node): ts.Node[] {
  const list: ts.Node[] = [];
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    list.push(cur);
    cur = cur.parent;
  }
  return list;
}

describe('i18n completeness across all 9 languages', () => {
  const files = walkSrc(SRC_ROOT);
  const unwrappedUiStrings: string[] = [];
  const hardcodedRuLocales: string[] = [];
  const referencedKeys = new Set<string>([
    'Передача на телефон...',
    'Приём с телефона...',
    'Подготовка синхронизации...',
    '{0} файлов',
    'Новый чат',
    'Думает…',
    'Свой',
    'Системная',
    'Читаю сайт',
    'Ищу в чатах',
    'Сайтов нет',
    'Прочитано',
    'Найдено',
    'Терминал и Python',
    'Работаю…',
    'Поиск в интернете',
    'Память',
    'Читаю навык',
    'Использую MCP-сервер',
    'Смотрю файл',
  ]);

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind);

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const fn = node.expression.text;
        if ((fn === 'tr' || fn === 'tx') && node.arguments.length >= 2) {
          const arg = node.arguments[1];
          if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
            referencedKeys.add(arg.text);
          }
        } else if (fn === 'trStatic' && node.arguments.length >= 1) {
          const arg = node.arguments[0];
          if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
            referencedKeys.add(arg.text);
          }
        }
      }

      let raw: string | null = null;
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        if (node.text === 'ru-RU') {
          const ln = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          hardcodedRuLocales.push(`${path.relative(SRC_ROOT, file)}:${ln}`);
        }
        raw = node.text;
      } else if (ts.isJsxText(node)) {
        raw = node.text.replace(/\s+/g, ' ').trim();
      }

      if (raw && CYR.test(raw)) {
        const ancestors = getAncestors(node);
        let allowed = false;
        for (const a of ancestors) {
          if (ts.isCallExpression(a)) {
            if (ts.isIdentifier(a.expression) && ['tr', 'trStatic', 'tx'].includes(a.expression.text)) {
              allowed = true;
              break;
            }
            if (ts.isPropertyAccessExpression(a.expression)) {
              const m = a.expression.name.text;
              if (['includes', 'startsWith', 'endsWith', 'indexOf', 'replace', 'replaceAll', 'split'].includes(m)) {
                if (a.arguments.some((arg) => node === arg || ancestors.includes(arg))) {
                  allowed = true;
                  break;
                }
              }
              if (ts.isIdentifier(a.expression.expression) && a.expression.expression.text === 'console') {
                allowed = true;
                break;
              }
            }
          }
          if (ts.isNewExpression(a) && ts.isIdentifier(a.expression) && a.expression.text === 'RegExp') {
            allowed = true;
            break;
          }
          if (ts.isVariableDeclaration(a) && ts.isIdentifier(a.name)) {
            if (SKIP_ALL_VARS.has(a.name.text)) {
              allowed = true;
              break;
            }
            if (RAW_KEY_VARS.has(a.name.text)) {
              referencedKeys.add(raw);
              allowed = true;
              break;
            }
          }
          if (ts.isFunctionDeclaration(a) && a.name && RAW_KEY_FNS.has(a.name.text)) {
            referencedKeys.add(raw);
            allowed = true;
            break;
          }
        }
        if (!allowed) {
          const ln = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          unwrappedUiStrings.push(`${path.relative(SRC_ROOT, file)}:${ln}: ${JSON.stringify(raw)}`);
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
  }

  it('has zero hardcoded Russian UI strings left outside i18n and allowed constants', () => {
    expect(unwrappedUiStrings).toEqual([]);
  });

  it('has zero hardcoded ru-RU locale strings outside i18n', () => {
    expect(hardcodedRuLocales).toEqual([]);
  });

  it('provides complete, placeholder-preserving translations for every referenced key in all 8 non-ru languages', () => {
    expect(referencedKeys.size).toBeGreaterThan(900);

    for (const lang of NON_RU_LANGS) {
      const pack = TRANSLATIONS[lang];
      const missing: string[] = [];
      const badPlaceholders: string[] = [];
      const leakedRussian: string[] = [];

      for (const key of referencedKeys) {
        const val = pack[key];
        if (!val || typeof val !== 'string' || !val.trim()) {
          missing.push(key);
          continue;
        }
        for (const ph of key.match(/\{\d+\}/g) ?? []) {
          if (!val.includes(ph)) {
            badPlaceholders.push(`${key} -> ${val} (missing ${ph})`);
          }
        }
        if (lang === 'uk' ? RU_ONLY_CYR.test(val) : CYR.test(val)) {
          leakedRussian.push(`${key} -> ${val}`);
        }
      }

      expect(missing, `Missing keys for ${lang}`).toEqual([]);
      expect(badPlaceholders, `Placeholder mismatches for ${lang}`).toEqual([]);
      expect(leakedRussian, `Untranslated Russian text leaked in ${lang}`).toEqual([]);
    }
  });

  it('translates UiStrings and core runtime strings properly for all languages', () => {
    expect(LANGUAGES).toHaveLength(9);
    for (const { id } of LANGUAGES) {
      const s = stringsFor(id);
      expect(s.settingsTitle.length).toBeGreaterThan(0);
      expect(s.newChat.length).toBeGreaterThan(0);
      if (id !== 'ru' && id !== 'uk') {
        expect(CYR.test(s.settingsTitle)).toBe(false);
        expect(localeFor(id)).not.toBe('ru-RU');
      }
    }
    expect(tr('en', 'Удалено файлов: {0} из {1}', 3, 5)).toBe('Deleted 3 of 5 files');
    expect(tr('en', 'Передача на телефон...')).toBe('Sending to phone...');
    expect(tr('zh', 'Настройки')).toBe('设置');
  });
});
