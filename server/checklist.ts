import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { repositoryRoot } from '../shared/config.js';
import { Id } from '../shared/schema.js';

const exec = promisify(execFile);
export const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const draftId = z.string().regex(/^[0-9a-f]{64}$/);
const positive = z.number().int().positive();
const source = z.object({
  loomProjectId: Id,
  storyboardId: Id,
  sceneId: Id,
  loomContentRevision: z.number().int().nonnegative(),
});
const item = z.object({
  id: Id,
  type: z.enum(['space', 'asset', 'placement', 'behavior']),
});
const checklist = z.object({
  format: z.literal('scene-rehearsal-approved-checklist'),
  version: z.literal(1),
  source: source.extend({
    draftId,
    sceneRevision: positive,
    checklistRevision: positive,
    contentDigest: digest,
  }),
  approval: z.object({ approvedAt: z.iso.datetime() }),
  items: z.array(
    z.union([
      item.extend({
        type: z.literal('asset'),
        assetId: Id,
        pinnedRevision: z
          .object({ projectId: Id, assetId: Id, revisionId: Id })
          .optional(),
      }),
      item.extend({ type: z.enum(['space', 'placement', 'behavior']) }),
    ]),
  ),
  specDigest: digest,
});

export type Checklist = z.infer<typeof checklist>;
type SceneIdentity = Pick<
  z.infer<typeof source>,
  'loomProjectId' | 'storyboardId' | 'sceneId'
>;
type Argument = string[];

export function checklistDigest(value: unknown) {
  const canonical = (input: unknown): string => {
    if (Array.isArray(input)) return '[' + input.map(canonical).join(',') + ']';
    if (input !== null && typeof input === 'object') {
      const fields = input as Record<string, unknown>;
      return (
        '{' +
        Object.keys(fields)
          .sort()
          .map((key) => JSON.stringify(key) + ':' + canonical(fields[key]))
          .join(',') +
        '}'
      );
    }
    if (
      input === null ||
      typeof input === 'string' ||
      typeof input === 'boolean' ||
      (typeof input === 'number' && Number.isFinite(input))
    )
      return JSON.stringify(input);
    throw new Error('Expected finite JSON values.');
  };
  return (
    'sha256:' + createHash('sha256').update(canonical(value)).digest('hex')
  );
}

async function connectRehearsal() {
  const checkout =
    process.env.SCENE_REHEARSAL_CHECKOUT ??
    join(repositoryRoot, '..', 'scene-rehearsal');
  const root =
    process.env.SCENE_REHEARSAL_DATA_DIR ??
    join(homedir(), 'Library', 'Application Support', 'Scene Rehearsal');
  if (!isAbsolute(checkout) || !isAbsolute(root))
    throw new Error('Expected absolute Rehearsal checkout and data paths.');
  const cwd = checkout;
  const env = { ...process.env, SCENE_REHEARSAL_DATA_DIR: root };
  const options = { cwd, env, timeout: 4000, maxBuffer: 4 * 1024 * 1024 };
  const report = await exec(
    'npm',
    ['--silent', 'start', '--', '--status'],
    options,
  );
  const status = z
    .object({
      running: z
        .object({
          dataDir: z.string(),
          port: z.number().int().min(1024).max(65535),
          url: z.string(),
        })
        .nullable(),
    })
    .parse(JSON.parse(report.stdout));
  const running = status.running;
  if (
    !running ||
    running.dataDir !== (await realpath(root)) ||
    running.url !== `http://127.0.0.1:${running.port}`
  )
    throw new Error('The configured Rehearsal service is unavailable.');

  // Fixed loopback port makes Rehearsal CLI discovery read-only even if
  // the service exits between the status check and a subsequent command.
  return async (args: Argument): Promise<{ code: number; body: unknown }> => {
    try {
      const { stdout } = await exec(
        'npm',
        ['--silent', 'run', 'cli', '--', ...args],
        {
          ...options,
          env: { ...env, SCENE_REHEARSAL_PORT: String(running.port) },
        },
      );
      return { code: 0, body: JSON.parse(stdout) as unknown };
    } catch (error) {
      const { code, stdout } = error as { code?: number; stdout?: string };
      if ((code === 3 || code === 4) && stdout)
        return { code, body: JSON.parse(stdout) as unknown };
      throw error;
    }
  };
}

export async function readChecklist(
  target: SceneIdentity,
  expected?: string,
  run?: Awaited<ReturnType<typeof connectRehearsal>>,
): Promise<{ pending: true; reopened: boolean } | { snapshot: Checklist }> {
  run ??= await connectRehearsal();
  const key = [target.loomProjectId, target.storyboardId, target.sceneId].join(
    '/',
  );
  const list = z
    .object({
      drafts: z.array(
        z.object({ key: z.string(), digest: draftId, rev: positive }),
      ),
    })
    .parse((await run(['list'])).body);
  const draft = list.drafts.find((item) => item.key === key);
  if (!draft) return { pending: true, reopened: false };
  const revision = z
    .object({
      digest: draftId,
      draftRev: positive,
      scene: z.object({ version: z.literal(3), plan: source }),
      checklistReview: z.object({
        checklistRevision: z.number().int().nonnegative(),
      }),
    })
    .parse((await run(['read', draft.digest])).body);
  const matches = (candidate: z.infer<typeof source>) =>
    candidate.loomProjectId === target.loomProjectId &&
    candidate.storyboardId === target.storyboardId &&
    candidate.sceneId === target.sceneId;
  if (
    !matches(revision.scene.plan) ||
    revision.digest !== draft.digest ||
    revision.draftRev !== draft.rev
  )
    throw new Error('Rehearsal draft identity changed.');
  let response = await run([
    'spec',
    draft.digest,
    ...(expected ? ['--expect', expected] : []),
  ]);
  let replacement: string | undefined;
  if (response.code === 3) {
    const { check } = z
      .object({
        check: z.object({
          expected: digest,
          current: digest,
          stale: z.literal(true),
        }),
      })
      .parse(response.body);
    if (check.expected !== expected || check.current === expected)
      throw new Error('Unexpected Rehearsal staleness response.');
    replacement = check.current;
    response = await run(['spec', draft.digest]);
  }
  if (response.code === 4) {
    z.object({ code: z.literal('CHECKLIST_UNAPPROVED') }).parse(response.body);
    return {
      pending: true,
      reopened: revision.checklistReview.checklistRevision > 0,
    };
  }
  if (response.code !== 0)
    throw new Error('Could not read approved Rehearsal checklist.');
  const raw = response.body as Record<string, unknown>;
  const snapshot = checklist.parse(raw);
  const { specDigest, ...body } = raw;
  if (
    checklistDigest(body) !== specDigest ||
    !matches(snapshot.source) ||
    snapshot.source.draftId !== draft.digest ||
    snapshot.source.sceneRevision !== draft.rev ||
    snapshot.source.loomContentRevision !==
      revision.scene.plan.loomContentRevision ||
    snapshot.source.checklistRevision !==
      revision.checklistReview.checklistRevision ||
    ((replacement ?? expected) &&
      (replacement ?? expected) !== snapshot.source.contentDigest)
  )
    throw new Error(
      'Rehearsal approved checklist changed or failed validation.',
    );
  return { snapshot };
}
