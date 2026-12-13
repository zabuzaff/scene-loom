import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/app.js';
import { migrate } from '../../server/migration.js';
import { Store } from '../../server/store.js';

test('archived storyboard opens from a collapsed section and stays readable', async ({
  page,
}) => {
  const temp = await mkdtemp(join(tmpdir(), 'loom-archive-browser-'));
  const input = join(temp, 'input');
  const output = join(temp, 'output');
  const id = 'kairo-research-1794453064025';
  const canonical = 'storyboard_1a074ef0-9547-4a61-9c79-184dfc3de6d3';
  try {
    const store = new Store(input);
    await store.create({ id: 'active', title: 'Active project' });
    await store.create({ id, title: 'Owning fixture' });
    await store.apply({
      schemaVersion: 1,
      projectId: id,
      requestId: 'fixture',
      expectedContentRevision: 0,
      operations: [
        {
          type: 'scene.create',
          scene: {
            id: 'archive-scene',
            title: 'Archived scene',
            description: 'A scene from an earlier storyboard.',
            notes: 'Preserve these notes.',
            supportingAssetIds: [],
          },
        },
      ],
    });
    // The canonical storyboard is a named copy under the archived Baseline.
    const copy = await store.createStoryboard(id, { name: 'Cozy office' });
    const folder = join(input, 'projects', canonical);
    await rename(join(input, 'projects', copy.id), folder);
    const file = join(folder, 'project.json');
    await writeFile(
      file,
      JSON.stringify({
        ...JSON.parse(await readFile(file, 'utf8')),
        id: canonical,
      }),
    );
    await migrate(input, output, true);
    const { app } = await createApp({ root: output, port: 4320 });
    try {
      const address = await app.listen({ host: '127.0.0.1', port: 4320 });
      await page.goto(address);
      await page.getByRole('button', { name: /Active project/ }).click();
      // The owning project heads its active storyboard.
      await page
        .getByRole('button', { name: /Owning fixture Baseline archived/ })
        .click();
      const trigger = page.locator('.project-trigger');
      await expect(trigger).toContainText('Cozy office');
      await expect(
        page.getByText('Archived storyboard · Read only'),
      ).toHaveCount(0);
      await expect(
        page.getByRole('button', {
          name: 'Copy edit prompt for Archived scene',
        }),
      ).toBeVisible();
      await trigger.click();
      const storyboards = page.getByRole('group', { name: 'Storyboards' });
      await expect(storyboards.getByRole('button')).toHaveText(['Cozy office']);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Project prompts' }).click();
      const mode = page.getByRole('switch', { name: 'Development started' });
      await mode.click();
      await expect(mode).toHaveAttribute('aria-checked', 'true');
      await trigger.click();
      const archive = page.locator('details.archived-projects');
      await expect(archive).toBeVisible();
      await expect(
        archive.getByRole('button', { name: /Owning fixture/ }),
      ).toBeHidden();
      await archive.locator('summary').press('Enter');
      await page.screenshot({ path: 'test-results/archived-picker.png' });
      await archive.getByRole('button', { name: /Owning fixture/ }).click();
      await expect(
        page.getByText('Archived storyboard · Read only'),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Arrange scenes' }),
      ).toHaveCount(0);
      await expect(
        page.getByRole('button', {
          name: 'Copy edit prompt for Archived scene',
        }),
      ).toHaveCount(0);
      await page.getByRole('button', { name: 'Open Archived scene' }).click();
      await expect(
        page.locator('.scene-detail').getByText('Preserve these notes.'),
      ).toBeVisible();
      await expect(page.locator('.react-flow__node.draggable')).toHaveCount(0);
      await page.screenshot({ path: 'test-results/archived-scene.png' });
      // Scenes open in a modal; close it before using the picker.
      await page.keyboard.press('Escape');
      await expect(page.locator('.scene-production-dialog')).toHaveCount(0);
      // The active storyboard stays reachable from the archived Baseline.
      await trigger.click();
      await page
        .getByRole('button', { name: /Owning fixture Baseline archived/ })
        .click();
      await expect(trigger).toContainText('Cozy office');
    } finally {
      await page.close();
      const closing = app.close();
      // The picker can still be reading a thumbnail after the page closes.
      app.server.closeAllConnections();
      await closing;
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
