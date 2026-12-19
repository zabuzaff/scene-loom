import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { repositoryPrompt, workflowGuidePrompt } from '../client/api.js';
import { createApp } from '../server/app.js';
import { Store, StudioError } from '../server/store.js';
import { mockupBasis, mockupStatus } from '../shared/mockups.js';

// cyrb53 over the canonical empty basis; changing it breaks saved approvals.
const PINNED_EMPTY_BASIS = '24zf1zur6vo';
import type { BatchData, ProjectData } from '../shared/schema.js';
import { visionFixture } from './vision-fixture.js';

const hasCode = (code: string) => (e: unknown) =>
  e instanceof StudioError && e.code === code;

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), 'scene-loom-mockups-'));
  const { app, store, token } = await createApp({ root, serve: false });
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  const picture = async (name: string, color: string) => {
    const path = join(root, name);
    await sharp({
      create: { width: 90, height: 160, channels: 3, background: color },
    })
      .png()
      .toFile(path);
    return path;
  };
  await store.create({ id: 'test', title: 'Amp editor' });
  const mockup = await store.importAsset(
    'test',
    await picture('screen.png', '#304058'),
    'mockup',
  );
  const real = await store.importAsset(
    'test',
    await picture('real.png', '#583040'),
    'project-image',
  );
  let request = 0;
  const apply = async (operations: BatchData['operations'], dryRun = false) =>
    store.apply(
      {
        schemaVersion: 1,
        projectId: 'test',
        requestId: `request_${request++}`,
        expectedContentRevision: (await store.read('test')).contentRevision,
        operations,
      },
      dryRun,
    );
  const scene = (id: string) => ({
    type: 'scene.create' as const,
    scene: {
      id,
      title: id,
      description: 'A screen.',
      notes: '',
      supportingAssetIds: [],
    },
  });
  const connection = (id: string, from: string, to: string) => ({
    type: 'connection.create' as const,
    connection: { id, sourceSceneId: from, targetSceneId: to },
  });
  await apply([
    scene('home'),
    scene('tones'),
    scene('save'),
    connection('home-tones', 'home', 'tones'),
    connection('home-save', 'home', 'save'),
  ]);
  const phone = {
    type: 'mockup.device.set' as const,
    device: { id: 'phone', name: 'Phone', width: 390, height: 844 },
  };
  const hotspot = (connectionId = 'home-tones') => ({
    id: 'tones-tab',
    label: 'Tones tab',
    x: 0.1,
    y: 0.8,
    width: 0.3,
    height: 0.1,
    connectionId,
  });
  const screen = (overrides: Record<string, unknown> = {}) => ({
    type: 'mockup.screen.set' as const,
    screen: {
      id: 'home-phone',
      sceneId: 'home',
      deviceId: 'phone',
      assetId: mockup.id,
      hotspots: [hotspot()],
      ...overrides,
    },
  });
  return {
    token,
    picture,
    root,
    app,
    store,
    mockup,
    real,
    apply,
    phone,
    screen,
    hotspot,
    scene,
    connection,
    read: () => store.read('test'),
  };
}

test('mockups round-trip: device, screens and hotspots publish in one batch', async (t) => {
  const { apply, phone, screen, read, store, mockup } = await fixture(t);
  const before = await read();
  const result = await apply([phone, screen()]);
  assert.deepEqual(result.affectedIds, ['home']);
  const project = await read();
  assert.equal(project.contentRevision, before.contentRevision + 1);
  assert.deepEqual(project.mockups, {
    devices: [{ id: 'phone', name: 'Phone', width: 390, height: 844 }],
    screens: [
      {
        id: 'home-phone',
        sceneId: 'home',
        deviceId: 'phone',
        assetId: mockup.id,
        hotspots: [
          {
            id: 'tones-tab',
            label: 'Tones tab',
            x: 0.1,
            y: 0.8,
            width: 0.3,
            height: 0.1,
            connectionId: 'home-tones',
          },
        ],
      },
    ],
  });
  // A fresh service reads the same model from disk.
  assert.deepEqual(
    (await new Store(store.root).read('test')).mockups,
    project.mockups,
  );
  // Upsert replaces the whole screen; delete removes it, then the device.
  await apply([screen({ hotspots: [] })]);
  assert.equal((await read()).mockups?.screens[0].hotspots.length, 0);
  await apply([{ type: 'mockup.screen.delete', id: 'home-phone' }]);
  await apply([{ type: 'mockup.device.delete', id: 'phone' }]);
  assert.equal((await read()).mockups, undefined);
});

