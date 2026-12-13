import type { GateState, SceneGateStatus } from '../shared/scene-gates';
import {
  developmentLabels,
  developmentTargetKey,
  isSettled,
} from '../shared/development';
import { WaiveChecks } from './DevelopmentDecisions';
import type { CardData } from './SceneCard';

export function DevelopmentAction({ data }: { data: CardData }) {
  const target = data.development;
  if (!target) return null;
  const { next, reviewed } = target;
  const prerequisite = next.prerequisite;
  const pickup =
    prerequisite?.sceneIds.find((id) => id !== data.scene.id) ??
    prerequisite?.sceneIds[0];
  const action =
    next.status === 'planned' && !next.latest
      ? 'Copy start development prompt'
      : 'Copy continue development prompt';
  return (
    <section
      className="scene-progress-action scene-asset-action nodrag"
      aria-label="Development next action"
      onClick={(event) => event.stopPropagation()}
    >
      <p>
        <strong>
          {!reviewed
            ? 'Plan needs review'
            : prerequisite
              ? 'Blocked'
              : developmentLabels[next.status]}
        </strong>{' '}
        · {next.name}
      </p>
      {!reviewed ? (
        <p>Use Copy review development plan prompt in Project actions.</p>
      ) : prerequisite && pickup ? (
        <>
          <p>Waiting for {prerequisite.name}</p>
          <button onClick={() => data.openScene(pickup, prerequisite.id)}>
            Open {data.sceneTitles[pickup]}
          </button>
        </>
      ) : next.status !== 'verified' ? (
        <button
          onClick={() =>
            data.copy(
              data.scene.id,
              'development',
              developmentTargetKey(target),
              next.id,
            )
          }
        >
          {action}
        </button>
      ) : null}
    </section>
  );
}

