import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../server/app.js';
import { migrate } from '../server/migration.js';
import { Store, StudioError } from '../server/store.js';

const canonical = 'storyboard_1a074ef0-9547-4a61-9c79-184dfc3de6d3';
const older = 'kairo-research-1794453064025';
const olderNamed = 'storyboard_30ef8768-2c9e-4516-a696-2e2b311d0c61';

// Invented content in the real shape: the owning project is the Baseline and
// both storyboard_ targets are named storyboards under it.
async function kairoShape(root: string) {
  const store = new Store(root);
  await store.create({ id: older, title: 'Invented office' });
  const image = join(root, 'invented.png');
  await sharp({
    create: { width: 4, height: 4, channels: 3, background: '#468' },
  })
    .png()
    .toFile(image);
  const asset = await store.importAsset(older, image, 'project-image');
  await store.apply({
    schemaVersion: 1,
    projectId: older,
    requestId: 'seed',
    expectedContentRevision: 0,
    operations: [
      {
        type: 'scene.create',
        scene: {
          id: 'desk',
          title: 'Desk',
          description: 'An invented scene.',
          notes: '',
          mainAssetId: asset.id,
          supportingAssetIds: [],
        },
      },
    ],
  });
  for (const [id, name] of [
    [canonical, 'Cozy office'],
    [olderNamed, 'Earlier draft'],
  ]) {
    const copy = await store.createStoryboard(older, { name });
    const folder = join(root, 'projects', id);
    await rename(join(root, 'projects', copy.id), folder);
    const file = join(folder, 'project.json');
    await writeFile(
      file,
      JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), id }),
    );
  }
  await store.developmentMode(older, undefined, {
    enabled: true,
    expectedVersion: '"0-0"',
  });
  return { image, assetId: asset.id };
}

const denied = (error: unknown) =>
  error instanceof StudioError && error.code === 'PROJECT_ARCHIVED';

