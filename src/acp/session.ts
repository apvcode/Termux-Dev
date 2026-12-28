import type { AgentEvent, LLMProvider, LLMRequest, LLMResponse, LLMStreamChunk, Message, TokenUsage } from '../core/types.js';
import { AcpClient, type AcpPermissionCallback, type ExternalPromptOptions } from './acp-client.js';
import { CodexAppServerClient } from './codex-client.js';
import { getExternalAgentSpec, resolveBinary } from './registry.js';

export interface ExternalAgentSessionOptions {
  providerId: string;
  cwd: string;
  autoApproveAll?: boolean;
  onPermission?: AcpPermissionCallback;
}

export class ExternalAgentSession {
  readonly providerId: string;
  private client: AcpClient | CodexAppServerClient;

  constructor(opts: ExternalAgentSessionOptions) {
    const spec = getExternalAgentSpec(opts.providerId);
    if (!spec) {
      throw new Error(`Unknown external agent provider: ${opts.providerId}`);
    }
    const binary = resolveBinary(spec.command);
    if (!binary) {
      throw new Error(`${spec.name} CLI (${spec.command}) is not installed. ${spec.installHint}`);
    }
    this.providerId = spec.id;
    if (spec.protocol === 'codex-app-server') {
      this.client = new CodexAppServerClient({
        binary,
        args: spec.args,
        cwd: opts.cwd,
        autoApproveAll: opts.autoApproveAll,
        onPermission: opts.onPermission,
      });
    } else {
      this.client = new AcpClient({
        binary,
        args: spec.args,
        cwd: opts.cwd,
        autoApproveAll: opts.autoApproveAll,
        onPermission: opts.onPermission,
      });
    }
  }

  runTurn(text: string, opts: ExternalPromptOptions = {}): AsyncGenerator<AgentEvent> {
    return this.client.prompt(text, opts);
  }

  close(): void {
    this.client.close();
  }
}

export function formatMessagesForExternalPrompt(messages: Message[]): string {
  const parts: string[] = [
    'Reply directly in plain text based only on the conversation below. Do not call tools or modify files.',
  ];
  for (const m of messages) {
    const text = (m.content ?? '').trim();
    if (!text) continue;
    const label =
      m.role === 'system'
        ? 'System'
        : m.role === 'assistant'
          ? 'Assistant'
          : m.role === 'tool'
            ? 'Tool'
            : 'User';
    parts.push(`${label}:\n${text}`);
  }
  return parts.join('\n\n');
}

export function createExternalAgentLLMProvider(opts: {
  providerId: string;
  model: string;
  cwd: string;
  effort?: string;
}): LLMProvider {
  async function* runStream(request: LLMRequest): AsyncGenerator<LLMStreamChunk, LLMResponse, unknown> {
    const prompt = formatMessagesForExternalPrompt(request.messages);
    const session = new ExternalAgentSession({
      providerId: opts.providerId,
      cwd: opts.cwd,
      autoApproveAll: false,
      onPermission: async () => 'reject_once',
    });
    let content = '';
    let usage: TokenUsage | undefined;
    try {
      for await (const event of session.runTurn(prompt, {
        signal: request.signal,
        model: opts.model,
        effort: opts.effort,
        mode: 'plan',
      })) {
        if (event.type === 'reasoning_delta' && event.delta) {
          yield { type: 'reasoning_delta', delta: event.delta };
        } else if (event.type === 'text_delta' && event.delta) {
          content += event.delta;
          yield { type: 'content_delta', delta: event.delta };
        } else if (event.type === 'usage') {
          usage = event.usage;
        } else if (event.type === 'error') {
          throw new Error(event.message);
        }
      }
    } finally {
      session.close();
    }
    const response: LLMResponse = { content, ...(usage ? { usage } : {}) };
    yield { type: 'done', response };
    return response;
  }

  return {
    id: opts.providerId,
    chatStream: runStream,
    async chat(request: LLMRequest): Promise<LLMResponse> {
      let final: LLMResponse = { content: '' };
      for await (const chunk of runStream(request)) {
        if (chunk.type === 'done') {
          final = chunk.response;
        }
      }
      return final;
    },
  };
}
