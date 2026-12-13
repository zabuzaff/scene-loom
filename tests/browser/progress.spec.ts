import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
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

test('ordinary cards select the reviewed slice and resume a shared checkpoint after reload', async ({
  page,
}) => {
  const { id, read, publish, open, clean } = await board(page);
  const files = [{ path: 'docs/booking-plan.md', sha256: 'a'.repeat(64) }];
  const slices = [
    {
      id: 'booking-search',
      name: 'Search and choose',
      sceneIds: ['search', 'list'],
      dependencies: [],
    },
    {
      id: 'confirmation',
      name: 'Confirmation',
      sceneIds: ['confirm'],
      dependencies: ['booking-search'],
    },
    {
      id: 'filters',
      name: 'Saved filters',
      sceneIds: ['search'],
      dependencies: [],
    },
  ];
  const plan = {
    type: 'development.plan.set',
    plan: { repository: '/fixture/.git', files, slices },
  };
  try {
    publish(plan);
    await open();
    const search = page.getByRole('article', { name: 'Search appointments' });
    const list = page.getByRole('article', { name: 'Choose a time' });
    const confirm = page.getByRole('article', { name: 'Confirm appointment' });
    await expect(search).toContainText('Plan needs review');
    const planRevision = read().development!.planRevision;
    publish({
      type: 'development.plan.review',
      planRevision,
      review: {
        verdict: 'ready',
        evidence: 'Reviewed checkout and exact plan files.',
      },
    });
    const start = search.getByRole('button', {
      name: 'Copy start development prompt',
    });
    await start.click();
    const copied = () => page.evaluate(() => navigator.clipboard.readText());
    for (const value of [
      `scene read ${id} search`,
      'booking-search',
      files[0].sha256,
      'development.start',
    ])
      expect(await copied()).toContain(value);
    await expect(confirm).toContainText('Waiting for Search and choose');
    await expect(
      confirm.getByRole('button', { name: 'Open Search appointments' }),
    ).toBeVisible();
    await expect(search.locator('progress')).toHaveCount(0);
    await page.screenshot({
      path: 'test-results/progress-ordinary-compact.png',
    });
    publish({
      type: 'development.start',
      planRevision,
      sceneId: 'search',
      sliceId: 'booking-search',
      afterClaimId: null,
      claimId: 'run',
    });
    await expect(search).toContainText('In development');
    await expect(list).toContainText('In development');
    publish({
      type: 'development.checkpoint',
      planRevision,
      sliceId: 'booking-search',
      claimId: 'run',
      checkpoint: {
        status: 'needs-verification',
        changed: 'Saved search selection.',
        remaining: 'Check selection after login.',
        resume: 'Open /appointments after signing in.',
        evidence: ['Search component test passed.'],
      },
    });
    await page.reload();
    await expect(list).toContainText('Needs verification');
    await list
      .getByRole('button', { name: 'Copy continue development prompt' })
      .click();
    expect(await copied()).toContain('Open /appointments after signing in.');
    publish({
      type: 'development.start',
      planRevision,
      sceneId: 'search',
      sliceId: 'filters',
      afterClaimId: null,
      claimId: 'filters-run',
    });
    // The status chip and the slice name share one line on the card.
    const searchState = search.locator('.scene-state-line');
    await expect(searchState).toContainText('In development');
    await expect(searchState).toContainText('Saved filters');
    await confirm
      .getByRole('button', { name: 'Open Search appointments' })
      .click();
    // Scene details open in a dialog portalled outside the card.
    const searchDetail = page.getByRole('dialog', {
      name: 'Search appointments',
    });
    await expect(
      searchDetail.getByRole('heading', { name: 'Development slices' }),
    ).toBeVisible();
    await searchDetail
      .getByRole('button', { name: 'Copy continue development prompt' })
      .click();
    expect(await copied()).toContain('sliceId booking-search');
    publish({
      type: 'development.start',
      planRevision,
      sceneId: 'search',
      sliceId: 'booking-search',
      afterClaimId: 'run',
      claimId: 'resume-run',
    });
    for (const [sliceId, claimId] of [
      ['filters', 'filters-run'],
      ['booking-search', 'resume-run'],
    ]) {
      publish({
        type: 'development.checkpoint',
        planRevision,
        sliceId,
        claimId,
        checkpoint: {
          status: 'in-development',
          changed: 'Paused for plan revision.',
          remaining: 'Resume under the reviewed replacement.',
          resume: 'Read the new plan mapping.',
          evidence:
            sliceId === 'booking-search'
              ? ['Search component test passed.']
              : [],
        },
      });
    }
    publish({
      ...plan,
      plan: {
        ...plan.plan,
        slices,
        files: [{ ...files[0], sha256: 'b'.repeat(64) }],
      },
    });
    // The open dialog hides the card from the accessibility tree.
    await expect(searchDetail).toContainText('Plan needs review');
    await expect(
      page.getByRole('button', { name: 'Copy continue development prompt' }),
    ).toHaveCount(0);
    await searchDetail
      .getByText('Search and choose · Planned', { exact: true })
      .click();
    await expect(searchDetail).toContainText('Earlier plan evidence');
    await expect(searchDetail).toContainText('Search component test passed.');
  } finally {
    await clean();
  }
});