test('each mockup rule rejects with its code and leaves the project untouched', async (t) => {
  const { apply, phone, screen, hotspot, read, mockup, real, picture, store } =
    await fixture(t);
  // Imports only grow the asset manifest, so compare everything else.
  const snapshot = async () => {
    const { assets: _assets, ...rest } = await read();
    return JSON.stringify(rest);
  };
  const before = await snapshot();
  const rejected = async (
    check: string | ((e: unknown) => boolean),
    ...ops: BatchData['operations']
  ) => {
    await assert.rejects(
      apply(ops),
      typeof check === 'string' ? hasCode(check) : check,
    );
    assert.equal(await snapshot(), before, 'the batch is atomic');
  };
  const invalid = (e: unknown) => e instanceof Error && e.name === 'ZodError';
  // Uniqueness.
  await rejected('DUPLICATE_SCREEN', phone, screen(), screen({ id: 'again' }));
  await rejected(
    'DUPLICATE_ID',
    phone,
    screen({ hotspots: [hotspot(), hotspot()] }),
  );
  // References.
  await rejected('DANGLING_MOCKUP', screen());
  await rejected('DANGLING_MOCKUP', phone, screen({ sceneId: 'ghost' }));
  await rejected('MISSING_ASSET', phone, screen({ assetId: 'asset_ghost' }));
  await rejected(
    'DANGLING_MOCKUP',
    phone,
    screen({ hotspots: [hotspot('ghost')] }),
  );
  // A hotspot's connection must leave the screen's scene.
  await rejected(
    'DANGLING_MOCKUP',
    phone,
    screen({ sceneId: 'tones', hotspots: [hotspot('home-tones')] }),
  );
  // Rectangles inside the image.
  for (const area of [
    { x: 1 },
    { y: 1 },
    { width: 0 },
    { height: 0 },
    { x: 0.8, width: 0.3 },
    { y: 0.95, height: 0.1 },
  ])
    await rejected(
      'INVALID_HOTSPOT',
      phone,
      screen({ hotspots: [{ ...hotspot(), ...area }] }),
    );
  for (const area of [{ x: -0.1 }, { width: 1.2 }])
    await rejected(
      invalid,
      phone,
      screen({ hotspots: [{ ...hotspot(), ...area }] }),
    );
  // Limits.
  await rejected(invalid, {
    ...phone,
    device: { ...phone.device, width: 100 },
  });
  await rejected(
    invalid,
    phone,
    screen({
      hotspots: Array.from({ length: 51 }, (_, i) => ({
        ...hotspot(),
        id: `h${i}`,
      })),
    }),
  );
  // Only mockup and project-image assets can be screens.
  const unclassified = await store.importAsset(
    'test',
    await picture('plain.png', '#205060'),
  );
  const visualization = await store.importAsset(
    'test',
    await picture('visual.png', '#405830'),
    'visualization',
  );
  for (const assetId of [unclassified.id, visualization.id])
    await rejected('INVALID_ASSET_KIND', phone, screen({ assetId }));
  // Both allowed kinds work.
  await apply([phone, screen({ assetId: real.id })]);
  await apply([screen({ assetId: mockup.id })]);
});

