import { useState } from 'react';
import { IconArrowBackUp, IconArrowsMinimize, IconBolt } from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import { useAgentStore } from '../../stores/agentStore';

export function ModelEffortBar({
  client,
  onNotify,
}: {
  client: DesktopCoreClient;
  onNotify: (msg: string) => void;
}) {
  const lang = useAppLang();
  const sessionState = useAgentStore((s) => s.sessionState);
  const providers = useAgentStore((s) => s.providers);
  const models = useAgentStore((s) => s.models);
  const setModels = useAgentStore((s) => s.setModels);
  const [busyModels, setBusyModels] = useState(false);

  if (!sessionState) return null;

  const activeMode = sessionState.plan ? 'plan' : sessionState.yolo ? 'yolo' : 'agent';
  const ctxPct =
    sessionState.ctx?.limit > 0
      ? Math.min(100, Math.round((sessionState.ctx.used / sessionState.ctx.limit) * 100))
      : 0;

  const switchMode = async (mode: 'agent' | 'plan' | 'yolo') => {
    try {
      await client.call('session.mode', {
        s: sessionState.id,
        plan: mode === 'plan',
        yolo: mode === 'yolo',
        extra: false,
      });
    } catch (err: any) {
      onNotify(err?.message ?? tr(lang, 'Не удалось сменить режим'));
    }
  };

  const loadModelsForProvider = async (providerId?: string) => {
    setBusyModels(true);
    try {
      const res = await client.call<{ models: any[] }>('models.list', providerId ? { provider: providerId } : {});
      setModels(res.models ?? []);
    } catch (err: any) {
      onNotify(err?.message ?? tr(lang, 'Не удалось загрузить список моделей'));
    } finally {
      setBusyModels(false);
    }
  };

  const changeProvider = async (providerId: string) => {
    await loadModelsForProvider(providerId);
  };

  const changeModel = async (model: string, provider?: string) => {
    if (!model) return;
    try {
      await client.call('session.model', {
        s: sessionState.id,
        provider: provider || sessionState.provider,
        model,
      });
    } catch (err: any) {
      onNotify(err?.message ?? tr(lang, 'Не удалось сменить модель'));
    }
  };

  const changeEffort = async (level: string) => {
    try {
      await client.call('session.effort', {
        s: sessionState.id,
        level: level === 'auto' ? null : level,
      });
    } catch (err: any) {
      onNotify(err?.message ?? tr(lang, 'Не удалось изменить глубину рассуждения'));
    }
  };

  const doCompact = async () => {
    try {
      await client.call('session.compact', { s: sessionState.id }, 180_000);
    } catch (err: any) {
      onNotify(err?.message ?? tr(lang, 'Ошибка /compact'));
    }
  };

  const doUndo = async () => {
    try {
      await client.call('session.undo', { s: sessionState.id });
    } catch (err: any) {
      onNotify(err?.message ?? tr(lang, 'Нечего откатывать (/undo)'));
    }
  };

  const modelChoices = models.some((m) => m.id === sessionState.model)
    ? models
    : [{ id: sessionState.model, name: sessionState.model, context: null }, ...models];

  return (
    <div className="devx-control-bar">
      <div className="devx-control-group">
        <div className="devx-seg" role="group" aria-label={tr(lang, 'Режим агента')}>
          <button
            type="button"
            className={`devx-seg-btn ${activeMode === 'agent' ? 'active' : ''}`}
            onClick={() => void switchMode('agent')}
          >
            Agent
          </button>
          <button
            type="button"
            className={`devx-seg-btn ${activeMode === 'plan' ? 'active' : ''}`}
            onClick={() => void switchMode('plan')}
          >
            Plan
          </button>
          <button
            type="button"
            className={`devx-seg-btn ${activeMode === 'yolo' ? 'active yolo' : ''}`}
            onClick={() => void switchMode('yolo')}
          >
            <IconBolt size={13} />
            YOLO
          </button>
        </div>

        {providers.length > 0 && (
          <select
            aria-label={tr(lang, 'Провайдер')}
            className="devx-compact-select"
            value={sessionState.provider || ''}
            onChange={(e) => void changeProvider(e.target.value)}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}

        <select
          aria-label={tr(lang, 'Модель')}
          className="devx-compact-select"
          value={sessionState.model}
          onFocus={() => {
            if (models.length === 0 && !busyModels) void loadModelsForProvider(sessionState.provider);
          }}
          onChange={(e) => void changeModel(e.target.value)}
        >
          {modelChoices.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name || m.id}
            </option>
          ))}
        </select>

        {sessionState.effort?.supported && (
          <select
            aria-label={tr(lang, 'Рассуждение')}
            className="devx-compact-select"
            value={sessionState.effort.level ?? 'auto'}
            onChange={(e) => void changeEffort(e.target.value)}
          >
            <option value="auto">effort: auto</option>
            {sessionState.effort.levels.map((lvl) => (
              <option key={lvl} value={lvl}>
                effort: {lvl}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="devx-control-group">
        <span className="devx-metric" title={tr(lang, '{0} / {1} токенов', sessionState.ctx?.used ?? 0, sessionState.ctx?.limit ?? 0)}>
          {tr(lang, 'контекст {0}%', ctxPct)}
        </span>
        <span className="devx-metric">
          {sessionState.costEstimated ? '~' : ''}${Number(sessionState.cost ?? 0).toFixed(4)}
        </span>
        <button
          type="button"
          className="devx-mini-btn"
          disabled={sessionState.running}
          onClick={() => void doCompact()}
          title={tr(lang, 'Сжать контекст (/compact)')}
        >
          <IconArrowsMinimize size={14} />
          /compact
        </button>
        <button
          type="button"
          className="devx-mini-btn"
          disabled={sessionState.running}
          onClick={() => void doUndo()}
          title={tr(lang, 'Откатить последнее изменение (/undo)')}
        >
          <IconArrowBackUp size={14} />
          /undo
        </button>
      </div>
    </div>
  );
}
