import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  checklistDigest,
  readChecklist,
  type Checklist,
} from '../server/checklist.js';
import { matchChecklistAssets } from '../server/foundry.js';
import { SceneGates } from '../server/scene-gates.js';
import { Store, StudioError } from '../server/store.js';
import type { BatchData } from '../shared/schema.js';

const firstDigest = 'sha256:' + 'a'.repeat(64);
const secondDigest = 'sha256:' + 'b'.repeat(64);
const draftId = 'd'.repeat(64);
const target = { loomProjectId: 'loom', storyboardId: 'loom', sceneId: 'room' };
const snapshot: Checklist = {
  format: 'scene-rehearsal-approved-checklist',
  version: 1,
  source: {
    ...target,
    draftId,
    loomContentRevision: 1,
    sceneRevision: 1,
    checklistRevision: 2,
    contentDigest: secondDigest,
  },
  approval: { approvedAt: '2026-11-25T00:00:00Z' },
  items: [{ type: 'asset', id: 'chair-item', assetId: 'chair' }],
  specDigest: firstDigest,
};

test('C2 canonical digest matches published vectors', () => {
  for (const [body, expected] of [
    [
      { z: 2, a: true },
      'da052c406337c760913b699171f5fbe76c74cc8f0cc22403e1a44a6229f8fe3f',
    ],
    [
      {
        items: [{ z: 'café ☕', a: [2, null, false] }],
        approval: { approvedAt: '2026-11-25T00:00:00.000Z' },
      },
      'eb1afc3f65b686df4b8ee84c61e9eb046a50d17cff1a934f59cbe320ee1e8c3d',
    ],
    [
      { '2': -0, '10': 0.0000001, é: [1e21, 0.3] },
      '1a8914335224e5383781ac8e840d07063e053edfaca3b9539b610b0841da46fc',
    ],
  ] as const)
    assert.equal(checklistDigest(body), 'sha256:' + expected);
});

test('Rehearsal picks the exact named draft, revalidates a changed digest and rejects tampered specs', async () => {
  const { specDigest: _, ...body } = snapshot;
  const spec = { ...body, specDigest: checklistDigest(body) };
  const calls: string[][] = [];
  let tampered = false;
  let reopened = false;
  const run = async (args: string[]) => {
    calls.push(args);
    if (args[0] === 'list')
      return {
        code: 0,
        body: {
          drafts: [
            { key: 'loom/copy/room', digest: 'c'.repeat(64), rev: 1 },
            { key: 'loom/loom/room', digest: draftId, rev: 1 },
          ],
        },
      };
    if (args[0] === 'read')
      return {
        code: 0,
        body: {
          digest: draftId,
          draftRev: 1,
          scene: { version: 3, plan: snapshot.source },
          checklistReview: { checklistRevision: 2 },
        },
      };
    if (reopened) return { code: 4, body: { code: 'CHECKLIST_UNAPPROVED' } };
    if (args[2] === '--expect')
      return {
        code: 3,
        body: {
          check: { expected: firstDigest, current: secondDigest, stale: true },
        },
      };
    return { code: 0, body: tampered ? { ...spec, extra: true } : spec };
  };
  assert.deepEqual(await readChecklist(target, firstDigest, run), {
    snapshot: spec,
  });
  assert.deepEqual(calls, [
    ['list'],
    ['read', draftId],
    ['spec', draftId, '--expect', firstDigest],
    ['spec', draftId],
  ]);
  tampered = true;
  await assert.rejects(
    readChecklist(target, undefined, run),
    /failed validation/,
  );
  reopened = true;
  assert.deepEqual(await readChecklist(target, firstDigest, run), {
    pending: true,
    reopened: true,
  });
});

test('Foundry requires each exact current request and owner-accepted 3D pin or carry-forward', () => {
  const current = {
    loomStoryboardId: 'loom',
    sceneId: 'room',
    checklistRevision: 2,
    digest: secondDigest,
  };
  const previous = { ...current, checklistRevision: 1, digest: firstDigest };
  const request = {
    id: 'current',
    assetId: 'chair',
    itemId: 'chair-item',
    sourceChecklist: current,
  };
  const older = { ...request, id: 'older', sourceChecklist: previous };
  const model = {
    id: 'old-model',
    assetId: 'chair',
    stage: 'model' as const,
    files: [{ kind: 'model' }],
    fixture: false,
    conceptRequestId: 'older',
    sourceChecklist: previous,
  };
  const library = {
    id: 'foundry',
    assets: [],
    conceptRequests: [older, request],
    checklistCarries: [],
    accepted: { chair: model.id },
    acceptance: [],
    revisions: [model],
  };
  assert.deepEqual(matchChecklistAssets(snapshot, library), [
    {
      assetId: 'chair',
      requestId: 'current',
      revisionId: undefined,
      stale: true,
    },
  ]);
  const carries = [{ requestId: 'current', revisionId: model.id }];
  assert.equal(
    matchChecklistAssets(snapshot, { ...library, checklistCarries: carries })[0]
      .revisionId,
    model.id,
  );
  const latest = {
    ...model,
    id: 'latest',
    conceptRequestId: 'current',
    sourceChecklist: current,
  };
  const withOtherAsset = {
    ...snapshot,
    items: [
      ...snapshot.items,
      { type: 'asset' as const, id: 'desk-item', assetId: 'desk' },
    ],
  };
  const result = matchChecklistAssets(withOtherAsset, {
    ...library,
    revisions: [model, latest],
    accepted: { chair: latest.id },
  });
  assert.equal(result[0].revisionId, 'latest');
  assert.equal(result[1].revisionId, undefined);
  assert.equal(result[1].stale, true);
});

