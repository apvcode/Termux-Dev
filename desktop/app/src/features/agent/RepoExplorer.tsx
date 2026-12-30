import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import hljs from 'highlight.js';
import {
  IconArrowDown,
  IconArrowUp,
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCode,
  IconCopy,
  IconEye,
  IconFolder,
  IconFolderOpen,
  IconGitBranch,
  IconGitCommit,
  IconHistory,
  IconLayoutSidebarRightCollapse,
  IconLayoutSidebarRightExpand,
  IconLoader2,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import { invoke } from '@tauri-apps/api/core';
import type { DesktopCoreClient } from '../../api/coreClient';
import { isTauriRuntime } from '../../api/coreClient';
import { DiffBlock } from '../../components/DiffBlock';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { MarkdownView } from '../../components/MarkdownView';
import { parentDirOf } from '../../utils/fileLinks';
import { tr, useAppLang } from '../../i18n';
import {
  buildStatusMap,
  commitStatusTone,
  formatAbsoluteTime,
  formatBytes,
  formatRelativeTime,
  languageForFilename,
  splitFilePath,
  statusBadgeInfo,
  type CommitShowResult,
  type DirEntry,
  type ListDirResult,
  type ReadFileResult,
  type RepoCommitSummary,
  type RepoExplorerTab,
  type RepoLogResult,
  type RepoStatusFile,
  type RepoStatusResult,
  type RepoSummary,
} from './repoExplorerUtils';

export interface RepoTargetFile {
  root?: string;
  rel: string;
  line?: number;
  endLine?: number;
  nonce: number;
}

interface RepoExplorerProps {
  open: boolean;
  initialTab: RepoExplorerTab;
  client: DesktopCoreClient;
  cwd: string;
  repos: RepoSummary[];
  selectedRepoPath: string | null;
  onSelectRepo: (repoPath: string | null) => void;
  onReposChanged: (repos: RepoSummary[]) => void;
  targetFile?: RepoTargetFile | null;
  onClose: () => void;
}

const LOG_PAGE_SIZE = 60;
const HLJS_MAX_BYTES = 300 * 1024;
const HLJS_AUTO_MAX_BYTES = 50 * 1024;

interface SelectedChangeRef {
  path: string;
  staged: boolean;
}

const StatusRow = memo(function StatusRow({
  file,
  section,
  active,
  disabled,
  onSelect,
  onToggleStage,
  stageTitle,
}: {
  file: RepoStatusFile;
  section: 'staged' | 'unstaged';
  active: boolean;
  disabled: boolean;
  onSelect: (path: string, staged: boolean) => void;
  onToggleStage: (path: string, staged: boolean) => void;
  stageTitle: string;
}) {
  const { name, dir } = splitFilePath(file.path);
  const badge = statusBadgeInfo(file, section);
  const isStaged = section === 'staged';

  return (
    <div
      className={`devx-rx-file-row${active ? ' active' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => onSelect(file.path, isStaged)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(file.path, isStaged);
        }
      }}
      title={file.origPath ? `${file.origPath} -> ${file.path}` : file.path}
    >
      <FileTypeIcon name={name} size={15} strokeWidth={1.85} />
      <div className="devx-rx-file-meta">
        <span className="devx-rx-file-name">{name}</span>
        {dir && <span className="devx-rx-file-dir">{dir}</span>}
      </div>
      <span className={`devx-rx-badge tone-${badge.tone}`}>{badge.letter}</span>
      <button
        type="button"
        className="devx-rx-row-action"
        disabled={disabled}
        title={stageTitle}
        aria-label={stageTitle}
        onClick={(e) => {
          e.stopPropagation();
          onToggleStage(file.path, isStaged);
        }}
      >
        {isStaged ? <IconMinus size={13} stroke={2.2} /> : <IconPlus size={13} stroke={2.2} />}
      </button>
    </div>
  );
});

const CommitRow = memo(function CommitRow({
  commit,
  active,
  lang,
  onSelect,
}: {
  commit: RepoCommitSummary;
  active: boolean;
  lang: string;
  onSelect: (hash: string) => void;
}) {
  const relTime = formatRelativeTime(commit.time, lang);
  const absTime = formatAbsoluteTime(commit.time, lang);

  return (
    <button
      type="button"
      className={`devx-rx-commit-row${active ? ' active' : ''}`}
      onClick={() => onSelect(commit.hash)}
    >
      <div className="devx-rx-commit-subj">{commit.subject || '(no message)'}</div>
      <div className="devx-rx-commit-meta">
        <span className="devx-rx-hash">{commit.short}</span>
        <span className="devx-rx-commit-author">{commit.author}</span>
        <span className="devx-rx-commit-time" title={absTime}>
          {relTime}
        </span>
      </div>
      {(commit.added > 0 || commit.removed > 0) && (
        <div className="devx-rx-commit-stat">
          {commit.added > 0 && <span className="devx-rx-add">+{commit.added}</span>}
          {commit.removed > 0 && <span className="devx-rx-del">-{commit.removed}</span>}
        </div>
      )}
    </button>
  );
});

const ReadOnlyCodeView = memo(function ReadOnlyCodeView({
  filename,
  text,
  truncatedSize,
  highlightLine,
  highlightEndLine,
}: {
  filename: string;
  text: string;
  truncatedSize?: number;
  highlightLine?: number;
  highlightEndLine?: number;
}) {
  const lang = useAppLang();
  const hlRef = useRef<HTMLDivElement | null>(null);
  const { lines, highlightedLines } = useMemo(() => {
    const normText = text.replace(/\r\n?/g, '\n');
    const rawLines = normText.split('\n');
    const byteLen = normText.length;
    if (byteLen > HLJS_MAX_BYTES) {
      return { lines: rawLines, highlightedLines: null as string[] | null };
    }
    try {
      const detected = languageForFilename(filename);
      let html = '';
      if (detected && hljs.getLanguage(detected)) {
        html = hljs.highlight(normText, { language: detected, ignoreIllegals: true }).value;
      } else if (byteLen <= HLJS_AUTO_MAX_BYTES) {
        html = hljs.highlightAuto(normText).value;
      } else {
        return { lines: rawLines, highlightedLines: null as string[] | null };
      }
      // Balance open <span> tags across per-line splits so multi-line comments/strings highlight properly.
      const balanced: string[] = [];
      const openTags: string[] = [];
      for (const raw of html.split('\n')) {
        const prefix = openTags.join('');
        const tagRe = /<span\b[^>]*>|<\/span>/g;
        let m: RegExpExecArray | null;
        while ((m = tagRe.exec(raw)) !== null) {
          if (m[0] === '</span>') openTags.pop();
          else openTags.push(m[0]);
        }
        const suffix = '</span>'.repeat(openTags.length);
        balanced.push(prefix + raw + suffix);
      }
      return { lines: rawLines, highlightedLines: balanced };
    } catch {
      return { lines: rawLines, highlightedLines: null as string[] | null };
    }
  }, [filename, text]);

  const hlStart = highlightLine && highlightLine > 0 ? highlightLine : 0;
  const hlEnd = highlightEndLine && highlightEndLine >= hlStart ? highlightEndLine : hlStart;

  useEffect(() => {
    if (hlStart > 0 && hlRef.current) {
      const el = hlRef.current;
      const raf = window.requestAnimationFrame(() => {
        el.scrollIntoView({ block: 'center', behavior: 'auto' });
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [filename, hlStart, hlEnd]);

  return (
    <div className="devx-rx-code-wrap">
      {typeof truncatedSize === 'number' && (
        <div className="devx-rx-code-notice">
          {tr(
            lang,
            'Файл большой ({0}). Показаны первые {1}.',
            formatBytes(truncatedSize),
            formatBytes(text.length),
          )}
        </div>
      )}
      <div className="devx-rx-code-scroll">
        <div className="devx-rx-code-grid">
          <div className="devx-rx-code-gutter" aria-hidden="true">
            {lines.map((_, i) => {
              const ln = i + 1;
              const isHl = hlStart > 0 && ln >= hlStart && ln <= hlEnd;
              return (
                <div key={i} className={`devx-rx-code-ln${isHl ? ' highlighted' : ''}`}>
                  {ln}
                </div>
              );
            })}
          </div>
          <pre className="devx-rx-code-body">
            <code>
              {highlightedLines
                ? highlightedLines.map((html, i) => {
                    const ln = i + 1;
                    const isHl = hlStart > 0 && ln >= hlStart && ln <= hlEnd;
                    return (
                      <div
                        key={i}
                        ref={ln === hlStart ? hlRef : undefined}
                        className={`devx-rx-code-line${isHl ? ' highlighted' : ''}`}
                        dangerouslySetInnerHTML={{ __html: html || ' ' }}
                      />
                    );
                  })
                : lines.map((line, i) => {
                    const ln = i + 1;
                    const isHl = hlStart > 0 && ln >= hlStart && ln <= hlEnd;
                    return (
                      <div
                        key={i}
                        ref={ln === hlStart ? hlRef : undefined}
                        className={`devx-rx-code-line${isHl ? ' highlighted' : ''}`}
                      >
                        {line || ' '}
                      </div>
                    );
                  })}
            </code>
          </pre>
        </div>
      </div>
    </div>
  );
});

export function RepoExplorer({
  open,
  initialTab,
  client,
  cwd,
  repos,
  selectedRepoPath,
  onSelectRepo,
  onReposChanged,
  targetFile,
  onClose,
}: RepoExplorerProps) {
  const lang = useAppLang();
  const [tab, setTab] = useState<RepoExplorerTab>(initialTab);
  const [busyCount, setBusyCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [treeOpen, setTreeOpen] = useState(true);
  const [fileFilter, setFileFilter] = useState('');
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('devx.rxWidth'));
      if (Number.isFinite(saved) && saved >= 380 && saved <= 1200) return saved;
    } catch {}
    return 560;
  });
  const [dragging, setDragging] = useState(false);
  const [overrideRoot, setOverrideRoot] = useState<string | null>(null);
  const [highlightRange, setHighlightRange] = useState<{ start?: number; end?: number } | null>(null);
  const [mdPreview, setMdPreview] = useState(false);
  const [openCrumbDir, setOpenCrumbDir] = useState<string | null>(null);
  const [crumbMenuPos, setCrumbMenuPos] = useState<{ left: number; top: number } | null>(null);
  const lastTargetNonceRef = useRef<number | null>(null);

  // Changes state
  const [status, setStatus] = useState<RepoStatusResult | null>(null);
  const [selectedChange, setSelectedChange] = useState<SelectedChangeRef | null>(null);
  const [workingPatch, setWorkingPatch] = useState<string>('');
  const [diffLoading, setDiffLoading] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');

  // History state
  const [commits, setCommits] = useState<RepoCommitSummary[]>([]);
  const [hasMoreCommits, setHasMoreCommits] = useState(false);
  const [loadingCommits, setLoadingCommits] = useState(false);
  const [historyFileFilter, setHistoryFileFilter] = useState<string | null>(null);
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(null);
  const [commitDetail, setCommitDetail] = useState<CommitShowResult | null>(null);
  const [expandedPatchPaths, setExpandedPatchPaths] = useState<Record<string, boolean>>({});
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const commitDetailScrollRef = useRef<HTMLDivElement | null>(null);
  const filePatchRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Files state
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({ '': true });
  const [dirCache, setDirCache] = useState<Record<string, DirEntry[]>>({});
  const [dirTruncated, setDirTruncated] = useState<Record<string, boolean>>({});
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<ReadFileResult | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);

  const activeRepo = useMemo(() => {
    if (!repos.length) return null;
    if (selectedRepoPath) {
      const found = repos.find((r) => r.path === selectedRepoPath);
      if (found) return found;
    }
    return repos[0];
  }, [repos, selectedRepoPath]);

  const treeRoot = (tab === 'files' && overrideRoot) ? overrideRoot : (activeRepo?.path || cwd);

  const withBusy = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusyCount((c) => c + 1);
    setError(null);
    try {
      return await fn();
    } catch (err: any) {
      setError(err?.message || String(err));
      return null;
    } finally {
      setBusyCount((c) => Math.max(0, c - 1));
    }
  }, []);

  const commitsReqRef = useRef(0);
  const statusReqRef = useRef(0);
  const lastRepoPathRef = useRef<string | null>(activeRepo?.path ?? null);

  const resetRepoScopedState = useCallback(() => {
    commitsReqRef.current += 1;
    statusReqRef.current += 1;
    setError(null);
    setNotice(null);
    setStatus(null);
    setSelectedChange(null);
    setWorkingPatch('');
    setCommits([]);
    setHasMoreCommits(false);
    setSelectedCommitHash(null);
    setCommitDetail(null);
    setExpandedPatchPaths({});
    setLoadingCommits(false);
    setDiffLoading(false);
  }, []);

  const handleSelectRepo = useCallback(
    (nextRepoPath: string) => {
      if (nextRepoPath !== (activeRepo?.path ?? '')) {
        lastRepoPathRef.current = nextRepoPath || null;
        resetRepoScopedState();
      }
      onSelectRepo(nextRepoPath);
    },
    [activeRepo?.path, onSelectRepo, resetRepoScopedState],
  );

  // Reset repo-scoped state if activeRepo changes externally (e.g. session switch)
  useEffect(() => {
    const nextPath = activeRepo?.path ?? null;
    if (lastRepoPathRef.current !== nextPath) {
      lastRepoPathRef.current = nextPath;
      resetRepoScopedState();
    }
  }, [activeRepo?.path, resetRepoScopedState]);

  // Sync tab & transient notices when opening/closing (panel stays mounted for smooth width animation)
  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setError(null);
      setNotice(null);
      setOpenCrumbDir(null);
    } else {
      setOpenCrumbDir(null);
      setExpanded(false);
    }
  }, [open, initialTab]);

  // Escape exits fullscreen first, then closes the panel
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (openCrumbDir !== null) {
        setOpenCrumbDir(null);
        return;
      }
      if (expanded) {
        setExpanded(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, expanded, openCrumbDir, onClose]);

  // Open a specific file when clicked from an inline file mention
  useEffect(() => {
    if (!open || !targetFile || !targetFile.rel) return;
    if (lastTargetNonceRef.current === targetFile.nonce) return;
    lastTargetNonceRef.current = targetFile.nonce;
    const baseRoot = activeRepo?.path || cwd;
    const nextRoot = targetFile.root && targetFile.root !== baseRoot ? targetFile.root : null;
    setTab('files');
    setOverrideRoot(nextRoot);
    setSelectedFilePath(targetFile.rel);
    setHighlightRange(targetFile.line ? { start: targetFile.line, end: targetFile.endLine } : null);
    setMdPreview(false);
    setOpenCrumbDir(null);
    // Keep split view clean when jumping from chat; Workspace tree toggles with 1 click
    if (!expanded && panelWidth < 700) {
      setTreeOpen(false);
    }
    const parts = targetFile.rel.split('/').filter(Boolean);
    if (parts.length > 1) {
      const parents: Record<string, boolean> = { '': true };
      let acc = '';
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i];
        parents[acc] = true;
      }
      setExpandedDirs((prev) => ({ ...prev, ...parents }));
    }
  }, [open, targetFile, activeRepo?.path, cwd]);

  // Close breadcrumb dropdown on outside click
  useEffect(() => {
    if (openCrumbDir === null) return;
    const onDocClick = () => setOpenCrumbDir(null);
    window.addEventListener('click', onDocClick);
    return () => window.removeEventListener('click', onDocClick);
  }, [openCrumbDir]);

  // Reset per-repo state when switching repos or roots
  const prevTreeRootRef = useRef<string>(treeRoot);
  useEffect(() => {
    const rootChanged = prevTreeRootRef.current !== treeRoot;
    prevTreeRootRef.current = treeRoot;
    if (!rootChanged) return;
    setStatus(null);
    setSelectedChange(null);
    setWorkingPatch('');
    setCommits([]);
    setHasMoreCommits(false);
    setSelectedCommitHash(null);
    setCommitDetail(null);
    setHistoryFileFilter(null);
    setDirCache({});
    setDirTruncated({});
    setExpandedDirs({ '': true });
    if (!targetFile || lastTargetNonceRef.current !== targetFile.nonce) {
      setSelectedFilePath(null);
      setFileContent(null);
    }
  }, [treeRoot, activeRepo?.path, targetFile]);

  // Esc key to close
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const refreshRepos = useCallback(async () => {
    if (!cwd) return;
    try {
      const res = await client.call<{ repos: RepoSummary[] }>('git.repos', { root: cwd });
      if (Array.isArray(res?.repos)) {
        onReposChanged(res.repos);
      }
    } catch {
      // keep existing list
    }
  }, [client, cwd, onReposChanged]);

  const refreshStatus = useCallback(async () => {
    const reqId = ++statusReqRef.current;
    if (!activeRepo) {
      setStatus(null);
      return;
    }
    setBusyCount((c) => c + 1);
    setError(null);
    try {
      const res = await client.call<RepoStatusResult>('git.status', { repo: activeRepo.path });
      if (reqId !== statusReqRef.current) return;
      if (res) {
        setStatus(res);
      }
    } catch (err: any) {
      if (reqId !== statusReqRef.current) return;
      setError(err?.message || String(err));
    } finally {
      setBusyCount((c) => Math.max(0, c - 1));
    }
  }, [activeRepo, client]);

  const loadCommits = useCallback(
    async (reset: boolean) => {
      const reqId = ++commitsReqRef.current;
      if (!activeRepo) {
        setCommits([]);
        setHasMoreCommits(false);
        return;
      }
      setLoadingCommits(true);
      try {
        const skip = reset ? 0 : commits.length;
        const res = await client.call<RepoLogResult>('git.log', {
          repo: activeRepo.path,
          skip,
          limit: LOG_PAGE_SIZE,
          file: historyFileFilter || undefined,
        });
        if (reqId !== commitsReqRef.current) return;
        const list = Array.isArray(res?.commits) ? res.commits : [];
        setCommits((prev) => (reset ? list : [...prev, ...list]));
        setHasMoreCommits(Boolean(res?.hasMore));
        if (reset && list.length > 0) {
          setSelectedCommitHash((prev) =>
            prev && list.some((c) => c.hash === prev) ? prev : list[0].hash,
          );
        } else if (reset) {
          setSelectedCommitHash(null);
          setCommitDetail(null);
        }
      } catch (err: any) {
        if (reqId !== commitsReqRef.current) return;
        setError(err?.message || String(err));
      } finally {
        if (reqId === commitsReqRef.current) setLoadingCommits(false);
      }
    },
    [activeRepo, client, commits.length, historyFileFilter],
  );

  const loadDir = useCallback(
    async (rel: string) => {
      if (!treeRoot) return;
      try {
        const res = await client.call<ListDirResult>('fs.list', { root: treeRoot, rel });
        setDirCache((prev) => ({ ...prev, [rel]: res?.entries ?? [] }));
        setDirTruncated((prev) => ({ ...prev, [rel]: Boolean(res?.truncated) }));
      } catch (err: any) {
        setError(err?.message || String(err));
      }
    },
    [client, treeRoot],
  );

  // Keep loadDir reset separated — handled above with targetFile awareness

  // Initial load on open / tab switch
  useEffect(() => {
    if (!open) return;
    if (activeRepo && (tab === 'changes' || tab === 'files')) {
      void refreshStatus();
    }
    if (activeRepo && tab === 'history') {
      void loadCommits(true);
    }
    if (tab === 'files' && !dirCache['']) {
      void loadDir('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, activeRepo?.path, treeRoot, historyFileFilter]);

  // Load diff for selected working change
  useEffect(() => {
    if (!open || !activeRepo || !selectedChange) {
      setWorkingPatch('');
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
    void client
      .call<{ diff: string }>('git.diff', {
        repo: activeRepo.path,
        file: selectedChange.path,
        staged: selectedChange.staged,
      })
      .then((res) => {
        if (!cancelled) setWorkingPatch(res?.diff ?? '');
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || String(err));
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeRepo, selectedChange, client]);

  // Auto-select first changed file when status updates
  useEffect(() => {
    if (!status) return;
    const stagedList = status.files.filter((f) => f.staged);
    const unstagedList = status.files.filter((f) => f.unstaged || f.untracked);
    if (selectedChange) {
      const stillExists = selectedChange.staged
        ? stagedList.some((f) => f.path === selectedChange.path)
        : unstagedList.some((f) => f.path === selectedChange.path);
      if (stillExists) return;
    }
    if (stagedList.length > 0) {
      setSelectedChange({ path: stagedList[0].path, staged: true });
    } else if (unstagedList.length > 0) {
      setSelectedChange({ path: unstagedList[0].path, staged: false });
    } else {
      setSelectedChange(null);
    }
  }, [status, selectedChange]);

  // Load commit details (only when selectedCommitHash belongs to the loaded commits list)
  useEffect(() => {
    if (!open || tab !== 'history' || !activeRepo || !selectedCommitHash) {
      return;
    }
    if (!commits.some((c) => c.hash === selectedCommitHash)) {
      return;
    }
    let cancelled = false;
    setBusyCount((c) => c + 1);
    void client
      .call<CommitShowResult>('git.show', {
        repo: activeRepo.path,
        hash: selectedCommitHash,
      })
      .then((res) => {
        if (cancelled || !res) return;
        setCommitDetail(res);
        const nextExpanded: Record<string, boolean> = {};
        res.files.forEach((f, idx) => {
          nextExpanded[f.path] = idx < 10;
        });
        setExpandedPatchPaths(nextExpanded);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setError(err?.message || String(err));
      })
      .finally(() => {
        setBusyCount((c) => Math.max(0, c - 1));
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, activeRepo, selectedCommitHash, commits, client]);

  // Infinite scroll sentinel for history
  useEffect(() => {
    if (!open || tab !== 'history' || !hasMoreCommits || loadingCommits) return;
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadCommits(false);
        }
      },
      { rootMargin: '160px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, tab, hasMoreCommits, loadingCommits, loadCommits]);

  // Load selected file content
  useEffect(() => {
    if (!open || tab !== 'files' || !treeRoot || !selectedFilePath) {
      setFileContent(null);
      return;
    }
    let cancelled = false;
    setFileLoading(true);
    void client
      .call<ReadFileResult>('fs.read', { root: treeRoot, rel: selectedFilePath })
      .then((res) => {
        if (!cancelled) setFileContent(res);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || String(err));
      })
      .finally(() => {
        if (!cancelled) setFileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, treeRoot, selectedFilePath, client]);

  const stagedFiles = useMemo(() => (status?.files ?? []).filter((f) => f.staged), [status]);
  const unstagedFiles = useMemo(
    () => (status?.files ?? []).filter((f) => f.unstaged || f.untracked),
    [status],
  );
  const statusMap = useMemo(() => buildStatusMap(status?.files ?? []), [status]);

  const handleToggleStage = useCallback(
    async (filePath: string, isStaged: boolean) => {
      if (!activeRepo) return;
      const res = await withBusy(() =>
        client.call(isStaged ? 'git.unstage' : 'git.stage', {
          repo: activeRepo.path,
          paths: [filePath],
        }),
      );
      if (res) {
        await Promise.all([refreshStatus(), refreshRepos()]);
      }
    },
    [activeRepo, client, withBusy, refreshStatus, refreshRepos],
  );

  const handleStageAll = useCallback(
    async (stageIt: boolean) => {
      if (!activeRepo) return;
      const res = await withBusy(() =>
        client.call(stageIt ? 'git.stageAll' : 'git.unstageAll', { repo: activeRepo.path }),
      );
      if (res) {
        await Promise.all([refreshStatus(), refreshRepos()]);
      }
    },
    [activeRepo, client, withBusy, refreshStatus, refreshRepos],
  );

  const handleCommit = useCallback(
    async (andPush: boolean) => {
      if (!activeRepo) return;
      const msg = commitMsg.trim();
      if (!msg || stagedFiles.length === 0) return;
      const committed = await withBusy(() =>
        client.call<{ hash: string }>('git.commit', { repo: activeRepo.path, message: msg }),
      );
      if (!committed) return;
      setCommitMsg('');
      setNotice(tr(lang, 'Закоммичено: {0}', committed.hash));
      if (andPush) {
        const pushed = await withBusy(() =>
          client.call<{ output: string }>('git.push', { repo: activeRepo.path }, 90_000),
        );
        if (pushed) {
          setNotice(tr(lang, 'Закоммичено ({0}) и отправлено', committed.hash));
        }
      }
      await Promise.all([refreshStatus(), refreshRepos()]);
      if (tab === 'history') {
        await loadCommits(true);
      }
    },
    [activeRepo, commitMsg, stagedFiles.length, withBusy, client, lang, refreshStatus, refreshRepos, tab, loadCommits],
  );

  const handleRemoteOp = useCallback(
    async (op: 'fetch' | 'pull' | 'push') => {
      if (!activeRepo) return;
      const res = await withBusy(() =>
        client.call<{ output: string }>(`git.${op}`, { repo: activeRepo.path }, 90_000),
      );
      if (res) {
        setNotice(
          op === 'fetch'
            ? tr(lang, 'Fetch выполнен')
            : op === 'pull'
              ? tr(lang, 'Pull выполнен')
              : tr(lang, 'Push выполнен'),
        );
        await Promise.all([refreshStatus(), refreshRepos()]);
        if (tab === 'history') await loadCommits(true);
      }
    },
    [activeRepo, withBusy, client, lang, refreshStatus, refreshRepos, tab, loadCommits],
  );

  const handleInitRepo = useCallback(async () => {
    if (!cwd) return;
    const res = await withBusy(() => client.call<{ path: string }>('git.init', { dir: cwd }));
    if (res) {
      await refreshRepos();
      onSelectRepo(res.path);
      setNotice(tr(lang, 'Git-репозиторий инициализирован'));
    }
  }, [cwd, withBusy, client, refreshRepos, onSelectRepo, lang]);

  const handleToggleDir = useCallback(
    (rel: string) => {
      setExpandedDirs((prev) => {
        const nextOpen = !prev[rel];
        if (nextOpen && !dirCache[rel]) {
          void loadDir(rel);
        }
        return { ...prev, [rel]: nextOpen };
      });
    },
    [dirCache, loadDir],
  );

  const handleSelectChange = useCallback((filePath: string, isStaged: boolean) => {
    setSelectedChange({ path: filePath, staged: isStaged });
  }, []);

  const handleSelectCommit = useCallback((hash: string) => {
    setSelectedCommitHash(hash);
  }, []);

  const handleCopyPath = useCallback(async () => {
    if (!selectedFilePath) return;
    const isWinRoot = treeRoot.includes('\\') || /^[A-Za-z]:/.test(treeRoot);
    const sep = isWinRoot ? '\\' : '/';
    const normalizedRel = isWinRoot ? selectedFilePath.replace(/\//g, '\\') : selectedFilePath;
    const fullPath = `${treeRoot.replace(/[\\/]+$/, '')}${sep}${normalizedRel.replace(/^[\\/]+/, '')}`;
    try {
      await navigator.clipboard.writeText(fullPath);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1400);
    } catch {
      // ignore clipboard errors
    }
  }, [selectedFilePath, treeRoot]);

  const renderTree = (parentRel: string, depth: number): React.ReactNode => {
    const entries = dirCache[parentRel];
    if (!entries) return null;
    const needle = fileFilter.trim().toLowerCase();
    const filtered = needle
      ? entries.filter((entry) => entry.dir || entry.name.toLowerCase().includes(needle) || entry.rel.toLowerCase().includes(needle))
      : entries;
    return (
      <>
        {filtered.map((entry) => {
          const isOpen = Boolean(expandedDirs[entry.rel]);
          const st = !entry.dir ? statusMap.get(entry.rel.replace(/\\/g, '/')) : undefined;
          const badge = st
            ? statusBadgeInfo(st, st.staged && !st.unstaged ? 'staged' : 'unstaged')
            : null;
          return (
            <div key={entry.rel}>
              <button
                type="button"
                className={`devx-rx-tree-row${selectedFilePath === entry.rel ? ' active' : ''}`}
                style={{ paddingLeft: 10 + depth * 14 }}
                onClick={() => {
                  if (entry.dir) handleToggleDir(entry.rel);
                  else setSelectedFilePath(entry.rel);
                }}
                title={entry.rel}
              >
                <span className="devx-rx-tree-chevron">
                  {entry.dir ? (
                    isOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />
                  ) : null}
                </span>
                {entry.dir ? (
                  isOpen ? (
                    <IconFolderOpen size={15} stroke={1.8} className="devx-rx-folder-ico" />
                  ) : (
                    <IconFolder size={15} stroke={1.8} className="devx-rx-folder-ico" />
                  )
                ) : (
                  <FileTypeIcon name={entry.name} size={14} strokeWidth={1.85} />
                )}
                <span className="devx-rx-tree-name">{entry.name}</span>
                {badge && (
                  <span className={`devx-rx-badge tiny tone-${badge.tone}`}>{badge.letter}</span>
                )}
              </button>
              {entry.dir && isOpen && renderTree(entry.rel, depth + 1)}
            </div>
          );
        })}
        {dirTruncated[parentRel] && (
          <div className="devx-rx-tree-note" style={{ paddingLeft: 26 + depth * 14 }}>
            {tr(lang, 'Показаны не все файлы…')}
          </div>
        )}
      </>
    );
  };

  const isBusy = busyCount > 0;
  const ahead = status?.ahead ?? activeRepo?.ahead ?? 0;
  const behind = status?.behind ?? activeRepo?.behind ?? 0;
  const isMarkdownFile = Boolean(selectedFilePath && /\.(md|markdown|mdx)$/i.test(selectedFilePath));
  const rootLabel = treeRoot.split(/[\\/]/).filter(Boolean).pop() || treeRoot;
  const fileParts = selectedFilePath ? selectedFilePath.split('/').filter(Boolean) : [];
  const activeBasename = fileParts[fileParts.length - 1] || '';
  const fullSelectedPath = selectedFilePath
    ? `${treeRoot.replace(/[\\/]+$/, '')}/${selectedFilePath.replace(/^\/+/, '')}`
    : '';
  const panelStyle: React.CSSProperties = {
    width: !open ? '0px' : expanded ? '100%' : `${panelWidth}px`,
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = panelWidth;
    setDragging(true);
    const onMove = (ev: PointerEvent) => {
      const next = Math.min(Math.max(380, startW + (startX - ev.clientX)), Math.round(window.innerWidth * 0.78));
      setPanelWidth(next);
    };
    const onUp = (ev: PointerEvent) => {
      setDragging(false);
      const finalW = Math.min(Math.max(380, startW + (startX - ev.clientX)), Math.round(window.innerWidth * 0.78));
      try {
        localStorage.setItem('devx.rxWidth', String(finalW));
      } catch {}
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const revealInFileManager = () => {
    if (!fullSelectedPath || !isTauriRuntime()) return;
    void invoke('open_folder_path', { path: parentDirOf(fullSelectedPath) }).catch(() => {});
  };

  const toggleCrumbDir = (relDir: string, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (openCrumbDir === relDir) {
      setOpenCrumbDir(null);
      setCrumbMenuPos(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - 260);
    setCrumbMenuPos({
      left: Math.min(Math.max(8, rect.left), maxLeft),
      top: rect.bottom + 4,
    });
    setOpenCrumbDir(relDir);
    if (!dirCache[relDir]) {
      void loadDir(relDir);
    }
  };

  return (
    <aside
      className={`devx-rx-panel${open ? ' open' : ''}${expanded ? ' expanded' : ''}${dragging ? ' dragging' : ''}`}
      style={panelStyle}
      aria-hidden={!open}
      role="complementary"
      aria-label={tr(lang, 'Обозреватель репозитория')}
    >
      <div className="devx-rx-resizer" onPointerDown={startResize} aria-hidden="true" />
      <div className="devx-rx-inner">
        <header className="devx-rx-header">
          <div className="devx-rx-header-left">
            <nav className="devx-rx-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'files'}
                className={`devx-rx-tab${tab === 'files' ? ' active' : ''}`}
                onClick={() => setTab('files')}
              >
                {tr(lang, 'Файлы')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'changes'}
                className={`devx-rx-tab${tab === 'changes' ? ' active' : ''}`}
                disabled={!activeRepo}
                onClick={() => setTab('changes')}
              >
                {tr(lang, 'Изменения')}
                {activeRepo && activeRepo.changed > 0 && (
                  <span className="devx-rx-tab-count">{activeRepo.changed}</span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'history'}
                className={`devx-rx-tab${tab === 'history' ? ' active' : ''}`}
                disabled={!activeRepo}
                onClick={() => setTab('history')}
              >
                {tr(lang, 'История')}
              </button>
            </nav>

            {tab === 'files' && selectedFilePath && activeBasename && (
              <div className="devx-rx-file-tab" title={fullSelectedPath}>
                <FileTypeIcon name={activeBasename} size={13.5} strokeWidth={1.8} />
                <span className="devx-rx-file-tab-name">{activeBasename}</span>
                <button
                  type="button"
                  className="devx-rx-file-tab-close"
                  aria-label={tr(lang, 'Закрыть')}
                  onClick={() => {
                    setSelectedFilePath(null);
                    setHighlightRange(null);
                  }}
                >
                  <IconX size={11} />
                </button>
              </div>
            )}

            {tab !== 'files' && repos.length > 0 && (
              <div className="devx-rx-repo-select-wrap">
                <IconGitBranch size={13} stroke={1.85} />
                <select
                  className="devx-rx-repo-select"
                  value={activeRepo?.path ?? ''}
                  onChange={(e) => handleSelectRepo(e.target.value)}
                  aria-label={tr(lang, 'Выбор репозитория')}
                >
                  {repos.map((r) => (
                    <option key={r.path} value={r.path}>
                      {r.rel === '.' ? r.name : r.rel} ({r.branch}
                      {r.changed > 0 ? ` · ${r.changed}` : ''})
                    </option>
                  ))}
                </select>
                <IconChevronDown size={12} stroke={1.85} className="devx-rx-repo-select-caret" aria-hidden="true" />
              </div>
            )}
          </div>

          <div className="devx-rx-header-right">
            {isBusy && <IconLoader2 size={14} className="devx-rx-spin" aria-hidden="true" />}
            {tab === 'files' && (
              <button
                type="button"
                className="devx-rx-icon-btn"
                onClick={() => setTreeOpen((v) => !v)}
                aria-label={treeOpen ? tr(lang, 'Скрыть дерево файлов') : tr(lang, 'Показать дерево файлов')}
                title={treeOpen ? tr(lang, 'Скрыть дерево файлов') : tr(lang, 'Показать дерево файлов')}
              >
                {treeOpen ? <IconLayoutSidebarRightCollapse size={15} stroke={1.85} /> : <IconLayoutSidebarRightExpand size={15} stroke={1.85} />}
              </button>
            )}
            <button
              type="button"
              className="devx-rx-icon-btn"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? tr(lang, 'Обычная ширина') : tr(lang, 'Развернуть панель')}
              title={expanded ? tr(lang, 'Обычная ширина') : tr(lang, 'Развернуть панель')}
            >
              {expanded ? <IconArrowsMinimize size={15} stroke={1.85} /> : <IconArrowsMaximize size={15} stroke={1.85} />}
            </button>
            <button
              type="button"
              className="devx-rx-icon-btn"
              onClick={onClose}
              aria-label={tr(lang, 'Закрыть')}
              title={tr(lang, 'Закрыть')}
            >
              <IconX size={16} stroke={1.9} />
            </button>
          </div>
        </header>

        {error && (
          <div className="devx-rx-error">
            <span>{error}</span>
            <button type="button" className="devx-rx-error-close" onClick={() => setError(null)}>
              <IconX size={13} />
            </button>
          </div>
        )}
        {!error && notice && (
          <div className="devx-rx-notice">
            <span>{notice}</span>
            <button type="button" className="devx-rx-error-close" onClick={() => setNotice(null)}>
              <IconX size={13} />
            </button>
          </div>
        )}

        <div className="devx-rx-body">
          {tab === 'changes' && (
            <>
              <aside className="devx-rx-side">
                {activeRepo && (
                  <div className="devx-rx-git-bar">
                    <button
                      type="button"
                      className="devx-rx-btn"
                      disabled={isBusy}
                      onClick={() => void handleRemoteOp('fetch')}
                      title="git fetch --prune"
                    >
                      <IconRefresh size={13} stroke={1.85} />
                      <span>Fetch</span>
                    </button>
                    <button
                      type="button"
                      className="devx-rx-btn"
                      disabled={isBusy}
                      onClick={() => void handleRemoteOp('pull')}
                      title="git pull --ff-only"
                    >
                      <IconArrowDown size={13} stroke={1.85} />
                      <span>Pull{behind > 0 ? ` ${behind}` : ''}</span>
                    </button>
                    <button
                      type="button"
                      className="devx-rx-btn"
                      disabled={isBusy}
                      onClick={() => void handleRemoteOp('push')}
                      title="git push"
                    >
                      <IconArrowUp size={13} stroke={1.85} />
                      <span>Push{ahead > 0 ? ` ${ahead}` : ''}</span>
                    </button>
                  </div>
                )}
                <div className="devx-rx-side-scroll">
                  <div className="devx-rx-section">
                    <div className="devx-rx-section-head">
                      <span>
                        {tr(lang, 'Подготовлено')} ({stagedFiles.length})
                      </span>
                      {stagedFiles.length > 0 && (
                        <button
                          type="button"
                          className="devx-rx-link"
                          disabled={isBusy}
                          onClick={() => void handleStageAll(false)}
                        >
                          {tr(lang, 'Снять все')}
                        </button>
                      )}
                    </div>
                    {stagedFiles.length === 0 ? (
                      <div className="devx-rx-muted">{tr(lang, 'Пусто')}</div>
                    ) : (
                      stagedFiles.map((file) => (
                        <StatusRow
                          key={`s:${file.path}`}
                          file={file}
                          section="staged"
                          active={selectedChange?.staged === true && selectedChange.path === file.path}
                          disabled={isBusy}
                          onSelect={handleSelectChange}
                          onToggleStage={handleToggleStage}
                          stageTitle={tr(lang, 'Убрать из подготовленных')}
                        />
                      ))
                    )}
                  </div>

                  <div className="devx-rx-section">
                    <div className="devx-rx-section-head">
                      <span>
                        {tr(lang, 'Изменения')} ({unstagedFiles.length})
                      </span>
                      {unstagedFiles.length > 0 && (
                        <button
                          type="button"
                          className="devx-rx-link"
                          disabled={isBusy}
                          onClick={() => void handleStageAll(true)}
                        >
                          {tr(lang, 'Добавить все')}
                        </button>
                      )}
                    </div>
                    {unstagedFiles.length === 0 ? (
                      <div className="devx-rx-muted">{tr(lang, 'Нет изменений')}</div>
                    ) : (
                      unstagedFiles.map((file) => (
                        <StatusRow
                          key={`u:${file.path}`}
                          file={file}
                          section="unstaged"
                          active={selectedChange?.staged === false && selectedChange.path === file.path}
                          disabled={isBusy}
                          onSelect={handleSelectChange}
                          onToggleStage={handleToggleStage}
                          stageTitle={tr(lang, 'Подготовить')}
                        />
                      ))
                    )}
                    {status?.truncated && (
                      <div className="devx-rx-muted">{tr(lang, 'Список файлов обрезан')}</div>
                    )}
                  </div>
                </div>

                <div className="devx-rx-commit-box">
                  <textarea
                    className="devx-rx-commit-input"
                    rows={3}
                    placeholder={tr(lang, 'Сообщение коммита')}
                    value={commitMsg}
                    onChange={(e) => setCommitMsg(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        void handleCommit(false);
                      }
                    }}
                  />
                  <div className="devx-rx-commit-actions">
                    <button
                      type="button"
                      className="devx-rx-btn primary"
                      disabled={isBusy || stagedFiles.length === 0 || !commitMsg.trim()}
                      onClick={() => void handleCommit(false)}
                    >
                      <IconGitCommit size={14} stroke={1.9} />
                      <span>{tr(lang, 'Закоммитить')}</span>
                    </button>
                    <button
                      type="button"
                      className="devx-rx-btn"
                      disabled={isBusy || stagedFiles.length === 0 || !commitMsg.trim()}
                      onClick={() => void handleCommit(true)}
                    >
                      <IconArrowUp size={13} stroke={1.9} />
                      <span>{tr(lang, 'И запушить')}</span>
                    </button>
                  </div>
                </div>
              </aside>

              <main className="devx-rx-main">
                {selectedChange ? (
                  <>
                    <div className="devx-rx-pane-head">
                      <FileTypeIcon name={selectedChange.path} size={15} strokeWidth={1.85} />
                      <span className="devx-rx-pane-path">{selectedChange.path}</span>
                      <span className="devx-rx-pill">
                        {selectedChange.staged ? tr(lang, 'Подготовлено') : tr(lang, 'Рабочая копия')}
                      </span>
                    </div>
                    <div className="devx-rx-pane-scroll">
                      {diffLoading ? (
                        <div className="devx-rx-empty">
                          <IconLoader2 size={18} className="devx-rx-spin" />
                        </div>
                      ) : workingPatch ? (
                        <div className="devx-rx-diff-wrap">
                          <DiffBlock text={workingPatch} />
                        </div>
                      ) : (
                        <div className="devx-rx-empty">{tr(lang, 'Нет текстовых изменений')}</div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="devx-rx-empty">{tr(lang, 'Рабочее дерево чистое')}</div>
                )}
              </main>
            </>
          )}

          {tab === 'history' && (
            <>
              <aside className="devx-rx-side">
                {historyFileFilter && (
                  <div className="devx-rx-filter-chip">
                    <span title={historyFileFilter}>{splitFilePath(historyFileFilter).name}</span>
                    <button
                      type="button"
                      onClick={() => setHistoryFileFilter(null)}
                      aria-label={tr(lang, 'Сбросить фильтр')}
                    >
                      <IconX size={12} />
                    </button>
                  </div>
                )}
                <div className="devx-rx-side-scroll">
                  {commits.length === 0 && !loadingCommits ? (
                    <div className="devx-rx-muted" style={{ padding: 14 }}>
                      {tr(lang, 'Коммитов пока нет')}
                    </div>
                  ) : (
                    commits.map((c) => (
                      <CommitRow
                        key={c.hash}
                        commit={c}
                        active={selectedCommitHash === c.hash}
                        lang={lang}
                        onSelect={handleSelectCommit}
                      />
                    ))
                  )}
                  {hasMoreCommits && (
                    <div ref={sentinelRef} className="devx-rx-sentinel">
                      {loadingCommits && <IconLoader2 size={15} className="devx-rx-spin" />}
                    </div>
                  )}
                </div>
              </aside>

              <main className="devx-rx-main" ref={commitDetailScrollRef}>
                {commitDetail ? (
                  <div className="devx-rx-pane-scroll">
                    <div className="devx-rx-commit-detail-head">
                      <h3 className="devx-rx-commit-title">{commitDetail.subject}</h3>
                      {commitDetail.body &&
                        commitDetail.body.trim() !== commitDetail.subject.trim() && (
                          <pre className="devx-rx-commit-body">{commitDetail.body}</pre>
                        )}
                      <div className="devx-rx-commit-info">
                        <span>
                          {commitDetail.author} &lt;{commitDetail.email}&gt;
                        </span>
                        <span>{formatAbsoluteTime(commitDetail.time, lang)}</span>
                        <span className="devx-rx-hash">{commitDetail.short}</span>
                        {commitDetail.parents.length > 0 && (
                          <span className="devx-rx-muted-inline">
                            {tr(lang, 'Родители')}: {commitDetail.parents.map((p) => p.slice(0, 7)).join(', ')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="devx-rx-commit-files">
                      {commitDetail.files.map((f) => {
                        const expanded = Boolean(expandedPatchPaths[f.path]);
                        const tone = commitStatusTone(f.status);
                        return (
                          <div
                            key={f.path}
                            className="devx-rx-patch-card"
                            ref={(el) => {
                              if (el) filePatchRefs.current.set(f.path, el);
                              else filePatchRefs.current.delete(f.path);
                            }}
                          >
                            <button
                              type="button"
                              className="devx-rx-patch-head"
                              onClick={() =>
                                setExpandedPatchPaths((prev) => ({
                                  ...prev,
                                  [f.path]: !prev[f.path],
                                }))
                              }
                            >
                              {expanded ? (
                                <IconChevronDown size={14} />
                              ) : (
                                <IconChevronRight size={14} />
                              )}
                              <FileTypeIcon name={f.path} size={14} strokeWidth={1.85} />
                              <span className="devx-rx-patch-path">{f.path}</span>
                              <span className={`devx-rx-badge tone-${tone}`}>{f.status}</span>
                              {f.binary ? (
                                <span className="devx-rx-muted-inline">{tr(lang, 'Бинарный')}</span>
                              ) : (
                                <span className="devx-rx-patch-stat">
                                  {f.added > 0 && <span className="devx-rx-add">+{f.added}</span>}
                                  {f.removed > 0 && <span className="devx-rx-del">-{f.removed}</span>}
                                </span>
                              )}
                            </button>
                            {expanded && !f.binary && f.patch && (
                              <div className="devx-rx-diff-wrap">
                                <DiffBlock text={f.patch} />
                                {f.truncated && (
                                  <div className="devx-rx-code-notice">
                                    {tr(lang, 'Патч обрезан из-за размера')}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="devx-rx-empty">{tr(lang, 'Выберите коммит')}</div>
                )}
              </main>
            </>
          )}

          {tab === 'files' && (
            <>
              <main className="devx-rx-main">
                {selectedFilePath ? (
                  <>
                    <div className="devx-rx-pane-head">
                      <div className="devx-rx-breadcrumbs" role="navigation" aria-label={tr(lang, 'Путь к файлу')} title={fullSelectedPath}>
                        <div className="devx-rx-crumb-wrap is-root">
                          <button
                            type="button"
                            className="devx-rx-crumb"
                            onClick={(e) => toggleCrumbDir('', e)}
                            title={rootLabel}
                          >
                            {rootLabel}
                          </button>
                        </div>
                        {(() => {
                          const collapseMiddle = !expanded && fileParts.length > 3;
                          const visibleParts = collapseMiddle
                            ? [
                                { type: 'ellipsis' as const, key: '__ellipsis__' },
                                ...fileParts.slice(-2).map((part, i) => ({
                                  type: 'part' as const,
                                  part,
                                  idx: fileParts.length - 2 + i,
                                  key: fileParts.slice(0, fileParts.length - 2 + i + 1).join('/'),
                                })),
                              ]
                            : fileParts.map((part, idx) => ({
                                type: 'part' as const,
                                part,
                                idx,
                                key: fileParts.slice(0, idx + 1).join('/'),
                              }));
                          return visibleParts.map((item) => {
                            if (item.type === 'ellipsis') {
                              const targetParent = fileParts.slice(0, fileParts.length - 2).join('/');
                              return (
                                <div key={item.key} className="devx-rx-crumb-wrap is-ellipsis">
                                  <IconChevronRight size={12} className="devx-rx-crumb-sep" />
                                  <button
                                    type="button"
                                    className="devx-rx-crumb"
                                    onClick={(e) => toggleCrumbDir(targetParent, e)}
                                    title={fileParts.slice(0, fileParts.length - 2).join('/')}
                                  >
                                    …
                                  </button>
                                </div>
                              );
                            }
                            const isLast = item.idx === fileParts.length - 1;
                            return (
                              <div
                                key={item.key}
                                className={`devx-rx-crumb-wrap${isLast ? ' is-current' : ''}`}
                              >
                                <IconChevronRight size={12} className="devx-rx-crumb-sep" />
                                {isLast ? (
                                  <span className="devx-rx-crumb-current" title={item.part}>
                                    <FileTypeIcon name={item.part} size={13.5} strokeWidth={1.8} />
                                    <span>{item.part}</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    className="devx-rx-crumb"
                                    onClick={(e) => toggleCrumbDir(item.key, e)}
                                    title={item.part}
                                  >
                                    {item.part}
                                  </button>
                                )}
                              </div>
                            );
                          });
                        })()}
                      </div>
                      {openCrumbDir !== null && crumbMenuPos && (
                        <div
                          className="devx-rx-crumb-menu"
                          style={{ left: crumbMenuPos.left, top: crumbMenuPos.top }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {(dirCache[openCrumbDir] ?? []).map((entry) => {
                            const entryRel = openCrumbDir ? `${openCrumbDir}/${entry.name}` : entry.name;
                            return (
                              <button
                                key={entryRel}
                                type="button"
                                className="devx-rx-crumb-item"
                                onClick={() => {
                                  setOpenCrumbDir(null);
                                  setCrumbMenuPos(null);
                                  if (entry.dir) {
                                    setExpandedDirs((prev) => ({
                                      ...prev,
                                      ...(openCrumbDir ? { [openCrumbDir]: true } : { '': true }),
                                      [entryRel]: true,
                                    }));
                                    setTreeOpen(true);
                                    void loadDir(entryRel);
                                  } else {
                                    setSelectedFilePath(entryRel);
                                    setHighlightRange(null);
                                  }
                                }}
                              >
                                {entry.dir ? <IconFolder size={13.5} /> : <FileTypeIcon name={entry.name} size={13.5} strokeWidth={1.8} />}
                                <span>{entry.name}</span>
                              </button>
                            );
                          })}
                          {!dirCache[openCrumbDir] && (
                            <div className="devx-rx-crumb-empty"><IconLoader2 size={13} className="devx-rx-spin" /></div>
                          )}
                        </div>
                      )}
                      <div className="devx-rx-pane-actions">
                        {isMarkdownFile && fileContent?.kind === 'text' && (
                          <button
                            type="button"
                            className={`devx-rx-btn${mdPreview ? ' active' : ''}`}
                            onClick={() => setMdPreview((v) => !v)}
                            title={mdPreview ? tr(lang, 'Показать код') : tr(lang, 'Предпросмотр Markdown')}
                          >
                            {mdPreview ? <IconCode size={13} /> : <IconEye size={13} />}
                            <span>{mdPreview ? tr(lang, 'Код') : tr(lang, 'Превью')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="devx-rx-btn"
                          onClick={() => void handleCopyPath()}
                          title={tr(lang, 'Копировать путь')}
                        >
                          {copiedPath ? <IconCheck size={13} /> : <IconCopy size={13} />}
                        </button>
                        {activeRepo && !overrideRoot && (
                          <button
                            type="button"
                            className="devx-rx-btn"
                            onClick={() => {
                              setHistoryFileFilter(selectedFilePath);
                              setTab('history');
                            }}
                            title={tr(lang, 'История файла')}
                          >
                            <IconHistory size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                    {fileLoading ? (
                      <div className="devx-rx-empty">
                        <IconLoader2 size={18} className="devx-rx-spin" />
                      </div>
                    ) : fileContent?.kind === 'text' ? (
                      isMarkdownFile && mdPreview ? (
                        <div className="devx-rx-md-preview">
                          <MarkdownView text={fileContent.text} serif={false} />
                        </div>
                      ) : (
                        <ReadOnlyCodeView
                          filename={selectedFilePath}
                          text={fileContent.text}
                          highlightLine={highlightRange?.start}
                          highlightEndLine={highlightRange?.end}
                        />
                      )
                    ) : fileContent?.kind === 'large' ? (
                      <ReadOnlyCodeView
                        filename={selectedFilePath}
                        text={fileContent.text}
                        truncatedSize={fileContent.size}
                        highlightLine={highlightRange?.start}
                        highlightEndLine={highlightRange?.end}
                      />
                    ) : fileContent?.kind === 'image' ? (
                      <div className="devx-rx-image-wrap">
                        <img
                          src={`data:${fileContent.mime};base64,${fileContent.base64}`}
                          alt={selectedFilePath}
                        />
                      </div>
                    ) : fileContent?.kind === 'binary' ? (
                      <div className="devx-rx-binary-card">
                        <FileTypeIcon name={selectedFilePath} size={36} strokeWidth={1.5} />
                        <div className="devx-rx-binary-name">{fileParts[fileParts.length - 1] || selectedFilePath}</div>
                        <div className="devx-rx-binary-meta">
                          {tr(lang, 'Бинарный файл ({0})', formatBytes(fileContent.size))}
                        </div>
                        {isTauriRuntime() && (
                          <button type="button" className="devx-rx-btn" onClick={revealInFileManager}>
                            <IconFolderOpen size={14} />
                            <span>{tr(lang, 'Показать в проводнике')}</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="devx-rx-binary-card">
                        <FileTypeIcon name={selectedFilePath} size={36} strokeWidth={1.5} />
                        <div className="devx-rx-binary-name">{fileParts[fileParts.length - 1] || selectedFilePath}</div>
                        <div className="devx-rx-binary-meta">{tr(lang, 'Не удалось загрузить файл')}</div>
                        {isTauriRuntime() && (
                          <button type="button" className="devx-rx-btn" onClick={revealInFileManager}>
                            <IconFolderOpen size={14} />
                            <span>{tr(lang, 'Показать в проводнике')}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="devx-rx-empty">
                    <div className="devx-rx-empty-actions">
                      {!treeOpen && (
                        <button
                          type="button"
                          className="devx-rx-btn"
                          onClick={() => setTreeOpen(true)}
                        >
                          <IconFolderOpen size={14} />
                          <span>{tr(lang, 'Показать дерево файлов')}</span>
                        </button>
                      )}
                      {treeOpen && <span>{tr(lang, 'Выберите файл для просмотра')}</span>}
                    </div>
                  </div>
                )}
              </main>
              <aside className={`devx-rx-side devx-rx-side-right${treeOpen ? ' open' : ''}`}>
                <div className="devx-rx-ws-head">
                  <span className="devx-rx-ws-title" title={treeRoot}>
                    Workspace
                  </span>
                  <button
                    type="button"
                    className="devx-rx-icon-btn"
                    title={tr(lang, 'Обновить')}
                    aria-label={tr(lang, 'Обновить')}
                    onClick={() => void loadDir('')}
                  >
                    <IconRefresh size={13} stroke={1.85} />
                  </button>
                </div>
                <div className="devx-rx-filter-wrap">
                  <IconSearch size={12.5} className="devx-rx-filter-ico" />
                  <input
                    type="text"
                    className="devx-rx-filter-input"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                    placeholder="Filter files..."
                    aria-label="Filter files"
                  />
                  {fileFilter && (
                    <button
                      type="button"
                      className="devx-rx-filter-clear"
                      onClick={() => setFileFilter('')}
                      aria-label={tr(lang, 'Очистить')}
                    >
                      <IconX size={11} />
                    </button>
                  )}
                </div>
                <div className="devx-rx-side-scroll devx-rx-tree">{renderTree('', 0)}</div>
              </aside>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