test('a game scene hands off to Rehearsal and its production details scroll independently', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 445 });
  const { id, read, open, clean } = await board(page, true);
  try {
    await open();
    const scene = page.getByRole('article', { name: 'Enter the garden' });
    await scene.getByRole('button', { name: 'Open Enter the garden' }).click();
    const modal = page.getByRole('dialog', { name: 'Enter the garden' });
    await expect(
      modal.getByRole('heading', { name: 'Where you left off' }),
    ).toBeVisible();
    await expect(
      modal.getByRole('button', { name: 'Copy in-game scene review prompt' }),
    ).toHaveCount(0);
    await modal.getByRole('button', { name: 'Continue in Rehearsal' }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toContain('Stage: Rehearsal draft');
    const toast = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: 'Continue prompt copied.' });
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(
      'Paste it into your Rehearsal builder chat.',
    );
    await expect
      .poll(() =>
        toast.evaluate((element) => {
          const toastElement = element as HTMLElement;
          const bounds = element.getBoundingClientRect();
          const x = bounds.left + bounds.width / 2;
          const y = bounds.top + bounds.height / 2;
          const dialog = document.querySelector('.scene-production-dialog')!;
          const modalBounds = dialog.getBoundingClientRect();
          // Radix blocks pointer interaction outside the dialog. Enable hit
          // testing on this element momentarily to measure paint order.
          toastElement.style.pointerEvents = 'auto';
          const first = document.elementFromPoint(x, y);
          toastElement.style.removeProperty('pointer-events');
          return (
            y < modalBounds.bottom &&
            y > modalBounds.top &&
            element.contains(first)
          );
        }),
      )
      .toBe(true);
    const handoff = await page.evaluate(() => navigator.clipboard.readText());
    expect(JSON.parse(handoff.match(/^Source: (.+)$/m)![1])).toEqual({
      loomProjectId: id,
      storyboardId: id,
      sceneId: 'garden',
      loomContentRevision: read().contentRevision,
    });
    expect(handoff).toContain('Walk through the courtyard and try the gate.');
    expect(handoff).toContain(
      'the owner finalizes the ticked items in Rehearsal',
    );
    const details = modal.locator('.scene-production-body');
    await details.evaluate((element) => {
      element.scrollTop = 0;
    });
    await details.hover();
    const viewport = page.locator('.react-flow__viewport');
    const transform = await viewport.getAttribute('style');
    await page.mouse.wheel(0, 450);
    await expect
      .poll(() => details.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    expect(await viewport.getAttribute('style')).toBe(transform);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    expect(
      await scene.evaluate((element) => (element as HTMLElement).offsetWidth),
    ).toBe(300);
  } finally {
    await clean();
  }
});