test('guarded starts use exact scene revisions, fail strict on outages and advise in development', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'loom-scene-gates-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let rehearsal: 'approved' | 'reopened' | 'down' = 'approved';
  let foundry: 'accepted' | 'down' = 'accepted';
  let current = snapshot;
  const gates = new SceneGates(
    async () => {
      if (rehearsal === 'down') throw Error('unavailable');
      if (rehearsal === 'reopened') return { pending: true, reopened: true };
      return { snapshot: current };
    },
    async () => {
      if (foundry === 'down') throw Error('unavailable');
      return [
        {
          assetId: 'chair',
          requestId: 'request',
          revisionId: 'model',
          stale: false,
        },
      ];
    },
  );
  const store = new Store(root, gates);
  await store.create({ id: 'loom', title: 'Fixture' });
  await store.settings('loom', { meshFoundryEnabled: true });
  const apply = (
    revision: number,
    operations: BatchData['operations'],
    dryRun = false,
  ) =>
    store.apply(
      {
        schemaVersion: 1,
        projectId: 'loom',
        expectedContentRevision: revision,
        requestId: 'fixture-' + revision,
        operations,
      },
      dryRun,
    );
  const scene = (id: string) => ({
    id,
    title: id,
    description: 'Test',
    notes: '',
    supportingAssetIds: [],
  });
  await apply(0, [
    { type: 'scene.create', scene: scene('room') },
    { type: 'scene.create', scene: scene('other') },
  ]);
  const copy = await store.createStoryboard('loom', { name: 'Variant' });
  assert.equal(copy.contentRevision, 0);
  assert.equal(copy.sceneInputRevisions, undefined);
  await apply(1, [
    {
      type: 'scene.patch',
      id: 'other',
      changes: { notes: 'Updated elsewhere' },
    },
  ]);
  assert.equal((await store.sceneGates('loom', 'room')).rehearsal, 'approved');

  // Model a legacy storyboard saved after an edit unrelated to this checklist.
  const projectFile = join(root, 'projects', 'loom', 'project.json');
  const legacy = JSON.parse(await readFile(projectFile, 'utf8'));
  delete legacy.sceneInputRevisions;
  assert.equal(legacy.rehearsalInputRevision, 2);
  await writeFile(projectFile, JSON.stringify(legacy));
  assert.equal((await store.sceneGates('loom', 'room')).rehearsal, 'approved');

  delete legacy.rehearsalInputRevision;
  await writeFile(projectFile, JSON.stringify(legacy));
  assert.equal((await store.sceneGates('loom', 'room')).rehearsal, 'approved');
  await apply(2, [
    {
      type: 'scene.patch',
      id: 'other',
      changes: { notes: 'Edited again on the legacy storyboard' },
    },
  ]);
  assert.equal((await store.sceneGates('loom', 'room')).foundry, 'accepted');
  foundry = 'down';
  const fallback = await store.sceneGates('loom', 'room');
  assert.equal(fallback.foundry, 'not-live');
  assert.equal(fallback.recorded?.assets[0].revisionId, 'model');
  assert.equal(fallback.blocked, true);
  rehearsal = 'reopened';
  assert.equal((await store.sceneGates('loom', 'room')).foundry, 'stale');
  rehearsal = 'approved';
  foundry = 'accepted';
  await apply(3, [
    { type: 'scene.patch', id: 'room', changes: { notes: 'New scene intent' } },
  ]);
  assert.equal((await store.sceneGates('loom', 'room')).rehearsal, 'stale');
  current = {
    ...snapshot,
    source: { ...snapshot.source, loomContentRevision: 4 },
    items: [],
  };
  assert.equal((await store.sceneGates('loom', 'room')).foundry, 'accepted');
  await apply(4, [
    {
      type: 'development.plan.set',
      plan: {
        repository: '/tmp/fixture/.git',
        files: [{ path: 'plan.md', sha256: 'a'.repeat(64) }],
        slices: [
          {
            id: 'room-slice',
            name: 'Room',
            sceneIds: ['room'],
            dependencies: [],
          },
        ],
      },
    },
  ]);
  await apply(5, [
    {
      type: 'development.plan.review',
      planRevision: 5,
      review: { verdict: 'ready', evidence: 'Reviewed the plan.' },
    },
  ]);
  const start = [
    {
      type: 'development.start',
      planRevision: 5,
      sceneId: 'room',
      sliceId: 'room-slice',
      afterClaimId: null,
      claimId: 'claim',
    },
  ] satisfies BatchData['operations'];
  rehearsal = 'down';
  const blocked = (error: unknown) =>
    error instanceof StudioError && error.code === 'SCENE_GATE_BLOCKED';
  await assert.rejects(apply(6, start, true), blocked);
  const projectMode = await store.developmentMode('loom');
  await store.developmentMode('loom', undefined, {
    enabled: true,
    expectedVersion: projectMode.version,
  });
  assert.match((await apply(6, start, true)).warnings[0], /Not live/);
  const sceneMode = await store.developmentMode('loom', 'room');
  await store.developmentMode('loom', 'room', {
    enabled: true,
    expectedVersion: sceneMode.version,
  });
  await assert.rejects(apply(6, start), blocked);
  rehearsal = 'approved';
  assert.equal((await apply(6, start)).contentRevision, 7);
});
