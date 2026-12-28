import type { AgentEvent } from '../core/types.js';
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
