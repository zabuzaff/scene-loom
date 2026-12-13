import {
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import {
  Handle,
  Position,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  PencilLine,
  ChevronDown,
  FileText,
  Eye,
  RefreshCw,
  History,
  CircleAlert,
  Check,
  Radio,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  GlassClose,
} from '@/components/ui/dialog';
import { SceneStatusChip, sceneNumber } from './SceneStatusChip';
import type { ProjectData, SceneData } from '../shared/schema';
import type { SceneCopyAction, WorkflowStatus } from './api';
import type { SceneGateStatus } from '../shared/scene-gates';
import type { sceneDevelopment } from '../shared/development';
import {
  DevelopmentAction,
  DevelopmentDetails,
  ExternalRevision,
  GameResume,
  SceneStatusRecord,
  SceneGatesPanel,
} from './SceneProgress';

import { DevelopmentModeControl } from './DevelopmentModeControl';

export type CardData = {
  scene: SceneData;
  modeProject: ProjectData;
  projectId: string;
  contentRevision: number;
  number: number;
  expanded: boolean;
  recent: boolean;
  fresh: boolean;
  dimmed: boolean;
  production: boolean;
  development: ReturnType<typeof sceneDevelopment>;
  sceneTitles: Record<string, string>;
  openScene: (id: string, sliceId?: string) => void;
  rehearsalInputRevision: number;
  developmentStarted: boolean;
  toggle: (id: string) => void;
  // Live acceptance read for the open card; undefined until it arrives.
  workflow?: WorkflowStatus;
  gates?: SceneGateStatus | null;
  copy: (
    id: string,
    action: SceneCopyAction,
    requirementId?: string,
    sliceId?: string,
  ) => Promise<boolean>;
};
export type SceneNode = Node<CardData, 'scene'>;
export const SceneCard = memo(function SceneCard({
  id,
  data,
  selected,
}: NodeProps<SceneNode>) {
  const update = useUpdateNodeInternals();
  const card = useRef<HTMLElement>(null);
  const disclosure = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!data.recent || data.fresh || !card.current) return;
    const animation = card.current.animate(
      [
        {},
        {
          boxShadow:
            'inset 0 0 0 1px var(--good), 0 0 38px rgb(143 230 196 / 40%)',
          offset: 0.2,
        },
        {},
      ],
      { duration: 1200, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
    return () => animation.cancel();
  }, [data.recent, data.fresh, data.contentRevision]);
  const { mainAssetId, description, rehearsalBrief } = data.scene;
  const { number, title } = sceneNumber(data.scene.title, data.number);
  const image = (assetId: string, thumbnail = true) =>
    `/api/projects/${data.projectId}/assets/${assetId}${thumbnail ? '?thumbnail=true' : ''}`;
  const archived = data.modeProject.archived;
  const details = data.expanded ? (
    <div className="scene-detail-inner">
      <p className="scene-description">{description}</p>
      {!archived && <SceneActions data={data} detail />}
      <SceneSummary data={data} />
      {!archived && (
        <DevelopmentModeControl project={data.modeProject} sceneId={id} />
      )}
      {data.production && <GameResume data={data} />}
      {data.production && !archived && <DevelopmentAction data={data} />}
      {!archived && data.modeProject.meshFoundryEnabled && (
        <SceneGatesPanel status={data.gates} />
      )}
      {data.modeProject.meshFoundryEnabled && data.workflow && (
        <FoundryAcceptance workflow={data.workflow} />
      )}
      <SceneStatusRecord data={data} />
      <DevelopmentDetails data={data} />
      {data.scene.notes && (
        <section>
          <h3>Creative notes</h3>
          <p>{data.scene.notes}</p>
        </section>
      )}
      {(rehearsalBrief ||
        !!data.scene.selectedAssets?.length ||
        !!data.scene.rehearsalEvents?.length) && (
        <details className="earlier-evidence">
          <summary>
            <History size={16} aria-hidden="true" /> Earlier evidence
          </summary>
          {rehearsalBrief && (
            <section className="scene-rehearsal-brief">
              <h3>Historical Rehearsal brief</h3>
              <p>{rehearsalBrief.layout}</p>
              <h4>Scenarios</h4>
              <ul>
                {rehearsalBrief.scenarios.map((scenario, index) => (
                  <li key={index}>{scenario}</li>
                ))}
              </ul>
              {rehearsalBrief.assets.map((asset, index) => (
                <div key={index}>
                  <strong>
                    {asset.name} · {asset.decision}
                  </strong>
                  <p>{asset.rationale}</p>
                  <p>{asset.behavior}</p>
                  {asset.source && (
                    <p>Mesh Foundry revision {asset.source.revisionId}</p>
                  )}
                </div>
              ))}
              {rehearsalBrief.gaps.length > 0 && (
                <>
                  <h4>Gaps</h4>
                  <ul>
                    {rehearsalBrief.gaps.map((gap, index) => (
                      <li key={index}>{gap}</li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
          {!!data.scene.selectedAssets?.length && (
            <details className="scene-rehearsal-brief">
              <summary>Historical asset selections</summary>
              <ul>
                {data.scene.selectedAssets.map((asset, index) => (
                  <li key={index}>
                    {asset.name} · {asset.required ? 'Required' : 'Optional'}
                    {asset.source && (
                      <p>
                        <code>
                          {asset.source.libraryId} / {asset.source.assetId} /{' '}
                          {asset.source.revisionId}
                        </code>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!!data.scene.rehearsalEvents?.length && (
            <section className="scene-rehearsal-brief">
              <h3>Rehearsal history</h3>
              {[...data.scene.rehearsalEvents].reverse().map((event) => (
                <details key={event.eventId} className="nodrag">
                  <summary>
                    {event.kind === 'orchestration'
                      ? event.record.stage.replaceAll('-', ' ')
                      : event.kind === 'review'
                        ? `Brief review: ${event.blockout}`
                        : event.kind === 'draft'
                          ? `Rehearsal: ${event.draft.revisionId}`
                          : event.kind === 'candidate'
                            ? `Candidate${event.clearedReview ? ' review cleared' : ''}: ${event.model.revisionId}`
                            : event.kind === 'candidate-review'
                              ? `Foundry review: ${event.ownerOverride ? 'Owner override' : event.verdict}`
                              : `Fit check: ${event.verdict.replace('-', ' ')}`}
                  </summary>
                  <p>Record: {event.eventId}</p>
                  {event.kind === 'orchestration' && (
                    <>
                      {event.record.stage === 'draft' && (
                        <ExternalRevision
                          link={`${event.record.url}/revision/${event.record.draftId}/${event.record.scenarioId}`}
                        >
                          Open historical rehearsal{' '}
                          {event.record.draftId.slice(0, 10)}
                        </ExternalRevision>
                      )}
                      {event.record.stage === 'publication' && (
                        <ExternalRevision
                          link={`http://127.0.0.1:${event.record.port}/revision/${event.record.revisionId}/${event.record.scenarioId}`}
                        >
                          Open historical rehearsal{' '}
                          {event.record.revisionId.slice(0, 10)}
                        </ExternalRevision>
                      )}
                      <pre className="orchestration-evidence">
                        {JSON.stringify(event.record, null, 2)}
                      </pre>
                    </>
                  )}
                  {event.kind === 'review' && (
                    <p>
                      {event.scope} · Model import: {event.imports}
                    </p>
                  )}
                  {event.kind === 'draft' && (
                    <>
                      <p>
                        <ExternalRevision link={event.draft.link}>
                          Open historical rehearsal {event.draft.revisionId}
                        </ExternalRevision>
                      </p>
                      {event.requirements.map((requirement) => (
                        <div key={requirement.id}>
                          <h4>{requirement.name}</h4>
                          <p>
                            Source: {requirement.source.libraryId} /{' '}
                            {requirement.source.assetId} /{' '}
                            {requirement.source.revisionId}
                          </p>
                          <p>Objects: {requirement.objects.join(', ')}</p>
                          <ul>
                            {requirement.measurements.map(
                              ({ label, value, unit }, index) => (
                                <li key={index}>
                                  {label}: {value} {unit}
                                </li>
                              ),
                            )}
                          </ul>
                          <p>Changes: {requirement.changes.join('; ')}</p>
                          <p>Preserve: {requirement.preserve.join('; ')}</p>
                          <p>Checks: {requirement.checks.join('; ')}</p>
                        </div>
                      ))}
                    </>
                  )}
                  {'model' in event && (
                    <p>
                      Model: {event.model.libraryId} / {event.model.assetId} /{' '}
                      {event.model.revisionId}
                    </p>
                  )}
                  {event.kind === 'fit' && (
                    <p>
                      Checked rehearsal:{' '}
                      {event.assembled?.revisionId ?? event.rehearsalRevisionId}
                      {event.assembled && <> · {event.assembled.link}</>}
                    </p>
                  )}
                  {'requirementId' in event && (
                    <p>Requirement: {event.requirementId}</p>
                  )}
                  {event.kind === 'candidate' && event.clearedReview && (
                    <p>{event.clearedReview.evidence.join('; ')}</p>
                  )}
                  {event.kind === 'candidate-review' && event.ownerOverride && (
                    <>
                      <p>
                        Overrides rejection{' '}
                        {event.ownerOverride.rejectionEventId}
                      </p>
                      <p>{event.ownerOverride.reason}</p>
                    </>
                  )}
                  {'evidence' in event && (
                    <ul>
                      {event.evidence.map((note, index) => (
                        <li key={index}>{note}</li>
                      ))}
                    </ul>
                  )}
                  {'findings' in event && (
                    <ul>
                      {event.findings.map((note, index) => (
                        <li key={index}>{note}</li>
                      ))}
                    </ul>
                  )}
                </details>
              ))}
            </section>
          )}
        </details>
      )}
      {data.scene.supportingAssetIds.length > 0 && (
        <section>
          <h3>Supporting visuals</h3>
          <div className="supporting-images">
            {data.scene.supportingAssetIds.map((a) => (
              <a
                key={a}
                href={image(a, false)}
                target="_blank"
                rel="noreferrer"
              >
                <img
                  src={image(a)}
                  alt={`Supporting visual for ${data.scene.title}`}
                  loading="lazy"
                />
              </a>
            ))}
          </div>
        </section>
      )}
      {mainAssetId && (
        <a
          className="original-link"
          href={image(mainAssetId, false)}
          target="_blank"
          rel="noreferrer"
        >
          View full image <ArrowUpRight size={12} />
        </a>
      )}
    </div>
  ) : null;
  return (
    <article
      ref={card}
      className="scene-card"
      data-selected={selected || undefined}
      data-open={data.expanded || undefined}
      data-dimmed={data.dimmed || undefined}
      data-update={data.fresh ? 'new' : undefined}
      aria-label={data.scene.title}
    >
      {[Position.Left, Position.Right, Position.Top, Position.Bottom].map(
        (side) => (
          <Fragment key={side}>
            <Handle
              id={side}
              type="target"
              position={side}
              isConnectable={false}
            />
            <Handle
              id={side}
              type="source"
              position={side}
              isConnectable={false}
            />
          </Fragment>
        ),
      )}
      {mainAssetId ? (
        <div className="scene-image">
          <img
            src={image(mainAssetId)}
            alt={data.scene.title}
            loading="lazy"
            draggable={false}
          />
        </div>
      ) : (
        <div className="scene-text-block">
          <span className="scene-text-meta">
            <FileText size={13} aria-hidden="true" /> Text scene
          </span>
          <p className="scene-text-preview">{description}</p>
        </div>
      )}
      <div className="scene-heading">
        <span className="scene-number">{number}</span>
        <h2 aria-label={data.scene.title}>{title}</h2>
        <button
          ref={disclosure}
          className="icon-button nodrag"
          aria-label={`${data.expanded ? 'Collapse' : 'Open'} ${data.scene.title}`}
          aria-expanded={data.expanded}
          onClick={(event) => {
            event.stopPropagation();
            data.toggle(id);
          }}
        >
          <ChevronDown size={17} className={data.expanded ? 'rotated' : ''} />
        </button>
      </div>
      <div className="scene-state-line">
        <SceneStatusChip scene={data.scene} development={data.development} />
        {data.scene.notes && (
          <span title={data.scene.notes}>{data.scene.notes}</span>
        )}
        {data.recent && (
          <span className="scene-updated">
            <Radio size={13} /> Updated
          </span>
        )}
      </div>
      {!archived && <DevelopmentAction data={data} />}
      {!archived && (data.production || !data.expanded) && (
        <SceneActions data={data} />
      )}
      {data.production && data.expanded && (
        <SceneDialog
          data={data}
          title={title}
          number={number}
          origin={card}
          disclosure={disclosure}
          cover={mainAssetId ? image(mainAssetId, false) : undefined}
          close={() => data.toggle(id)}
        >
          {details}
        </SceneDialog>
      )}
      <AnimatePresence initial={false}>
        {!data.production && data.expanded && (
          <motion.div
            className="scene-detail nodrag nopan nowheel"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            onUpdate={() => update(id)}
            onAnimationComplete={() => update(id)}
            onClick={(e) => e.stopPropagation()}
          >
            {details}
          </motion.div>
        )}
      </AnimatePresence>
    </article>
  );
});

function cardTransform(dialog: HTMLElement, card: HTMLElement | null) {
  if (!card) return 'translateY(16px) scale(.96)';
  const source = card.getBoundingClientRect();
  const target = dialog.getBoundingClientRect();
  return `translate(${source.left - target.left}px, ${source.top - target.top}px) scale(${source.width / target.width}, ${source.height / target.height})`;
}

function SceneActions({
  data,
  detail = false,
}: {
  data: CardData;
  detail?: boolean;
}) {
  const { id, title } = data.scene;
  return (
    <div
      className="scene-actions nodrag nopan"
      onClick={(event) => event.stopPropagation()}
    >
      <CopyButton variant="primary" copy={() => data.copy(id, 'continue')}>
        <ArrowUpRight size={14} aria-hidden="true" /> Continue in Rehearsal
      </CopyButton>
      <CopyButton
        aria-label={`Copy edit prompt for ${title}`}
        copy={() => data.copy(id, 'edit')}
      >
        <PencilLine size={14} aria-hidden="true" /> Edit
      </CopyButton>
      {detail && data.developmentStarted && (
        <CopyButton
          aria-label="Copy in-game scene review prompt"
          copy={() => data.copy(id, 'review-game')}
        >
          <Eye size={15} aria-hidden="true" /> In-game review
        </CopyButton>
      )}
      {detail && (
        <CopyButton
          aria-label="Copy scene status resync prompt"
          copy={() => data.copy(id, 'resync-status')}
        >
          <RefreshCw size={14} aria-hidden="true" /> Resync status
        </CopyButton>
      )}
    </div>
  );
}

function SceneDialog({
  data,
  title,
  number,
  origin,
  disclosure,
  cover,
  close,
  children,
}: {
  data: CardData;
  title: string;
  number: string;
  origin: { current: HTMLElement | null };
  disclosure: { current: HTMLButtonElement | null };
  cover?: string;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const movement = useRef<Animation | null>(null);
  const closing = useRef(false);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    movement.current = element.animate(
      [
        { transform: cardTransform(element, origin.current) },
        { transform: 'none' },
      ],
      { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
    return () => movement.current?.cancel();
  }, [origin]);

  function collapse() {
    if (closing.current || !dialog.current) return;
    const element = dialog.current;
    closing.current = true;
    const current = getComputedStyle(element).transform;
    movement.current?.cancel();
    element.dataset.collapsing = '';
    const animation = element.animate(
      [
        { transform: current },
        { transform: cardTransform(element, origin.current) },
      ],
      { duration: 220, easing: 'cubic-bezier(.5,0,.75,.4)', fill: 'forwards' },
    );
    movement.current = animation;
    void animation.finished.then(close, () => {});
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) collapse();
      }}
    >
      <DialogContent
        ref={dialog}
        className="scene-production-dialog scene-detail nodrag nopan nowheel"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          disclosure.current?.focus();
        }}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <GlassClose aria-label="Close scene details" />
        <div className="scene-production-body">
          <div className="scene-production-cover">
            {cover && <img src={cover} alt="" />}
          </div>
          <header>
            <div className="scene-dialog-meta">
              <span className="scene-number">{number}</span>
              <SceneStatusChip
                scene={data.scene}
                development={data.development}
              />
            </div>
            <DialogTitle aria-label={data.scene.title}>{title}</DialogTitle>
          </header>
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SceneSummary({ data }: { data: CardData }) {
  const { gates, workflow, development, scene } = data;
  const draft = [...(scene.rehearsalEvents ?? [])]
    .reverse()
    .find((event) => event.kind === 'draft');
  const checklist = gates?.checklist ?? gates?.recorded?.checklist;
  const assets = gates?.assets.length ? gates.assets : gates?.recorded?.assets;
  const tiles = [];
  if (checklist || draft) {
    const live = gates?.rehearsal === 'approved';
    tiles.push({ title: 'Rehearsal checklist', total: 1, done: live ? 1 : 0 });
  }
  if (assets?.length) {
    tiles.push({
      title: 'Foundry pieces',
      total: assets.length,
      done: assets.filter((asset) => asset.revisionId && !asset.stale).length,
    });
  } else if (workflow?.entries.length) {
    tiles.push({
      title: 'Foundry pieces',
      total: workflow.entries.length,
      done: workflow.entries.filter((entry) => !!entry.source && !entry.issue)
        .length,
    });
  }
  if (development?.slices.length) {
    tiles.push({
      title: 'Development slices',
      total: development.slices.length,
      done: development.slices.filter(({ status }) => status === 'verified')
        .length,
    });
  }
  if (!tiles.length) return null;
  return (
    <div className="scene-summary">
      {tiles.map(({ title, total, done }) => (
        <section key={title} className="summary-tile">
          <span className="summary-label">{title}</span>
          <strong>
            {done} <span>/ {total}</span>
          </strong>
          <div className="summary-segments" aria-hidden="true">
            {Array.from({ length: Math.min(total, 24) }, (_, i) => (
              <i
                key={i}
                data-complete={
                  i < Math.round((done / total) * Math.min(total, 24)) ||
                  undefined
                }
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function FoundryAcceptance({ workflow }: { workflow: WorkflowStatus }) {
  return (
    <section className="orchestration-manifest">
      <h3>Foundry acceptance for earlier selections</h3>
      <p className="workflow-live" data-live={workflow.live}>
        {workflow.live ? (
          <Check size={14} aria-hidden="true" />
        ) : (
          <CircleAlert size={14} aria-hidden="true" />
        )}
        {workflow.live
          ? 'Live from Mesh Foundry'
          : `Not live · ${workflow.reason ?? 'Showing the last recorded state.'}`}
      </p>
      {workflow.libraryId && (
        <p>
          Library <code>{workflow.libraryId}</code>
        </p>
      )}
      {workflow.entries.length > 0 && (
        <ul>
          {workflow.entries.map((entry, index) => (
            <li key={index}>
              <strong>{entry.name}</strong>
              {entry.source ? (
                <p>
                  <code>
                    {entry.source.assetId} / {entry.source.revisionId}
                  </code>
                </p>
              ) : (
                <p>{entry.issue}</p>
              )}
              {entry.ownerResolved && <p>Historical owner resolution</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
