import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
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

// A small made-up screen: header, list rows and a tab bar.
async function screenImage(dir: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="844">
    <rect width="390" height="844" fill="#f3f1ec"/>
    <rect width="390" height="120" fill="#1f2a44"/>
    <text x="24" y="84" font-family="Helvetica" font-size="30" fill="#f3f1ec">Amp editor</text>
    ${[0, 1, 2, 3]
      .map(
        (row) =>
          `<rect x="24" y="${150 + row * 110}" width="342" height="90" rx="16" fill="#ffffff"/>`,
      )
      .join('')}
    <rect y="744" width="390" height="100" fill="#1f2a44"/>
    <text x="40" y="802" font-family="Helvetica" font-size="18" fill="#abbcff">Tones</text>
    <text x="250" y="802" font-family="Helvetica" font-size="18" fill="#f3f1ec">Save</text>
  </svg>`;
  const path = join(dir, 'home.png');
  await sharp(Buffer.from(svg)).png().toFile(path);
  return path;
}

async function board(page: Page) {
  const id = `mockups_${randomUUID()}`;
  const title = 'Amp Editor';
  const dir = await mkdtemp(join(tmpdir(), 'loom-mockups-'));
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
  const asset = cli(['asset', 'import', id], {
    path: await screenImage(dir),
    kind: 'mockup',
  });
  const scenes = [
    ['home', '1 — Home'],
    ['tones', '2 — Tones'],
    ['save', '3 — Save to amp'],
  ];
  const hotspot = (x = 0.05) => ({
    id: 'tones-tab',
    label: 'Tones tab',
    x,
    y: 0.88,
    width: 0.3,
    height: 0.1,
    connectionId: 'home-tones',
  });
  publish(
    ...scenes.map(([id, title]) => ({
      type: 'scene.create',
      scene: {
        id,
        title,
        description: `The ${title} screen.`,
        notes: '',
        supportingAssetIds: [],
      },
    })),
    {
      type: 'connection.create',
      connection: {
        id: 'home-tones',
        sourceSceneId: 'home',
        targetSceneId: 'tones',
      },
    },
    {
      type: 'connection.create',
      connection: {
        id: 'home-save',
        sourceSceneId: 'home',
        targetSceneId: 'save',
      },
    },
  );
  // One hotspot, on the phone only. The tablet has no screens.
  publish(
    {
      type: 'mockup.device.set',
      device: { id: 'phone', name: 'Phone', width: 390, height: 844 },
    },
    {
      type: 'mockup.device.set',
      device: { id: 'tablet', name: 'Tablet', width: 1024, height: 768 },
    },
    {
      type: 'mockup.screen.set',
      screen: {
        id: 'home-phone',
        sceneId: 'home',
        deviceId: 'phone',
        assetId: asset.id,
        hotspots: [hotspot()],
      },
    },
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
  const clean = async () => {
    await rm(join(root, 'projects', id), { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  };
  return { id, read, publish, hotspot, open, clean };
}

test('the mockup view wires hotspots, follows them, and keeps the owner approval', async ({
  page,
}) => {
  const { read, publish, hotspot, open, clean } = await board(page);
  try {
    await open();
    const storyboardCards = page.locator('.scene-card');
    await expect(storyboardCards).toHaveCount(3);
    await page.getByRole('button', { name: 'Mockups', exact: true }).click();
    const cards = page.locator('.mockup-card');
    await expect(cards).toHaveCount(3);
    await expect(storyboardCards).toHaveCount(0);
    // Phone: one wired hotspot and one unwired path.
    const labels = page.locator('.story-edge-label');
    await expect(labels.filter({ hasText: 'Tones tab' })).toHaveCount(1);
    await expect(labels.filter({ hasText: 'Unwired' })).toHaveCount(1);
    await expect(page.locator('.mockup-status')).toHaveText('Draft');
    await expect(page.locator('.mockup-gaps')).toContainText(
      '1 unwired path · 5 missing screens',
    );
    await expect(page.locator('.mockup-image')).toHaveCount(1);
    // Tablet: placeholders, and both connections unwired.
    await page.getByRole('button', { name: 'Tablet', exact: true }).click();
    await expect(page.locator('.mockup-placeholder')).toHaveCount(3);
    await expect(page.locator('.mockup-placeholder').first()).toHaveText(
      'No tablet screen',
    );
    await expect(labels.filter({ hasText: 'Unwired' })).toHaveCount(2);
    await expect(labels.filter({ hasText: 'Tones tab' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Phone', exact: true }).click();
    await expect(page.locator('.mockup-image')).toHaveCount(1);

    // Clicking a hotspot selects and frames the target without opening it.
    await page
      .getByRole('button', { name: /^Tones tab, goes to Tones$/ })
      .click();
    await expect(
      page.locator('.react-flow__node[data-id="tones"]'),
    ).toHaveClass(/selected/);
    await expect(
      page.locator('.react-flow__node[data-id="home"]'),
    ).not.toHaveClass(/selected/);
    await expect(page.locator('.scene-production-dialog')).toHaveCount(0);

    // The dialog lists the hotspots and the unwired path, and copies a revision prompt.
    await page.getByRole('button', { name: 'Open 1 — Home' }).click();
    const detail = page.getByRole('dialog', { name: '1 — Home' });
    await expect(detail).toBeVisible();
    const phone = detail.getByRole('region', { name: 'Phone' });
    await expect(phone.getByRole('list', { name: 'Hotspots' })).toContainText(
      'Tones tab→Tones',
    );
    await expect(
      phone.getByRole('list', { name: 'Unwired connections' }),
    ).toContainText('Unwired→ Save to amp');
    await expect(detail.getByRole('region', { name: 'Tablet' })).toContainText(
      'No tablet screen for this scene yet.',
    );
    await detail
      .getByRole('button', { name: 'Copy mockup revision prompt' })
      .click();
    const prompt = await page.evaluate(() => navigator.clipboard.readText());
    expect(prompt).toContain('Stage: Loom mockup revision');
    expect(prompt).toContain('Scene: 1 — Home (home)');
    expect(prompt).toContain('home-phone');
    await page.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);

    // The owner approves from Project prompts, after seeing the gaps.
    await page
      .getByRole('button', { name: 'Project prompts', exact: true })
      .click();
    await page.getByRole('button', { name: 'Approve mockups' }).click();
    const confirm = page.getByRole('group', { name: 'Confirm approval' });
    await expect(confirm).toContainText(
      '1 unwired path and 5 missing screens remain',
    );
    await confirm.getByRole('button', { name: 'Approve anyway' }).click();
    await expect(page.locator('.mockup-status')).toHaveText('Approved');
    expect(read().mockups?.approval?.basis).toBeTruthy();
    await expect(
      page.getByRole('button', { name: 'Mockups approved' }),
    ).toBeDisabled();
    await page.keyboard.press('Escape');

    // An agent change reopens it live.
    publish({
      type: 'mockup.screen.set',
      screen: {
        ...read().mockups!.screens[0],
        hotspots: [hotspot(0.1)],
      },
    });
    await expect(page.locator('.mockup-status')).toHaveText(
      'Changed since approval',
    );

    // The view choice survives a reload.
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Mockups', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.mockup-card')).toHaveCount(3);
    await page.getByRole('button', { name: 'Storyboard', exact: true }).click();
    await expect(page.locator('.scene-card')).toHaveCount(3);
    await page.reload();
    await expect(page.locator('.scene-card')).toHaveCount(3);
  } finally {
    await clean();
  }
});
