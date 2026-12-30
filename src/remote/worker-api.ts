import { SessionRuntime, RtEvent } from './runtime.js';
import type { LLMProvider } from '../core/types.js';

/** What a session worker can be asked to do. The same code serves the child process and the tests. */
export function createWorkerApi(io: {
  emit: (event: RtEvent) => void;
  rpc: (method: string, params: any) => Promise<any>;
  providerFactory?: (config: any, light?: boolean) => LLMProvider;
}) {
  let runtime: SessionRuntime | null = null;

  async function call(m: string, p: any): Promise<any> {
    if (m === 'init') {
      runtime = new SessionRuntime({
        cwd: p.cwd, sessionId: p.sessionId, planMode: p.planMode, yolo: p.yolo, extra: p.extra, orchestra: p.orchestra, clientType: p.clientType, emit: io.emit, rpc: io.rpc, providerFactory: io.providerFactory,
        // A person trying the countdown on a phone should not have to wait a whole minute for every card:
        // DEVX_PERM_TIMEOUT_MS=8000 makes the computer give up after eight seconds. Unset, the usual minute.
        permissionTimeoutMs: permissionTimeoutFromEnv(),
      });
      await runtime.init();
      return { id: runtime.sessionId() };
    }
    const rt = runtime;
    if (!rt) throw new Error('not started');
    switch (m) {
      case 'snapshot': return rt.snapshot(p?.limit);
      case 'mediaResolve': return { items: rt.resolveMedia(Array.isArray(p.paths) ? p.paths : []) };
      case 'file': return rt.fileChunk(String(p.id), Number(p.offset ?? 0), Number(p.len ?? 32768));
      case 'state': return rt.state();
      case 'send': return rt.send(p.text, p.files ?? []);
      case 'stop': rt.stop(); return {};
      case 'perm': return { ok: rt.answerPermission(p.id, p.answer) };
      case 'ask': return { ok: rt.answerQuestions(p.id, p.answers) };
      case 'plan': {
        // A plan that is no longer waiting (the person answered at the keyboard meanwhile) says so: a button that seems
        // dead is worse than a sentence.
        const note = typeof p.note === 'string' && p.note.trim() ? p.note.trim() : undefined;
        const ok = rt.decidePlan(String(p.id ?? ''), String(p.choice ?? ''), note);
        if (!ok) throw new Error('This plan is no longer waiting for an answer.');
        return { ok };
      }
      case 'profile': rt.setProfile(p); return {};
      case 'mode': await rt.setMode(p); return {};
      case 'model': await rt.setModel(p.provider, p.model); return {};
      case 'effort': return rt.setEffort(p.level);
      case 'orchestra': return { orchestra: await rt.setOrchestra(p ?? {}) };
      case 'councilConfig': rt.setCouncilConfig(p?.council ?? p ?? {}); return { ok: true };
      case 'recordCallTranscript': rt.recordCallTranscript(String(p?.line ?? '')); return { ok: true };
      case 'subagents': return rt.listSubagents();
      case 'subagentInspect': return rt.inspectSubagent(String(p?.id ?? ''));
      case 'subagentSend': return rt.sendToSubagent(String(p?.id ?? ''), String(p?.message ?? ''));
      case 'subagentStop': return rt.stopSubagent(String(p?.id ?? ''));
      case 'trust': await rt.trustFolder(); return {};
      case 'rename': await rt.rename(p.title); return {};
      case 'pin': await rt.setPinned(Boolean(p.pinned)); return {};
      case 'reset': await rt.reset(); return { id: rt.sessionId() };
      case 'compact': return rt.compact();
      case 'compactCancel': return rt.cancelCompact();
      case 'regenerate': return rt.regenerate(typeof p?.turnIndex === 'number' ? p.turnIndex : undefined);
      case 'edit': return rt.editMessage(Number(p?.turnIndex ?? -1), String(p?.text ?? ''));
      case 'undo': return rt.undo();
      case 'info': return rt.info();
      case 'tasks': return rt.tasks();
      case 'stopTask': return { ok: await rt.stopTask(p.id) };
      case 'queueRemove': return rt.removeQueued(String(p?.id ?? ''));
      case 'queueSendNow': return { ok: rt.sendQueuedNow(String(p?.id ?? '')) };
      case 'mcp': return rt.mcp(String(p.args ?? ''));
      case 'commands': return rt.commandList();
      case 'expand': return { text: await rt.expandCustom(p.line) };
      case 'btw': return rt.btw(String(p?.question ?? ''));
      case 'btwStop': return rt.stopBtw();
      case 'btwReset': return rt.resetBtw();
      case 'diff': return rt.gitDiff();
      case 'commitPreview': return rt.gitCommitPreview(p?.message ? String(p.message) : undefined);
      case 'commit': return rt.gitCommit(String(p?.message ?? ''));
      case 'initAgents': return rt.initAgentsMd();
      case 'rewindList': return rt.rewindList();
      case 'rewindTo': return rt.rewindTo(Number(p?.turnIndex ?? -1), p?.restoreFiles !== false);
      case 'revertTurnFiles': return rt.revertTurnFiles(Number(p?.turnIndex ?? -1));
      case 'permissions': return rt.permissions(p?.action ? String(p.action) : 'list');
      case 'memory': return rt.memory(p?.action ? String(p.action) : 'get', p?.fact ? String(p.fact) : '');
      case 'doctor': return rt.doctor();
      case 'export': return rt.exportChat(p?.format ? String(p.format) : 'markdown');
      case 'files': return rt.filesList(p?.query ? String(p.query) : '');
      case 'busy': return { running: rt.isRunning(), background: rt.hasBackgroundWork(), planWaiting: rt.planWaiting(), subagents: rt.hasActiveSubagents() };
      case 'close': await rt.close(); return {};
      default: throw new Error(`unknown call ${m}`);
    }
  }
  return { call };
}

/**
 * `DEVX_PERM_TIMEOUT_MS` shortens (or with 0, removes) the wait of an approval card on the computer, so the
 * countdown on a phone can be watched in seconds. Anything that is not a number leaves the usual minute in place.
 */
function permissionTimeoutFromEnv(): number | undefined {
  const raw = process.env.DEVX_PERM_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return undefined;
  const ms = Number(raw);
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined;
}