test('legacy review and draft remain readable, with a Not live Foundry fallback', async ({
  page,
}) => {
  const id = `history_${randomUUID()}`;
  const folder = join(root, 'projects', id);
  const draftId = 'a'.repeat(64);
  const source = {
    libraryId: 'fixture_foundry',
    assetId: 'gate',
    revisionId: 'prior-revision',
  };
  const staged = await mkdtemp(join(root, 'history-fixture-'));
  await writeFile(
    join(staged, 'project.json'),
    JSON.stringify({
      schemaVersion: 1,
      id,
      title: 'Historical Garden',
      contentRevision: 1,
      layoutRevision: 0,
      rehearsalInputRevision: 1,
      updatedAt: '2026-11-24T00:00:00Z',
      meshFoundryEnabled: true,
      scenes: [
        {
          id: 'garden',
          title: 'Historical gate',
          description: 'Garden',
          notes: '',
          supportingAssetIds: [],
          selectedAssets: [{ name: 'Gate', required: true, source }],
          rehearsalEvents: [
            {
              kind: 'orchestration',
              eventId: 'sync',
              record: {
                stage: 'sync',
                inputRevision: 1,
                libraryId: source.libraryId,
                entries: [{ name: 'Gate', required: true, source }],
              },
            },
            {
              kind: 'orchestration',
              eventId: 'draft',
              record: {
                stage: 'draft',
                builder: 'Builder',
                url: 'http://127.0.0.1:4331',
                draftId,
                scenarioId: 'arrival',
              },
            },
            {
              kind: 'orchestration',
              eventId: 'review',
              record: {
                stage: 'game-review',
                draftId,
                reviewer: 'Reviewer',
                build: 'historical-build',
                route: '/garden',
                verdict: 'ready',
                findings: ['Historical observation.'],
              },
            },
          ],
        },
      ],
      assets: {},
      connections: [],
      positions: { garden: { x: 0, y: 0 } },
      assetSuggestions: [
        {
          id: 'gate',
          name: 'Earlier gate',
          description: 'A gate',
          explanation: 'For the entrance',
          sceneIds: ['garden'],
          result: source,
        },
      ],
    }),
  );
  await rename(staged, folder);
  try {
    await page.addInitScript(
      (projectId) => localStorage.setItem('scene-loom-project', projectId),
      id,
    );
    await page.goto('/');
    await page
      .getByRole('button', { name: 'Project Vision', exact: true })
      .click();
    await page
      .getByText('Historical asset suggestions', { exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Earlier gate' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Close Project Vision' }).click();
    await page.getByRole('button', { name: 'Open Historical gate' }).click();
    const modal = page.getByRole('dialog', { name: 'Historical gate' });
    const prerequisites = modal.locator('section').filter({
      has: page.getByRole('heading', { name: 'Scene prerequisites' }),
    });
    await expect(
      prerequisites.getByText('Not live', { exact: true }),
    ).toHaveCount(2);
    await expect(modal.getByText(/last recorded state/)).toBeVisible();
    await page.screenshot({ path: 'test-results/scene-gates-not-live.png' });
    await expect(
      modal.getByText('gate / prior-revision', { exact: true }),
    ).toBeVisible();
    await modal.getByText('Earlier evidence', { exact: true }).click();
    await modal.getByText('game review', { exact: true }).click();
    await expect(modal.getByText(/historical-build/)).toBeVisible();
    await modal.getByText('draft', { exact: true }).click();
    await expect(
      modal.getByRole('link', { name: /Open historical rehearsal/ }),
    ).toBeVisible();
    await expect(
      modal.getByRole('button', { name: 'Mark Gate resolved (owner)' }),
    ).toHaveCount(0);
    await page.screenshot({ path: 'test-results/loom-legacy-history.png' });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('the Project Vision panel shows the stored design direction read-only', async ({
  page,
}) => {
  const { publish, open, clean } = await board(page);
  try {
    publish({
      type: 'project.design-direction.set',
      designDirection: {
        name: 'Signal Ledger',
        summary: 'Dense ink-on-paper tables with one hot accent.',
        palette: ['#101418 ink', '#f2efe6 paper', '#ff4f1f accent'],
        typePairing: 'Space Grotesk headings, IBM Plex Mono data',
        layoutIdea: 'Left rail index with a wide ledger column.',
        sources: [
          {
            url: 'https://example.com/ledger',
            observedTrait: 'Hairline rules',
          },
        ],
        rejectedAlternatives: ['Glassy dashboard: too close to a sibling.'],
        chosenAt: '2026-11-22T10:00:00.000Z',
      },
    });
    await open();
    await page
      .getByRole('button', { name: /Project Vision/ })
      .first()
      .click();
    const panel = page.getByRole('dialog', { name: 'Project Vision' });
    const direction = panel.getByRole('region', { name: 'Design direction' });
    await expect(direction).toContainText('Signal Ledger');
    await expect(direction).toContainText('#ff4f1f accent');
    await expect(direction).toContainText('Hairline rules');
    await expect(direction.getByRole('button')).toHaveCount(0);
    await direction.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'test-results/design-direction.png' });
  } finally {
    await clean();
  }
});
