import type { SceneGateStatus } from '../shared/scene-gates.js';
import type { ProjectData } from '../shared/schema.js';
import { readChecklist } from './checklist.js';
import { readChecklistAssets } from './foundry.js';

export class SceneGates {
  private recorded = new Map<
    string,
    NonNullable<SceneGateStatus['recorded']>
  >();

  constructor(
    private readonly rehearsal = readChecklist,
    private readonly foundry = readChecklistAssets,
  ) {}

  async read(
    project: ProjectData,
    sceneId: string,
    mode: SceneGateStatus['mode'],
  ): Promise<SceneGateStatus> {
    const readAt = new Date().toISOString();
    const base = {
      readAt,
      mode,
      rehearsal: 'not-required',
      foundry: 'not-required',
      assets: [],
      blocked: false,
    } satisfies SceneGateStatus;
    if (!project.meshFoundryEnabled) return base;

    const key = project.id + '/' + sceneId;
    const previous = this.recorded.get(key);
    const status = (
      rehearsal: SceneGateStatus['rehearsal'],
      foundry: SceneGateStatus['foundry'],
      message?: string,
      checklist?: SceneGateStatus['checklist'],
      assets: SceneGateStatus['assets'] = [],
    ): SceneGateStatus => ({
      ...base,
      rehearsal,
      foundry,
      message,
      checklist,
      assets,
      blocked: mode === 'strict' && foundry !== 'accepted',
      recorded:
        rehearsal === 'not-live' || foundry === 'not-live'
          ? previous
          : undefined,
    });
    let result;
    try {
      result = await this.rehearsal(
        {
          loomProjectId: project.storyboard?.projectId ?? project.id,
          storyboardId: project.id,
          sceneId,
        },
        previous?.checklist?.digest,
      );
    } catch {
      return status(
        'not-live',
        'not-live',
        'Not live · Rehearsal could not be verified.',
      );
    }
    if ('pending' in result) {
      const stale = result.reopened || !!previous;
      return status(
        stale ? 'stale' : 'pending',
        stale ? 'stale' : 'pending',
        stale
          ? 'Rehearsal approval reopened. Finalize the current checklist.'
          : 'Finalize this scene’s checklist in Scene Rehearsal.',
      );
    }
    const { snapshot } = result;
    const checklist = {
      draftId: snapshot.source.draftId,
      revision: snapshot.source.checklistRevision,
      digest: snapshot.source.contentDigest,
    };
    // Older storyboards only track board-wide revisions, which cannot prove
    // that this scene changed.
    const basis = project.sceneInputRevisions?.[sceneId] ?? 0;
    if (
      snapshot.source.loomContentRevision < basis ||
      snapshot.source.loomContentRevision > project.contentRevision
    ) {
      return status(
        'stale',
        'stale',
        'The checklist targets an earlier or different Loom scene. Draft the current scene in Rehearsal.',
        checklist,
      );
    }
    let assets: SceneGateStatus['assets'] = [];
    try {
      if (snapshot.items.some((item) => item.type === 'asset'))
        assets = await this.foundry(snapshot);
    } catch {
      return status(
        'approved',
        'not-live',
        'Not live · Foundry acceptance could not be verified.',
        checklist,
      );
    }
    if (this.recorded.size >= 500 && !this.recorded.has(key)) {
      const oldest = this.recorded.keys().next().value;
      if (oldest) this.recorded.delete(oldest);
    }
    const latest = this.recorded.get(key);
    if (!latest || latest.readAt <= readAt)
      this.recorded.set(key, { readAt, checklist, assets });
    if (assets.every(({ revisionId }) => revisionId))
      return status('approved', 'accepted', undefined, checklist, assets);
    if (assets.some(({ stale }) => stale))
      return status(
        'approved',
        'stale',
        'Foundry work references an earlier checklist. Use the current checklist handoff.',
        checklist,
        assets,
      );
    if (assets.every(({ requestId }) => requestId))
      return status(
        'approved',
        'requested',
        'Accept the requested 3D revisions in Mesh Foundry.',
        checklist,
        assets,
      );
    return status(
      'approved',
      'pending',
      'Send the approved checklist to Mesh Foundry and request its remaining assets.',
      checklist,
      assets,
    );
  }
}