test('deleting what mockups depend on fails unless the screens are fixed in the same batch', async (t) => {
  const { apply, phone, screen, read, connection } = await fixture(t);
  await apply([phone, screen()]);
  const before = JSON.stringify(await read());
  const refused = async (...ops: BatchData['operations']) => {
    await assert.rejects(apply(ops), hasCode('DANGLING_MOCKUP'));
    assert.equal(JSON.stringify(await read()), before);
  };
  await refused({ type: 'mockup.device.delete', id: 'phone' });
  await refused({ type: 'connection.delete', id: 'home-tones' });
  await refused({
    type: 'connection.patch',
    id: 'home-tones',
    changes: { sourceSceneId: 'save' },
  });
  await refused(
    { type: 'connection.delete', id: 'home-tones' },
    { type: 'connection.delete', id: 'home-save' },
    { type: 'scene.delete', id: 'home' },
  );
  // Fixing the screen in the same batch lets the change through.
  await apply([
    screen({ hotspots: [] }),
    { type: 'connection.delete', id: 'home-tones' },
  ]);
  await apply([
    { type: 'mockup.screen.delete', id: 'home-phone' },
    { type: 'mockup.device.delete', id: 'phone' },
    { type: 'connection.delete', id: 'home-save' },
    { type: 'scene.delete', id: 'home' },
  ]);
  assert.equal((await read()).mockups, undefined);
  // A new hotspot and its connection publish atomically.
  await apply([
    phone,
    connection('save-tones', 'save', 'tones'),
    screen({
      id: 'save-phone',
      sceneId: 'save',
      hotspots: [
        {
          id: 'back',
          label: 'Back',
          x: 0,
          y: 0,
          width: 0.2,
          height: 0.05,
          connectionId: 'save-tones',
        },
      ],
    }),
  ]);
  assert.equal((await read()).mockups?.screens.length, 1);
});

test('a mockup image never doubles as a scene attachment or the vision image', async (t) => {
  const { apply, phone, screen, store, mockup, real, root, read, picture } =
    await fixture(t);
  for (const changes of [
    { mainAssetId: mockup.id },
    { supportingAssetIds: [mockup.id] },
  ])
    await assert.rejects(
      apply([{ type: 'scene.patch', id: 'home', changes }]),
      hasCode('INVALID_ASSET_KIND'),
    );
  // A real project image attached to a scene cannot be reclassified as a mockup.
  await apply([
    { type: 'scene.patch', id: 'tones', changes: { mainAssetId: real.id } },
  ]);
  await assert.rejects(
    store.importAsset('test', join(root, 'real.png'), 'mockup'),
    hasCode('ASSET_KIND_CONFLICT'),
  );
  // The vision visualization cannot be a screen.
  const visualization = await store.importAsset(
    'test',
    await picture('visual.png', '#405830'),
    'visualization',
  );
  await apply([
    {
      type: 'project.vision.set',
      vision: { ...visionFixture, visualizationAssetId: visualization.id },
    },
  ]);
  await assert.rejects(
    apply([phone, screen({ assetId: visualization.id })]),
    hasCode('VISION_IMAGE_IN_MOCKUP'),
  );
  assert.equal((await read()).mockups, undefined);
});

test('a mockup-only batch is workflow-only; mixed batches are not', async (t) => {
  const { apply, phone, screen, read, scene } = await fixture(t);
  const before = await read();
  await apply([phone, screen()]);
  const after = await read();
  assert.equal(after.contentRevision, before.contentRevision + 1);
  assert.equal(after.rehearsalInputRevision, before.rehearsalInputRevision);
  assert.deepEqual(after.sceneInputRevisions, before.sceneInputRevisions);
  await apply([{ type: 'mockup.screen.delete', id: 'home-phone' }]);
  assert.equal(
    (await read()).rehearsalInputRevision,
    before.rehearsalInputRevision,
  );
  // A scene change in the same batch advances the Rehearsal input revision.
  await apply([phone, screen(), scene('extra')]);
  const mixed = await read();
  assert.equal(mixed.rehearsalInputRevision, mixed.contentRevision);
  // Dry runs never write.
  const revision = mixed.contentRevision;
  await apply([{ type: 'mockup.screen.delete', id: 'home-phone' }], true);
  assert.equal((await read()).contentRevision, revision);
});

