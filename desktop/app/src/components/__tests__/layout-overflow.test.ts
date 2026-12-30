import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const cssPath = path.resolve(__dirname, '../../styles/global.css');
const css = fs.readFileSync(cssPath, 'utf8');

function extractRuleBlock(source: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}\\s*\\{([\\s\\S]*?)^\\}`, 'm');
  const match = source.match(re);
  return match ? match[1] : '';
}

describe('CSS layout & button overflow guards', () => {
  it('allows .devx-rx-btn to grow vertically and wrap inside binary/empty cards', () => {
    const rxBtn = extractRuleBlock(css, '.devx-rx-btn');
    expect(rxBtn).toContain('min-height: 28px;');
    expect(rxBtn).not.toMatch(/(?:^|\s)height:\s*\d+px\s*;/);
    expect(rxBtn).toContain('max-width: 100%;');

    expect(css).toMatch(/\.devx-rx-binary-card\s+\.devx-rx-btn[\s\S]*?white-space:\s*normal;/);
  });

  it('uses container query on .devx-rx-body so Workspace tree overlays on narrow split panes', () => {
    const rxBody = extractRuleBlock(css, '.devx-rx-body');
    expect(rxBody).toContain('container-type: inline-size;');
    expect(rxBody).toContain('container-name: rx-body;');
    expect(css).toMatch(/@container\s+rx-body\s*\(max-width:\s*520px\)[\s\S]*?\.devx-rx-side\.devx-rx-side-right\s*\{[\s\S]*?position:\s*absolute;/);
  });

  it('has no fixed-height button/pill/chip/tab/badge/trigger selectors without white-space: nowrap', () => {
    const lines = css.split('\n');
    const offenders: string[] = [];

    const ignoredPatterns = [
      /::?(before|after|scrollbar|thumb|track)/,
      /\.devx-skel-/,
      /\.devx-persona-card$/,
      /\.devx-draft-att-card$/,
      /\.devx-link-banner$/,
      /\.devx-web-photo-media$/,
      /\.devx-search-pill$/,
      /\.devx-lib-search-pill$/,
      /\.devx-rx-tabs$/,
      /\.devx-rx-file-tab$/,
      /\.devx-rx-repo-select-wrap$/,
      /\.devx-icon-pick-btn$/,
    ];

    let sel = '';
    let selLine = 0;
    let block: string[] = [];
    let inBlock = false;

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!inBlock) {
        if (l.includes('{') && !l.trim().startsWith('@') && !l.trim().startsWith('/*')) {
          sel = l.split('{')[0].trim();
          selLine = i + 1;
          block = [l];
          if (!l.includes('}')) inBlock = true;
        }
      } else {
        block.push(l);
        if (l.includes('}')) {
          inBlock = false;
          const body = block.join('\n');
          const hasFixedHeight = /(?:^|[\s;])height:\s*\d+(?:\.\d+)?px\b/.test(body);
          const isBtnLike = /(?:btn|button|pill|chip|tab|badge|trigger|count)\b/i.test(sel);
          const isFixedWidth =
            /(?:^|[\s;])width:\s*\d+(?:\.\d+)?px\b/.test(body) &&
            !/min-width/.test(body) &&
            !/max-width/.test(body);
          const hasNowrap = /white-space:\s*nowrap/.test(body);
          const ignored = ignoredPatterns.some((re) => re.test(sel));

          if (hasFixedHeight && isBtnLike && !isFixedWidth && !hasNowrap && !ignored) {
            offenders.push(`${selLine}: ${sel}`);
          }
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
