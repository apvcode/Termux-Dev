import { useEffect, useMemo, useRef, useState } from 'react';
import {
  IconFocusCentered,
  IconLinkPlus,
  IconMinus,
  IconPencil,
  IconPlus,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { ConceptLink, ConceptNode, FlashcardRecord } from '../../stores/notebookStore';
import { tr, useAppLang } from '../../i18n';
import { AndroidModal, DevxField, PillButton } from '../settings/SettingsPrimitives';

interface ConceptMapCanvasProps {
  concepts: ConceptNode[];
  links: ConceptLink[];
  cards?: FlashcardRecord[];
  isStudy?: boolean;
  generating?: boolean;
  onGenerate: () => void;
  onAskAi?: (prompt: string) => void;
  onSave: (concepts: ConceptNode[], links: ConceptLink[]) => Promise<void>;
}

const WIDTH = 780;
const HEIGHT = 440;

type MasteryLevel = 'weak' | 'learning' | 'known' | 'new';

const MASTERY_META: Record<MasteryLevel, { label: string; color: string }> = {
  weak: { label: 'Слабое', color: '#F0524F' },
  learning: { label: 'Изучаю', color: '#E3A008' },
  known: { label: 'Знаю', color: '#3FB950' },
  new: { label: 'Новое', color: '#8B5CF6' },
};

function computeNodeMastery(nodeName: string, cards: FlashcardRecord[]): MasteryLevel {
  const q = nodeName.toLowerCase();
  const hits = cards.filter(
    (c) =>
      c.topic.toLowerCase().includes(q) ||
      c.front.toLowerCase().includes(q) ||
      q.includes(c.topic.toLowerCase()),
  );
  if (hits.length === 0) return 'new';
  if (hits.some((c) => c.srs.lapses >= 2)) return 'weak';
  if (hits.every((c) => c.srs.reps >= 2 && c.srs.intervalDays >= 3)) return 'known';
  return 'learning';
}

export function ConceptMapCanvas({
  concepts,
  links,
  cards = [],
  isStudy = true,
  generating = false,
  onGenerate,
  onAskAi,
  onSave,
}: ConceptMapCanvasProps) {
  const lang = useAppLang();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [masteryFilter, setMasteryFilter] = useState<MasteryLevel | 'all'>('all');

  // Pan / zoom & node positions
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [customPos, setCustomPos] = useState<Record<string, { x: number; y: number }>>({});
  const [seedOffset, setSeedOffset] = useState(0);

  // Dragging
  const dragRef = useRef<{
    kind: 'pan' | 'node';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Modals (Add concept / Edit concept / Link nodes)
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editNameDraft, setEditNameDraft] = useState('');
  const [editNoteDraft, setEditNoteDraft] = useState('');

  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkFrom, setLinkFrom] = useState('');
  const [linkTo, setLinkTo] = useState('');
  const [linkLabel, setLinkLabel] = useState('');

  useEffect(() => {
    setCustomPos({});
  }, [seedOffset]);

  const computedPositions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const n = concepts.length;
    if (n === 0) return map;
    if (n === 1) {
      map.set(concepts[0].id, customPos[concepts[0].id] ?? { x: WIDTH / 2, y: HEIGHT / 2 });
      return map;
    }

    const innerCount = Math.min(n, 8);
    const outerCount = Math.max(0, n - innerCount);
    const cx = WIDTH / 2;
    const cy = HEIGHT / 2;
    const rInner = outerCount > 0 ? 124 : Math.min(WIDTH * 0.34, HEIGHT * 0.36);
    const rOuter = 192;

    concepts.forEach((node, idx) => {
      if (customPos[node.id]) {
        map.set(node.id, customPos[node.id]);
        return;
      }
      if (idx < innerCount) {
        const angle = (idx / innerCount) * Math.PI * 2 - Math.PI / 2 + seedOffset * 0.6;
        map.set(node.id, {
          x: cx + Math.cos(angle) * rInner * 1.25,
          y: cy + Math.sin(angle) * rInner * 0.9,
        });
      } else {
        const oIdx = idx - innerCount;
        const angle = (oIdx / outerCount) * Math.PI * 2 - Math.PI / 4 + seedOffset * 0.6;
        map.set(node.id, {
          x: cx + Math.cos(angle) * rOuter * 1.42,
          y: cy + Math.sin(angle) * rOuter * 0.95,
        });
      }
    });
    return map;
  }, [concepts, customPos, seedOffset]);

  const masteryMap = useMemo(() => {
    const m = new Map<string, MasteryLevel>();
    for (const c of concepts) {
      m.set(c.id, isStudy ? computeNodeMastery(c.name, cards) : 'new');
    }
    return m;
  }, [concepts, cards, isStudy]);

  const selectedNode = concepts.find((c) => c.id === selectedId) ?? null;

  const neighborIds = useMemo(() => {
    if (!selectedNode) return new Set<string>();
    const set = new Set<string>();
    for (const l of links) {
      if (l.fromId === selectedNode.id) set.add(l.toId);
      if (l.toId === selectedNode.id) set.add(l.fromId);
    }
    return set;
  }, [selectedNode, links]);

  const selectedLinks = useMemo(() => {
    if (!selectedNode) return [];
    return links.filter((l) => l.fromId === selectedNode.id || l.toId === selectedNode.id);
  }, [selectedNode, links]);

  const qLower = searchQuery.trim().toLowerCase();
  const matchedIds = useMemo(() => {
    if (!qLower) return null;
    return new Set(
      concepts
        .filter((c) => c.name.toLowerCase().includes(qLower) || c.note.toLowerCase().includes(qLower))
        .map((c) => c.id),
    );
  }, [concepts, qLower]);

  const screenDeltaToSvg = (dx: number, dy: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: dx, y: dy };
    const rect = svg.getBoundingClientRect();
    const scaleX = WIDTH / Math.max(1, rect.width);
    const scaleY = HEIGHT / Math.max(1, rect.height);
    return { x: (dx * scaleX) / zoom, y: (dy * scaleY) / zoom };
  };

  const addNode = async () => {
    const name = newName.trim();
    if (!name) return;
    const id = `c-${Date.now().toString(36)}`;
    const nextConcepts = [...concepts, { id, name: name.slice(0, 50), note: newNote.trim().slice(0, 300) }];
    setNewName('');
    setNewNote('');
    setAddModalOpen(false);
    await onSave(nextConcepts, links);
    setSelectedId(id);
  };

  const saveEditNode = async () => {
    if (!selectedNode || !editNameDraft.trim()) return;
    const nextConcepts = concepts.map((c) =>
      c.id === selectedNode.id
        ? { ...c, name: editNameDraft.trim().slice(0, 50), note: editNoteDraft.trim().slice(0, 300) }
        : c,
    );
    setEditModalOpen(false);
    await onSave(nextConcepts, links);
  };

  const deleteSelectedNode = async () => {
    if (!selectedNode) return;
    const nextConcepts = concepts.filter((c) => c.id !== selectedNode.id);
    const nextLinks = links.filter((l) => l.fromId !== selectedNode.id && l.toId !== selectedNode.id);
    setSelectedId(null);
    setEditModalOpen(false);
    await onSave(nextConcepts, nextLinks);
  };

  const removeSingleLink = async (link: ConceptLink) => {
    const nextLinks = links.filter(
      (l) => !(l.fromId === link.fromId && l.toId === link.toId && l.label === link.label),
    );
    await onSave(concepts, nextLinks);
  };

  const addLink = async () => {
    if (!linkFrom || !linkTo || linkFrom === linkTo) return;
    const nextLinks = [
      ...links,
      { fromId: linkFrom, toId: linkTo, label: linkLabel.trim().slice(0, 30) || tr(lang, 'связан с') },
    ];
    setLinkLabel('');
    setLinkModalOpen(false);
    await onSave(concepts, nextLinks);
  };

  return (
    <div className="devx-cmap-wrap">
      {/* Top Toolbar */}
      <div className="devx-cmap-toolbar">
        <div className="devx-cmap-search">
          <IconSearch size={14} stroke={1.9} />
          <input
            type="text"
            placeholder={tr(lang, 'Поиск понятий…')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {matchedIds && (
            <span className="devx-session-meta">{matchedIds.size}</span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="devx-session-meta">
            {tr(lang, 'Понятий: {0} · Связей: {1}', concepts.length, links.length)}
          </span>
          <PillButton variant="outline" onClick={() => setAddModalOpen(true)}>
            <IconPlus size={15} />
            <span>{tr(lang, 'Понятие')}</span>
          </PillButton>
          {concepts.length >= 2 && (
            <PillButton
              variant="outline"
              onClick={() => {
                setLinkFrom(selectedNode?.id || concepts[0].id);
                setLinkTo(concepts.find((c) => c.id !== (selectedNode?.id || concepts[0].id))?.id || '');
                setLinkModalOpen(true);
              }}
            >
              <IconLinkPlus size={15} />
              <span>{tr(lang, 'Связь')}</span>
            </PillButton>
          )}
          <PillButton variant="primary" disabled={generating} onClick={onGenerate}>
            <IconSparkles size={15} />
            <span>{generating ? tr(lang, 'Генерация…') : tr(lang, 'Построить с ИИ')}</span>
          </PillButton>
        </div>
      </div>

      {/* Mastery Filter Chips (Study mode) */}
      {isStudy && concepts.length > 0 && (
        <div className="devx-lib-chips">
          <button
            type="button"
            className={`devx-lib-chip ${masteryFilter === 'all' ? 'active' : ''}`}
            onClick={() => setMasteryFilter('all')}
          >
            {tr(lang, 'Все ({0})', concepts.length)}
          </button>
          {(['weak', 'learning', 'known', 'new'] as MasteryLevel[]).map((lvl) => {
            const count = concepts.filter((c) => masteryMap.get(c.id) === lvl).length;
            if (count === 0) return null;
            return (
              <button
                key={lvl}
                type="button"
                className={`devx-lib-chip ${masteryFilter === lvl ? 'active' : ''}`}
                onClick={() => setMasteryFilter((cur) => (cur === lvl ? 'all' : lvl))}
              >
                <span
                  className="devx-project-dot"
                  style={{ background: MASTERY_META[lvl].color, marginRight: 6 }}
                />
                {tr(lang, MASTERY_META[lvl].label)} ({count})
              </button>
            );
          })}
        </div>
      )}

      {concepts.length === 0 ? (
        <div className="devx-empty-note" style={{ padding: '40px 16px' }}>
          {tr(lang, 'Карта понятий пока пуста. Добавьте первое понятие или нажмите «Построить с ИИ».')} </div>
      ) : (
        <div className="devx-cmap-stage" style={{ position: 'relative' }}>
          {/* Floating canvas tools */}
          <div className="devx-cmap-float-tools">
            <button
              type="button"
              className="devx-icon-btn"
              title={tr(lang, 'Отдалить')}
              onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            >
              <IconMinus size={15} />
            </button>
            <button
              type="button"
              className="devx-icon-btn"
              title={tr(lang, 'Поместить всё')}
              onClick={() => {
                setPan({ x: 0, y: 0 });
                setZoom(1);
              }}
            >
              <IconFocusCentered size={15} />
            </button>
            <button
              type="button"
              className="devx-icon-btn"
              title={tr(lang, 'Приблизить')}
              onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
            >
              <IconPlus size={15} />
            </button>
            <button
              type="button"
              className="devx-icon-btn"
              title={tr(lang, 'Перемешать')}
              onClick={() => setSeedOffset((s) => s + 1)}
            >
              <IconSparkles size={15} />
            </button>
          </div>

          <svg
            ref={svgRef}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="devx-cmap-svg"
            style={{ cursor: 'grab', touchAction: 'none' }}
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.1 : -0.1;
              setZoom((z) => Math.max(0.6, Math.min(2.2, Number((z + delta).toFixed(2)))));
            }}
            onMouseDown={(e) => {
              if ((e.target as SVGElement).closest('.devx-cmap-node')) return;
              dragRef.current = {
                kind: 'pan',
                startX: e.clientX,
                startY: e.clientY,
                origX: pan.x,
                origY: pan.y,
                moved: false,
              };
            }}
            onMouseMove={(e) => {
              const d = dragRef.current;
              if (!d) return;
              const dx = e.clientX - d.startX;
              const dy = e.clientY - d.startY;
              if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;
              const scaled = screenDeltaToSvg(dx, dy);
              if (d.kind === 'pan') {
                setPan({ x: d.origX + scaled.x, y: d.origY + scaled.y });
              } else if (d.kind === 'node' && d.nodeId) {
                setCustomPos((prev) => ({
                  ...prev,
                  [d.nodeId!]: { x: d.origX + scaled.x, y: d.origY + scaled.y },
                }));
              }
            }}
            onMouseUp={(e) => {
              const d = dragRef.current;
              dragRef.current = null;
              if (!d) return;
              if (d.kind === 'pan' && !d.moved) {
                setSelectedId(null);
              } else if (d.kind === 'node' && d.nodeId && d.moved) {
                const draggedPos = computedPositions.get(d.nodeId);
                if (draggedPos) {
                  const target = concepts.find((c) => {
                    if (c.id === d.nodeId) return false;
                    const p = computedPositions.get(c.id);
                    if (!p) return false;
                    return Math.hypot(p.x - draggedPos.x, p.y - draggedPos.y) < 38;
                  });
                  if (target) {
                    setLinkFrom(d.nodeId);
                    setLinkTo(target.id);
                    setLinkLabel('');
                    setLinkModalOpen(true);
                  }
                }
              }
              void e;
            }}
          >
            <defs>
              <marker id="cmap-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,1 L7,4 L0,7 z" fill="var(--devx-text-disabled)" />
              </marker>
            </defs>

            <g
              transform={`translate(${WIDTH / 2 + pan.x}, ${HEIGHT / 2 + pan.y}) scale(${zoom}) translate(${-WIDTH / 2}, ${-HEIGHT / 2})`}
            >
              {links.map((link, idx) => {
                const from = computedPositions.get(link.fromId);
                const to = computedPositions.get(link.toId);
                if (!from || !to) return null;
                const dx = to.x - from.x;
                const dy = to.y - from.y;
                const dist = Math.hypot(dx, dy) || 1;
                const offset = 30;
                const x1 = from.x + (dx / dist) * offset;
                const y1 = from.y + (dy / dist) * offset;
                const x2 = to.x - (dx / dist) * offset;
                const y2 = to.y - (dy / dist) * offset;
                const mx = (x1 + x2) / 2;
                const my = (y1 + y2) / 2;
                const active = selectedId === link.fromId || selectedId === link.toId;
                const dimmed = Boolean(selectedId && !active);

                return (
                  <g key={`${link.fromId}-${link.toId}-${idx}`} opacity={dimmed ? 0.25 : 1}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={active ? 'var(--devx-accent)' : 'var(--devx-outline)'}
                      strokeWidth={active ? 2 : 1.3}
                      markerEnd="url(#cmap-arrow)"
                    />
                    {link.label && (
                      <text x={mx} y={my - 5} textAnchor="middle" className="devx-cmap-edge-label">
                        {link.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {concepts.map((node) => {
                const pos = computedPositions.get(node.id);
                if (!pos) return null;
                const selected = node.id === selectedId;
                const lvl = masteryMap.get(node.id) ?? 'new';
                const nodeColor = isStudy ? MASTERY_META[lvl].color : 'var(--devx-accent)';
                const matchFilter = masteryFilter === 'all' || lvl === masteryFilter;
                const matchSearch = !matchedIds || matchedIds.has(node.id);
                const matchSpotlight =
                  !selectedId || selected || neighborIds.has(node.id);
                const dimmed = !matchFilter || !matchSearch || !matchSpotlight;
                const pillW = Math.min(168, Math.max(78, node.name.length * 8.2 + 28));

                return (
                  <g
                    key={node.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    className={`devx-cmap-node ${selected ? 'selected' : ''}`}
                    opacity={dimmed ? 0.28 : 1}
                    style={{ cursor: 'pointer' }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      dragRef.current = {
                        kind: 'node',
                        nodeId: node.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: pos.x,
                        origY: pos.y,
                        moved: false,
                      };
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(node.id);
                    }}
                  >
                    <rect
                      x={-pillW / 2}
                      y={-21}
                      width={pillW}
                      height={42}
                      rx={21}
                      fill={selected ? 'var(--devx-accent)' : 'var(--devx-card)'}
                      stroke={selected ? 'var(--devx-accent)' : nodeColor}
                      strokeWidth={selected ? 2 : 1.4}
                    />
                    <circle
                      cx={-pillW / 2 + 14}
                      cy={0}
                      r={4}
                      fill={selected ? 'var(--devx-on-accent)' : nodeColor}
                    />
                    <text
                      x={4}
                      y={4}
                      textAnchor="middle"
                      fill={selected ? 'var(--devx-on-accent)' : 'var(--devx-text)'}
                      className="devx-cmap-node-text"
                    >
                      {node.name.length > 18 ? `${node.name.slice(0, 17)}…` : node.name}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      )}

      {/* Selected Concept Card (1:1 GraphScreen.kt bottom card) */}
      {selectedNode && (
        <div className="devx-android-group" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span
                className="devx-project-dot"
                style={{
                  background: isStudy
                    ? MASTERY_META[masteryMap.get(selectedNode.id) ?? 'new'].color
                    : 'var(--devx-accent)',
                }}
              />
              <strong style={{ fontSize: 16 }}>{selectedNode.name}</strong>
              {isStudy && (
                <span className="devx-badge">
                  {tr(lang, MASTERY_META[masteryMap.get(selectedNode.id) ?? 'new'].label)}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="devx-icon-btn"
                title={tr(lang, 'Редактировать')}
                onClick={() => {
                  setEditNameDraft(selectedNode.name);
                  setEditNoteDraft(selectedNode.note);
                  setEditModalOpen(true);
                }}
              >
                <IconPencil size={16} />
              </button>
              <button
                type="button"
                className="devx-icon-btn"
                title={tr(lang, 'Закрыть')}
                onClick={() => setSelectedId(null)}
              >
                <IconX size={16} />
              </button>
            </div>
          </div>

          {selectedNode.note && (
            <div style={{ fontSize: 14, lineHeight: '20px', color: 'var(--devx-text-secondary)' }}>
              {selectedNode.note}
            </div>
          )}

          {selectedLinks.length > 0 && (
            <div className="devx-lib-chips">
              {selectedLinks.map((l, idx) => {
                const otherId = l.fromId === selectedNode.id ? l.toId : l.fromId;
                const other = concepts.find((c) => c.id === otherId);
                if (!other) return null;
                return (
                  <button
                    key={`${other.id}-${idx}`}
                    type="button"
                    className="devx-tip-chip"
                    onClick={() => setSelectedId(other.id)}
                  >
                    <span>
                      {l.label ? `${l.label} → ` : ''}
                      {other.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {onAskAi && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
              <PillButton
                variant="outline"
                onClick={() => {
                  const neigh = Array.from(neighborIds)
                    .map((id) => concepts.find((c) => c.id === id)?.name)
                    .filter(Boolean)
                    .join(', ');
                  const notePart = selectedNode.note ? ` (${selectedNode.note})` : '';
                  const linksPart = neigh ? tr(lang, ' и его связи с: {0}', neigh) : '';
                  onAskAi(
                    tr(lang, 'Объясни понятие «{0}»{1}{2}.', selectedNode.name, notePart, linksPart),
                  );
                }}
              >
                {tr(lang, 'Объяснить')} </PillButton>
              {isStudy && (
                <PillButton
                  variant="primary"
                  onClick={() =>
                    onAskAi(
                      tr(lang, 'Проверь меня по теме «{0}»: задай 3–5 вопросов с разбором ответов.', selectedNode.name),
                    )
                  }
                >
                  {tr(lang, 'Проверить меня')} </PillButton>
              )}
            </div>
          )}
        </div>
      )}

      {/* Add Concept Modal */}
      <AndroidModal open={addModalOpen} title={tr(lang, 'Новое понятие')} onClose={() => setAddModalOpen(false)} width={400}>
        <DevxField
          label={tr(lang, 'Название')}
          placeholder={tr(lang, 'Например: TypeScript')}
          maxChars={50}
          autoFocus
          value={newName}
          onChange={setNewName}
        />
        <DevxField
          label={tr(lang, 'Пояснение')}
          placeholder={tr(lang, 'Краткое описание или роль')}
          multiline
          rows={3}
          maxChars={300}
          value={newNote}
          onChange={setNewNote}
        />
        <PillButton variant="primary" fullWidth disabled={!newName.trim()} onClick={() => void addNode()}>
          {tr(lang, 'Добавить')} </PillButton>
      </AndroidModal>

      {/* Edit Concept Modal */}
      <AndroidModal open={editModalOpen} title={tr(lang, 'Понятие')} onClose={() => setEditModalOpen(false)} width={420}>
        <DevxField
          label={tr(lang, 'Название')}
          maxChars={50}
          value={editNameDraft}
          onChange={setEditNameDraft}
        />
        <DevxField
          label={tr(lang, 'Пояснение')}
          multiline
          rows={3}
          maxChars={300}
          value={editNoteDraft}
          onChange={setEditNoteDraft}
        />
        {selectedLinks.length > 0 && (
          <div className="devx-android-group">
            {selectedLinks.map((l, idx) => {
              const otherId = l.fromId === selectedNode?.id ? l.toId : l.fromId;
              const other = concepts.find((c) => c.id === otherId);
              if (!other) return null;
              return (
                <div key={`${l.fromId}-${l.toId}-${idx}`}>
                  {idx > 0 && <div className="devx-android-divider" />}
                  <div className="devx-android-static-row">
                    <span className="devx-session-meta">
                      {l.label || tr(lang, 'связь')} · {other.name}
                    </span>
                    <button
                      type="button"
                      className="devx-icon-btn danger"
                      onClick={() => void removeSingleLink(l)}
                    >
                      <IconTrash size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <PillButton variant="primary" fullWidth disabled={!editNameDraft.trim()} onClick={() => void saveEditNode()}>
            {tr(lang, 'Сохранить')} </PillButton>
          <PillButton variant="danger" fullWidth onClick={() => void deleteSelectedNode()}>
            {tr(lang, 'Удалить понятие')} </PillButton>
        </div>
      </AndroidModal>

      {/* Link Nodes Modal */}
      <AndroidModal open={linkModalOpen} title={tr(lang, 'Связать понятия')} onClose={() => setLinkModalOpen(false)} width={400}>
        <div className="devx-field">
          <div className="devx-field-label">{tr(lang, 'От понятия')}</div>
          <select className="devx-field-input" value={linkFrom} onChange={(e) => setLinkFrom(e.target.value)}>
            {concepts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="devx-field">
          <div className="devx-field-label">{tr(lang, 'К понятию')}</div>
          <select className="devx-field-input" value={linkTo} onChange={(e) => setLinkTo(e.target.value)}>
            {concepts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <DevxField
          label={tr(lang, 'Подпись связи')}
          placeholder={tr(lang, 'Например: запускается через')}
          maxChars={30}
          autoFocus
          value={linkLabel}
          onChange={setLinkLabel}
        />
        <PillButton
          variant="primary"
          fullWidth
          disabled={!linkFrom || !linkTo || linkFrom === linkTo}
          onClick={() => void addLink()}
        >
          {tr(lang, 'Создать связь')} </PillButton>
      </AndroidModal>
    </div>
  );
}