test('only the owner approves, only a current basis counts, and edits reopen it', async (t) => {
  const { app, token, apply, phone, screen, read, connection, hotspot } =
    await fixture(t);
  const host = { host: '127.0.0.1:4318' };
  const browser = {
    ...host,
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  };
  const session = await app.inject({ url: '/api/session', headers: browser });
  const cookies = [session.headers['set-cookie']]
    .flat()
    .map((cookie) => cookie!.split(';')[0]);
  const owner = {
    ...browser,
    origin: 'http://127.0.0.1:4318',
    cookie: cookies.join('; '),
  };
  const agent = {
    ...host,
    cookie: cookies
      .filter((cookie) => !cookie.startsWith('scene_loom_owner'))
      .join('; '),
  };
  const approve = (body: object, headers: Record<string, string> = owner) =>
    app.inject({
      method: 'POST',
      url: '/api/projects/test/mockups/approval',
      headers,
      payload: body,
    });
  const current = async () => {
    const project = await read();
    return {
      expectedContentRevision: project.contentRevision,
      basis: mockupBasis(project),
    };
  };
  // Nothing to approve yet.
  assert.equal((await approve(await current())).statusCode, 409);
  await apply([phone, screen()]);
  assert.equal(mockupStatus(await read()).state, 'draft');
  // Without the owner cookie, or from the CLI path, the route refuses.
  const request = await current();
  assert.equal((await approve(request, agent)).statusCode, 403);
  assert.equal(
    (
      await approve(request, {
        ...agent,
        authorization: `Bearer ${token}`,
      })
    ).statusCode,
    403,
  );
  // A batch cannot write an approval.
  await assert.rejects(
    apply([
      {
        type: 'mockup.device.set',
        device: { ...phone.device },
        approval: { approvedAt: new Date().toISOString() },
      } as never,
    ]),
  );
  // Stale revision or basis.
  const stale = await approve({ ...request, expectedContentRevision: 0 });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().error.code, 'STALE_MOCKUPS');
  assert.equal((await approve({ ...request, basis: 'nope' })).statusCode, 409);
  assert.equal(mockupStatus(await read()).state, 'draft');
  // The owner approves.
  const before = await read();
  const done = await approve(request);
  assert.equal(done.statusCode, 200);
  const approved = await read();
  assert.equal(approved.contentRevision, before.contentRevision + 1);
  assert.equal(approved.rehearsalInputRevision, before.rehearsalInputRevision);
  assert.equal(approved.mockups?.approval?.basis, request.basis);
  assert.equal(
    approved.mockups?.approval?.contentRevision,
    approved.contentRevision,
  );
  assert.equal(mockupStatus(approved).state, 'approved');
  // A screen change reopens it.
  await apply([screen({ hotspots: [{ ...hotspot(), x: 0.2 }] })]);
  assert.equal(mockupStatus(await read()).state, 'changed');
  assert.equal(
    (await read()).mockups?.approval?.basis,
    request.basis,
    'a batch keeps the earlier approval record',
  );
  // So does a connection change, and approving again restores it.
  await apply([screen()]);
  assert.equal(mockupStatus(await read()).state, 'approved');
  await apply([connection('tones-save', 'tones', 'save')]);
  assert.equal(mockupStatus(await read()).state, 'changed');
  assert.equal((await approve(await current())).statusCode, 200);
  assert.equal(mockupStatus(await read()).state, 'approved');
});

test('gaps list unwired connections and missing screens', async (t) => {
  const { apply, phone, screen, read } = await fixture(t);
  const tablet = {
    type: 'mockup.device.set' as const,
    device: { id: 'tablet', name: 'Tablet', width: 1024, height: 768 },
  };
  await apply([phone, tablet, screen()]);
  const status = mockupStatus(await read());
  assert.equal(status.unwired, 1);
  assert.deepEqual(status.gaps, [
    {
      screenId: 'home-phone',
      sceneId: 'home',
      deviceId: 'phone',
      connectionIds: ['home-save'],
    },
  ]);
  assert.equal(status.missing.length, 5);
  assert.deepEqual(
    status.missing.filter(({ deviceId }) => deviceId === 'phone'),
    [
      { sceneId: 'tones', deviceId: 'phone' },
      { sceneId: 'save', deviceId: 'phone' },
    ],
  );
  // A system move needs no hotspot, so it is not a gap.
  await apply([
    {
      type: 'connection.patch',
      id: 'home-save',
      changes: { trigger: 'system' },
    },
  ]);
  const settled = mockupStatus(await read());
  assert.equal(settled.unwired, 0);
  assert.deepEqual(settled.gaps, []);
});

