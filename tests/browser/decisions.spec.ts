import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { visionFixture } from '../vision-fixture';
import type { ProjectData } from '../../shared/schema';

const root = '/private/tmp/scene-loom-browser-tests';
const cli = (args: string[], input?: unknown) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'cli/index.ts',
        ...args,
        ...(input === undefined ? [] : ['-']),
      ],
      {
        encoding: 'utf8',
        input: input === undefined ? undefined : JSON.stringify(input),
        env: { ...process.env, SCENE_LOOM_DATA_DIR: root },
      },
    ),
  ).data;

async function board(page: Page, game = false) {
  const id = `progress_${randomUUID()}`;
  const title = game ? 'Tide Garden' : 'Booking Studio';
  cli(['project', 'create'], { id, title });
  const read = (): ProjectData => cli(['project', 'read', id]);
  const publish = (...operations: unknown[]) =>
    cli(['project', 'apply', id], {
      schemaVersion: 1,
      projectId: id,
      expectedContentRevision: read().contentRevision,
      requestId: `op_${randomUUID()}`,
      operations,
    });
  const scenes = game
    ? [['garden', 'Enter the garden']]
    : [
        ['search', 'Search appointments'],
        ['list', 'Choose a time'],
        ['confirm', 'Confirm appointment'],
      ];
  publish(
    {
      type: 'project.vision.set',
      vision: {
        ...visionFixture,
        name: title,
        projectType: game ? '3D exploration game' : 'Web app',
      },
    },
    ...scenes.map(([id, title]) => ({
      type: 'scene.create',
      scene: {
        id,
        title,
        description: game
          ? 'Walk through the courtyard and try the gate.'
          : 'Find a convenient time in the schedule.',
        notes: game
          ? 'Keep the gate visible from the entrance. '.repeat(120)
          : '',
        supportingAssetIds: [],
      },
    })),
  );
  const open = async () => {
    await page.goto('/');
    const trigger = page.locator('.project-trigger');
    await expect(trigger).toBeVisible();
    if (!(await trigger.innerText()).includes(title)) {
      await trigger.click();
      await page
        .getByRole('button', { name: `${title} ${scenes.length} scenes` })
        .click();
    }
  };
  const clean = () =>
    rm(join(root, 'projects', id), { recursive: true, force: true });
  return { id, title, read, publish, open, clean };
}

test('the owner approves a minor plan edit and records skipped checks in the browser', async ({
  page,
}) => {
  const { read, publish, open, clean } = await board(page);
  const file = (digit: string) => ({
    path: 'docs/booking-plan.md',
    sha256: digit.repeat(64),
  });
  try {
    publish({
      type: 'development.plan.set',
      plan: {
        repository: '/fixture/.git',
        files: [file('a')],
        slices: [
          {
            id: 'booking',
            name: 'Search and choose',
            sceneIds: ['search'],
            dependencies: [],
          },
        ],
      },
    });
    const planRevision = read().development!.planRevision;
    publish({
      type: 'development.plan.review',
      planRevision,
      review: { verdict: 'ready', evidence: 'Reviewed.' },
    });
    publish({
      type: 'development.start',
      planRevision,
      sceneId: 'search',
      sliceId: 'booking',
      afterClaimId: null,
      claimId: 'run',
    });
    publish({
      type: 'development.checkpoint',
      planRevision,
      sliceId: 'booking',
      claimId: 'run',
      checkpoint: {
        status: 'needs-verification',
        changed: 'Saved selection.',
        remaining: 'Check on phone.',
        resume: 'Open appointments.',
        evidence: [],
      },
    });
    publish({
      type: 'development.plan.propose-minor',
      planRevision,
      files: [file('b')],
      affectedSliceIds: [],
      summary: 'Clarified the button wording.',
    });
    await open();
    const actions = async () => {
      const trigger = page.getByRole('button', {
        name: 'Project prompts',
        exact: true,
      });
      if ((await trigger.getAttribute('aria-expanded')) !== 'true')
        await trigger.click();
    };
    await actions();
    await page
      .getByRole('button', { name: 'Copy orchestrator handoff prompt' })
      .click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      'docs/ORCHESTRATOR_NOTES.md',
    );
    await actions();
    await page.screenshot({ path: 'test-results/decision-minor.png' });
    await page.getByRole('button', { name: 'Approve minor edit' }).click();
    await expect(
      page.getByRole('button', { name: 'Approve minor edit' }),
    ).toHaveCount(0);
    expect(read().development!.review!.verdict).toBe('ready');
    await page.keyboard.press('Escape');
    await page.reload();
    const card = page.getByRole('article', { name: 'Search appointments' });
    await card
      .getByRole('button', { name: 'Open Search appointments' })
      .first()
      .click();
    // Scene details open in a dialog portalled outside the card.
    const detail = page.getByRole('dialog', { name: 'Search appointments' });
    await detail.getByText('Search and choose · Needs verification').click();
    await detail.getByRole('button', { name: 'Skip checks' }).click();
    await detail.getByLabel('Checks being skipped').fill('Phone check');
    await detail.getByLabel('Reason').fill('No phone today');
    await detail.getByRole('button', { name: 'Accept with skips' }).click();
    await expect(detail).toContainText('Accepted with skips');
    await expect(detail).toContainText('Skipped by owner, not passed');
    await page.screenshot({ path: 'test-results/decision-waived.png' });
  } finally {
    await clean();
  }
});
