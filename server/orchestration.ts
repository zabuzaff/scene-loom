import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  orchestrationState,
  type EffectiveEntry,
  type OrchestrationAction,
} from '../shared/orchestration.js';
import type { ProjectData, SceneData } from '../shared/schema.js';
import { readSelectedAcceptances } from './foundry.js';
import { fail, StudioError } from './store.js';

export function linkedLibrary(project: ProjectData, scene: SceneData) {
  const selected =
    scene.selectedAssets ??
    scene.rehearsalBrief?.assets.filter(
      (asset) => asset.decision !== 'leave out',
    ) ??
    [];
  const saved = new Set(
    selected.flatMap((asset) => (asset.source ? [asset.source.libraryId] : [])),
  );
  if (saved.size > 1)
    fail(
      'AMBIGUOUS_LIBRARY',
      'Selected sources point to multiple Foundry libraries.',
      409,
    );
  const owner = project.storyboard?.projectId ?? project.id;
  return (
    [...saved][0] ??
    'scene-loom-' + createHash('sha256').update(owner).digest('hex')
  );
}

export async function acceptancePreview(
  project: ProjectData,
  scene: SceneData,
) {
  if (!scene.selectedAssets && !scene.rehearsalBrief)
    fail(
      'SELECTION_REQUIRED',
      'This scene has no historical asset selections.',
      409,
    );
  const libraryId = linkedLibrary(project, scene);
  const inputRevision =
    project.rehearsalInputRevision ?? project.contentRevision;
  const previous = orchestrationState(
    scene.rehearsalEvents,
    inputRevision,
  ).sync;
  const entries = await readSelectedAcceptances(
    scene,
    libraryId,
    previous?.entries,
  ).catch(() =>
    fail(
      'FOUNDRY_UNAVAILABLE',
      'Could not read the exact linked Foundry library.',
      503,
    ),
  );
  return { libraryId, inputRevision, entries };
}

export type WorkflowAction = OrchestrationAction;
export type WorkflowStatus = {
  // true when entries were read from Foundry just now, false when they are
  // the last recorded snapshot because Foundry could not be read.
  live: boolean;
  readAt: string;
  reason?: string;
  // true only when Foundry itself could not be reached or read.
  unreachable?: boolean;
  libraryId?: string;
  entries: EffectiveEntry[];
  recorded: EffectiveEntry[];
  drifted: boolean;
  current: boolean;
  next: OrchestrationAction | 'resolve';
  action: WorkflowAction;
};

// The authoritative answer to "what does this scene need next". Foundry's
// current acceptance wins over the stored snapshot, which stays as evidence.
// When Foundry cannot be read the answer degrades to the snapshot and says
// so; it never throws and never blocks the owner.
export async function workflowStatus(
  project: ProjectData,
  scene: SceneData,
): Promise<WorkflowStatus> {
  const inputRevision =
    project.rehearsalInputRevision ?? project.contentRevision;
  const state = orchestrationState(scene.rehearsalEvents, inputRevision);
  const base = {
    readAt: new Date().toISOString(),
    recorded: state.entries,
    current: state.current,
  };
  const settle = (next: WorkflowStatus['next']) =>
    ({
      ...base,
      next,
      action: next === 'resolve' ? 'sync' : next,
    }) as const;
  let preview;
  try {
    preview = await acceptancePreview(project, scene);
  } catch (error) {
    const unreachable =
      !(error instanceof StudioError) || error.code === 'FOUNDRY_UNAVAILABLE';
    const reason = unreachable
      ? 'Mesh Foundry could not be read, so this shows the last recorded state.'
      : (error as StudioError).message;
    return {
      ...settle(state.next),
      live: false,
      unreachable,
      reason,
      entries: state.entries,
      drifted: false,
      libraryId: state.sync?.libraryId,
    };
  }
  const entries = preview.entries;
  const drifted =
    !!state.sync &&
    state.current &&
    (preview.libraryId !== state.sync.libraryId ||
      !isDeepStrictEqual(entries, state.sync.entries));
  const next = !state.sync || !state.current || drifted ? 'sync' : state.next;
  return {
    ...settle(next),
    live: true,
    entries,
    drifted,
    libraryId: preview.libraryId,
  };
}
