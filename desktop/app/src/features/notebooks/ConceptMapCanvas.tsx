import { useMemo, useState } from 'react';
import { IconLinkPlus, IconPlus, IconSparkles, IconTrash } from '@tabler/icons-react';
import { ConceptLink, ConceptNode } from '../../stores/notebookStore';

interface ConceptMapCanvasProps {
  concepts: ConceptNode[];
  links: ConceptLink[];
  generating?: boolean;
  onGenerate: () => void;
  onSave: (concepts: ConceptNode[], links: ConceptLink[]) => Promise<void>;
}

const WIDTH = 760;
const HEIGHT = 420;

export function ConceptMapCanvas({
  concepts,
  links,
  generating = false,
  onGenerate,
  onSave,
}: ConceptMapCanvasProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [linkFrom, setLinkFrom] = useState('');
  const [linkTo, setLinkTo] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [editNoteDraft, setEditNoteDraft] = useState('');

  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const n = concepts.length;
    if (n === 0) return map;
    if (n === 1) {
      map.set(concepts[0].id, { x: WIDTH / 2, y: HEIGHT / 2 });
      return map;
    }

    const innerCount = Math.min(n, 8);
    const outerCount = Math.max(0, n - innerCount);
    const cx = WIDTH / 2;
    const cy = HEIGHT / 2;
    const rInner = outerCount > 0 ? 120 : Math.min(WIDTH * 0.34, HEIGHT * 0.36);
    const rOuter = 185;

    concepts.forEach((node, idx) => {
      if (idx < innerCount) {
        const angle = (idx / innerCount) * Math.PI * 2 - Math.PI / 2;
        map.set(node.id, {
          x: cx + Math.cos(angle) * rInner * 1.25,
          y: cy + Math.sin(angle) * rInner * 0.9,
        });
      } else {
        const oIdx = idx - innerCount;
        const angle = (oIdx / outerCount) * Math.PI * 2 - Math.PI / 4;
        map.set(node.id, {
          x: cx + Math.cos(angle) * rOuter * 1.45,
          y: cy + Math.sin(angle) * rOuter * 0.95,
        });
      }
    });
    return map;
  }, [concepts]);

  const selectedNode = concepts.find((c) => c.id === selectedId) ?? null;

  const selectNode = (node: ConceptNode) => {
    setSelectedId(node.id);
    setEditNoteDraft(node.note);
  };

  const addNode = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    const id = `c-${Date.now().toString(36)}`;
    const nextConcepts = [...concepts, { id, name: name.slice(0, 50), note: newNote.trim().slice(0, 300) }];
    setNewName('');
    setNewNote('');
    await onSave(nextConcepts, links);
    setSelectedId(id);
    setEditNoteDraft(newNote.trim());
  };

  const addLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkFrom || !linkTo || linkFrom === linkTo) return;
    const nextLinks = [...links, { fromId: linkFrom, toId: linkTo, label: linkLabel.trim().slice(0, 30) || 'связан с' }];
    setLinkLabel('');
    await onSave(concepts, nextLinks);
  };

  const saveNodeNote = async () => {
    if (!selectedNode) return;
    const nextConcepts = concepts.map((c) =>
      c.id === selectedNode.id ? { ...c, note: editNoteDraft.trim().slice(0, 300) } : c,
    );
    await onSave(nextConcepts, links);
  };

  const deleteSelectedNode = async () => {
    if (!selectedNode) return;
    const nextConcepts = concepts.filter((c) => c.id !== selectedNode.id);
    const nextLinks = links.filter((l) => l.fromId !== selectedNode.id && l.toId !== selectedNode.id);
    setSelectedId(null);
    await onSave(nextConcepts, nextLinks);
  };

  return (
    <div className="devx-cmap-wrap">
      <div className="devx-cmap-toolbar">
        <div className="devx-cmap-stats">
          Узлов: {concepts.length} · Связей: {links.length}
        </div>
        <button
          type="button"
          className="devx-btn-primary"
          disabled={generating}
          onClick={onGenerate}
        >
          <IconSparkles size={15} />
          <span>{generating ? 'Генерация…' : 'Сгенерировать ИИ'}</span>
        </button>
      </div>

      <div className="devx-cmap-canvas-box">
        {concepts.length === 0 ? (
          <div className="devx-cmap-empty">
            Карта понятий пока пуста. Нажмите «Сгенерировать ИИ» по вашим источникам или добавьте узлы вручную ниже.
          </div>
        ) : (
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="devx-cmap-svg">
            <defs>
              <marker
                id="devx-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--devx-text-secondary)" />
              </marker>
            </defs>

            {links.map((link, idx) => {
              const p1 = positions.get(link.fromId);
              const p2 = positions.get(link.toId);
              if (!p1 || !p2) return null;
              const dx = p2.x - p1.x;
              const dy = p2.y - p1.y;
              const len = Math.hypot(dx, dy) || 1;
              const ux = dx / len;
              const uy = dy / len;
              const x1 = p1.x + ux * 28;
              const y1 = p1.y + uy * 18;
              const x2 = p2.x - ux * 32;
              const y2 = p2.y - uy * 20;
              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2;
              return (
                <g key={`${link.fromId}-${link.toId}-${idx}`}>
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="var(--devx-outline)"
                    strokeWidth="1.5"
                    markerEnd="url(#devx-arrow)"
                  />
                  {link.label && (
                    <text
                      x={mx}
                      y={my - 4}
                      textAnchor="middle"
                      className="devx-cmap-edge-label"
                    >
                      {link.label}
                    </text>
                  )}
                </g>
              );
            })}

            {concepts.map((node) => {
              const pos = positions.get(node.id);
              if (!pos) return null;
              const active = node.id === selectedId;
              const boxWidth = Math.max(92, Math.min(168, node.name.length * 8 + 26));
              return (
                <g
                  key={node.id}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  className={`devx-cmap-node ${active ? 'active' : ''}`}
                  onClick={() => selectNode(node)}
                >
                  <rect
                    x={-boxWidth / 2}
                    y={-17}
                    width={boxWidth}
                    height={34}
                    rx={12}
                    className="devx-cmap-node-rect"
                  />
                  <text textAnchor="middle" dominantBaseline="central" className="devx-cmap-node-text">
                    {node.name.length > 20 ? `${node.name.slice(0, 19)}…` : node.name}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {selectedNode && (
        <div className="devx-cmap-inspector">
          <div className="devx-cmap-inspector-head">
            <strong>{selectedNode.name}</strong>
            <button
              type="button"
              className="devx-ghost-pill devx-danger-btn"
              onClick={() => void deleteSelectedNode()}
            >
              <IconTrash size={14} />
              <span>Удалить узел</span>
            </button>
          </div>
          <div className="devx-cmap-inspector-row">
            <input
              type="text"
              className="devx-input"
              placeholder="Пояснение к понятию…"
              value={editNoteDraft}
              onChange={(e) => setEditNoteDraft(e.target.value)}
            />
            <button type="button" className="devx-btn-primary" onClick={() => void saveNodeNote()}>
              Сохранить
            </button>
          </div>
        </div>
      )}

      <div className="devx-cmap-forms">
        <form className="devx-cmap-mini-form" onSubmit={(e) => void addNode(e)}>
          <input
            type="text"
            className="devx-input"
            placeholder="Новое понятие…"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <input
            type="text"
            className="devx-input"
            placeholder="Краткая заметка"
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
          />
          <button type="submit" className="devx-ghost-pill" disabled={!newName.trim()}>
            <IconPlus size={14} />
            <span>Узел</span>
          </button>
        </form>

        {concepts.length >= 2 && (
          <form className="devx-cmap-mini-form" onSubmit={(e) => void addLink(e)}>
            <select
              className="devx-input"
              value={linkFrom}
              onChange={(e) => setLinkFrom(e.target.value)}
            >
              <option value="">От…</option>
              {concepts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              className="devx-input"
              value={linkTo}
              onChange={(e) => setLinkTo(e.target.value)}
            >
              <option value="">К…</option>
              {concepts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="devx-input"
              placeholder="Связь (напр. использует)"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
            />
            <button
              type="submit"
              className="devx-ghost-pill"
              disabled={!linkFrom || !linkTo || linkFrom === linkTo}
            >
              <IconLinkPlus size={14} />
              <span>Связь</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
