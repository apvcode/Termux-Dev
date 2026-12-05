import { useMemo, useState } from 'react';
import { IconPlayerStop, IconSend } from '@tabler/icons-react';
import type { SlashCommand } from '../../stores/agentStore';

const BUILTIN_COMMANDS: SlashCommand[] = [
  { cmd: '/plan', desc: 'Переключить режим планирования (PLAN / AGENT)' },
  { cmd: '/agent', desc: 'Переключить в режим AGENT' },
  { cmd: '/yolo', desc: 'Включить автоподтверждение (YOLO)' },
  { cmd: '/compact', desc: 'Сжать историю диалога' },
  { cmd: '/undo', desc: 'Откатить последний шаг по checkpoint' },
  { cmd: '/clear', desc: 'Начать чистый диалог в этой папке' },
];

export function Composer({
  running,
  commands,
  disabled,
  onSend,
  onStop,
}: {
  running: boolean;
  commands: SlashCommand[];
  disabled?: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  const allCommands = useMemo(() => {
    const map = new Map<string, SlashCommand>();
    for (const c of BUILTIN_COMMANDS) map.set(c.cmd, c);
    for (const c of commands) map.set(c.cmd, c);
    return [...map.values()];
  }, [commands]);

  const slashQuery = text.startsWith('/') && !text.includes(' ') && !text.includes('\n') ? text.toLowerCase() : null;
  const suggestions = useMemo(() => {
    if (slashQuery === null) return [];
    return allCommands.filter((c) => c.cmd.toLowerCase().startsWith(slashQuery)).slice(0, 8);
  }, [slashQuery, allCommands]);

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    setText('');
    setSelectedIdx(0);
    onSend(trimmed);
  };

  const pickCommand = (cmd: string) => {
    setText(`${cmd} `);
    setSelectedIdx(0);
  };

  return (
    <div className="devx-composer-wrap">
      {suggestions.length > 0 && (
        <div className="devx-slash-popup" role="listbox">
          {suggestions.map((c, idx) => (
            <button
              key={c.cmd}
              type="button"
              className={`devx-slash-item ${idx === selectedIdx ? 'active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                pickCommand(c.cmd);
              }}
            >
              <span className="devx-slash-cmd">{c.cmd}</span>
              <span className="devx-slash-desc">{c.desc}</span>
            </button>
          ))}
        </div>
      )}

      <div className="devx-composer">
        <textarea
          className="devx-textarea"
          rows={2}
          disabled={disabled}
          placeholder="Напишите задачу агенту или введите / для команд… (Enter — отправить, Shift+Enter — новая строка)"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSelectedIdx(0);
          }}
          onKeyDown={(e) => {
            if (suggestions.length > 0) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => (i + 1) % suggestions.length);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                return;
              }
              if (e.key === 'Tab') {
                e.preventDefault();
                const hit = suggestions[selectedIdx];
                if (hit) pickCommand(hit.cmd);
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (suggestions.length > 0 && text.trim() === slashQuery && suggestions[selectedIdx]) {
                const chosen = suggestions[selectedIdx].cmd;
                if (chosen === '/compact' || chosen === '/undo' || chosen === '/clear' || chosen === '/plan' || chosen === '/agent' || chosen === '/yolo') {
                  setText('');
                  onSend(chosen);
                } else {
                  pickCommand(chosen);
                }
                return;
              }
              submit();
            }
          }}
        />
        {running ? (
          <button type="button" className="devx-send-btn stop" onClick={onStop} title="Остановить">
            <IconPlayerStop size={18} />
          </button>
        ) : (
          <button
            type="button"
            className="devx-send-btn"
            disabled={disabled || !text.trim()}
            onClick={submit}
            title="Отправить"
          >
            <IconSend size={18} />
          </button>
        )}
      </div>
    </div>
  );
}
