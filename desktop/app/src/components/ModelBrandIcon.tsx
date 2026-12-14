import { memo } from 'react';
import { IconCpu } from '@tabler/icons-react';

import chatglmIcon from '../assets/model-icons/chatglm-color.svg';
import claudeIcon from '../assets/model-icons/claude-color.svg';
import cohereIcon from '../assets/model-icons/cohere-color.svg';
import cursorRaw from '../assets/model-icons/cursor.svg?raw';
import deepseekIcon from '../assets/model-icons/deepseek-color.svg';
import doubaoIcon from '../assets/model-icons/doubao-color.svg';
import geminiIcon from '../assets/model-icons/gemini-color.svg';
import gemmaIcon from '../assets/model-icons/gemma-color.svg';
import glmvIcon from '../assets/model-icons/glmv-color.svg';
import grokRaw from '../assets/model-icons/grok.svg?raw';
import hunyuanIcon from '../assets/model-icons/hunyuan-color.svg';
import kimiRaw from '../assets/model-icons/kimi.svg?raw';
import metaIcon from '../assets/model-icons/meta-color.svg';
import minimaxIcon from '../assets/model-icons/minimax-color.svg';
import mistralIcon from '../assets/model-icons/mistral-color.svg';
import novaIcon from '../assets/model-icons/nova-color.svg';
import nvidiaIcon from '../assets/model-icons/nvidia-color.svg';
import openaiRaw from '../assets/model-icons/openai.svg?raw';
import perplexityIcon from '../assets/model-icons/perplexity-color.svg';
import qwenIcon from '../assets/model-icons/qwen-color.svg';
import stepfunIcon from '../assets/model-icons/stepfun-color.svg';
import yiRaw from '../assets/model-icons/yi.svg?raw';
import zaiRaw from '../assets/model-icons/zai.svg?raw';
import zhipuIcon from '../assets/model-icons/zhipu-color.svg';

export type ModelFamily =
  | 'gemini'
  | 'gemma'
  | 'claude'
  | 'openai'
  | 'deepseek'
  | 'glm'
  | 'glmv'
  | 'chatglm'
  | 'zai'
  | 'hunyuan'
  | 'qwen'
  | 'grok'
  | 'kimi'
  | 'minimax'
  | 'mistral'
  | 'llama'
  | 'composer'
  | 'doubao'
  | 'stepfun'
  | 'yi'
  | 'cohere'
  | 'perplexity'
  | 'nova'
  | 'nvidia'
  | 'generic';

export function detectModelFamily(model?: string | null, provider?: string | null): ModelFamily {
  const m = (model || '').toLowerCase();
  const p = (provider || '').toLowerCase();
  const combined = `${m} ${p}`;

  if (/\bgemma\b/.test(combined)) return 'gemma';
  if (/\bgemini\b|vertex|google|palm/.test(combined)) return 'gemini';
  if (/claude|anthropic|\bopus\b|\bsonnet\b|\bhaiku\b/.test(combined)) return 'claude';
  if (/\bgpt|\bo[134](?:-|\b)|openai|chatgpt|codex/.test(combined)) return 'openai';
  if (/deepseek/.test(combined)) return 'deepseek';
  if (/chatglm/.test(combined)) return 'chatglm';
  if (/glm-?\d*v\b|glm-?v\b/.test(m)) return 'glmv';
  if (/\bz\.ai\b|\bzai\b/.test(combined)) return 'zai';
  if (/\bglm[-_.\s0-9]|zhipu/.test(combined)) return 'glm';
  if (/hunyuan|\bhy[-_.\s]?[0-9]|^hy[-_.\s0-9]?/i.test(m) || /hunyuan|tencent/.test(p)) return 'hunyuan';
  if (/qwen|\bqwq\b|tongyi|dashscope/.test(combined)) return 'qwen';
  if (/grok|x\.ai|x-ai|\bxai\b/.test(combined)) return 'grok';
  if (/kimi|moonshot/.test(combined)) return 'kimi';
  if (/minimax|abab/.test(combined)) return 'minimax';
  if (/mistral|codestral|devstral|pixtral|ministral|mixtral/.test(combined)) return 'mistral';
  if (/llama|meta-llama/.test(combined)) return 'llama';
  if (/composer|cursor/.test(combined)) return 'composer';
  if (/doubao|seed|bytedance/.test(combined)) return 'doubao';
  if (/stepfun|\bstep-/.test(combined)) return 'stepfun';
  if (/\byi[-_.\s0-9]|01-ai/.test(combined)) return 'yi';
  if (/cohere|command-r|command-a/.test(combined)) return 'cohere';
  if (/perplexity|sonar/.test(combined)) return 'perplexity';
  if (/\bnova\b/.test(m)) return 'nova';
  if (/nvidia|nemotron/.test(combined)) return 'nvidia';
  return 'generic';
}

const ICON_MAP: Record<Exclude<ModelFamily, 'generic'>, { src?: string; raw?: string }> = {
  gemini: { src: geminiIcon },
  gemma: { src: gemmaIcon },
  claude: { src: claudeIcon },
  openai: { raw: openaiRaw },
  deepseek: { src: deepseekIcon },
  glm: { src: zhipuIcon },
  glmv: { src: glmvIcon },
  chatglm: { src: chatglmIcon },
  zai: { raw: zaiRaw },
  hunyuan: { src: hunyuanIcon },
  qwen: { src: qwenIcon },
  grok: { raw: grokRaw },
  kimi: { raw: kimiRaw },
  minimax: { src: minimaxIcon },
  mistral: { src: mistralIcon },
  llama: { src: metaIcon },
  composer: { raw: cursorRaw },
  doubao: { src: doubaoIcon },
  stepfun: { src: stepfunIcon },
  yi: { raw: yiRaw },
  cohere: { src: cohereIcon },
  perplexity: { src: perplexityIcon },
  nova: { src: novaIcon },
  nvidia: { src: nvidiaIcon },
};

/** Official downloaded AI brand & model family SVG icons (@lobehub/icons-static-svg). */
export const ModelBrandIcon = memo(function ModelBrandIcon({
  model,
  provider,
  size = 15,
  className,
}: {
  model?: string | null;
  provider?: string | null;
  size?: number;
  className?: string;
}) {
  const family = detectModelFamily(model, provider);
  const cls = className ? `devx-model-brand-ico ${family} ${className}` : `devx-model-brand-ico ${family}`;

  if (family === 'generic') {
    return <IconCpu size={size} stroke={1.75} className={cls} aria-hidden="true" />;
  }

  const entry = ICON_MAP[family];
  if (entry.raw) {
    return (
      <span
        className={`${cls} devx-model-brand-svg`}
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          fontSize: size,
        }}
        dangerouslySetInnerHTML={{ __html: entry.raw }}
      />
    );
  }

  return (
    <img
      src={entry.src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className={cls}
      draggable={false}
    />
  );
});
