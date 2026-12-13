import {
  Fragment,
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Handle,
  Position,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, PencilLine, ChevronDown, Shapes, X } from 'lucide-react';
import type { ProjectData, SceneData } from '../shared/schema';
import type { SceneCopyAction, WorkflowStatus } from './api';
import type { SceneGateStatus } from '../shared/scene-gates';
import type { sceneDevelopment } from '../shared/development';
import {
  DevelopmentAction,
  DevelopmentDetails,
  ExternalRevision,
  GameResume,
  SceneStatusResync,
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
    report?: (message: string) => void,
  ) => void;
};
export type SceneNode = Node<CardData, 'scene'>;
export const SceneCard = memo(function SceneCard({
  id,
  data,
  selected,
}: NodeProps<SceneNode>) {
  const update = useUpdateNodeInternals();
  const card = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState('');
  const detailData: CardData =
    data.production && data.expanded
      ? {
          ...data,
          copy: (sceneId, action, key, sliceId) =>
            data.copy(sceneId, action, key, sliceId, setNotice),
        }
      : data;
  const { mainAssetId, description, rehearsalBrief } = data.scene;
  const hasNumberedTitle = /^[1-9]\d*(?:\.[1-9]\d*)* — \S/.test(
    data.scene.title,
  );
  const fallbackNumber = hasNumberedTitle
    ? ''
    : String(data.number).padStart(2, '0');
  const image = (assetId: string, thumbnail = true) =>
    `/api/projects/${data.projectId}/assets/${assetId}${thumbnail ? '?thumbnail=true' : ''}`;
  const archived = data.modeProject.archived;
  const details = data.expanded ? (
    <div className="scene-detail-inner">
      {!archived && (
        <DevelopmentModeControl project={data.modeProject} sceneId={id} />
      )}
      {!archived && data.production && (
        <button
          type="button"
          className="studio-copy-action nodrag"
          onClick={() => detailData.copy(id, 'rehearsal-draft')}
        >
          <Shapes size={15} aria-hidden="true" /> Copy rehearsal draft prompt
        </button>
      )}
      {!archived && data.developmentStarted && (
        <button
          type="button"
          className="studio-copy-action nodrag"
          onClick={() => detailData.copy(id, 'review-game')}
        >
          <ArrowUpRight size={15} aria-hidden="true" /> Copy in-game scene
          review prompt
        </button>
      )}
      {data.production && <GameResume data={detailData} />}
      {data.production && !archived && <DevelopmentAction data={detailData} />}
      {!archived && data.modeProject.meshFoundryEnabled && (
        <SceneGatesPanel status={data.gates} />
      )}
      {data.modeProject.meshFoundryEnabled && data.workflow && (
        <FoundryAcceptance workflow={data.workflow} />
      )}
      {!archived && !data.production && <SceneStatusResync data={detailData} />}
      <DevelopmentDetails data={detailData} />
      <p>{data.scene.description}</p>
      {data.scene.notes && (
        <section>
          <h3>Creative notes</h3>
          <p>{data.scene.notes}</p>
        </section>
      )}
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
                    Overrides rejection {event.ownerOverride.rejectionEventId}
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
      className={`scene-card ${selected ? 'is-selected' : ''} ${data.expanded && !data.production ? 'is-open' : ''} ${data.recent ? 'is-recent' : ''}`}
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
          {fallbackNumber && (
            <span className="scene-number">{fallbackNumber}</span>
          )}
          {data.recent && <span className="scene-updated">Updated</span>}
        </div>
      ) : (
        <div className="scene-text-meta">
          <span>{fallbackNumber && `${fallbackNumber} · `}Text scene</span>
          {data.recent && <span>Updated</span>}
        </div>
      )}
      <div className="scene-heading">
        <h2>{data.scene.title}</h2>
        <button
          className="icon-button nodrag"
          aria-label={`${data.expanded ? 'Collapse' : 'Open'} ${data.scene.title}`}
          aria-expanded={data.expanded}
          onClick={(e) => {
            e.stopPropagation();
            data.toggle(id);
          }}
        >
          <ChevronDown size={17} className={data.expanded ? 'rotated' : ''} />
        </button>
      </div>
      {!mainAssetId && (!data.expanded || data.production) && description && (
        <p className="scene-text-preview">{description}</p>
      )}
      {!archived && <DevelopmentAction data={data} />}
      {!archived && (
        <div className="scene-asset-action nodrag">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              data.copy(id, 'rehearsal-draft');
            }}
          >
            <Shapes size={14} aria-hidden="true" /> Copy rehearsal draft prompt
          </button>
        </div>
      )}
      {data.production && data.expanded && (
        <SceneDialog
          title={data.scene.title}
          origin={card}
          cover={mainAssetId ? image(mainAssetId) : undefined}
          close={() => {
            setNotice('');
            data.toggle(id);
          }}
          notice={notice}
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
      {!archived && (
        <div className="scene-actions nodrag scene-actions-last">
          <button
            onClick={(e) => {
              e.stopPropagation();
              data.copy(id, 'continue');
            }}
            title="Copy a prompt to continue from this scene"
          >
            <ArrowUpRight size={14} /> Continue from here
          </button>
          <button
            aria-label={`Copy edit prompt for ${data.scene.title}`}
            onClick={(e) => {
              e.stopPropagation();
              data.copy(id, 'edit');
            }}
            title="Copy a prompt to revise this scene"
          >
            <PencilLine size={14} /> Edit
          </button>
        </div>
      )}
    </article>
  );
});