export function DevelopmentDetails({ data }: { data: CardData }) {
  if (!data.development) return null;
  const { slices, next, planRevision } = data.development;
  return (
    <section className="scene-development-details">
      <h3>Development slices</h3>
      {slices.map(
        ({
          id,
          name,
          status,
          latest,
          latestIsCurrent,
          prerequisite,
          skipped,
          lastClaimId,
        }) => (
          <details key={id} className="nodrag">
            <summary>
              {name} · {developmentLabels[status]}
            </summary>
            {prerequisite && <p>Waiting for {prerequisite.name}.</p>}
            {!data.modeProject.archived &&
              data.development?.reviewed &&
              id !== next.id &&
              !prerequisite &&
              !isSettled(status) && (
                <button
                  className="scene-inline-action nodrag"
                  onClick={() => data.openScene(data.scene.id, id)}
                >
                  Select {name}
                </button>
              )}
            {latest ? (
              <>
                {!latestIsCurrent && (
                  <p>Earlier plan evidence · Recheck under the current plan.</p>
                )}
                <p>
                  <strong>Changed:</strong> {latest.checkpoint.changed}
                </p>
                <p>
                  <strong>Remaining:</strong> {latest.checkpoint.remaining}
                </p>
                <p>
                  <strong>Resume:</strong> {latest.checkpoint.resume}
                </p>
                {latest.checkpoint.blocker && (
                  <p>
                    <strong>Blocker:</strong> {latest.checkpoint.blocker}
                  </p>
                )}
                <p>
                  <strong>Verification:</strong>{' '}
                  {latest.checkpoint.evidence.length
                    ? latest.checkpoint.evidence.join('; ')
                    : 'No evidence saved'}
                </p>
              </>
            ) : (
              <p>
                {id === next.id
                  ? 'No checkpoint yet.'
                  : 'No development evidence saved.'}
              </p>
            )}
            {skipped.length > 0 && (
              <>
                <p>
                  <strong>Skipped by owner, not passed:</strong>
                </p>
                <ul>
                  {skipped.map(({ check, reason }, index) => (
                    <li key={index}>
                      {check}: {reason}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!data.modeProject.archived &&
              data.development?.reviewed &&
              !prerequisite &&
              lastClaimId &&
              (status === 'needs-verification' || status === 'blocked') && (
                <WaiveChecks
                  projectId={data.modeProject.id}
                  planRevision={planRevision}
                  sliceId={id}
                  claimId={lastClaimId}
                />
              )}
          </details>
        ),
      )}
    </section>
  );
}

export function ExternalRevision({
  link,
  children,
}: {
  link?: string;
  children: React.ReactNode;
}) {
  return link && /^https?:\/\//i.test(link) ? (
    <a href={link} target="_blank" rel="noreferrer" className="nodrag">
      {children}
    </a>
  ) : (
    <span>{children} · Link unavailable</span>
  );
}

export function SceneStatusResync({ data }: { data: CardData }) {
  const { scene, rehearsalInputRevision } = data;
  return (
    <div className="scene-status-resync">
      <button
        type="button"
        className="studio-copy-action nodrag"
        onClick={() => data.copy(scene.id, 'resync-status')}
      >
        Copy scene status resync prompt
      </button>
      {scene.statusReport && (
        <details>
          <summary>
            Last resync ·{' '}
            <time dateTime={scene.statusReport.checkedAt}>
              {new Date(scene.statusReport.checkedAt).toLocaleString()}
            </time>
            {scene.statusReport.inputRevision !== rehearsalInputRevision &&
              ' · Storyboard inputs changed'}
          </summary>
          <dl>
            <dt>Foundry</dt>
            <dd>{scene.statusReport.foundry}</dd>
            <dt>Rehearsal</dt>
            <dd>{scene.statusReport.rehearsal}</dd>
            <dt>Implementation</dt>
            <dd>{scene.statusReport.implementation}</dd>
            <dt>Next</dt>
            <dd>{scene.statusReport.next}</dd>
          </dl>
        </details>
      )}
    </div>
  );
}

export function GameResume({ data }: { data: CardData }) {
  const { development } = data;
  const latest = development?.latest;
  const checkpoint = development?.next.latest;
  const slices = development?.slices ?? [];
  const blocker =
    development?.next.prerequisite?.name ??
    (development?.next.latestIsCurrent && development.next.status === 'blocked'
      ? checkpoint?.checkpoint.blocker
      : undefined);
  return (
    <section className="game-resume">
      <div className="game-resume-summary">
        <h3>Where you left off</h3>
        <p className="game-resume-result">
          {latest &&
          !slices.find(({ id }) => id === latest.sliceId)?.latestIsCurrent
            ? 'Earlier plan · '
            : ''}
          {latest?.checkpoint.changed ?? 'No development checkpoint saved yet.'}
        </p>
        {blocker && (
          <p>
            <strong>Blocker</strong> · {blocker}
          </p>
        )}
        {checkpoint && development?.next.latestIsCurrent && (
          <p>Resume · {checkpoint.checkpoint.resume}</p>
        )}
        {!data.modeProject.archived && <SceneStatusResync data={data} />}
      </div>
      <dl className="game-progress">
        <div>
          <dt>Implementation</dt>
          <dd>
            {slices.length
              ? `${slices.filter((slice) => slice.status === 'verified').length} of ${slices.length} slices verified${slices.some((slice) => slice.status === 'accepted-with-skips') ? `, ${slices.filter((slice) => slice.status === 'accepted-with-skips').length} accepted with skips` : ''}`
              : 'No development slices mapped'}
            {slices.length > 0 && (
              <StudioProgress
                label="Implementation"
                value={
                  slices.filter((slice) => slice.status === 'verified').length
                }
                max={slices.length}
              />
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
function StudioProgress({
  label,
  value,
  max,
}: {
  label: string;
  value: number;
  max: number;
}) {
  return (
    <div
      className="studio-progress-track"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuenow={value}
      aria-valuemax={max}
    >
      <span style={{ width: `${(value / max) * 100}%` }} />
    </div>
  );
}

const gateLabels: Record<GateState, string> = {
  'not-required': 'Not required',
  pending: 'Pending',
  approved: 'Approved',
  requested: 'Requested',
  accepted: 'Accepted',
  stale: 'Stale',
  'not-live': 'Not live',
};

export function SceneGatesPanel({
  status,
}: {
  status?: SceneGateStatus | null;
}) {
  return (
    <section className="scene-rehearsal-brief">
      <h3>Scene prerequisites</h3>
      {status ? (
        <>
          <dl className="game-progress">
            <div>
              <dt>Rehearsal checklist</dt>
              <dd>{gateLabels[status.rehearsal]}</dd>
            </div>
            <div>
              <dt>Foundry assets</dt>
              <dd>{gateLabels[status.foundry]}</dd>
            </div>
          </dl>
          {status.message && (
            <p>
              {status.mode === 'development' && 'Advisory · '}
              {status.message}
            </p>
          )}
          {status.assets.length > 0 && (
            <ul>
              {status.assets.map((asset) => (
                <li key={asset.assetId}>
                  {asset.assetId} ·{' '}
                  {asset.revisionId ??
                    (asset.stale
                      ? 'Stale'
                      : asset.requestId
                        ? 'Requested'
                        : 'Pending')}
                </li>
              ))}
            </ul>
          )}
          {status.recorded && (
            <details>
              <summary>Last recorded evidence · Not live</summary>
              <p>Checked {status.recorded.readAt}</p>
              {status.recorded.checklist && (
                <p>Checklist {status.recorded.checklist.revision}</p>
              )}
              {status.recorded.assets.map((asset) => (
                <p key={asset.assetId}>
                  {asset.assetId} ·{' '}
                  {asset.revisionId ?? 'Acceptance unverified'}
                </p>
              ))}
            </details>
          )}
        </>
      ) : (
        <p>
          {status === null
            ? 'Not live · Could not check scene prerequisites.'
            : 'Checking Rehearsal and Foundry…'}
        </p>
      )}
    </section>
  );
}
