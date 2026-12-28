import { type CSSProperties, memo, useEffect, useRef, useState } from 'react';
import { IconAlertCircle, IconCheck, IconChevronUp, IconCircle } from '@tabler/icons-react';
import { SmoothCollapse } from '../../components/SmoothCollapse';

export interface AgentTaskStep {
  text: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export function PlanStepDots({
  size = 16,
  className = '',
}: {
  size?: number;
  className?: string;
} = {}) {
  return (
    <svg
      className={`devx-ag-step-dots${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <circle cx="4.5" cy="4.5" r="2.25" />
      <circle cx="11.5" cy="4.5" r="2.25" />
      <circle cx="11.5" cy="11.5" r="2.25" />
      <circle cx="4.5" cy="11.5" r="2.25" />
    </svg>
  );
}

export const AgentStepsList = memo(function AgentStepsList({
  tasks,
  stopped = false,
}: {
  tasks: AgentTaskStep[];
  stopped?: boolean;
}) {
  return (
    <div className="devx-ag-steps-list">
      {tasks.map((task, idx) => (
        <div
          key={idx}
          className={`devx-ag-step-row ${task.status}${stopped && task.status === 'in_progress' ? ' stopped' : ''}`}
          style={{ '--step-i': Math.min(idx, 12) } as CSSProperties}
        >
          <span className="devx-ag-step-ico" aria-hidden="true">
            {task.status === 'completed' ? (
              <IconCheck size={14} stroke={2.4} className="devx-ag-step-check" />
            ) : task.status === 'in_progress' ? (
              stopped ? (
                <IconAlertCircle size={15} stroke={2.2} className="devx-ag-step-stopped" />
              ) : (
                <PlanStepDots />
              )
            ) : (
              <IconCircle size={14} stroke={1.65} />
            )}
          </span>
          <span className="devx-ag-step-text">{task.text}</span>
        </div>
      ))}
    </div>
  );
});

export const ComposerPlanDock = memo(function ComposerPlanDock({
  tasks,
  running,
  sessionKey,
}: {
  tasks: AgentTaskStep[];
  running: boolean;
  sessionKey: string;
}) {
  const visible = running && tasks.length > 0;
  const lastTasksRef = useRef<AgentTaskStep[]>(tasks);
  if (tasks.length > 0) {
    lastTasksRef.current = tasks;
  }

  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [sessionKey]);

  useEffect(() => {
    if (!visible) {
      setExpanded(false);
    }
  }, [visible]);

  const shownTasks = tasks.length > 0 ? tasks : lastTasksRef.current;
  const doneCount = shownTasks.filter((t) => t.status === 'completed').length;
  const allDone = shownTasks.length > 0 && doneCount === shownTasks.length;
  const activeStep =
    shownTasks.find((t) => t.status === 'in_progress') ??
    shownTasks.find((t) => t.status !== 'completed') ??
    shownTasks[shownTasks.length - 1] ??
    null;

  return (
    <SmoothCollapse
      open={visible}
      collapseClassName="devx-plan-dock-collapse"
      innerClassName="devx-plan-dock-collapse-inner"
      exitMs={280}
    >
      <div className={`devx-plan-dock${expanded ? ' expanded' : ''}`}>
        <button
          type="button"
          className="devx-plan-dock-head"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          <span className="devx-plan-dock-ico" aria-hidden="true">
            {allDone ? (
              <IconCheck size={14} stroke={2.4} />
            ) : running && activeStep?.status === 'in_progress' ? (
              <PlanStepDots />
            ) : (
              <IconCircle size={14} stroke={1.7} />
            )}
          </span>
          <span className="devx-plan-dock-title">{activeStep?.text ?? ''}</span>
          <span className="devx-plan-dock-meta">
            <span>
              {doneCount}/{shownTasks.length}
            </span>
            <IconChevronUp
              size={16}
              stroke={1.9}
              className={`devx-plan-dock-chev${expanded ? ' rot' : ''}`}
            />
          </span>
        </button>

        <SmoothCollapse open={expanded}>
          <div className="devx-plan-dock-body">
            <AgentStepsList tasks={shownTasks} stopped={!running} />
          </div>
        </SmoothCollapse>
      </div>
    </SmoothCollapse>
  );
});
