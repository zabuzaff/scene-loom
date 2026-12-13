import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../server/app.js';

const libraryId =
  'scene-loom-' + createHash('sha256').update('test').digest('hex');
const source = { libraryId, assetId: 'desk', revisionId: 'model1' };
const digest = 'a'.repeat(64);
const historicalEvents = [
  {
    kind: 'fit',
    eventId: 'fit',
    requirementId: 'req',
    model: source,
    rehearsalRevisionId: 'old',
    verdict: 'pass',
    evidence: ['Measured fit.'],
  },
  {
    kind: 'orchestration',
    eventId: 'sync',
    record: {
      stage: 'sync',
      inputRevision: 1,
      libraryId,
      entries: [
        {
          name: 'Desk',
          required: true,
          issue: 'No matching asset in the linked library.',
        },
      ],
    },
  },
  {
    kind: 'orchestration',
    eventId: 'resolution',
    record: {
      stage: 'owner-resolution',
      syncId: 'sync',
      name: 'Desk',
      source,
      prior: { name: 'Desk', required: true },
    },
  },
  {
    kind: 'orchestration',
    eventId: 'draft',
    record: {
      stage: 'draft',
      builder: 'Builder',
      url: 'http://127.0.0.1:4331',
      draftId: digest,
      scenarioId: 'arrival',
    },
  },
  {
    kind: 'orchestration',
    eventId: 'game-review',
    record: {
      stage: 'game-review',
      draftId: digest,
      reviewer: 'Reviewer',
      build: 'build-one',
      route: '/room',
      verdict: 'ready',
      findings: ['Historical observation.'],
    },
  },
];

