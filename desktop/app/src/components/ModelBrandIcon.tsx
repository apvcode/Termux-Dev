import { memo } from 'react';
import { IconCpu } from '@tabler/icons-react';

import ai2Icon from '../assets/model-icons/ai2-color.svg';
import ai21Raw from '../assets/model-icons/ai21.svg?raw';
import arceeIcon from '../assets/model-icons/arcee-color.svg';
import azureIcon from '../assets/model-icons/azure-color.svg';
import baichuanIcon from '../assets/model-icons/baichuan-color.svg';
import chatglmIcon from '../assets/model-icons/chatglm-color.svg';
import claudeIcon from '../assets/model-icons/claude-color.svg';
import cohereIcon from '../assets/model-icons/cohere-color.svg';
import cursorRaw from '../assets/model-icons/cursor.svg?raw';
import deepseekIcon from '../assets/model-icons/deepseek-color.svg';
import doubaoIcon from '../assets/model-icons/doubao-color.svg';
import fireworksIcon from '../assets/model-icons/fireworks-color.svg';
import geminiIcon from '../assets/model-icons/gemini-color.svg';
import gemmaIcon from '../assets/model-icons/gemma-color.svg';
import glmvIcon from '../assets/model-icons/glmv-color.svg';
import grokRaw from '../assets/model-icons/grok.svg?raw';
import groqRaw from '../assets/model-icons/groq.svg?raw';
import huggingfaceIcon from '../assets/model-icons/huggingface-color.svg';
import hunyuanIcon from '../assets/model-icons/hunyuan-color.svg';
import ibmRaw from '../assets/model-icons/ibm.svg?raw';
import inflectionRaw from '../assets/model-icons/inflection.svg?raw';
import internlmIcon from '../assets/model-icons/internlm-color.svg';
import kimiRaw from '../assets/model-icons/kimi.svg?raw';
import lingIcon from '../assets/model-icons/ling-color.svg';
import liquidRaw from '../assets/model-icons/liquid.svg?raw';
import longcatRaw from '../assets/model-icons/longcat.svg?raw';
import metaIcon from '../assets/model-icons/meta-color.svg';
import microsoftIcon from '../assets/model-icons/microsoft-color.svg';
import minimaxIcon from '../assets/model-icons/minimax-color.svg';
import mistralIcon from '../assets/model-icons/mistral-color.svg';
import novaIcon from '../assets/model-icons/nova-color.svg';
import nvidiaIcon from '../assets/model-icons/nvidia-color.svg';
import ollamaRaw from '../assets/model-icons/ollama.svg?raw';
import openaiRaw from '../assets/model-icons/openai.svg?raw';
import openrouterIcon from '../assets/model-icons/openrouter-color.svg';
import perplexityIcon from '../assets/model-icons/perplexity-color.svg';
import qwenIcon from '../assets/model-icons/qwen-color.svg';
import rekaRaw from '../assets/model-icons/reka.svg?raw';
import sensenovaIcon from '../assets/model-icons/sensenova-color.svg';
import sparkIcon from '../assets/model-icons/spark-color.svg';
import stepfunIcon from '../assets/model-icons/stepfun-color.svg';
import togetherIcon from '../assets/model-icons/together-color.svg';
import upstageIcon from '../assets/model-icons/upstage-color.svg';
import wenxinIcon from '../assets/model-icons/wenxin-color.svg';
import xiaomimimoRaw from '../assets/model-icons/xiaomimimo.svg?raw';
import yiRaw from '../assets/model-icons/yi.svg?raw';
import zaiRaw from '../assets/model-icons/zai.svg?raw';
import zhipuIcon from '../assets/model-icons/zhipu-color.svg';

export type ModelFamily =
  | 'xiaomi'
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
  | 'baichuan'
  | 'spark'
  | 'wenxin'
  | 'internlm'
  | 'sensenova'
  | 'ai21'
  | 'liquid'
  | 'reka'
  | 'inflection'
  | 'microsoft'
  | 'azure'
  | 'ibm'
  | 'upstage'
  | 'ai2'
  | 'arcee'
  | 'longcat'
  | 'ling'
  | 'huggingface'
  | 'ollama'
  | 'openrouter'
  | 'groq'
  | 'together'
  | 'fireworks'
  | 'generic';

