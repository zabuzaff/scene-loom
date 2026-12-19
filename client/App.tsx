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
import { Button, CopyButton } from '@/components/ui/button';
import { DialogTitle, GlassClose } from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Sheet } from '@/components/ui/sheet';
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip';
import { Switch } from '@/components/ui/switch';
import { notify, Toaster } from '@/components/ui/sonner';
import {
  ChevronDown,
  Check,
  Search,
  ArrowUpRight,
  FolderOpen,
  CircleHelp,
  Compass,
  Workflow,
  TerminalSquare,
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
  mockupPrompt,
  firstStoryboardPrompt,
  repositoryPrompt,
  type AgentInfo,
} from './api';
import { VisionPanel } from './VisionPanel';
import { ApproveMockups, ViewSwitch, useMockupView } from './Mockups';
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
    [error, setError] = useState(''),
    [connected, setConnected] = useState(false),
    [lastUpdate, setLastUpdate] = useState<number>(),
    [minutes, setMinutes] = useState(0),
    [railHidden, setRailHidden] = useState(() => {
      const saved = localStorage.getItem('scene-loom-rail-hidden');
      return saved === null
        ? matchMedia('(max-width: 760px)').matches
        : saved === 'true';
    }),
    [loading, setLoading] = useState(true),
    [recent, setRecent] = useState<string[]>([]),
    [help, setHelp] = useState(false),
    [visionOpen, setVisionOpen] = useState(false);
  const mockupView = useMockupView(project);
  const pickerRef = useRef<HTMLDivElement>(null);
  const pickerTabExit = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const sheetTrigger = useRef<HTMLElement | null>(null);
  const closePicker = useCallback(() => {
    setPicker(false);
    setProjectQuery('');
    setFocusedProject(null);
    setStoryboardName('');
    setStoryboardError('');
  }, []);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!picker) return;
    let current = true;
    const targets = projects.filter(
      (summary) =>
        readyTarget(summary) &&
        (summary.status !== 'ready' || summary.sceneCount || summary.archived),
    );
    void Promise.all(
      targets.map(async (summary) => {
        const target = readyTarget(summary)!;
        const data =
          project?.id === target
            ? project
            : await api<ProjectData>(`projects/${target}`).catch(() => null);
        const image = data?.scenes.find(
          (scene) => scene.mainAssetId,
        )?.mainAssetId;
        return [
          summary.id,
          image ? `/api/projects/${target}/assets/${image}?thumbnail=true` : '',
        ];
      }),
    ).then((entries) => {
      if (current) setThumbnails(Object.fromEntries(entries));
    });
    return () => {
      current = false;
    };
  }, [picker, projects, project]);
  useEffect(() => {
    if (lastUpdate === undefined) return;
    const check = () =>
      setMinutes(Math.max(0, Math.floor((Date.now() - lastUpdate) / 60000)));
    check();
    const timer = setInterval(check, 10000);
    return () => clearInterval(timer);
  }, [lastUpdate]);
  useEffect(() => {
    document.title = project
      ? `${project.title} — Scene Loom`
      : 'Scene Loom — Storyboard studio';
  }, [project?.title]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const requestVersion = useRef(0),
    viewportLoaded = useRef<string | null>(null);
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
          if (change.projectId === activeRef.current) {
            setLastUpdate(Date.now());
            if (change.kind === 'content') setRecent(change.affectedIds ?? []);
          }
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
    };
  }, [refresh]);
  useEffect(() => {
    if (!info) return;
    setRecent([]);
    setLastUpdate(undefined);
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
      return true;
    } catch {
      notify('Clipboard unavailable. Allow clipboard access and try again.');
      return false;
    }
  }
  async function copyStart(existing = false, refine = false) {
    if (!info) return false;
    return copyPrompt(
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
    if (!info || !project || project.id !== activeRef.current) return false;
    if (action === 'develop' && project.meshFoundryEnabled) {
      for (const scene of project.scenes) {
        const gates = await api<SceneGateStatus>(
          `projects/${project.id}/scenes/${scene.id}/gates`,
        ).catch(() => undefined);
        if (activeRef.current !== project.id) return false;
        if (!gates || gates.blocked) {
          notify(
            `${scene.title} · ${gates?.message ?? 'Not live · Could not check scene prerequisites.'}`,
          );
          return false;
        }
      }
    }
    if (action === 'develop' && project.meshFoundryEnabled) {
      const current = await api<ProjectData>(`projects/${project.id}`).catch(
        () => undefined,
      );
      if (activeRef.current !== project.id) return false;
      if (
        !current ||
        current.contentRevision !== project.contentRevision ||
        current.meshFoundryEnabled !== project.meshFoundryEnabled
      ) {
        notify('The storyboard changed. Use the current project action.');
        return false;
      }
    }
    return copyPrompt(repositoryPrompt(info, project, action));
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
  const railLabel = railHidden ? 'Show navigation' : 'Hide navigation';
  const canUseProjectActions =
    project && !project.archived && project.id === active;
  return (
    <TooltipProvider delayDuration={420}>
      <main className="studio" data-rail-hidden={railHidden}>
        <div className="studio-photo" aria-hidden="true" />
        <Tooltip label={railLabel}>
          <Button
            className="studio-mark"
            variant="ghost"
            aria-label={railLabel}
            aria-controls="studio-rail"
            aria-expanded={!railHidden}
            onClick={() => {
              const hidden = !railHidden;
              setRailHidden(hidden);
              localStorage.setItem('scene-loom-rail-hidden', String(hidden));
              if (hidden) {
                setProjectActions(false);
                setVisionOpen(false);
                setHelp(false);
              }
            }}
          >
            <img src="/scene-loom-mark.svg" alt="" width="25" height="25" />
          </Button>
        </Tooltip>
        <nav
          id="studio-rail"
          className="studio-rail"
          aria-label="Studio navigation"
          inert={railHidden}
          aria-hidden={railHidden || undefined}
        >
          <Tooltip label="Story canvas">
            <Button
              variant="ghost"
              aria-label="Story canvas"
              aria-current="page"
              onClick={() => {
                setHelp(false);
                setVisionOpen(false);
              }}
            >
              <Workflow size={19} />
            </Button>
          </Tooltip>
          <Tooltip label="Project Vision">
            <Button
              variant="ghost"
              aria-label="Project Vision"
              aria-expanded={visionOpen}
              disabled={!project}
              onClick={(event) => {
                sheetTrigger.current = event.currentTarget;
                setVisionOpen(!visionOpen);
                setHelp(false);
              }}
            >
              <Compass size={19} />
            </Button>
          </Tooltip>
          <Popover open={projectActions} onOpenChange={setProjectActions}>
            <Tooltip label="Project prompts">
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  aria-label="Project prompts"
                  disabled={!canUseProjectActions}
                >
                  <TerminalSquare size={19} />
                </Button>
              </PopoverTrigger>
            </Tooltip>
            {canUseProjectActions && (
              <PopoverContent
                side="right"
                align="start"
                aria-label="Project prompts"
                className="project-prompts"
              >
                <h2>Project prompts</h2>
                <div className="project-menu-list">
                  <CopyButton
                    disabled={!info || !project.scenes.length}
                    copy={() =>
                      info
                        ? copyPrompt(mockupPrompt(info, project))
                        : Promise.resolve(false)
                    }
                  >
                    Copy mockup prompt <ArrowUpRight size={15} />
                  </CopyButton>
                  <ApproveMockups
                    key={`mockups-${project.id}`}
                    project={project}
                    refresh={refresh}
                    notify={notify}
                  />
                  <CopyButton
                    disabled={!info || !project.scenes.length}
                    copy={() => copyRepositoryPrompt('plan')}
                  >
                    Copy plan development prompt <ArrowUpRight size={15} />
                  </CopyButton>
                  <CopyButton
                    disabled={!info || !project.scenes.length}
                    copy={() => copyRepositoryPrompt('review')}
                  >
                    Copy review development plan prompt{' '}
                    <ArrowUpRight size={15} />
                  </CopyButton>
                  {!project.development && (
                    <CopyButton
                      disabled={!info || !project.scenes.length}
                      copy={() => copyRepositoryPrompt('develop')}
                    >
                      Copy start development prompt <ArrowUpRight size={15} />
                    </CopyButton>
                  )}
                  <CopyButton
                    disabled={!info}
                    copy={() => copyRepositoryPrompt('resync')}
                  >
                    Copy resync with repository prompt{' '}
                    <ArrowUpRight size={15} />
                  </CopyButton>
                  <CopyButton
                    disabled={!info}
                    copy={() =>
                      info
                        ? copyPrompt(orchestratorPrompt(info, project))
                        : Promise.resolve(false)
                    }
                  >
                    Copy orchestrator handoff prompt <ArrowUpRight size={15} />
                  </CopyButton>
                  <PlanEditDecision
                    key={`decision-${project.id}`}
                    project={project}
                  />
                  <DevelopmentModeControl
                    key={`mode-${project.id}`}
                    project={project}
                  />
                  <Switch
                    checked={project.meshFoundryEnabled ?? false}
                    disabled={savingSettings}
                    onCheckedChange={() => void toggleMeshFoundry()}
                  >
                    <span>Mesh Foundry handoff</span>
                    <small aria-hidden="true">
                      {project.meshFoundryEnabled ? 'On' : 'Off'}
                    </small>
                  </Switch>
                </div>
              </PopoverContent>
            )}
          </Popover>
          <Tooltip label="How to use Scene Loom">
            <Button
              className="rail-end"
              variant="ghost"
              aria-label="How to use Scene Loom"
              aria-expanded={help}
              onClick={(event) => {
                sheetTrigger.current = event.currentTarget;
                setHelp(!help);
                setVisionOpen(false);
              }}
            >
              <CircleHelp size={19} />
            </Button>
          </Tooltip>
        </nav>
        <section className="studio-canvas">
          <header className="studio-status">
            <Popover
              open={picker}
              onOpenChange={(open) => {
                if (open) setPicker(true);
                else closePicker();
              }}
            >
              <PopoverTrigger asChild>
                <Button className="project-trigger" variant="ghost">
                  <span className="project-trigger-label">
                    <span>{project?.title ?? 'Your projects'}</span>
                    {project && (
                      <small>{project.storyboard?.name ?? BaselineName}</small>
                    )}
                  </span>
                  <ChevronDown size={15} />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                ref={pickerRef}
                id="project-switcher"
                aria-label="Switch project"
                align="start"
                onBlur={(event) => {
                  if (
                    event.relatedTarget &&
                    !event.currentTarget.contains(event.relatedTarget)
                  )
                    closePicker();
                }}
                onCloseAutoFocus={(event) => {
                  if (!pickerTabExit.current) return;
                  pickerTabExit.current = false;
                  const next = document.querySelector<HTMLButtonElement>(
                    '.canvas-tools > button, .empty-state button:not(:disabled)',
                  );
                  if (next) {
                    event.preventDefault();
                    next.focus();
                  }
                }}
                onOpenAutoFocus={(event) => {
                  event.preventDefault();
                  searchRef.current?.focus();
                }}
              >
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
                  className="project-menu-list project-library"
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
                    const index = rows.findIndex((row) => row === event.target);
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
                      <span className="project-thumbnail" aria-hidden="true">
                        {thumbnails[p.id] ? (
                          <img src={thumbnails[p.id]} alt="" />
                        ) : (
                          p.title.charAt(0)
                        )}
                      </span>
                      <span className="project-name">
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
                      {storyboardError && <p role="alert">{storyboardError}</p>}
                    </div>
                  )}

                <div
                  className="project-menu-footer"
                  onKeyDown={(event) => {
                    if (event.key !== 'Tab' || event.shiftKey) return;
                    event.preventDefault();
                    pickerTabExit.current = true;
                    closePicker();
                  }}
                >
                  <CopyButton disabled={!info} copy={() => copyStart()}>
                    <span>Copy new project starter prompt</span>
                    <ArrowUpRight size={15} />
                  </CopyButton>
                </div>
              </PopoverContent>
            </Popover>
            {project && (
              <div className="studio-counts">
                <span>
                  <b key={project.scenes.length}>{project.scenes.length}</b>{' '}
                  scenes
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <b key={project.connections.length}>
                    {project.connections.length}
                  </b>{' '}
                  connections
                </span>
              </div>
            )}
            {project?.scenes.length ? (
              <ViewSwitch view={mockupView.view} setView={mockupView.setView} />
            ) : null}
            <span
              className={`connection-status ${connected ? 'online' : ''}`}
              role="status"
            >
              <i
                key={lastUpdate}
                className={lastUpdate ? 'live-update' : undefined}
                aria-hidden="true"
              />
              {connected ? 'Live' : 'Reconnecting'}
              {connected && lastUpdate !== undefined && (
                <span className="live-age">· updated {minutes} min ago</span>
              )}
            </span>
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
            <div className="archive-banner">
              Archived storyboard · Read only
            </div>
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
                view={mockupView.view}
                device={mockupView.device}
                setDevice={mockupView.setDevice}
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
                  : 'Scene Loom'}
              </h1>
              <p>
                Bring an idea to your agent. Your agent builds the storyboard.
                <br />
                Come here to see how it all connects.
              </p>
              <CopyButton
                variant="primary"
                disabled={!info}
                copy={() => copyStart(!!project)}
              >
                {project?.vision
                  ? 'Copy starter storyboard prompt'
                  : 'Copy a starting prompt'}{' '}
                <ArrowUpRight size={17} />
              </CopyButton>
            </section>
          )}
        </section>
        {visionOpen && project && (
          <Sheet
            close={() => setVisionOpen(false)}
            trigger={sheetTrigger.current}
          >
            <VisionPanel
              key={project.id}
              project={project}
              copy={() => copyStart(true, !!project.vision)}
            />
          </Sheet>
        )}
        {help && (
          <Sheet close={() => setHelp(false)} trigger={sheetTrigger.current}>
            <div className="help-heading">
              <DialogTitle>Your creative loop</DialogTitle>
              <GlassClose aria-label="Close help" />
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
                  Copy Continue in Rehearsal or Edit from a card, paste into
                  your agent, and optionally add your direction.
                </span>
              </li>
            </ol>
            <CopyButton variant="primary" copy={() => copyStart()}>
              Copy a starting prompt <ArrowUpRight size={16} />
            </CopyButton>
            <CopyButton
              className="secondary-button"
              disabled={!info}
              copy={() =>
                info
                  ? copyPrompt(
                      workflowGuidePrompt(
                        info,
                        project && project.id === activeRef.current
                          ? project
                          : undefined,
                      ),
                    )
                  : Promise.resolve(false)
              }
            >
              <Compass size={16} /> Copy workflow guide prompt
            </CopyButton>
            <span className="help-note">
              Paste into a fresh chat. It guides you across Scene Loom, Mesh
              Foundry and Scene Rehearsal, then answers “what next?”.
            </span>
            <div className="help-local">
              <FolderOpen size={15} />
              <span>Images and canvas data stay on this computer.</span>
            </div>
          </Sheet>
        )}
        <Toaster />
      </main>
    </TooltipProvider>
  );
}