async function sandbox(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'scene-loom-workflow-'));
  const { app, store, token } = await createApp({ root, serve: false });
  const foundryRoot = join(root, 'foundry');
  const previous = process.env.MESH_FOUNDRY_DATA_DIR;
  process.env.MESH_FOUNDRY_DATA_DIR = foundryRoot;
  t.after(async () => {
    await app.close();
    if (previous === undefined) delete process.env.MESH_FOUNDRY_DATA_DIR;
    else process.env.MESH_FOUNDRY_DATA_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(foundryRoot);
  await writeFile(
    join(foundryRoot, 'runtime.json'),
    JSON.stringify({ url: 'http://127.0.0.1:4329', token: 'fixture' }),
  );
  const folder = join(root, 'projects/test');
  await mkdir(folder, { recursive: true });
  const file = join(folder, 'project.json');
  const scene = {
    id: 'room',
    title: 'Room',
    description: 'A room.',
    notes: '',
    supportingAssetIds: [],
  };
  const suggestion = {
    id: 'old-desk',
    name: 'Desk',
    description: 'A desk.',
    explanation: 'Legacy suggestion',
    sceneIds: ['room'],
  };
  await writeFile(
    file,
    JSON.stringify({
      schemaVersion: 1,
      id: 'test',
      title: 'Test world',
      contentRevision: 1,
      rehearsalInputRevision: 1,
      layoutRevision: 0,
      updatedAt: '2026-11-24T00:00:00Z',
      meshFoundryEnabled: true,
      scenes: [
        {
          ...scene,
          selectedAssets: [{ name: 'Desk', required: true }],
          rehearsalEvents: historicalEvents,
        },
      ],
      assetSuggestions: [suggestion],
      assets: {},
      positions: { room: { x: 0, y: 0 } },
      connections: [],
    }),
  );
  const headers = { host: '127.0.0.1:4318', authorization: `Bearer ${token}` };
  const request = async (path: string, payload?: object) =>
    app.inject({
      url: `/api/projects/test/${path}`,
      headers,
      ...(payload ? { method: 'POST', payload } : {}),
    });
  const batch = (operations: object[], expectedContentRevision = 1) => ({
    schemaVersion: 1,
    projectId: 'test',
    expectedContentRevision,
    requestId: 'change',
    operations,
  });
  return { store, file, scene, suggestion, request, batch };
}

test('retired writes are rejected while existing history loads and survives editing and copying', async (t) => {
  const s = await sandbox(t);
  const loaded = (await s.request('scenes/room')).json().data.scene;
  assert.deepEqual(loaded.rehearsalEvents, historicalEvents);
  const before = await readFile(s.file, 'utf8');
  const operations = [
    ...historicalEvents.map((event) => ({
      type: 'rehearsal.record',
      id: 'room',
      afterEventId: 'game-review',
      event,
    })),
    { type: 'scene.patch', id: 'room', changes: { selectedAssets: [] } },
    { type: 'scene.patch', id: 'room', changes: { rehearsalBrief: null } },
    { type: 'scene.patch', id: 'room', changes: { rehearsalEvents: [] } },
    {
      type: 'scene.create',
      scene: { ...s.scene, id: 'new-room', selectedAssets: [] },
    },
    { type: 'asset-suggestion.upsert', suggestion: s.suggestion },
    { type: 'asset-suggestion.retire', id: s.suggestion.id },
    {
      type: 'asset-suggestion.result.set',
      id: s.suggestion.id,
      result: source,
    },
  ];
  for (const operation of operations) {
    assert.equal(
      (await s.request('apply', s.batch([operation]))).statusCode,
      400,
    );
    assert.equal(
      (await s.request('apply?dryRun=true', s.batch([operation]))).statusCode,
      400,
    );
  }
  assert.equal(
    (await s.request('scenes/room/owner-resolution', { name: 'Desk' }))
      .statusCode,
    404,
  );
  assert.equal(
    (await s.request('scenes/room/card-action', { action: 'sync' })).statusCode,
    404,
  );
  assert.equal(await readFile(s.file, 'utf8'), before);

  const edited = await s.request(
    'apply',
    s.batch([
      { type: 'scene.patch', id: 'room', changes: { notes: 'New notes' } },
    ]),
  );
  assert.equal(edited.statusCode, 200);
  assert.deepEqual(
    (await s.store.read('test')).scenes[0].rehearsalEvents,
    historicalEvents,
  );
  const fork = await s.store.createStoryboard('test', {
    name: 'New direction',
  });
  assert.equal(fork.assetSuggestions, undefined);
  assert.equal(fork.scenes[0].rehearsalEvents, undefined);
  assert.equal(fork.scenes[0].selectedAssets, undefined);

  await s.store.apply({
    ...s.batch([{ type: 'scene.delete', id: 'room' }], 2),
    requestId: 'delete',
  });
  assert.deepEqual((await s.store.read('test')).assetSuggestions, [
    s.suggestion,
  ]);
  const backups = await s.store.backups('test');
  await s.store.restore('test', {
    backupId: backups[0],
    expectedContentRevision: 3,
    expectedLayoutRevision: 0,
  });
  assert.deepEqual(
    (await s.store.read('test')).scenes[0].rehearsalEvents,
    historicalEvents,
  );
});

test('Foundry is read live without elevating a historical owner resolution, and falls back visibly', async (t) => {
  const s = await sandbox(t);
  const library = {
    id: libraryId,
    assets: [] as { id: string; name: string }[],
    accepted: {} as Record<string, string>,
    acceptance: [] as { revisionId: string }[],
    revisions: [
      {
        id: 'model1',
        assetId: 'desk',
        stage: 'model',
        fixture: false,
        files: [{ kind: 'model' }],
      },
    ],
  };
  let available = true;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!available) throw new Error('offline');
    return Response.json(library);
  });
  const workflow = async () =>
    (await s.request('scenes/room/workflow')).json().data;
  let status = await workflow();
  assert.equal(status.live, true);
  assert.equal(status.entries[0].source, undefined);
  assert.equal(status.drifted, false);
  assert.equal(status.recorded[0].ownerResolved, 'resolution');

  library.assets.push({ id: 'desk', name: 'Desk' });
  library.accepted.desk = 'model1';
  library.acceptance.push({ revisionId: 'model1' });
  status = await workflow();
  assert.equal(status.live, true);
  assert.deepEqual(status.entries[0].source, source);
  assert.equal(status.drifted, true);
  assert.equal(status.entries[0].ownerResolved, undefined);

  available = false;
  status = await workflow();
  assert.equal(status.live, false);
  assert.equal(status.unreachable, true);
  assert.match(status.reason, /last recorded state/);
  assert.deepEqual(status.entries, status.recorded);
});