function cardTransform(dialog: HTMLElement, card: HTMLElement | null) {
  if (!card) return 'translateY(16px) scale(.96)';
  const source = card.getBoundingClientRect();
  const target = dialog.getBoundingClientRect();
  return `translate(${source.left - target.left}px, ${source.top - target.top}px) scale(${source.width / target.width}, ${source.height / target.height})`;
}

function SceneDialog({
  title,
  origin,
  cover,
  close,
  notice,
  children,
}: {
  title: string;
  origin: { current: HTMLElement | null };
  cover?: string;
  close: () => void;
  notice: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const motion = useRef<Animation | null>(null);
  const closing = useRef(false);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    motion.current = element.animate(
      [
        { transform: cardTransform(element, origin.current) },
        { transform: 'none' },
      ],
      { duration: 320, easing: 'cubic-bezier(.22,.8,.24,1)' },
    );
    const source = origin.current;
    source?.classList.add('scene-card-expanded-away');
    return () => {
      motion.current?.cancel();
      source?.classList.remove('scene-card-expanded-away');
      element.close();
    };
  }, [origin]);

  function collapse() {
    if (closing.current) return;
    const element = dialog.current!;
    closing.current = true;
    const current = getComputedStyle(element).transform;
    motion.current?.cancel();
    element.dataset.collapsing = '';
    const animation = element.animate(
      [
        { transform: current },
        { transform: cardTransform(element, origin.current) },
      ],
      { duration: 220, easing: 'cubic-bezier(.5,0,.75,.4)', fill: 'forwards' },
    );
    motion.current = animation;
    void animation.finished.then(close, () => {});
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="scene-production-dialog scene-detail"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        collapse();
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <header>
        <h2>{title}</h2>
        <button
          className="icon-button"
          aria-label="Close scene details"
          onClick={collapse}
        >
          <X size={20} />
        </button>
      </header>
      <div className="scene-production-body">
        {cover && <img className="scene-production-cover" src={cover} alt="" />}
        {children}
      </div>
      {notice && (
        <div role="status" className="scene-production-notice">
          {notice}
        </div>
      )}
    </dialog>,
    document.body,
  );
}

function FoundryAcceptance({ workflow }: { workflow: WorkflowStatus }) {
  return (
    <section className="orchestration-manifest">
      <h3>Foundry acceptance for earlier selections</h3>
      <p className="workflow-live" data-live={workflow.live}>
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
