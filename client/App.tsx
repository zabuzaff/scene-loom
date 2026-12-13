import {
  lazy,
  type FormEvent,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { PlanEditDecision } from './DevelopmentDecisions';
import { DevelopmentModeControl } from './DevelopmentModeControl';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronDown,
  Check,
  Search,
  Ellipsis,
  ArrowLeft,
  ArrowUpRight,
  X,
  FolderOpen,
  CircleHelp,
  Compass,
} from 'lucide-react';
const Canvas = lazy(() =>
  import('./Canvas').then((module) => ({ default: module.Canvas })),
);
import {
  api,
  starterPrompt,
  workflowGuidePrompt,
  orchestratorPrompt,
  visionPrompt,
  firstStoryboardPrompt,
  repositoryPrompt,
  type AgentInfo,
} from './api';
import { VisionPanel } from './VisionPanel';
import type { SceneGateStatus } from '../shared/scene-gates';
import { BaselineName } from '../shared/storyboard';
import type {
  ProjectData,
  ViewportData,
  ProjectSummary,
} from '../shared/schema';
function readyTarget(project: ProjectSummary) {
  if (project.status === 'ready' && !project.archived) return project.id;
  return project.storyboards?.find((item) => item.status === 'ready')?.id;
}
export function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]),
    [project, setProject] = useState<ProjectData | null>(null),
    [viewport, setViewport] = useState<ViewportData | null>(null),
    [info, setInfo] = useState<AgentInfo | null>(null),
    [active, setActive] = useState<string | null>(
      localStorage.getItem('scene-loom-project'),
    ),
    [picker, setPicker] = useState(false),
    [projectQuery, setProjectQuery] = useState(''),
    [focusedProject, setFocusedProject] = useState<string | null>(null),
    [projectActions, setProjectActions] = useState(false),
    [storyboardName, setStoryboardName] = useState(''),
    [copyingStoryboard, setCopyingStoryboard] = useState(false),
    [storyboardError, setStoryboardError] = useState(''),
    [savingSettings, setSavingSettings] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [connected, setConnected] = useState(false),
    [loading, setLoading] = useState(true),
    [recent, setRecent] = useState<string[]>([]),
    [help, setHelp] = useState(false),
    [visionOpen, setVisionOpen] = useState(false);
  const closeVision = useCallback(() => setVisionOpen(false), []);
  const pickerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const closePicker = useCallback((restoreFocus = true) => {
    setPicker(false);
    setProjectQuery('');
    setFocusedProject(null);
    setProjectActions(false);
    setStoryboardName('');
    setStoryboardError('');
    if (restoreFocus) triggerRef.current?.focus();
  }, []);
  useEffect(() => {
    if (!picker) return;
    (projectActions ? backRef.current : searchRef.current)?.focus();
  }, [picker, projectActions]);
  useEffect(() => {
    if (!picker) return;
    function dismissOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !pickerRef.current?.contains(event.target)
      )
        closePicker(false);
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
    };
  }, [picker, closePicker]);
  useEffect(() => {
    document.title = project
      ? `${project.title} — Scene Loom`
      : 'Scene Loom — Storyboard studio';
  }, [project?.title]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const requestVersion = useRef(0),
    viewportLoaded = useRef<string | null>(null),
    noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((message: string) => {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 5000);
  }, []);
  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    const list = await api<ProjectSummary[]>('projects');
    const targets = list.flatMap((p) => [
      ...(p.status === 'ready' && !p.archived ? [p.id] : []),
      ...(p.storyboards ?? [])
        .filter((item) => item.status === 'ready')
        .map((item) => item.id),
    ]);
    if (version !== requestVersion.current) return;
    setProjects(list);
    const archivedTargets = list
      .filter((p) => p.archived && p.status === 'ready')
      .map((p) => p.id);
    const id =
      activeRef.current &&
      (targets.includes(activeRef.current) ||
        archivedTargets.includes(activeRef.current))
        ? activeRef.current
        : (targets[0] ?? null);
    if (id !== activeRef.current) {
      activeRef.current = id;
      setActive(id);
    }
    if (id) {
      const [p, v] = await Promise.all([
        api<ProjectData>(`projects/${id}`),
        viewportLoaded.current !== id
          ? api<ViewportData | null>(`projects/${id}/viewport`)
          : Promise.resolve(undefined),
      ]);
      if (version !== requestVersion.current || activeRef.current !== id)
        return;
      if (v !== undefined) {
        setViewport(v);
        viewportLoaded.current = id;
      }
      setProject(p);
      localStorage.setItem('scene-loom-project', id);
    } else {
      setProject(null);
      setViewport(null);
      viewportLoaded.current = null;
      localStorage.removeItem('scene-loom-project');
    }
    setLoading(false);
    setError('');
  }, []);
  useEffect(() => {
    let disposed = false,
      events: EventSource | undefined,
      retry: ReturnType<typeof setTimeout> | undefined;
    async function connect() {
      try {
        await api('session');
        const agent = await api<AgentInfo>('agent-info');
        if (disposed) return;
        setInfo(agent);
        await refresh();
        if (disposed) return;
        events = new EventSource('/api/events');
        events.addEventListener('ready', () => {
          setConnected(true);
          void refresh().catch((e) => setError(e.message));
        });
        events.addEventListener('change', (event) => {
          const change = JSON.parse((event as MessageEvent).data);
          if (
            change.projectId === activeRef.current &&
            change.kind === 'content'
          )
            setRecent(change.affectedIds ?? []);
          void refresh().catch((e) => setError(e.message));
        });
        events.onerror = () => {
          setConnected(false);
          events?.close();
          retry = setTimeout(() => void connect(), 2000);
        };
      } catch (e) {
        if (disposed) return;
        setConnected(false);
        setLoading(false);
        setError((e as Error).message);
        retry = setTimeout(() => void connect(), 3000);
      }
    }
    void connect();
    return () => {
      disposed = true;
      events?.close();
      clearTimeout(retry);
      clearTimeout(noticeTimer.current);
    };
  }, [refresh]);
  useEffect(() => {
    if (!info) return;
    setRecent([]);
    void refresh().catch((e) => {
      setLoading(false);
      setError(e.message);
    });
  }, [active, info, refresh]);
  async function toggleMeshFoundry() {
    if (!project || project.id !== activeRef.current || savingSettings) return;
    setSavingSettings(true);
    try {
      await api(`projects/${project.id}/settings`, 'PUT', {
        meshFoundryEnabled: !project.meshFoundryEnabled,
      });
      await refresh();
    } catch (error) {
      notify(`Could not update project settings. ${(error as Error).message}`);
    } finally {
      setSavingSettings(false);
    }
  }
  async function copyPrompt(prompt: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      notify('Prompt copied. Paste it into your agent.');
    } catch {
      notify('Clipboard unavailable. Allow clipboard access and try again.');
    }
  }
  async function copyStart(existing = false, refine = false) {
    if (!info) return;
    await copyPrompt(
      refine && project
        ? visionPrompt(info, project)
        : existing && project?.vision
          ? firstStoryboardPrompt(info, project)
          : starterPrompt(info, existing ? (project ?? undefined) : undefined),
    );
  }
  async function copyRepositoryPrompt(
    action: Parameters<typeof repositoryPrompt>[2],
  ) {
    if (!info || !project || project.id !== activeRef.current) return;
    if (action === 'develop' && project.meshFoundryEnabled) {
      for (const scene of project.scenes) {
        const gates = await api<SceneGateStatus>(
          `projects/${project.id}/scenes/${scene.id}/gates`,
        ).catch(() => undefined);
        if (activeRef.current !== project.id) return;
        if (!gates || gates.blocked) {
          notify(
            `${scene.title} · ${gates?.message ?? 'Not live · Could not check scene prerequisites.'}`,
          );
          return;
        }
      }
    }
    if (action === 'develop' && project.meshFoundryEnabled) {
      const current = await api<ProjectData>(`projects/${project.id}`).catch(
        () => undefined,
      );
      if (activeRef.current !== project.id) return;
      if (
        !current ||
        current.contentRevision !== project.contentRevision ||
        current.meshFoundryEnabled !== project.meshFoundryEnabled
      ) {
        notify('The storyboard changed. Use the current project action.');
        return;
      }
    }
    void copyPrompt(repositoryPrompt(info, project, action));
    closePicker();
  }
  const normalizedQuery = projectQuery.trim().toLocaleLowerCase();
  const matchingEntries = picker
    ? projects.filter((p) =>
        p.title.toLocaleLowerCase().includes(normalizedQuery),
      )
    : [];
  // An archived Baseline still heads its project while it has active storyboards.
  const matchingProjects = matchingEntries.filter(
    (p) => !p.archived || p.storyboards?.length,
  );
  const archivedProjects = matchingEntries.filter((p) => p.archived);
  const tabStop =
    matchingProjects.find((p) => p.id === focusedProject && readyTarget(p)) ??
    matchingProjects.find(readyTarget);
  const currentProjectId =
    project?.archived && project.storyboard
      ? project.id
      : (project?.storyboard?.projectId ?? project?.id);
  const currentProject = projects.find((p) => p.id === currentProjectId);
  function openProject(id: string) {
    if (id !== activeRef.current) {
      requestVersion.current++;
      activeRef.current = id;
      setActive(id);
      setLoading(true);
      setVisionOpen(false);
    }
    closePicker();
  }
  function selectProject(summary: ProjectSummary) {
    const target =
      summary.id === currentProjectId &&
      project?.id === activeRef.current &&
      !project.archived
        ? project.id
        : readyTarget(summary);
    if (target) openProject(target);
  }
  async function copyStoryboard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !project ||
      project.id !== activeRef.current ||
      project.archived ||
      copyingStoryboard ||
      currentProject?.status !== 'ready'
    )
      return;
    const sourceId = project.id;
    setCopyingStoryboard(true);
    setStoryboardError('');
    try {
      const copy = await api<ProjectData>(
        `projects/${sourceId}/storyboards`,
        'POST',
        {
          name: storyboardName,
        },
      );
      if (activeRef.current === sourceId) openProject(copy.id);
      notify(`Created storyboard “${copy.storyboard?.name}”.`);
    } catch (error) {
      setStoryboardError((error as Error).message);
    } finally {
      setCopyingStoryboard(false);
    }
  }
  return (
    <main className="studio">
      <header className="studio-header">
        <a className="wordmark" href="/" aria-label="Scene Loom home">
          <img
            className="brand-mark"
            src="/scene-loom-mark.svg"
            width="26"
            height="26"
            alt=""
            aria-hidden="true"
          />
          <span>
            scene loom<span className="wordmark-period">.</span>
          </span>
        </a>
        <div className="header-divider" />
        <div
          className="project-picker"
          ref={pickerRef}
          onBlur={(event) => {
            if (
              picker &&
              event.relatedTarget &&
              !event.currentTarget.contains(event.relatedTarget)
            )
              closePicker(false);
          }}
          onKeyDown={(event) => {
            if (
              !picker ||
              event.key !== 'Escape' ||
              event.nativeEvent.isComposing
            )
              return;
            event.stopPropagation();
            closePicker();
          }}
        >
          <button
            className="project-trigger"
            ref={triggerRef}
            aria-expanded={picker}
            aria-controls={picker ? 'project-switcher' : undefined}
            onClick={() => (picker ? closePicker() : setPicker(true))}
          >
            <span className="project-trigger-label">
              <span>{project?.title ?? 'Your projects'}</span>
              {project && (
                <small>{project.storyboard?.name ?? BaselineName}</small>
              )}
            </span>
            <ChevronDown size={15} />
          </button>
          {picker && (
            <motion.section
              id="project-switcher"
              aria-label={projectActions ? 'Project actions' : 'Switch project'}
              className="project-menu"
              initial={{ opacity: 0, y: -5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
            >
              {projectActions ? (
                <>
                  <div className="project-menu-toolbar">
                    <button
                      ref={backRef}
                      onClick={() => setProjectActions(false)}
                    >
                      <ArrowLeft size={16} /> Projects
                    </button>
                    <span title={project?.title}>{project?.title}</span>
                  </div>
                  <div className="project-menu-list">
                    {project && !project.archived && project.id === active && (
                      <>
                        <button
                          disabled={!info || !project.scenes.length}
                          onClick={() => copyRepositoryPrompt('plan')}
                        >
                          Copy plan development prompt{' '}
                          <ArrowUpRight size={15} />
                        </button>
                        <button
                          disabled={!info || !project.scenes.length}
                          onClick={() => copyRepositoryPrompt('review')}
                        >
                          Copy review development plan prompt{' '}
                          <ArrowUpRight size={15} />
                        </button>
                        {!project.development && (
                          <button
                            disabled={!info || !project.scenes.length}
                            onClick={() => copyRepositoryPrompt('develop')}
                          >
                            Copy start development prompt{' '}
                            <ArrowUpRight size={15} />
                          </button>
                        )}
                        <button
                          disabled={!info}
                          onClick={() => copyRepositoryPrompt('resync')}
                        >
                          Copy resync with repository prompt{' '}
                          <ArrowUpRight size={15} />
                        </button>
                        <button
                          disabled={!info}
                          onClick={() => {
                            if (!info) return;
                            void copyPrompt(orchestratorPrompt(info, project));
                            closePicker();
                          }}
                        >
                          Copy orchestrator handoff prompt{' '}
                          <ArrowUpRight size={15} />
                        </button>
                        <PlanEditDecision key={project.id} project={project} />
                      </>
                    )}
                    {project && !project.archived && project.id === active && (
                      <DevelopmentModeControl
                        key={project.id}
                        project={project}
                      />
                    )}
                    {project && !project.archived && project.id === active && (
                      <button
                        className="project-setting"
                        role="switch"
                        aria-checked={project.meshFoundryEnabled ?? false}
                        disabled={savingSettings}
                        onClick={() => void toggleMeshFoundry()}
                      >
                        <span>Mesh Foundry handoff</span>
                        <small aria-hidden="true">
                          {project.meshFoundryEnabled ? 'On' : 'Off'}
                        </small>
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <label className="project-search">
                    <Search size={16} />
                    <input
                      ref={searchRef}
                      aria-label="Search projects"
                      placeholder="Search projects…"
                      value={projectQuery}
                      onChange={(event) => setProjectQuery(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          const match = matchingProjects.find(readyTarget);
                          if (match) selectProject(match);
                        }
                        if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          pickerRef.current
                            ?.querySelector<HTMLButtonElement>(
                              '.project-menu-list button:not(:disabled)',
                            )
                            ?.focus();
                        }
                      }}
                    />
                  </label>
                  <div
                    className="project-menu-list"
                    onKeyDown={(event) => {
                      if (
                        !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(
                          event.key,
                        )
                      )
                        return;
                      const rows = Array.from(
                        event.currentTarget.querySelectorAll<HTMLButtonElement>(
                          'button:not(:disabled):not(.archived-project-row)',
                        ),
                      );
                      const index = rows.findIndex(
                        (row) => row === event.target,
                      );
                      if (index < 0) return;
                      event.preventDefault();
                      if (event.key === 'Home') rows[0]?.focus();
                      if (event.key === 'End') rows.at(-1)?.focus();
                      if (event.key === 'ArrowDown') rows[index + 1]?.focus();
                      if (event.key === 'ArrowUp') {
                        if (index === 0) searchRef.current?.focus();
                        else rows[index - 1]?.focus();
                      }
                    }}
                  >
                    {matchingProjects.map((p) => (
                      <button
                        key={p.id}
                        tabIndex={p.id === tabStop?.id ? 0 : -1}
                        onFocus={() => setFocusedProject(p.id)}
                        disabled={!readyTarget(p)}
                        title={
                          p.status === 'unreadable'
                            ? p.error.suggestion
                            : undefined
                        }
                        aria-current={
                          currentProjectId === p.id ? 'true' : undefined
                        }
                        onClick={() => selectProject(p)}
                      >
                        <span>
                          {p.title}
                          <small>
                            {p.archived
                              ? 'Baseline archived'
                              : p.status === 'ready'
                                ? `${p.sceneCount} scenes`
                                : 'Needs recovery'}
                          </small>
                        </span>
                        {currentProjectId === p.id && <Check size={15} />}
                      </button>
                    ))}
                    {!!archivedProjects.length && (
                      <details className="archived-projects">
                        <summary>Archived</summary>
                        {archivedProjects.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className="archived-project-row"
                            disabled={p.status === 'unreadable'}
                            aria-current={active === p.id ? 'true' : undefined}
                            onClick={() => openProject(p.id)}
                          >
                            <span>
                              {p.storyboards
                                ? `${p.title} · ${BaselineName}`
                                : p.title}
                              <small>
                                {p.status === 'ready'
                                  ? `${p.sceneCount} scenes`
                                  : 'Original files preserved in migration output'}
                              </small>
                            </span>
                            {active === p.id && (
                              <Check size={15} aria-hidden="true" />
                            )}
                          </button>
                        ))}
                      </details>
                    )}
                    {!matchingEntries.length && (
                      <p role="status">
                        {projects.length
                          ? 'No matching projects.'
                          : 'No projects yet.'}
                      </p>
                    )}
                  </div>
                  {currentProject &&
                    !project?.archived &&
                    project?.id === active && (
                      <div className="storyboard-controls">
                        <div className="storyboard-label" id="storyboard-label">
                          Storyboards
                        </div>
                        <div
                          className="storyboard-list"
                          role="group"
                          aria-labelledby="storyboard-label"
                        >
                          {[
                            // An archived Baseline opens from Archived.
                            ...(currentProject.archived
                              ? []
                              : [
                                  {
                                    id: currentProject.id,
                                    name: BaselineName,
                                    status: currentProject.status,
                                  },
                                ]),
                            ...(currentProject.storyboards ?? []),
                          ].map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              aria-current={
                                item.id === active ? 'true' : undefined
                              }
                              disabled={item.status === 'unreadable'}
                              onClick={() => openProject(item.id)}
                            >
                              <span>
                                {item.name}
                                {item.status === 'unreadable' && (
                                  <small>Needs recovery</small>
                                )}
                              </span>
                              {item.id === active && (
                                <Check size={15} aria-hidden="true" />
                              )}
                            </button>
                          ))}
                        </div>
                        <form onSubmit={(event) => void copyStoryboard(event)}>
                          <input
                            aria-label="New storyboard name"
                            placeholder="New storyboard name"
                            required
                            disabled={currentProject.status === 'unreadable'}
                            maxLength={80}
                            value={storyboardName}
                            onChange={(event) =>
                              setStoryboardName(event.target.value)
                            }
                          />
                          <button
                            disabled={
                              copyingStoryboard ||
                              !storyboardName.trim() ||
                              currentProject.status === 'unreadable'
                            }
                          >
                            {copyingStoryboard ? 'Copying…' : 'Create copy'}
                          </button>
                        </form>
                        {storyboardError && (
                          <p role="alert">{storyboardError}</p>
                        )}
                      </div>
                    )}
                  <div className="project-menu-footer">
                    <button
                      disabled={!info}
                      onClick={() => {
                        void copyStart();
                        closePicker();
                      }}
                    >
                      <span>Copy new project starter prompt</span>
                      <ArrowUpRight size={15} />
                    </button>
                    {project && !project.archived && project.id === active && (
                      <button
                        aria-label="Project actions"
                        title="Project actions"
                        onClick={() => setProjectActions(true)}
                      >
                        <Ellipsis size={19} />
                      </button>
                    )}
                  </div>
                </>
              )}
            </motion.section>
          )}
        </div>
        {project && (
          <button
            className="vision-toggle"
            aria-expanded={visionOpen}
            onClick={() => {
              setVisionOpen((v) => !v);
              setHelp(false);
            }}
          >
            Project Vision
          </button>
        )}
        <div className="header-right">
          <span className={`connection-status ${connected ? 'online' : ''}`}>
            <i />
            {connected ? 'Local studio' : 'Reconnecting'}
          </span>
          <button
            className="icon-button help-toggle"
            aria-label="How to use Scene Loom"
            onClick={() => {
              setHelp((v) => !v);
              setVisionOpen(false);
            }}
          >
            <CircleHelp size={19} />
          </button>
        </div>
      </header>
      {projects.some((p) => p.status === 'unreadable' && !p.archived) && (
        <div className="error-banner" role="status">
          {projects
            .filter((p) => p.status === 'unreadable' && !p.archived)
            .map((p) => p.title)
            .join(', ')}
          : needs recovery.{' '}
          {projects.some((p) => p.status === 'unreadable' && readyTarget(p))
            ? 'Healthy storyboard copies remain available.'
            : projects.some(readyTarget)
              ? 'Other projects remain available.'
              : 'Use your agent to recover your projects or start a new one.'}
        </div>
      )}
      {error && (
        <div className="error-banner" role="alert">
          {error}{' '}
          <button
            onClick={() => void refresh().catch((e) => setError(e.message))}
          >
            Retry
          </button>
        </div>
      )}
      {project?.archived && !loading && (
        <div className="archive-banner">Archived storyboard · Read only</div>
      )}
      {loading ? (
        <div className="empty-state">
          <span className="loading-mark" />
          <p>Opening the worktable…</p>
        </div>
      ) : project?.scenes.length && info ? (
        <Suspense
          fallback={
            <div className="empty-state">
              <p>Opening the canvas…</p>
            </div>
          }
        >
          <Canvas
            key={project.id}
            project={project}
            initialViewport={viewport}
            info={info}
            recent={recent}
            notify={notify}
            refresh={refresh}
          />
        </Suspense>
      ) : project?.archived ? (
        <section className="empty-state">
          <p>This archived storyboard has no scenes.</p>
        </section>
      ) : (
        <section className="empty-state">
          <div className="empty-composition">
            <div />
            <img
              className="brand-mark"
              src="/scene-loom-mark.svg"
              width="52"
              height="52"
              alt=""
              aria-hidden="true"
            />
            <div />
          </div>
          <h1>
            {project
              ? project.vision
                ? 'Your vision is ready. Make it visible.'
                : 'Give this project its first storyboard.'
              : 'Every idea starts\nwith a scene.'}
          </h1>
          <p>
            Bring an idea to your agent. Your agent builds the storyboard.
            <br />
            Come here to see how it all connects.
          </p>
          <button
            className="primary-button"
            disabled={!info}
            onClick={() => void copyStart(!!project)}
          >
            {project?.vision
              ? 'Copy starter storyboard prompt'
              : 'Copy a starting prompt'}{' '}
            <ArrowUpRight size={17} />
          </button>
          <span className="empty-footnote">
            One project. One canvas. Room for every possibility.
          </span>
        </section>
      )}
      {visionOpen && project && (
        <VisionPanel
          key={project.id}
          project={project}
          close={closeVision}
          copy={() => void copyStart(true, !!project.vision)}
        />
      )}
      <AnimatePresence>
        {notice && (
          <motion.div
            className="toast"
            role="status"
            initial={{ y: 12, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 8, opacity: 0 }}
          >
            <Check size={16} />
            {notice}
            <button
              className="icon-button"
              aria-label="Dismiss notification"
              onClick={() => setNotice('')}
            >
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {help && (
          <motion.aside
            className="help-panel"
            initial={{ x: 30, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 30, opacity: 0 }}
          >
            <div className="help-heading">
              <h2>Your creative loop</h2>
              <button
                className="icon-button"
                aria-label="Close help"
                onClick={() => setHelp(false)}
              >
                <X size={18} />
              </button>
            </div>
            <p>
              Develop your project with your agent.
              <br />
              See it take shape here.
            </p>
            <ol>
              <li>
                <strong>Prompt your agent</strong>
                <span>
                  Describe a screen, workflow, or gameplay moment. The agent
                  supplies images, details, and connections.
                </span>
              </li>
              <li>
                <strong>Explore the flow</strong>
                <span>
                  Drag to arrange, scroll to zoom, and open cards for the full
                  scene.
                </span>
              </li>
              <li>
                <strong>Keep the story moving</strong>
                <span>
                  Copy Continue or Edit from a card, paste into your agent, and
                  optionally add your direction.
                </span>
              </li>
            </ol>
            <button className="primary-button" onClick={() => void copyStart()}>
              Copy a starting prompt <ArrowUpRight size={16} />
            </button>
            <button
              className="secondary-button"
              disabled={!info}
              onClick={() =>
                info &&
                void copyPrompt(
                  workflowGuidePrompt(
                    info,
                    project && project.id === activeRef.current
                      ? project
                      : undefined,
                  ),
                )
              }
            >
              <Compass size={16} /> Copy workflow guide prompt
            </button>
            <span className="help-note">
              Paste into a fresh chat. It guides you across Scene Loom, Mesh
              Foundry and Scene Rehearsal, then answers “what next?”.
            </span>
            <div className="help-local">
              <FolderOpen size={15} />
              <span>Images and canvas data stay on this computer.</span>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </main>
  );
}