test('a named copy keeps the screens and drops the approval', async (t) => {
  const { apply, phone, screen, read, store } = await fixture(t);
  await apply([phone, screen()]);
  const project = await read();
  // Approval is owner-only through the route, so seed it through the store.
  await store.approveMockups('test', {
    expectedContentRevision: project.contentRevision,
    basis: mockupBasis(project),
  });
  const approved = await read();
  assert.ok(approved.mockups?.approval);
  const copy = await store.createStoryboard('test', { name: 'Try tablet' });
  assert.deepEqual(copy.mockups?.devices, approved.mockups?.devices);
  assert.deepEqual(copy.mockups?.screens, approved.mockups?.screens);
  assert.equal(copy.mockups?.approval, undefined);
  assert.equal(mockupStatus(copy).state, 'draft');
  // The Baseline keeps its own approval.
  assert.ok((await read()).mockups?.approval);
  // Restoring a backup of the copy keeps its screens as well.
  assert.equal(
    (await store.read(copy.id)).mockups?.screens[0].assetId,
    approved.mockups?.screens[0].assetId,
  );
  // Restoring the approved snapshot keeps the screens but not the approval.
  await apply([{ type: 'mockup.screen.delete', id: 'home-phone' }]);
  const latest = await read();
  const [newest] = await store.backups('test');
  const restored = await store.restore('test', {
    backupId: newest,
    expectedContentRevision: latest.contentRevision,
    expectedLayoutRevision: latest.layoutRevision,
  });
  assert.equal(restored.mockups?.screens.length, 1);
  assert.equal(restored.mockups?.approval, undefined);
  assert.equal(mockupStatus(restored).state, 'draft');
});

test('mockupBasis is stable across key and list order and sensitive to content', () => {
  const base: Pick<ProjectData, 'mockups' | 'connections'> = {
    mockups: {
      devices: [
        { id: 'tablet', name: 'Tablet', width: 1024, height: 768 },
        { id: 'phone', name: 'Phone', width: 390, height: 844 },
      ],
      screens: [
        {
          id: 'b',
          sceneId: 'home',
          deviceId: 'phone',
          assetId: 'asset_1',
          hotspots: [
            {
              id: 'z',
              label: 'Z',
              x: 0,
              y: 0,
              width: 0.5,
              height: 0.5,
              connectionId: 'c1',
            },
            {
              id: 'a',
              label: 'A',
              x: 0.5,
              y: 0.5,
              width: 0.5,
              height: 0.5,
              connectionId: 'c2',
            },
          ],
        },
        {
          id: 'a',
          sceneId: 'home',
          deviceId: 'tablet',
          assetId: 'asset_2',
          hotspots: [],
        },
      ],
      approval: {
        approvedAt: '2026-12-19T10:00:00.000Z',
        contentRevision: 3,
        basis: 'whatever',
      },
    },
    connections: [
      { id: 'c1', sourceSceneId: 'home', targetSceneId: 'x', label: 'one' },
      { id: 'c2', sourceSceneId: 'home', targetSceneId: 'y' },
    ],
  };
  const shuffled = JSON.parse(JSON.stringify(base)) as typeof base;
  shuffled.mockups!.devices.reverse();
  shuffled.mockups!.screens.reverse();
  shuffled.mockups!.screens[1].hotspots.reverse();
  shuffled.connections.reverse();
  // Key order, labels of connections and the approval record are not part of it.
  const first = shuffled.connections.findIndex(({ id }) => id === 'c1');
  shuffled.connections[first] = {
    targetSceneId: 'x',
    sourceSceneId: 'home',
    id: 'c1',
  };
  delete shuffled.mockups!.approval;
  assert.equal(mockupBasis(base), mockupBasis(shuffled));
  assert.match(mockupBasis(base), /^[0-9a-z]+$/);
  // A fixed value pins the algorithm so the browser and Node keep agreeing.
  assert.equal(mockupBasis({ connections: [] }), PINNED_EMPTY_BASIS);
  const swapped = JSON.parse(JSON.stringify(base)) as typeof base;
  swapped.mockups!.screens[0].assetId = 'asset_3';
  assert.notEqual(mockupBasis(base), mockupBasis(swapped));
  const renamed = JSON.parse(JSON.stringify(base)) as typeof base;
  renamed.mockups!.devices[0].name = 'Big tablet';
  assert.notEqual(mockupBasis(base), mockupBasis(renamed));
  const moved = JSON.parse(JSON.stringify(base)) as typeof base;
  moved.mockups!.screens[0].hotspots[0].x = 0.1;
  assert.notEqual(mockupBasis(base), mockupBasis(moved));
  const rewired = JSON.parse(JSON.stringify(base)) as typeof base;
  rewired.connections[0].targetSceneId = 'y';
  assert.notEqual(mockupBasis(base), mockupBasis(rewired));
  const automatic = JSON.parse(JSON.stringify(base)) as typeof base;
  automatic.connections[0].trigger = 'system';
  assert.notEqual(mockupBasis(base), mockupBasis(automatic));
  const explicit = JSON.parse(JSON.stringify(base)) as typeof base;
  explicit.connections[0].trigger = 'control';
  assert.equal(mockupBasis(base), mockupBasis(explicit));
});