test('migration preserves original files and archives exact targets without inheritance', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'loom-migration-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const input = join(temp, 'input');
  const output = join(temp, 'output');
  const { image } = await kairoShape(input);
  const store = new Store(input);
  await store.create({ id: 'other', title: 'Other' });
  await store.create({ id: 'broken', title: 'Broken' });
  const oldPath = join('projects', older, 'project.json');
  const modePath = join('projects', older, 'development-mode.json');
  const broken = join('projects', 'broken', 'project.json');
  const unknown = '{ "unsupported": "retain these exact bytes" }\n';
  await writeFile(join(input, broken), unknown);
  const bytes = await readFile(join(input, oldPath));
  const modeBytes = await readFile(join(input, modePath));
  await mkdir(join(input, 'projects', older, 'backups'), { recursive: true });
  await writeFile(join(input, 'projects', older, 'backups', 'old.json'), bytes);

  const preview = await migrate(input, output);
  assert.equal(preview.dryRun, true);
  assert.deepEqual((await readdir(temp)).sort(), ['input']);
  assert.deepEqual(await readFile(join(input, oldPath)), bytes);
  const applied = await migrate(input, output, true);
  assert.deepEqual(applied.projects, preview.projects);
  assert.deepEqual(await readFile(join(applied.backup, oldPath)), bytes);
  for (const [path, expected] of [
    [oldPath, bytes],
    [modePath, modeBytes],
    [join('projects', older, 'backups', 'old.json'), bytes],
  ] as const)
    assert.deepEqual(await readFile(join(output, path)), expected);
  assert.equal(await readFile(join(output, broken), 'utf8'), unknown);
  assert.equal(await readFile(join(input, broken), 'utf8'), unknown);
  assert.equal(
    applied.projects.find((p) => p.id === 'broken')?.issue?.code,
    'CORRUPT_PROJECT',
  );
  assert.deepEqual(
    applied.projects
      .filter((p) => p.disposition === 'archived')
      .map((p) => p.id)
      .sort(),
    ['broken', older, olderNamed].sort(),
  );
  const migrated = new Store(output);
  assert.equal((await migrated.read(canonical)).archived, undefined);
  assert.equal((await migrated.read(older)).archived, true);
  assert.equal((await migrated.read(olderNamed)).archived, true);
  const list = await migrated.list();
  assert.deepEqual(
    list
      .find((p) => p.id === older)
      ?.storyboards?.map((item) => [item.id, item.name]),
    [[canonical, 'Cozy office']],
  );
  assert.equal(
    list.find((p) => p.id === olderNamed)?.title,
    'Invented office · Earlier draft',
  );
  for (const id of [older, olderNamed, 'broken']) {
    await assert.rejects(migrated.developmentMode(id), denied);
    await assert.rejects(migrated.developmentMode(id, 'desk'), denied);
    await assert.rejects(
      migrated.developmentMode(id, undefined, {
        enabled: false,
        expectedVersion: '"1-1"',
      }),
      denied,
    );
    await assert.rejects(
      migrated.createStoryboard(id, { name: 'Copy' }),
      denied,
    );
    await assert.rejects(
      migrated.layout(id, {
        expectedLayoutRevision: 0,
        positions: { desk: { x: 0, y: 0 } },
      }),
      denied,
    );
    await assert.rejects(
      migrated.viewport(id, { x: 0, y: 0, zoom: 1 }),
      denied,
    );
    await assert.rejects(migrated.importAsset(id, image), denied);
    await assert.rejects(
      migrated.restore(id, { backupId: 'old.json', recoverCorrupt: true }),
      denied,
    );
    await assert.rejects(
      migrated.settings(id, { meshFoundryEnabled: true }),
      denied,
    );
    await assert.rejects(
      migrated.apply({
        schemaVersion: 1,
        projectId: id,
        requestId: 'test',
        expectedContentRevision: 0,
        operations: [{ type: 'scene.delete', id: 'desk' }],
      }),
      denied,
    );
  }
  assert.ok((await migrated.backups(older)).includes('old.json'));
  const { app, token } = await createApp({ root: output, serve: false });
  t.after(() => app.close());
  for (const suffix of ['development-mode', 'scenes/desk/development-mode']) {
    for (const [id, status] of [
      [older, 409],
      [olderNamed, 409],
      [canonical, 200],
    ] as const) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/projects/${id}/${suffix}`,
        headers: { host: '127.0.0.1:4318', authorization: `Bearer ${token}` },
      });
      assert.equal(response.statusCode, status);
      if (status === 409)
        assert.equal(response.json().error.code, 'PROJECT_ARCHIVED');
      else {
        assert.equal(response.json().data.projectId, older);
        assert.equal(response.json().data.effectiveMode, 'development');
      }
    }
  }
  await assert.rejects(migrate(input, output, true), /already exists/);
});

test('the canonical storyboard stays writable under its archived Baseline', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'loom-migration-active-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const input = join(temp, 'input');
  const output = join(temp, 'output');
  const { image } = await kairoShape(input);
  await migrate(input, output, true);
  const store = new Store(output);
  const baselineFile = join(output, 'projects', older, 'project.json');
  const baselineBytes = await readFile(baselineFile);

  // Project switch, changed through the active target and stored on the Baseline.
  const mode = await store.developmentMode(canonical);
  await store.developmentMode(canonical, undefined, {
    enabled: false,
    expectedVersion: mode.version,
  });
  assert.equal(
    (await store.developmentMode(canonical)).data.effectiveMode,
    'strict',
  );
  const scene = await store.developmentMode(canonical, 'desk');
  await store.developmentMode(canonical, 'desk', {
    enabled: true,
    expectedVersion: scene.version,
  });
  assert.equal(
    (await store.developmentMode(canonical, 'desk')).data.strictOverride,
    true,
  );

  const before = await store.read(canonical);
  await store.apply({
    schemaVersion: 1,
    projectId: canonical,
    requestId: 'edit',
    expectedContentRevision: before.contentRevision,
    operations: [
      { type: 'scene.patch', id: 'desk', changes: { title: 'New desk' } },
    ],
  });
  await store.layout(canonical, {
    expectedLayoutRevision: before.layoutRevision,
    positions: { desk: { x: 40, y: 40 } },
  });
  await store.viewport(canonical, { x: 1, y: 1, zoom: 1 });
  await store.settings(canonical, { meshFoundryEnabled: true });
  const added = join(temp, 'added.png');
  await sharp(image).negate().png().toFile(added);
  await store.importAsset(canonical, added, 'project-image');
  const current = await store.read(canonical);
  const [backupId] = await store.backups(canonical);
  await store.restore(canonical, {
    backupId,
    expectedContentRevision: current.contentRevision,
    expectedLayoutRevision: current.layoutRevision,
  });
  const copy = await store.createStoryboard(canonical, { name: 'Next pass' });
  assert.equal(copy.archived, undefined);
  assert.equal(copy.storyboard?.projectId, older);
  await assert.rejects(
    store.createStoryboard(canonical, { name: 'earlier draft' }),
    /already uses this name/,
  );
  await writeFile(
    join(output, 'projects', canonical, 'project.json'),
    'damaged',
  );
  const recovered = await store.restore(canonical, {
    backupId: (await store.backups(canonical))[0],
    recoverCorrupt: true,
  });
  assert.equal(recovered.archived, undefined);
  assert.deepEqual(await readFile(baselineFile), baselineBytes);
});

test('a damaged Baseline does not archive its storyboards', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'loom-migration-damaged-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const input = join(temp, 'input');
  await kairoShape(input);
  await writeFile(join(input, 'projects', older, 'project.json'), 'damaged');
  const { projects } = await migrate(input, join(temp, 'output'));
  assert.equal(
    projects.find((p) => p.id === canonical)?.disposition,
    'unchanged',
  );
});

test('migration refuses live roots, overlapping paths and symlinks before publishing', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'loom-migration-preflight-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const input = join(temp, 'input');
  const output = join(temp, 'output');
  await new Store(input).create({ id: 'fixture', title: 'Fixture' });
  await mkdir(join(input, 'service.lock'));
  await assert.rejects(migrate(input, output, true), /EEXIST/);
  await rm(join(input, 'service.lock'), { recursive: true });
  await assert.rejects(migrate(input, input, true), /separate sibling/);
  await symlink(
    join(input, 'projects', 'fixture'),
    join(input, 'projects', 'alias'),
  );
  await assert.rejects(
    migrate(input, output, true),
    /regular file or directory/,
  );
  assert.deepEqual(await readdir(temp), ['input']);
  assert.deepEqual(await readdir(input), ['projects']);
});
