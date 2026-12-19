import { describe, expect, it } from 'vitest';
import { detectModelFamily } from '../ModelBrandIcon';

describe('detectModelFamily', () => {
  it('detects Xiaomi MiMo and new model families', () => {
    expect(detectModelFamily('mimo-v2-flash', 'OpenRouter')).toBe('xiaomi');
    expect(detectModelFamily('xiaomi/mimo-7b-rl', 'Xiaomi')).toBe('xiaomi');
    expect(detectModelFamily('ernie-4.5-turbo', 'Baidu')).toBe('wenxin');
    expect(detectModelFamily('baichuan4', 'Baichuan')).toBe('baichuan');
    expect(detectModelFamily('longcat-flash', 'Meituan')).toBe('longcat');
    expect(detectModelFamily('phi-4', 'Microsoft')).toBe('microsoft');
    expect(detectModelFamily('granite-3.3-8b', 'IBM')).toBe('ibm');
  });

  it('uses aggregator icons only as provider fallback', () => {
    expect(detectModelFamily('claude-sonnet-4', 'OpenRouter')).toBe('claude');
    expect(detectModelFamily('custom-model', 'OpenRouter')).toBe('openrouter');
    expect(detectModelFamily('custom-model', 'Groq')).toBe('groq');
    expect(detectModelFamily('my-finetune', 'Ollama')).toBe('ollama');
    expect(detectModelFamily('custom-local-model', 'MyServer')).toBe('generic');
  });
});
