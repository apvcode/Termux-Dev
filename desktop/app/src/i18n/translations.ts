import type { LangId } from './index';
import en from './langs/en';
import uk from './langs/uk';
import de from './langs/de';
import es from './langs/es';
import fr from './langs/fr';
import pt from './langs/pt';
import zh from './langs/zh';
import ja from './langs/ja';

export const TRANSLATIONS: Record<Exclude<LangId, 'ru'>, Record<string, string>> = {
  en,
  uk,
  de,
  es,
  fr,
  pt,
  zh,
  ja,
};
