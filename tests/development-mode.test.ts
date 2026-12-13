import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.js';

test('owner mode is audited, shared across storyboards, and independent of content recovery', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'loom-mode-'));
  const { app, token, store } = await createApp({ root, serve: false });
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  await store.create({ id: 'test', title: 'Test' });
  await store.apply({
    schemaVersion: 1,
    projectId: 'test',
    requestId: 'room',
    expectedContentRevision: 0,
    operations: [
      {
        type: 'scene.create',
        scene: {
          id: 'room',
          title: 'Room',
          description: '',
          notes: '',
          supportingAssetIds: [],
        },
      },
    ],
  });
  const copy = await store.createStoryboard('test', { name: 'Copy' });
  const host = { host: '127.0.0.1:4318' };
  const browser = {
    ...host,
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  };
  const agent = { ...host, authorization: `Bearer ${token}` };
  const session = async (headers: Record<string, string>) => {
    const response = await app.inject({ url: '/api/session', headers });
    return (
      Array.isArray(response.headers['set-cookie'])
        ? response.headers['set-cookie']
        : [response.headers['set-cookie']]
    )
      .map((cookie) => cookie?.split(';')[0])
      .join('; ');
  };
  assert.doesNotMatch(await session(host), /scene_loom_owner/);
  assert.doesNotMatch(
    await session({ ...browser, ...agent }),
    /scene_loom_owner/,
  );
  const cookie = await session(browser);
  assert.match(cookie, /scene_loom_owner/);
  const owner = { ...browser, origin: 'http://127.0.0.1:4318', cookie };

  const projectMode = '/api/projects/test/development-mode';
  const copyMode = `/api/projects/${copy.id}/development-mode`;
  const copyScene = `/api/projects/${copy.id}/scenes/room/development-mode`;
  const baselineScene = '/api/projects/test/scenes/room/development-mode';
  const get = (url: string) => app.inject({ url, headers: agent });
  const put = (
    url: string,
    enabled: boolean,
    etag: string,
    headers: Record<string, string> = owner,
  ) =>
    app.inject({
      method: 'PUT',
      url,
      payload: { enabled },
      headers: { ...headers, 'if-match': etag },
    });

  const initial = await get(projectMode);
  assert.equal(initial.json().data.effectiveMode, 'strict');
  assert.equal(initial.json().data.developmentStarted, false);
  assert.equal(initial.headers['cache-control'], 'no-store');
  const firstVersion = String(initial.headers.etag);
  assert.equal(
    (await put(projectMode, true, firstVersion, agent)).statusCode,
    403,
  );
  assert.equal(
    (await put(projectMode, true, firstVersion, { ...owner, ...agent }))
      .statusCode,
    403,
  );
  assert.equal(
    (
      await put(projectMode, true, firstVersion, {
        ...owner,
        cookie: await session(host),
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await put(projectMode, true, firstVersion, {
        ...owner,
        origin: 'https://example.com',
      })
    ).statusCode,
    403,
  );
  assert.equal((await put(copyMode, true, firstVersion)).statusCode, 200);
  assert.equal((await put(projectMode, false, firstVersion)).statusCode, 409);
  assert.equal(
    (await get(projectMode)).json().data.effectiveMode,
    'development',
  );

  const copyInitial = await get(copyScene);
  assert.deepEqual(Object.keys(copyInitial.json().data).sort(), [
    'developmentStarted',
    'effectiveMode',
    'projectId',
    'readAt',
    'sceneId',
    'storyboardId',
    'strictOverride',
  ]);
  assert.equal(copyInitial.json().data.projectId, 'test');
  assert.equal(copyInitial.json().data.storyboardId, copy.id);
  assert.equal(copyInitial.json().data.strictOverride, false);
  const changed = await put(copyScene, true, String(copyInitial.headers.etag));
  assert.equal(changed.json().data.effectiveMode, 'strict');
  assert.equal(
    (await get(baselineScene)).json().data.effectiveMode,
    'development',
  );
  assert.equal(
    (await get(copyScene.replace('/room/', '/missing/'))).statusCode,
    404,
  );
  const secondCopy = await store.createStoryboard(copy.id, {
    name: 'Second copy',
  });
  assert.equal(
    (
      await get(`/api/projects/${secondCopy.id}/scenes/room/development-mode`)
    ).json().data.effectiveMode,
    'development',
  );
  await put(copyScene, true, String(changed.headers.etag));

  await store.apply({
    schemaVersion: 1,
    projectId: copy.id,
    requestId: 'edit-room',
    expectedContentRevision: 0,
    operations: [
      { type: 'scene.patch', id: 'room', changes: { notes: 'Updated' } },
    ],
  });
  assert.equal(
    (await put(copyScene, false, String(changed.headers.etag))).statusCode,
    409,
  );
  assert.equal((await get(copyScene)).json().data.strictOverride, true);

  const history = async (id: string) =>
    JSON.parse(
      await readFile(
        join(root, 'projects', id, 'development-mode.json'),
        'utf8',
      ),
    );
  assert.deepEqual(
    (await history('test')).map((entry: { enabled: boolean }) => entry.enabled),
    [true],
  );
  const sceneHistory = await history(copy.id);
  assert.equal(sceneHistory.length, 1);
  assert.equal(sceneHistory[0].sceneId, 'room');
  assert.ok(Number.isFinite(Date.parse(sceneHistory[0].changedAt)));
  await store.restore('test', {
    backupId: (await store.backups('test'))[0],
    expectedContentRevision: 1,
    expectedLayoutRevision: 0,
  });
  const restored = await get(projectMode);
  assert.equal(restored.json().data.effectiveMode, 'development');
  assert.equal(
    (await put(projectMode, false, String(restored.headers.etag))).json().data
      .effectiveMode,
    'strict',
  );
  assert.equal((await get(copyScene)).json().data.strictOverride, true);
});