test('plan guidance switches on approved mockups only', () => {
  const info = { root: '/r', cli: 'cli', guide: 'guide.md' };
  const scene = (id: string) => ({
    id,
    title: id,
    description: 'A screen.',
    notes: '',
    supportingAssetIds: [],
  });
  const connections = [{ id: 'c1', sourceSceneId: 'a', targetSceneId: 'b' }];
  const mockups = {
    devices: [{ id: 'phone', name: 'Phone', width: 390, height: 844 }],
    screens: [
      {
        id: 's1',
        sceneId: 'a',
        deviceId: 'phone',
        assetId: 'asset_1',
        hotspots: [
          {
            id: 'h1',
            label: 'Go',
            x: 0,
            y: 0,
            width: 0.5,
            height: 0.5,
            connectionId: 'c1',
          },
        ],
      },
    ],
  };
  const project = (mocks?: object) => ({
    id: 'p',
    title: 'Amp',
    scenes: [scene('a'), scene('b')],
    connections,
    mockups: mocks as never,
  });
  const research = 'use live web research in three lanes';
  const candidates = 'write at least three named candidate directions';
  const approvedBlock = 'The owner approved the current mockups';
  const draftBlock = 'illustrative until approved';

  const none = repositoryPrompt(info, project(), 'plan');
  assert.ok(none.includes(research) && none.includes(candidates));
  assert.ok(!none.includes(approvedBlock) && !none.includes(draftBlock));

  const draft = repositoryPrompt(info, project(mockups), 'plan');
  assert.ok(draft.includes(research) && draft.includes(candidates));
  assert.ok(draft.includes(draftBlock) && !draft.includes(approvedBlock));

  const basis = mockupBasis(project(mockups));
  const approvedMockups = {
    ...mockups,
    approval: {
      approvedAt: '2026-12-19T10:00:00.000Z',
      contentRevision: 5,
      basis,
    },
  };
  const approved = repositoryPrompt(info, project(approvedMockups), 'plan');
  assert.ok(approved.includes(approvedBlock));
  assert.ok(!approved.includes(research) && !approved.includes(candidates));
  assert.match(approved, /acceptance check/);
  assert.match(
    repositoryPrompt(info, project(approvedMockups), 'review'),
    /every approved screen maps to a slice/,
  );
  assert.match(
    repositoryPrompt(info, project(approvedMockups), 'develop'),
    /visual baseline/,
  );
  assert.doesNotMatch(
    repositoryPrompt(info, project(mockups), 'review'),
    /every approved screen/,
  );

  const changed = {
    ...approvedMockups,
    approval: { ...approvedMockups.approval, basis: 'older' },
  };
  const reopened = repositoryPrompt(info, project(changed), 'plan');
  assert.ok(reopened.includes(research) && reopened.includes(draftBlock));
  assert.ok(!reopened.includes(approvedBlock));

  assert.match(workflowGuidePrompt(info), /Copy mockup prompt/);
});
