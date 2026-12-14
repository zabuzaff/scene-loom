import { useState } from 'react';
import type { ProjectData } from '../shared/schema';
import { api } from './api';
import { Button } from '@/components/ui/button';

function useDecision(projectId: string) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function decide(decision: unknown) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await api(`projects/${projectId}/development/decision`, 'POST', decision);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return { saving, error, decide };
}

export function PlanEditDecision({ project }: { project: ProjectData }) {
  const { saving, error, decide } = useDecision(project.id);
  const development = project.development;
  const proposal = development?.proposal;
  if (!development || proposal?.fromRevision !== development.planRevision)
    return null;
  const before = new Map(
    development.plan.files.map(({ path, sha256 }) => [path, sha256]),
  );
  const after = new Set(proposal.files.map(({ path }) => path));
  const changes = [
    ...proposal.files
      .filter(({ path, sha256 }) => before.get(path) !== sha256)
      .map(({ path }) => `${before.has(path) ? 'Changed' : 'Added'} ${path}`),
    ...[...before.keys()]
      .filter((path) => !after.has(path))
      .map((path) => `No longer reviewed: ${path}`),
  ];
  const names = proposal.affectedSliceIds.map(
    (id) =>
      development.plan.slices.find((slice) => slice.id === id)?.name ?? id,
  );
  return (
    <section className="development-decision" aria-label="Proposed plan edit">
      <p>
        <strong>Proposed minor plan edit</strong>
      </p>
      <p>{proposal.summary}</p>
      <ul>
        {changes.map((change) => (
          <li key={change}>{change}</li>
        ))}
      </ul>
      <p>Slices to recheck: {names.length ? names.join(', ') : 'none'}</p>
      <p className="decision-note">
        Approving keeps Ready without a new independent review.
      </p>
      <div className="decision-actions">
        <Button
          variant="primary"
          disabled={saving}
          onClick={() =>
            void decide({ type: 'minor-edit.approve', proposalId: proposal.id })
          }
        >
          Approve minor edit
        </Button>
        <Button
          variant="ghost"
          disabled={saving}
          onClick={() =>
            void decide({ type: 'minor-edit.reject', proposalId: proposal.id })
          }
        >
          Reject
        </Button>
      </div>
      {error && (
        <p className="decision-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function WaiveChecks(target: {
  projectId: string;
  planRevision: number;
  sliceId: string;
  claimId: string;
}) {
  const { saving, error, decide } = useDecision(target.projectId);
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState('');
  const [reason, setReason] = useState('');
  if (!open)
    return (
      <button
        type="button"
        className="scene-inline-action nodrag"
        onClick={() => setOpen(true)}
      >
        Skip checks
      </button>
    );
  const { projectId: _, ...slice } = target;
  return (
    <form
      className="development-decision nodrag nowheel"
      onSubmit={(event) => {
        event.preventDefault();
        void decide({
          type: 'slice.waive',
          ...slice,
          waivers: [{ check, reason }],
        });
      }}
    >
      <label>
        <span>Checks being skipped</span>
        <textarea
          rows={2}
          placeholder="Which checks, e.g. the whole-host CPU gate"
          required
          maxLength={500}
          value={check}
          onChange={(event) => setCheck(event.target.value)}
        />
      </label>
      <label>
        <span>Reason</span>
        <textarea
          rows={3}
          placeholder="Why it is fine to move on without them"
          required
          maxLength={2000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <p className="decision-note">
        Recorded as skipped, not passed. Later slices can start.
      </p>
      <div className="decision-actions">
        <Button type="submit" variant="primary" disabled={saving}>
          Accept with skips
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {error && (
        <p className="decision-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
