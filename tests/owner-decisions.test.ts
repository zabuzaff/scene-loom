import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { sliceProgress } from '../shared/development.js';
import { Batch } from '../shared/schema.js';
import { orchestratorPrompt } from '../client/api.js';

const file = (digit: string, path = 'PLAN.md') => ({
  path,
  sha256: digit.repeat(64),
});

test('minor edits and waivers need the owner and never read as Verified', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'loom-decisions-'));
  const { app, store, token } = await createApp({ root, serve: false });
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  await store.create({ id: 'test', title: 'Test' });
  let request = 0;
  const read = () => store.read('test');
  const apply = async (...operations: unknown[]) =>
    store.apply({
      schemaVersion: 1,
      projectId: 'test',
      requestId: `r${request++}`,
      expectedContentRevision: (await read()).contentRevision,
      operations,
    });
  await apply({
    type: 'scene.create',
    scene: {
      id: 'room',
      title: 'Room',
      description: '',
      notes: '',
      supportingAssetIds: [],
    },
  });
  const slice = (id: string, dependencies: string[]) => ({
    id,
    name: id,
    sceneIds: ['room'],
    dependencies,
  });
  await apply({
    type: 'development.plan.set',
    plan: {
      repository: '/tmp/repo/.git',
      files: [file('a')],
      slices: [slice('one', []), slice('two', ['one']), slice('three', [])],
    },
  });
  const revision = async () => (await read()).development!.planRevision;
  await apply({
    type: 'development.plan.review',
    planRevision: await revision(),
    review: { verdict: 'ready', evidence: 'Checked.' },
  });
  const status = async (id: string) =>
    sliceProgress((await read()).development!, id);
  const start = async (sliceId: string, claimId: string) =>
    apply({
      type: 'development.start',
      planRevision: await revision(),
      sliceId,
      sceneId: 'room',
      claimId,
      afterClaimId: (await status(sliceId)).afterClaimId,
    });
  const checkpoint = async (sliceId: string, claimId: string, to: string) =>
    apply({
      type: 'development.checkpoint',
      planRevision: await revision(),
      sliceId,
      claimId,
      checkpoint: {
        status: to,
        changed: 'c',
        remaining: 'r',
        resume: 'n',
        evidence: ['seen'],
      },
    });

  const host = { host: '127.0.0.1:4318' };
  const browser = {
    ...host,
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  };
  const session = await app.inject({ url: '/api/session', headers: browser });
  const owner = {
    ...browser,
    origin: 'http://127.0.0.1:4318',
    cookie: [session.headers['set-cookie']]
      .flat()
      .map((c) => c!.split(';')[0])
      .join('; '),
  };
  const decide = (payload: object, headers: Record<string, string> = owner) =>
    app.inject({
      method: 'POST',
      url: '/api/projects/test/development/decision',
      headers,
      payload,
    });

  await start('one', 'c1');
  await checkpoint('one', 'c1', 'needs-verification');
  await assert.rejects(start('two', 'early'), /waiting for a prerequisite/);

  // Waiver: agents have no route to it, by batch or by HTTP.
  const waiver = {
    type: 'slice.waive',
    planRevision: await revision(),
    sliceId: 'one',
    claimId: 'c1',
    waivers: [{ check: 'phone frame pacing', reason: 'no device today' }],
  };
  assert.equal(
    Batch.safeParse({
      schemaVersion: 1,
      projectId: 'test',
      requestId: 'x',
      expectedContentRevision: 0,
      operations: [waiver],
    }).success,
    false,
  );
  assert.equal(
    (await decide(waiver, { ...host, authorization: `Bearer ${token}` }))
      .statusCode,
    403,
  );
  assert.equal((await decide({ ...waiver, claimId: 'old' })).statusCode, 409);
  assert.equal((await decide(waiver)).statusCode, 200);
  assert.equal((await status('one')).status, 'accepted-with-skips');
  assert.equal((await status('one')).skipped.length, 1);
  assert.equal((await decide(waiver)).statusCode, 409);
  await start('two', 'c2');
  await checkpoint('two', 'c2', 'verified');
  await start('three', 'c3');

  // Minor edit.
  const propose = async (digit: string, affectedSliceIds: string[]) =>
    apply({
      type: 'development.plan.propose-minor',
      planRevision: await revision(),
      files: [file(digit)],
      affectedSliceIds,
      summary: 'Wording.',
    });
  await assert.rejects(propose('a', []), /No plan file changed/);
  await assert.rejects(propose('b', ['nope']), /mapped slice IDs/);
  await propose('b', ['two']);
  const approve = async () => ({
    type: 'minor-edit.approve',
    proposalId: (await read()).development!.proposal!.id,
  });
  assert.deepEqual((await read()).development!.plan.files, [file('a')]);
  assert.equal((await decide(await approve())).statusCode, 409); // open claim
  assert.ok((await read()).development!.proposal);
  await checkpoint('three', 'c3', 'verified');
  assert.equal(
    (
      await decide(await approve(), {
        ...host,
        authorization: `Bearer ${token}`,
      })
    ).statusCode,
    403,
  );
  const before = await read();
  assert.equal((await decide(await approve())).statusCode, 200);
  const after = await read();
  assert.deepEqual(after.development!.plan.files, [file('b')]);
  assert.equal(after.development!.review!.verdict, 'ready');
  assert.equal(after.development!.proposal, undefined);
  assert.deepEqual(after.sceneInputRevisions, before.sceneInputRevisions);
  assert.equal(after.rehearsalInputRevision, before.rehearsalInputRevision);
  assert.equal((await status('one')).status, 'accepted-with-skips');
  assert.equal((await status('two')).status, 'needs-verification');
  assert.equal((await status('two')).afterClaimId, null);
  assert.equal((await status('three')).status, 'verified');

  // A reopened slice can be waived without another claim, and a second waiver
  // keeps the first one's skipped checks.
  const waive = async (check: string) =>
    decide({
      type: 'slice.waive',
      planRevision: await revision(),
      sliceId: 'two',
      claimId: (await status('two')).lastClaimId,
      waivers: [{ check, reason: 'owner call' }],
    });
  assert.equal((await waive('first')).statusCode, 200);
  await start('two', 'again');
  await checkpoint('two', 'again', 'needs-verification');
  assert.equal((await waive('second')).statusCode, 200);
  assert.deepEqual(
    (await status('two')).skipped.map(({ check }) => check).sort(),
    ['first', 'second'],
  );
  await propose('f', ['two']);
  assert.equal((await decide(await approve())).statusCode, 200);

  // A second edit keeps the chain; the listed slice stays due.
  await propose('c', []);
  assert.equal((await decide(await approve())).statusCode, 200);
  assert.equal((await status('two')).status, 'needs-verification');
  assert.equal((await status('three')).status, 'verified');
  await start('one', 'c4');
  await checkpoint('one', 'c4', 'verified');
  assert.deepEqual((await status('one')).skipped, []);

  await propose('d', []);
  const rejected = await approve();
  assert.equal(
    (await decide({ ...rejected, type: 'minor-edit.reject' })).statusCode,
    200,
  );
  assert.deepEqual((await read()).development!.plan.files, [file('c')]);

  // A full remap still resets everything, as before.
  await apply({
    type: 'development.plan.set',
    plan: { ...(await read()).development!.plan, files: [file('e')] },
  });
  assert.equal((await read()).development!.review, undefined);
  assert.equal((await status('three')).status, 'planned');
  await readFile(join(root, 'projects', 'test', 'project.json'));
});

test('orchestrator handoff names its sources and grants no approval', () => {
  const prompt = orchestratorPrompt(
    { root: '/work/scene-loom', cli: 'cli', guide: 'guide' },
    { id: 'test', title: 'Test' },
  );
  for (const text of [
    '"/work/owner-rules.md"',
    'docs/ORCHESTRATOR_NOTES.md',
    'project read test',
    'Live state wins',
    'never my approval',
  ])
    assert.ok(prompt.includes(text), text);
});
