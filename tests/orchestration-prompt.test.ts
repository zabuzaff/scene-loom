import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inGameReviewPrompt,
  rehearsalDraftPrompt,
  repositoryPrompt,
} from '../client/api';
import { Project } from '../shared/schema';

const info = { root: '/r', cli: 'cli', guide: 'guide.md' };
const project = Project.parse({
  schemaVersion: 1,
  id: 'copy',
  title: 'Garden',
  contentRevision: 7,
  rehearsalInputRevision: 4,
  layoutRevision: 0,
  updatedAt: '',
  storyboard: {
    projectId: 'baseline',
    name: 'Copy',
    sourceId: 'baseline',
    sourceContentRevision: 3,
  },
  scenes: [
    {
      id: 'gate',
      title: 'The gate',
      description: 'Open the courtyard gate.',
      notes: 'Keep the entrance in view.',
      supportingAssetIds: [],
    },
  ],
  assets: {},
  positions: {},
  connections: [],
});
const scene = project.scenes[0];

test('Rehearsal handoff captures the exact current storyboard identity and tickable checklist', () => {
  const prompt = rehearsalDraftPrompt(info, project, scene);
  assert.deepEqual(JSON.parse(prompt.match(/^Source: (.+)$/m)![1]), {
    loomProjectId: 'baseline',
    storyboardId: 'copy',
    sceneId: 'gate',
    loomContentRevision: 7,
  });
  for (const text of [
    scene.description,
    scene.notes,
    'independently tickable',
    'Space size',
    'Assets',
    'Placements',
    'Behaviors',
    'reach against pinned character limits',
    'owner finalizes',
    'Mesh Foundry',
  ])
    assert.ok(prompt.includes(text), text);
  assert.doesNotMatch(
    prompt,
    /rehearsal\.record|asset-suggestion|selectedAssets/,
  );
});

test('in-game review checks development mode and requires measured invariants', () => {
  const prompt = inGameReviewPrompt(info, project, scene);
  assert.match(prompt, /stop unless Development started is on/);
  assert.match(
    prompt,
    /expected value and tolerance, the measurement method, actual value with units/,
  );
  assert.doesNotMatch(prompt, /rehearsal\.record|REVIEW_EVIDENCE_REQUIRED/);
});

test('repository plan keeps design direction and reads live gates', () => {
  const prompt = repositoryPrompt(info, project, 'plan');
  assert.match(prompt, /project\.design-direction\.set/);
  assert.match(prompt, /designDirection of my other Scene Loom projects/);
  assert.match(prompt, /project development-mode copy/);
  assert.match(
    prompt,
    /Development planning → independent development plan reviewer/,
  );
});

test('repository frontend prompts require shadcn/ui for web and exclude games and mobile', () => {
  for (const action of ['plan', 'review', 'develop'] as const) {
    const prompt = repositoryPrompt(info, project, action);
    assert.match(
      prompt,
      /Websites, web apps, web systems and browser-based developer tools use shadcn\/ui/,
    );
    assert.match(prompt, /Games and mobile apps never use shadcn\/ui/);
    assert.match(
      prompt,
      /If an existing web repository already uses a different component library, keep it/,
    );
    assert.equal(prompt.match(/pick the UI base by project type/g)?.length, 1);
    if (action === 'plan')
      assert.match(prompt, /apply the design direction through theme tokens/);
  }
});