export function detectModelFamily(model?: string | null, provider?: string | null): ModelFamily {
  const m = (model || '').toLowerCase();
  const p = (provider || '').toLowerCase();
  const combined = `${m} ${p}`;

  if (/mimo|xiaomi/.test(combined)) return 'xiaomi';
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
  if (/\bllama|meta-llama/.test(combined)) return 'llama';
  if (/composer|cursor/.test(combined)) return 'composer';
  if (/doubao|seed|bytedance/.test(combined)) return 'doubao';
  if (/stepfun|\bstep-/.test(combined)) return 'stepfun';
  if (/\byi[-_.\s0-9]|01-ai/.test(combined)) return 'yi';
  if (/cohere|command-r|command-a/.test(combined)) return 'cohere';
  if (/perplexity|sonar/.test(combined)) return 'perplexity';
  if (/\bnova\b/.test(m)) return 'nova';
  if (/nvidia|nemotron/.test(combined)) return 'nvidia';
  if (/baichuan/.test(combined)) return 'baichuan';
  if (/iflytek|sparkdesk|\bspark[-_.\s0-9]/.test(combined)) return 'spark';
  if (/wenxin|ernie|baidu/.test(combined)) return 'wenxin';
  if (/internlm|internvl/.test(combined)) return 'internlm';
  if (/sensenova|sensetime/.test(combined)) return 'sensenova';
  if (/\bai21\b|jamba/.test(combined)) return 'ai21';
  if (/liquid|\blfm[-_.\s0-9]/.test(combined)) return 'liquid';
  if (/\breka\b/.test(combined)) return 'reka';
  if (/inflection|\bpi-\d/.test(combined)) return 'inflection';
  if (/\bphi[-_.\s0-9]|microsoft/.test(combined)) return 'microsoft';
  if (/\bazure\b/.test(combined)) return 'azure';
  if (/granite|\bibm\b/.test(combined)) return 'ibm';
  if (/upstage|\bsolar\b/.test(combined)) return 'upstage';
  if (/\bolmo\b|\bai2\b|allenai|tulu/.test(combined)) return 'ai2';
  if (/\barcee\b/.test(combined)) return 'arcee';
  if (/longcat|meituan/.test(combined)) return 'longcat';
  if (/\bling[-_.\s]|inclusionai|bailing/.test(combined)) return 'ling';
  // Aggregator / host fallback by provider name only
  if (/openrouter|open\s*router/.test(p)) return 'openrouter';
  if (/\bgroq\b/.test(p)) return 'groq';
  if (/together/.test(p)) return 'together';
  if (/fireworks/.test(p)) return 'fireworks';
  if (/ollama/.test(p)) return 'ollama';
  if (/huggingface|hugging\s*face|\bhf\b/.test(p)) return 'huggingface';
  return 'generic';
}

const ICON_MAP: Record<Exclude<ModelFamily, 'generic'>, { src?: string; raw?: string }> = {
  xiaomi: { raw: xiaomimimoRaw },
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
  baichuan: { src: baichuanIcon },
  spark: { src: sparkIcon },
  wenxin: { src: wenxinIcon },
  internlm: { src: internlmIcon },
  sensenova: { src: sensenovaIcon },
  ai21: { raw: ai21Raw },
  liquid: { raw: liquidRaw },
  reka: { raw: rekaRaw },
  inflection: { raw: inflectionRaw },
  microsoft: { src: microsoftIcon },
  azure: { src: azureIcon },
  ibm: { raw: ibmRaw },
  upstage: { src: upstageIcon },
  ai2: { src: ai2Icon },
  arcee: { src: arceeIcon },
  longcat: { raw: longcatRaw },
  ling: { src: lingIcon },
  huggingface: { src: huggingfaceIcon },
  ollama: { raw: ollamaRaw },
  openrouter: { src: openrouterIcon },
  groq: { raw: groqRaw },
  together: { src: togetherIcon },
  fireworks: { src: fireworksIcon },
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
