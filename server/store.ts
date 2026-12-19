import {
  copyFile,
  mkdtemp,
  rm,
  mkdir,
  readFile,
  writeFile,
  rename,
  readdir,
  stat,
  unlink,
} from 'node:fs/promises';
import { dirname, join, basename, isAbsolute } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import sharp, { type Metadata } from 'sharp';
import { z } from 'zod';
import {
  OwnerDecision,
  isSettled,
  planError,
  sceneDevelopment,
  sliceProgress,
} from '../shared/development.js';
import { SceneGates } from './scene-gates.js';
import type { DevelopmentMode } from '../shared/development-mode.js';
import { BaselineName } from '../shared/storyboard.js';
import { mockupBasis } from '../shared/mockups.js';
import {
  Id,
  Project,
  Batch,
  CreateProject,
  CreateStoryboard,
  Storyboard,
  type StoryboardSummary,
  LayoutPatch,
  ProjectSettings,
  Restore,
  Viewport,
  MockupApprovalRequest,
  type ProjectData,
  type BatchData,
  type AssetKind,
  type ProjectSummary,
} from '../shared/schema.js';

export class StudioError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public suggestion = 'Check the input and retry.',
    public location?: string,
  ) {
    super(message);
  }
}
export function fail(
  code: string,
  message: string,
  status = 400,
  suggestion?: string,
  location?: string,
): never {
  throw new StudioError(code, message, status, suggestion, location);
}
type Receipt = { id: string; hash: string; result: MutationResult };
type State = z.infer<typeof Project> & { receipts: Receipt[] };
export type MutationResult = {
  success: true;
  projectId: string;
  contentRevision: number;
  affectedIds: string[];
  warnings: string[];
  dryRun?: boolean;
};
const StoredState = Project.extend({
  receipts: z
    .array(
      z.strictObject({
        id: Id,
        hash: z.string().regex(/^[a-f0-9]{64}$/),
        result: z.strictObject({
          success: z.literal(true),
          projectId: Id,
          contentRevision: z.number().int().nonnegative(),
          affectedIds: z.array(Id),
          warnings: z.array(z.string()),
        }),
      }),
    )
    .max(100)
    .default([]),
});
const hash = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
export async function atomicWrite(file: string, value: unknown) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(value, null, 2) + '\n', {
      mode: 0o600,
    });
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
}
const ModeTransition = z.strictObject({
  sceneId: Id.optional(),
  enabled: z.boolean(),
  changedAt: z.iso.datetime(),
});
const ModeHistory = z.array(ModeTransition);

function validateAssetPaths(id: string, asset: State['assets'][string]) {
  if (
    asset.id !== id ||
    asset.path !== `assets/${id}.webp` ||
    asset.thumbnailPath !== `thumbnails/${id}.webp`
  )
    fail('INVALID_ASSET', `Invalid stored paths for image ${id}.`, 409);
}

export class Store extends EventEmitter {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    public root: string,
    private readonly gates = new SceneGates(),
  ) {
    super();
  }
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task);
    this.tail = next.catch(() => {});
    return next;
  }
  private folder(id: string) {
    return join(this.root, 'projects', Id.parse(id));
  }
  private async hasArchiveMarker(id: string) {
    try {
      await stat(join(this.folder(id), 'archive.json'));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }
  private async storyboardIdentity(id: string) {
    return readFile(join(this.folder(id), 'storyboard.json'), 'utf8')
      .then((raw) => Storyboard.parse(JSON.parse(raw)))
      .catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return undefined;
      });
  }
  private async assertActive(id: string) {
    if (await this.hasArchiveMarker(id)) this.archivedError(id);
  }
  private archivedError(id: string): never {
    fail(
      'PROJECT_ARCHIVED',
      `Storyboard ${id} is archived.`,
      409,
      'Open an active storyboard to make changes.',
    );
  }
  // Archiving is per target. A storyboard never inherits it from its Baseline.
  private async loadActive(id: string) {
    await this.assertActive(id);
    return this.load(id);
  }
  async validateMigrationTarget(id: string) {
    const state = await this.load(id);
    if (state.id !== id)
      fail('INVALID_PROJECT_ID', 'Project ID does not match its folder.');
    if (state.storyboard) {
      // A damaged Baseline is reported on its own entry. Healthy storyboards
      // stay active, as they do in the studio during Baseline recovery.
      const owner = await this.load(state.storyboard.projectId).catch(
        (error) => {
          if (
            !(error instanceof StudioError) ||
            error.code !== 'CORRUPT_PROJECT'
          )
            throw error;
          return undefined;
        },
      );
      if (
        owner &&
        (owner.id !== state.storyboard.projectId || owner.storyboard)
      )
        fail(
          'INVALID_STORYBOARD_OWNER',
          'Storyboard must belong to a Baseline.',
        );
    }
    for (const [assetId, asset] of Object.entries(state.assets)) {
      validateAssetPaths(assetId, asset);
      for (const path of [
        asset.path,
        asset.thumbnailPath,
        `assets/${assetId}.source`,
      ]) {
        const file = await stat(join(this.folder(id), path)).catch((error) => {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          return undefined;
        });
        if (!file?.isFile())
          fail('MISSING_ASSET', `Stored image file is missing: ${path}.`);
      }
    }
    await this.validate(state);
  }
  private async load(id: string): Promise<State> {
    try {
      return StoredState.parse(
        JSON.parse(
          await readFile(join(this.folder(id), 'project.json'), 'utf8'),
        ),
      );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        fail(
          'NOT_FOUND',
          `Project ${id} does not exist.`,
          404,
          'List projects and use an existing project ID.',
        );
      if (e instanceof z.ZodError || e instanceof SyntaxError)
        fail(
          'CORRUPT_PROJECT',
          `Project ${id} could not be read safely.`,
          500,
          'Restore a valid backup; do not overwrite project.json.',
        );
      throw e;
    }
  }
  async read(id: string): Promise<ProjectData> {
    const { receipts: _receipts, ...stored } = await this.load(id);
    const project: ProjectData = stored;
    if (project.storyboard) {
      try {
        project.title = (await this.load(project.storyboard.projectId)).title;
      } catch (error) {
        if (
          !(
            error instanceof StudioError &&
            ['NOT_FOUND', 'CORRUPT_PROJECT'].includes(error.code)
          ) &&
          (error as NodeJS.ErrnoException).code !== 'EACCES'
        )
          throw error;
      }
    }
    if (await this.hasArchiveMarker(id)) project.archived = true;
    return project;
  }
  async list(): Promise<ProjectSummary[]> {
    const dir = join(this.root, 'projects');
    await mkdir(dir, { recursive: true });
    const entries = await readdir(dir, { withFileTypes: true });
    const entriesWithState = await Promise.all(
      entries
        .filter((e) => e.isDirectory() && Id.safeParse(e.name).success)
        .map(
          async (
            e,
          ): Promise<{
            summary: ProjectSummary;
            storyboard?: ProjectData['storyboard'];
          }> => {
            try {
              const p = await this.read(e.name);
              if (p.id !== e.name)
                fail(
                  'CORRUPT_PROJECT',
                  'Project ID does not match its folder.',
                  500,
                );
              return {
                storyboard: p.storyboard,
                summary: {
                  id: p.id,
                  title: p.title,
                  status: 'ready',
                  archived: p.archived,
                  sceneCount: p.scenes.length,
                  updatedAt: p.updatedAt,
                },
              };
            } catch (error) {
              const known =
                error instanceof StudioError &&
                ['CORRUPT_PROJECT', 'NOT_FOUND'].includes(error.code);
              if (!known && (error as NodeJS.ErrnoException).code !== 'EACCES')
                throw error;
              const issue =
                error instanceof StudioError
                  ? error
                  : new StudioError(
                      'PROJECT_UNREADABLE',
                      `Project ${e.name} cannot be read.`,
                      500,
                      'Check project folder permissions before retrying.',
                    );
              // The immutable identity survives damage to the mutable canvas.
              const identity = await this.storyboardIdentity(e.name).catch(
                () => undefined,
              );
              const archived = await this.hasArchiveMarker(e.name);
              return {
                storyboard: identity,
                summary: {
                  id: e.name,
                  title: e.name,
                  status: 'unreadable',
                  archived: archived ? true : undefined,
                  error: {
                    code: issue.code,
                    message: issue.message,
                    suggestion: issue.suggestion,
                  },
                },
              };
            }
          },
        ),
    );
    const storyboards = new Map<string, StoryboardSummary[]>();
    for (const { summary, storyboard } of entriesWithState) {
      if (!storyboard || summary.archived) continue;
      const siblings = storyboards.get(storyboard.projectId) ?? [];
      siblings.push({
        id: summary.id,
        name: storyboard.name,
        status: summary.status,
      });
      storyboards.set(storyboard.projectId, siblings);
    }
    return entriesWithState.flatMap(({ summary, storyboard }) => {
      // Active storyboards stay grouped under their Baseline, archived or not.
      const children = storyboard ? undefined : storyboards.get(summary.id);
      if (children) {
        summary.storyboards = children.sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      }
      if (summary.archived)
        return [
          {
            ...summary,
            title: storyboard
              ? `${summary.title} · ${storyboard.name}`
              : summary.title,
          },
        ];
      return storyboard ? [] : [summary];
    });
  }
  async createStoryboard(sourceId: string, input: unknown) {
    return this.serial(async () => {
      const { name } = CreateStoryboard.parse(input);
      const source = await this.loadActive(sourceId);
      const projectId = source.storyboard?.projectId ?? sourceId;
      const targets = await this.list();
      const project = targets.find((item) => item.id === projectId);
      if (project?.status !== 'ready')
        fail(
          'NOT_FOUND',
          'Recover the baseline before copying a storyboard.',
          404,
        );
      const names = [
        BaselineName,
        ...(project.storyboards ?? []).map((item) => item.name),
      ];
      // Archived storyboards keep their names within the project.
      for (const item of targets.filter((item) => item.archived)) {
        const identity = await this.storyboardIdentity(item.id).catch(
          () => undefined,
        );
        if (identity?.projectId === projectId) names.push(identity.name);
      }
      if (
        names.some((existing) => existing.toLowerCase() === name.toLowerCase())
      )
        fail('ALREADY_EXISTS', 'A storyboard already uses this name.', 409);
      const id = `storyboard_${randomUUID()}`;
      const fork: State = {
        ...source,
        id,
        title: project.title,
        storyboard: {
          projectId,
          name,
          sourceId,
          sourceContentRevision: source.contentRevision,
        },
        assetSuggestions: undefined,
        scenes: source.scenes.map(
          ({
            rehearsalBrief: _brief,
            rehearsalEvents: _events,
            selectedAssets: _selected,
            statusReport: _status,
            ...scene
          }) => scene,
        ),
        development: undefined,
        // Copies keep the screens and wires; approval is the owner's per storyboard.
        mockups: source.mockups
          ? { devices: source.mockups.devices, screens: source.mockups.screens }
          : undefined,
        rehearsalInputRevision: 0,
        sceneInputRevisions: undefined,
        contentRevision: 0,
        layoutRevision: 0,
        receipts: [],
        updatedAt: new Date().toISOString(),
      };
      const staging = await mkdtemp(
        join(this.root, 'projects', '.storyboard-'),
      );
      try {
        await mkdir(join(staging, 'assets'));
        await mkdir(join(staging, 'thumbnails'));
        for (const [assetId, asset] of Object.entries(fork.assets)) {
          validateAssetPaths(assetId, asset);
          for (const path of [
            asset.path,
            asset.thumbnailPath,
            `assets/${asset.id}.source`,
          ]) {
            await copyFile(
              join(this.folder(sourceId), path),
              join(staging, path),
            );
          }
        }
        await this.validate(fork, staging);
        await atomicWrite(join(staging, 'storyboard.json'), fork.storyboard);
        await atomicWrite(join(staging, 'project.json'), fork);
        await rename(staging, this.folder(id));
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
      this.emit('change', { projectId, kind: 'projects' });
      return this.read(id);
    });
  }
  async create(input: unknown) {
    return this.serial(async () => {
      const data = CreateProject.parse(input);
      const id = data.id ?? `project_${randomUUID()}`;
      const dir = this.folder(id);
      await this.assertActive(id);
      try {
        await stat(join(dir, 'project.json'));
        fail('ALREADY_EXISTS', `Project ${id} already exists.`, 409);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      const p: State = {
        schemaVersion: 1,
        id,
        title: data.title,
        contentRevision: 0,
        layoutRevision: 0,
        updatedAt: new Date().toISOString(),
        scenes: [],
        connections: [],
        positions: {},
        assets: {},
        receipts: [],
      };
      await atomicWrite(join(dir, 'project.json'), p);
      this.emit('change', { projectId: id, kind: 'projects' });
      return this.read(id);
    });
  }
  async importAsset(id: string, path: string, kind?: AssetKind) {
    return this.serial(async () => {
      const p = await this.loadActive(id);
      if (!isAbsolute(path))
        fail('INVALID_ASSET', 'Use an absolute local image path.');
      const s = await stat(path).catch(() =>
        fail(
          'INVALID_ASSET',
          'Image file does not exist.',
          400,
          'Generate or locate the image before importing it.',
        ),
      );
      if (!s.isFile() || s.size > 30 * 1024 * 1024)
        fail('INVALID_ASSET', 'Images must be regular files up to 30 MB.');
      const data = await readFile(path);
      const assetId = `asset_${createHash('sha256').update(data).digest('hex').slice(0, 32)}`;
      const existing = p.assets[assetId];
      const existingKind =
        p.vision?.visualizationAssetId === assetId
          ? 'visualization'
          : existing?.kind;
      if (kind && existingKind && kind !== existingKind)
        fail(
          'ASSET_KIND_CONFLICT',
          'These image bytes already have a different asset kind.',
        );
      const assetKind = existingKind ?? kind;
      if (
        (assetKind === 'visualization' || assetKind === 'mockup') &&
        p.scenes.some(
          (scene) =>
            scene.mainAssetId === assetId ||
            scene.supportingAssetIds.includes(assetId),
        )
      )
        fail(
          'ASSET_KIND_CONFLICT',
          'These image bytes are already attached to a scene.',
        );
      if (existing) {
        const complete = await Promise.all(
          [
            existing.path,
            existing.thumbnailPath,
            `assets/${assetId}.source`,
          ].map((file) =>
            stat(join(this.folder(id), file)).then(
              () => true,
              () => false,
            ),
          ),
        );
        if (complete.every(Boolean)) {
          if (existing.kind === assetKind) return existing;
          const classified = { ...existing, kind: assetKind };
          p.assets[assetId] = classified;
          await atomicWrite(join(this.folder(id), 'project.json'), p);
          return classified;
        }
      }
      const dir = this.folder(id);
      await mkdir(join(dir, 'assets'), { recursive: true });
      await mkdir(join(dir, 'thumbnails'), { recursive: true });
      const original = `assets/${assetId}.webp`,
        thumbnail = `thumbnails/${assetId}.webp`;
      let meta: Metadata;
      try {
        const image = sharp(data, {
          limitInputPixels: 40000000,
          failOn: 'warning',
        });
        meta = await image.metadata();
        if (
          !['jpeg', 'png', 'webp', 'avif'].includes(meta.format ?? '') ||
          (meta.pages ?? 1) > 1
        )
          fail('INVALID_ASSET', 'Use a static PNG, JPEG, WebP, or AVIF image.');
        // Force full decoding before publishing; metadata alone accepts corrupt pixel streams.
        await image.rotate().webp({ quality: 93 }).toFile(join(dir, original));
        await sharp(join(dir, original))
          .resize({
            width: 720,
            height: 480,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality: 82 })
          .toFile(join(dir, thumbnail));
        meta = await sharp(join(dir, original)).metadata();
      } catch (e) {
        await Promise.all([
          unlink(join(dir, original)).catch(() => {}),
          unlink(join(dir, thumbnail)).catch(() => {}),
        ]);
        if (e instanceof StudioError) throw e;
        fail(
          'INVALID_ASSET',
          'Image could not be decoded.',
          400,
          'Supply a valid static PNG, JPEG, WebP, or AVIF image.',
        );
      }
      // Keep exact supplied bytes too; WebP is the normalized display original.
      await writeFile(join(dir, `assets/${assetId}.source`), data, {
        mode: 0o600,
      });
      const asset = {
        id: assetId,
        path: original,
        thumbnailPath: thumbnail,
        mediaType: 'image/webp',
        width: meta!.width!,
        height: meta!.height!,
        originalFilename: basename(path),
        kind: assetKind,
      };
      p.assets[assetId] = asset;
      await atomicWrite(join(dir, 'project.json'), p);
      return asset;
    });
  }
  private async validate(
    p: State,
    folder = this.folder(p.id),
    previous?: State,
  ) {
    StoredState.parse(p);
    const scenes = new Set(p.scenes.map((s) => s.id));
    if (
      scenes.size !== p.scenes.length ||
      new Set(p.connections.map((c) => c.id)).size !== p.connections.length
    )
      fail(
        'DUPLICATE_ID',
        'Scene and connection IDs must be unique within their collection.',
      );
    if (p.development) {
      const problem = planError(p.development.plan, scenes);
      if (problem) fail('INVALID_DEVELOPMENT_PLAN', problem);
    }
    const suggestions = p.assetSuggestions ?? [];
    if (
      new Set(suggestions.map((suggestion) => suggestion.id)).size !==
      suggestions.length
    )
      fail('DUPLICATE_ID', 'Asset suggestion IDs must be unique.');
    for (const suggestion of suggestions)
      if (new Set(suggestion.sceneIds).size !== suggestion.sceneIds.length)
        fail(
          'INVALID_SCENE_LINKS',
          'Historical asset suggestion links must be distinct.',
        );
    const visualizationId = p.vision?.visualizationAssetId;
    const checkImage = async (id: string, owner: string, sceneId?: string) => {
      const asset = p.assets[id];
      if (!asset)
        fail(
          'MISSING_ASSET',
          `${owner} references unimported image ${id}.`,
          400,
          'Import the image, then use the returned asset ID.',
          sceneId,
        );
      await stat(join(folder, asset.path)).catch(() =>
        fail(
          'MISSING_ASSET',
          `Stored image ${id} is missing.`,
          400,
          'Restore the missing project asset.',
          sceneId,
        ),
      );
      return asset;
    };
    if (visualizationId) {
      const asset = await checkImage(visualizationId, 'Project Vision');
      if (
        previous &&
        visualizationId !== previous.vision?.visualizationAssetId &&
        asset.kind !== 'visualization'
      )
        fail(
          'INVALID_ASSET_KIND',
          'Import the Project Vision image with kind visualization.',
        );
    }
    const previousScenes = new Map(
      previous?.scenes.map((scene) => [scene.id, scene]),
    );

    for (const scene of p.scenes) {
      const imageIds = scene.mainAssetId
        ? [scene.mainAssetId, ...scene.supportingAssetIds]
        : scene.supportingAssetIds;
      const priorScene = previousScenes.get(scene.id);
      for (const id of imageIds) {
        if (id === visualizationId)
          fail(
            'VISION_IMAGE_IN_SCENE',
            'The approved visualization belongs to Project Vision.',
            400,
            'Use real project imagery for scene attachments.',
            scene.id,
          );
        const asset = await checkImage(id, `Scene ${scene.id}`, scene.id);
        const alreadyAttached =
          priorScene?.mainAssetId === id ||
          priorScene?.supportingAssetIds.includes(id);
        if (
          asset.kind === 'visualization' ||
          asset.kind === 'mockup' ||
          (previous && !alreadyAttached && asset.kind !== 'project-image')
        )
          fail(
            'INVALID_ASSET_KIND',
            `Scene ${scene.id} requires real project imagery for new attachments.`,
            400,
            'Import a verified screenshot or actual project asset with kind project-image.',
            scene.id,
          );
      }
    }
    for (const c of p.connections)
      if (!scenes.has(c.sourceSceneId) || !scenes.has(c.targetSceneId))
        fail(
          'DANGLING_CONNECTION',
          `Connection ${c.id} has a missing endpoint.`,
          400,
          'Create its scenes or explicitly delete the incident connection in this batch.',
          c.id,
        );
    await this.validateMockups(p, checkImage, visualizationId);
  }
  private async validateMockups(
    p: State,
    checkImage: (
      id: string,
      owner: string,
      sceneId?: string,
    ) => Promise<State['assets'][string]>,
    visualizationId: string | undefined,
  ) {
    const { devices = [], screens = [] } = p.mockups ?? {};
    const unique = (ids: string[]) => new Set(ids).size === ids.length;
    if (!unique(devices.map((d) => d.id)) || !unique(screens.map((s) => s.id)))
      fail('DUPLICATE_ID', 'Device and screen IDs must be unique.');
    if (!unique(screens.map((s) => `${s.sceneId}:${s.deviceId}`)))
      fail(
        'DUPLICATE_SCREEN',
        'A scene has at most one screen per device.',
        400,
        'Replace the existing screen instead of adding a second one.',
      );
    const sceneIds = new Set(p.scenes.map((s) => s.id));
    const deviceIds = new Set(devices.map((d) => d.id));
    const connections = new Map(p.connections.map((c) => [c.id, c]));
    const dangling = (message: string, location: string): never =>
      fail(
        'DANGLING_MOCKUP',
        message,
        400,
        'Delete or re-set the dependent screens in the same batch.',
        location,
      );
    for (const screen of screens) {
      if (!sceneIds.has(screen.sceneId))
        dangling(`Screen ${screen.id} belongs to a missing scene.`, screen.id);
      if (!deviceIds.has(screen.deviceId))
        dangling(`Screen ${screen.id} uses a missing device.`, screen.id);
      if (screen.assetId === visualizationId)
        fail(
          'VISION_IMAGE_IN_MOCKUP',
          'The approved visualization belongs to Project Vision.',
          400,
          'Import the screen image with kind mockup.',
          screen.id,
        );
      const asset = await checkImage(
        screen.assetId,
        `Screen ${screen.id}`,
        screen.sceneId,
      );
      if (asset.kind !== 'mockup' && asset.kind !== 'project-image')
        fail(
          'INVALID_ASSET_KIND',
          `Screen ${screen.id} requires an image imported with kind mockup.`,
          400,
          'Import the screen image with kind mockup, then use the returned asset ID.',
          screen.id,
        );
      if (!unique(screen.hotspots.map((h) => h.id)))
        fail(
          'DUPLICATE_ID',
          `Hotspot IDs must be unique within screen ${screen.id}.`,
          400,
          undefined,
          screen.id,
        );
      for (const h of screen.hotspots) {
        if (
          h.x >= 1 ||
          h.y >= 1 ||
          h.width <= 0 ||
          h.height <= 0 ||
          h.x + h.width > 1 + 1e-9 ||
          h.y + h.height > 1 + 1e-9
        )
          fail(
            'INVALID_HOTSPOT',
            `Hotspot ${h.id} on screen ${screen.id} lies outside the image.`,
            400,
            'Use fractions of the image: 0 <= x, y < 1, width and height above 0, and x + width and y + height at most 1.',
            screen.id,
          );
        const connection = connections.get(h.connectionId);
        if (!connection || connection.sourceSceneId !== screen.sceneId)
          dangling(
            `Hotspot ${h.id} must use a connection that leaves scene ${screen.sceneId}.`,
            screen.id,
          );
      }
    }
  }
  private async snapshot(p: State) {
    const id = `${Date.now()}_${randomUUID()}.json`;
    await atomicWrite(join(this.folder(p.id), 'backups', id), p);
  }
  private async prune(id: string) {
    const dir = join(this.folder(id), 'backups');
    const entries = (await readdir(dir))
      .filter((x) => x.endsWith('.json'))
      .sort()
      .reverse();
    await Promise.all(entries.slice(20).map((x) => unlink(join(dir, x))));
  }
  async apply(input: unknown, dryRun = false): Promise<MutationResult> {
    return this.serial(async () => {
      const batch = Batch.parse(input);
      const p = await this.loadActive(batch.projectId);
      const digest = hash(batch);
      const old = p.receipts.find((x) => x.id === batch.requestId);
      if (old) {
        if (old.hash !== digest)
          fail(
            'REQUEST_ID_REUSED',
            'This request ID was already used with different input.',
            409,
            'Choose a new requestId.',
          );
        return old.result;
      }
      if (p.contentRevision !== batch.expectedContentRevision)
        fail(
          'CONTENT_CONFLICT',
          `Expected revision ${batch.expectedContentRevision}; current revision is ${p.contentRevision}.`,
          409,
          'Read current project state and retry with a new request ID and updated revision.',
        );
      const next: State = structuredClone(p);
      const priorVisualizationId = p.vision?.visualizationAssetId;
      const priorVisualization = priorVisualizationId
        ? next.assets[priorVisualizationId]
        : undefined;
      if (priorVisualization && !priorVisualization.kind)
        priorVisualization.kind = 'visualization';
      const developmentOnly =
        batch.operations.length === 1 &&
        batch.operations[0].type.startsWith('development.');
      const statusOnly =
        batch.operations.length === 1 &&
        batch.operations[0].type === 'scene.status.record';
      const mockupOnly = batch.operations.every((op) =>
        op.type.startsWith('mockup.'),
      );
      const workflowOnly = developmentOnly || statusOnly || mockupOnly;
      if (
        !statusOnly &&
        batch.operations.some((op) => op.type === 'scene.status.record')
      )
        fail(
          'MIXED_SCENE_STATUS_BATCH',
          'Record scene status separately from other changes.',
          409,
        );
      if (
        !developmentOnly &&
        batch.operations.some((op) => op.type.startsWith('development.'))
      )
        fail(
          'MIXED_DEVELOPMENT_BATCH',
          'Submit one development operation in its own batch.',
        );
      const affected = new Set<string>();
      const warnings: string[] = [];
      for (const [index, op] of batch.operations.entries()) {
        if (op.type === 'development.plan.set') {
          const previous = next.development;
          if (previous && hash(previous.plan) === hash(op.plan))
            fail(
              'UNCHANGED_DEVELOPMENT_PLAN',
              'The same plan is already mapped. Review the saved mapping.',
            );
          const active = previous?.plan.slices.find(
            ({ id }) => sliceProgress(previous, id).claimId,
          );
          if (active)
            fail(
              'DEVELOPMENT_ACTIVE_CLAIM',
              `Checkpoint the active slice "${active.name}" before replacing the plan.`,
              409,
            );
          next.development = {
            plan: op.plan,
            planRevision: p.contentRevision + 1,
            records: previous?.records ?? [],
            minorEdits: previous?.minorEdits,
            priorPlans: previous
              ? [
                  ...(previous.priorPlans ?? []),
                  {
                    plan: previous.plan,
                    planRevision: previous.planRevision,
                    review: previous.review,
                  },
                ]
              : [],
          };
          for (const slice of [
            ...op.plan.slices,
            ...(previous?.plan.slices ?? []),
          ])
            slice.sceneIds.forEach((id) => affected.add(id));
          continue;
        }
        if (op.type === 'development.plan.propose-minor') {
          const development = next.development;
          if (!development || development.planRevision !== op.planRevision)
            fail(
              'STALE_DEVELOPMENT',
              'The plan mapping changed. Read the current storyboard.',
              409,
            );
          if (development.review?.verdict !== 'ready')
            fail(
              'DEVELOPMENT_REVIEW_REQUIRED',
              'Only a Ready plan can take a minor edit.',
              409,
            );
          const { files, affectedSliceIds, summary } = op;
          const mapped = new Set(development.plan.slices.map(({ id }) => id));
          if (
            new Set(files.map(({ path }) => path)).size !== files.length ||
            new Set(affectedSliceIds).size !== affectedSliceIds.length ||
            affectedSliceIds.some((id) => !mapped.has(id))
          )
            fail(
              'INVALID_DEVELOPMENT_PLAN',
              'List distinct plan files and mapped slice IDs.',
            );
          if (hash(files) === hash(development.plan.files))
            fail('UNCHANGED_DEVELOPMENT_PLAN', 'No plan file changed.');
          development.proposal = {
            id: p.contentRevision + 1,
            fromRevision: op.planRevision,
            files,
            affectedSliceIds,
            summary,
          };
          for (const slice of development.plan.slices)
            slice.sceneIds.forEach((id) => affected.add(id));
          continue;
        }
        if (
          op.type === 'development.plan.review' ||
          op.type === 'development.start' ||
          op.type === 'development.checkpoint'
        ) {
          const development = next.development;
          if (!development || development.planRevision !== op.planRevision)
            fail(
              'STALE_DEVELOPMENT',
              'The plan mapping changed. Read the current storyboard.',
              409,
            );
          if (
            op.type !== 'development.checkpoint' &&
            !development.plan.repository
          )
            fail(
              'DEVELOPMENT_REPOSITORY_REQUIRED',
              'Remap the plan with its repository identity and review it again.',
              409,
            );
          if (op.type === 'development.plan.review') {
            if (development.review?.verdict === 'ready')
              fail(
                'STALE_DEVELOPMENT',
                'This mapping is already reviewed. Map revised plan files before re-review.',
                409,
              );
            development.review = op.review;
            for (const slice of development.plan.slices)
              slice.sceneIds.forEach((id) => affected.add(id));
            continue;
          }
          if (development.review?.verdict !== 'ready')
            fail(
              'DEVELOPMENT_REVIEW_REQUIRED',
              'An independent Ready review is required.',
              409,
            );
          const slice = development.plan.slices.find(
            ({ id }) => id === op.sliceId,
          );
          if (!slice)
            fail('STALE_DEVELOPMENT', 'The slice is no longer mapped.', 409);
          const current = sliceProgress(development, slice.id);
          const { planRevision, sliceId, claimId } = op;
          if (op.type === 'development.start') {
            const target = sceneDevelopment(
              development,
              op.sceneId,
              sliceId,
            )?.next;
            if (
              target?.id !== sliceId ||
              target.prerequisite ||
              current.afterClaimId !== op.afterClaimId ||
              current.claimId !== op.replacesClaimId ||
              current.status === 'verified' ||
              development.records.some((record) => record.claimId === claimId)
            )
              fail(
                'DEVELOPMENT_NOT_READY',
                'Use the current scene action. The slice is claimed, complete, or waiting for a prerequisite.',
                409,
              );
            if (p.meshFoundryEnabled) {
              for (const sceneId of slice.sceneIds) {
                const gate = await this.gates.read(
                  p,
                  sceneId,
                  (await this.resolveDevelopmentMode(p, p.id, sceneId)).data
                    .effectiveMode,
                );
                if (gate.blocked)
                  fail(
                    'SCENE_GATE_BLOCKED',
                    gate.message ?? 'Scene prerequisites are incomplete.',
                    409,
                    'Read the scene gates and resolve any strict prerequisites.',
                    sceneId,
                  );
                if (gate.message) warnings.push(`${sceneId}: ${gate.message}`);
              }
            }
            development.records.push({
              kind: 'start',
              planRevision,
              sliceId,
              claimId,
            });
          } else {
            if (current.claimId !== claimId)
              fail(
                'STALE_DEVELOPMENT',
                'This checkpoint does not own the current development claim.',
                409,
              );
            if (
              (op.checkpoint.status === 'verified' &&
                !op.checkpoint.evidence.length) ||
              (op.checkpoint.status === 'blocked' && !op.checkpoint.blocker)
            )
              fail(
                'MISSING_DEVELOPMENT_EVIDENCE',
                'Verified needs evidence; Blocked needs a blocker.',
              );
            development.records.push({
              kind: 'checkpoint',
              planRevision,
              sliceId,
              claimId,
              checkpoint: op.checkpoint,
            });
          }
          slice.sceneIds.forEach((id) => affected.add(id));
          continue;
        }
        if (op.type === 'scene.status.record') {
          const scene = next.scenes.find(({ id }) => id === op.id);
          if (!scene) fail('NOT_FOUND', 'Scene does not exist.', 404);
          scene.statusReport = {
            ...op.report,
            checkedAt: new Date().toISOString(),
            inputRevision: p.rehearsalInputRevision ?? p.contentRevision,
          };
          affected.add(op.id);
          continue;
        }
        if (op.type === 'project.design-direction.set') {
          next.designDirection = op.designDirection;
          continue;
        }
        if (op.type === 'project.vision.set') {
          next.vision = op.vision;
          if (!next.storyboard) next.title = op.vision.name;
          continue;
        }
        if (
          op.type === 'mockup.device.set' ||
          op.type === 'mockup.device.delete' ||
          op.type === 'mockup.screen.set' ||
          op.type === 'mockup.screen.delete'
        ) {
          const mockups = (next.mockups ??= { devices: [], screens: [] });
          const upsert = <T extends { id: string }>(list: T[], item: T) => {
            const at = list.findIndex(({ id }) => id === item.id);
            if (at < 0) list.push(item);
            else list[at] = item;
          };
          const remove = <T extends { id: string }>(list: T[], id: string) => {
            const at = list.findIndex((item) => item.id === id);
            if (at < 0)
              fail(
                'NOT_FOUND',
                `${id} does not exist.`,
                404,
                'Read current project state.',
                `operations.${index}`,
              );
            return list.splice(at, 1)[0];
          };
          if (op.type === 'mockup.device.set')
            upsert(mockups.devices, op.device);
          else if (op.type === 'mockup.device.delete')
            remove(mockups.devices, op.id);
          else if (op.type === 'mockup.screen.set') {
            const prior = mockups.screens.find((s) => s.id === op.screen.id);
            if (prior) affected.add(prior.sceneId);
            upsert(mockups.screens, op.screen);
            affected.add(op.screen.sceneId);
          } else affected.add(remove(mockups.screens, op.id).sceneId);
          continue;
        }
        const sceneOp = op.type.startsWith('scene.');
        const list = (sceneOp ? next.scenes : next.connections) as Array<
          Record<string, unknown> & { id: string }
        >;
        if (op.type === 'scene.create' || op.type === 'connection.create') {
          const entity = op.type === 'scene.create' ? op.scene : op.connection;
          if (list.some((x) => x.id === entity.id))
            fail(
              'DUPLICATE_ID',
              `${entity.id} already exists.`,
              409,
              'Use a patch operation to revise it.',
              `operations.${index}`,
            );
          list.push(entity);
          affected.add(entity.id);
        } else {
          const found = list.findIndex((x) => x.id === op.id);
          if (found < 0)
            fail(
              'NOT_FOUND',
              `${op.id} does not exist.`,
              404,
              'Read current project state.',
              `operations.${index}`,
            );
          if (op.type.endsWith('.delete')) {
            list.splice(found, 1);
            if (sceneOp) delete next.positions[op.id];
          } else if ('changes' in op)
            list[found] = { ...list[found], ...op.changes };
          affected.add(op.id);
        }
      }
      for (const op of batch.operations)
        if (
          op.type === 'scene.create' &&
          next.scenes.some((s) => s.id === op.scene.id)
        ) {
          const near = op.placement?.nearSceneId;
          if (near && !next.scenes.some((s) => s.id === near))
            fail('NOT_FOUND', `Placement scene ${near} does not exist.`);
          const anchor = near ? next.positions[near] : undefined;
          const point = {
            x: Math.min(99600, Math.max(-99600, anchor ? anchor.x + 400 : 0)),
            y: Math.min(99600, Math.max(-99600, anchor?.y ?? 0)),
          };
          let attempts = 0;
          while (
            Object.values(next.positions).some(
              (p) =>
                Math.abs(p.x - point.x) < 380 && Math.abs(p.y - point.y) < 420,
            )
          ) {
            point.y += 440;
            if (point.y > 99600) {
              point.y = -99600;
              point.x += 400;
              if (point.x > 99600) point.x = -99600;
            }
            if (++attempts > 250000)
              fail(
                'LAYOUT_FULL',
                'No free card position remains within the canvas bounds.',
              );
          }
          next.positions[op.scene.id] = point;
        }
      if (
        next.mockups &&
        !next.mockups.devices.length &&
        !next.mockups.screens.length
      )
        delete next.mockups;
      await this.validate(next, this.folder(p.id), p);
      const result: MutationResult = {
        success: true,
        projectId: p.id,
        contentRevision: p.contentRevision + 1,
        affectedIds: [...affected],
        warnings,
      };
      if (dryRun) return { ...result, dryRun: true };
      next.contentRevision++;
      next.rehearsalInputRevision = workflowOnly
        ? (p.rehearsalInputRevision ?? p.contentRevision)
        : next.contentRevision;
      const newScenes = new Set(
        batch.operations.flatMap((op) =>
          op.type === 'scene.create' ? [op.scene.id] : [],
        ),
      );
      const previousScenes = new Map(
        p.scenes.map((scene) => [scene.id, scene]),
      );
      const basis = ({
        title,
        description,
        notes,
        mainAssetId,
        supportingAssetIds,
      }: ProjectData['scenes'][number]) =>
        hash([
          title,
          description,
          notes,
          mainAssetId ?? null,
          supportingAssetIds,
        ]);
      next.sceneInputRevisions = Object.fromEntries(
        next.scenes.map((scene) => {
          const prior = previousScenes.get(scene.id);
          const changed =
            !prior || newScenes.has(scene.id) || basis(scene) !== basis(prior);
          return [
            scene.id,
            changed
              ? next.contentRevision
              : (p.sceneInputRevisions?.[scene.id] ?? 0),
          ];
        }),
      );
      next.updatedAt = new Date().toISOString();
      next.receipts.push({ id: batch.requestId, hash: digest, result });
      next.receipts = next.receipts.slice(-100);
      await this.snapshot(p);
      await atomicWrite(join(this.folder(p.id), 'project.json'), next);
      await this.prune(p.id).catch(() =>
        result.warnings.push(
          'Backup retention cleanup failed; the update was saved.',
        ),
      );
      this.emit('change', {
        projectId: p.id,
        kind: 'content',
        affectedIds: result.affectedIds,
      });
      return result;
    });
  }
  async ownerDecision(id: string, input: unknown) {
    return this.serial(async () => {
      const decision = OwnerDecision.parse(input);
      const p = await this.loadActive(id);
      const next: State = structuredClone(p);
      const development = next.development;
      function stale(): never {
        fail(
          'STALE_DEVELOPMENT',
          'The development record changed. Review it again.',
          409,
        );
      }
      if (!development) stale();
      const approvedAt = new Date().toISOString();
      if (decision.type === 'slice.waive') {
        const { planRevision, sliceId, claimId, waivers } = decision;
        if (development.planRevision !== planRevision) stale();
        if (development.review?.verdict !== 'ready')
          fail(
            'DEVELOPMENT_REVIEW_REQUIRED',
            'An independent Ready review is required.',
            409,
          );
        const slice = development.plan.slices.find((s) => s.id === sliceId);
        if (!slice) stale();
        const current = sliceProgress(development, sliceId);
        if (current.lastClaimId !== claimId) stale();
        if (
          (current.status !== 'needs-verification' &&
            current.status !== 'blocked') ||
          slice.dependencies.some(
            (d) => !isSettled(sliceProgress(development, d).status),
          )
        )
          fail(
            'DEVELOPMENT_NOT_WAIVABLE',
            'Only a checkpointed slice that needs verification or is blocked, with finished prerequisites, can skip checks.',
            409,
          );
        development.records.push({
          kind: 'waiver',
          planRevision,
          sliceId,
          claimId,
          waivers,
          approvedAt,
        });
      } else {
        const proposal = development.proposal;
        if (!proposal || proposal.id !== decision.proposalId) stale();
        delete development.proposal;
        if (decision.type === 'minor-edit.approve') {
          if (proposal.fromRevision !== development.planRevision) stale();
          const active = development.plan.slices.find(
            (s) => sliceProgress(development, s.id).claimId,
          );
          if (active)
            fail(
              'DEVELOPMENT_ACTIVE_CLAIM',
              `Checkpoint the active slice "${active.name}" before approving.`,
              409,
            );
          const planRevision = p.contentRevision + 1;
          development.priorPlans = [
            ...(development.priorPlans ?? []),
            {
              plan: development.plan,
              planRevision: development.planRevision,
              review: development.review,
            },
          ];
          development.minorEdits = [
            ...(development.minorEdits ?? []),
            {
              planRevision,
              fromRevision: development.planRevision,
              affectedSliceIds: proposal.affectedSliceIds,
              summary: proposal.summary,
              approvedAt,
            },
          ];
          development.plan = { ...development.plan, files: proposal.files };
          development.planRevision = planRevision;
        }
      }
      next.contentRevision++;
      // A workflow decision leaves storyboard inputs and checklists current.
      next.rehearsalInputRevision =
        p.rehearsalInputRevision ?? p.contentRevision;
      next.updatedAt = approvedAt;
      await this.validate(next, this.folder(p.id), p);
      await this.snapshot(p);
      await atomicWrite(join(this.folder(p.id), 'project.json'), next);
      await this.prune(p.id).catch(() => {});
      const affectedIds = [
        ...new Set(development.plan.slices.flatMap((s) => s.sceneIds)),
      ];
      this.emit('change', { projectId: id, kind: 'content', affectedIds });
      return { contentRevision: next.contentRevision };
    });
  }
  async approveMockups(id: string, input: unknown) {
    return this.serial(async () => {
      const { expectedContentRevision, basis } =
        MockupApprovalRequest.parse(input);
      const p = await this.loadActive(id);
      if (!p.mockups?.screens.length)
        fail('STALE_MOCKUPS', 'There are no mockup screens to approve.', 409);
      if (
        p.contentRevision !== expectedContentRevision ||
        mockupBasis(p) !== basis
      )
        fail(
          'STALE_MOCKUPS',
          'The mockups changed. Review them again before approving.',
          409,
        );
      const next: State = structuredClone(p);
      next.contentRevision++;
      // An approval is workflow state: storyboard inputs stay current.
      next.rehearsalInputRevision =
        p.rehearsalInputRevision ?? p.contentRevision;
      next.updatedAt = new Date().toISOString();
      next.mockups = {
        ...p.mockups,
        approval: {
          approvedAt: next.updatedAt,
          contentRevision: next.contentRevision,
          basis,
        },
      };
      await this.validate(next, this.folder(p.id), p);
      await this.snapshot(p);
      await atomicWrite(join(this.folder(p.id), 'project.json'), next);
      await this.prune(p.id).catch(() => {});
      this.emit('change', {
        projectId: id,
        kind: 'content',
        affectedIds: [],
      });
      return { contentRevision: next.contentRevision };
    });
  }
  private async modeHistory(id: string) {
    // Owner decisions survive content restore and are never inherited by copies.
    const file = join(this.folder(id), 'development-mode.json');
    try {
      return {
        file,
        transitions: ModeHistory.parse(
          JSON.parse(await readFile(file, 'utf8')),
        ),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { file, transitions: [] as z.infer<typeof ModeHistory> };
      fail(
        'INVALID_MODE_HISTORY',
        'Development mode history could not be read safely.',
        500,
      );
    }
  }

  async developmentMode(
    id: string,
    sceneId?: string,
    change?: { enabled: boolean; expectedVersion: string | undefined },
  ) {
    return this.serial(async () =>
      this.resolveDevelopmentMode(
        await this.loadActive(id),
        id,
        sceneId,
        change,
      ),
    );
  }

  async sceneGates(id: string, sceneId: string) {
    const { target, mode } = await this.serial(async () => {
      const target = await this.loadActive(id);
      const { data } = await this.resolveDevelopmentMode(target, id, sceneId);
      return { target, mode: data.effectiveMode };
    });
    return this.gates.read(target, sceneId, mode);
  }

  private async resolveDevelopmentMode(
    target: State,
    id: string,
    sceneId?: string,
    change?: { enabled: boolean; expectedVersion: string | undefined },
  ) {
    const projectId = target.storyboard?.projectId ?? id;
    // The project switch lives in the Baseline folder. It is not project
    // content, so an archived Baseline does not lock it for active storyboards.
    if (projectId !== id) await this.load(projectId);
    if (
      sceneId !== undefined &&
      !target.scenes.some((scene) => scene.id === sceneId)
    )
      fail('NOT_FOUND', 'Scene does not exist on this storyboard.', 404);

    const baseline = await this.modeHistory(projectId);
    const scoped =
      sceneId !== undefined && projectId !== id
        ? await this.modeHistory(id)
        : baseline;
    let developmentStarted =
      baseline.transitions.filter((item) => item.sceneId === undefined).at(-1)
        ?.enabled ?? false;
    let strictOverride =
      sceneId === undefined
        ? undefined
        : (scoped.transitions.filter((item) => item.sceneId === sceneId).at(-1)
            ?.enabled ?? false);
    const modeVersion = () =>
      `"${baseline.transitions.length}-${scoped.transitions.length}${sceneId === undefined ? '' : `-${target.contentRevision}`}"`;
    if (change) {
      if (change.expectedVersion !== modeVersion())
        fail(
          'MODE_CONFLICT',
          'Development mode changed. Read the current mode and try again.',
          409,
        );
      if (change.enabled !== (strictOverride ?? developmentStarted)) {
        scoped.transitions.push({
          sceneId,
          enabled: change.enabled,
          changedAt: new Date().toISOString(),
        });
        await atomicWrite(scoped.file, scoped.transitions);
        if (sceneId === undefined) developmentStarted = change.enabled;
        else strictOverride = change.enabled;
        this.emit('change', { projectId: id, kind: 'development-mode' });
      }
    }
    const data: DevelopmentMode = {
      projectId,
      storyboardId: id,
      ...(sceneId === undefined ? {} : { sceneId, strictOverride }),
      developmentStarted,
      effectiveMode:
        developmentStarted && !strictOverride ? 'development' : 'strict',
      readAt: new Date().toISOString(),
    };
    return { data, version: modeVersion() };
  }

  async settings(id: string, input: unknown) {
    return this.serial(async () => {
      const settings = ProjectSettings.parse(input);
      const project = await this.loadActive(id);
      if ((project.meshFoundryEnabled ?? false) === settings.meshFoundryEnabled)
        return;
      project.meshFoundryEnabled = settings.meshFoundryEnabled;
      await atomicWrite(join(this.folder(id), 'project.json'), project);
      this.emit('change', { projectId: id, kind: 'settings' });
    });
  }
  async layout(id: string, input: unknown) {
    return this.serial(async () => {
      const data = LayoutPatch.parse(input),
        p = await this.loadActive(id);
      if (
        data.expectedContentRevision !== undefined &&
        p.contentRevision !== data.expectedContentRevision
      )
        fail(
          'CONTENT_CONFLICT',
          `Current content revision is ${p.contentRevision}.`,
          409,
          'Reread the storyboard and arrange the current scenes.',
        );
      if (p.layoutRevision !== data.expectedLayoutRevision)
        fail(
          'LAYOUT_CONFLICT',
          `Current layout revision is ${p.layoutRevision}.`,
          409,
          'Reread layout and retry only intended positions.',
        );
      for (const [sceneId, point] of Object.entries(data.positions)) {
        if (!p.scenes.some((s) => s.id === sceneId))
          fail('NOT_FOUND', `Scene ${sceneId} does not exist.`, 404);
        p.positions[sceneId] = point;
      }
      p.layoutRevision++;
      await atomicWrite(join(this.folder(id), 'project.json'), p);
      this.emit('change', { projectId: id, kind: 'layout' });
      return this.read(id);
    });
  }
  async viewport(id: string, input?: unknown) {
    const file = join(this.folder(id), 'viewport.json');
    if (input === undefined) {
      const project = await this.read(id);
      try {
        return Viewport.parse(JSON.parse(await readFile(file, 'utf8')));
      } catch (e) {
        if (
          (e as NodeJS.ErrnoException).code === 'ENOENT' ||
          (project.archived &&
            (e instanceof SyntaxError || e instanceof z.ZodError))
        )
          return null;
        throw e;
      }
    }
    return this.serial(async () => {
      await this.loadActive(id);
      const view = Viewport.parse(input);
      await atomicWrite(file, view);
      return view;
    });
  }
  async backups(id: string) {
    await stat(this.folder(id)).catch(() =>
      fail('NOT_FOUND', 'Project folder does not exist.', 404),
    );
    const dir = join(this.folder(id), 'backups');
    const entries = await readdir(dir).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    return entries
      .filter((x) => /^[a-zA-Z0-9_-]+\.json$/.test(x))
      .sort()
      .reverse();
  }
  async restore(id: string, input: unknown) {
    return this.serial(async () => {
      const data = Restore.parse(input);
      let p: State | undefined;
      try {
        p = await this.loadActive(id);
      } catch (e) {
        if (
          !(e instanceof StudioError) ||
          e.code !== 'CORRUPT_PROJECT' ||
          !('recoverCorrupt' in data)
        )
          throw e;
      }
      if (p) {
        if ('recoverCorrupt' in data)
          fail(
            'RESTORE_CONFLICT',
            'Current project is readable; use both current revisions for a normal restore.',
            409,
          );
        if (
          p.contentRevision !== data.expectedContentRevision ||
          p.layoutRevision !== data.expectedLayoutRevision
        )
          fail(
            'RESTORE_CONFLICT',
            'Project changed since it was read.',
            409,
            'Read both current revisions before restoring.',
          );
      }
      let old: State;
      try {
        const raw = JSON.parse(
          await readFile(
            join(this.folder(id), 'backups', data.backupId),
            'utf8',
          ),
        );
        const { receipts: _receipts, ...project } = raw;
        old = { ...Project.parse(project), receipts: [] };
      } catch {
        fail('INVALID_BACKUP', 'The selected backup is missing or invalid.');
      }
      if (old!.id !== id)
        fail('INVALID_BACKUP', 'Backup belongs to another project.');
      // Retain imported assets and request receipts so retries cannot resurrect undone batches.
      const restored = {
        ...old!,
        meshFoundryEnabled: p ? p.meshFoundryEnabled : old!.meshFoundryEnabled,
        assets: { ...old!.assets, ...p?.assets },
        receipts: p?.receipts ?? [],
        contentRevision: p
          ? p.contentRevision + 1
          : Math.max(Date.now(), old!.contentRevision + 1),
        layoutRevision: p
          ? p.layoutRevision + 1
          : Math.max(Date.now(), old!.layoutRevision + 1),
        updatedAt: new Date().toISOString(),
      };
      restored.rehearsalInputRevision = restored.contentRevision;
      restored.sceneInputRevisions = Object.fromEntries(
        restored.scenes.map(({ id }) => [id, restored.contentRevision]),
      );
      if (restored.development) {
        const development = restored.development;
        restored.development = {
          ...development,
          planRevision: restored.contentRevision,
          review: undefined,
          proposal: undefined,
          priorPlans: [
            ...(development.priorPlans ?? []),
            {
              plan: development.plan,
              planRevision: development.planRevision,
              review: development.review,
            },
          ],
        };
      }
      // Like a development review, an approval does not survive a restore.
      if (restored.mockups?.approval) {
        const { approval: _approval, ...mockups } = restored.mockups;
        restored.mockups = mockups;
      }
      await this.validate(restored);
      if (p) await this.snapshot(p);
      else {
        const file = join(
          this.folder(id),
          'recovery',
          `${Date.now()}_${randomUUID()}.corrupt`,
        );
        await mkdir(dirname(file), { recursive: true });
        await writeFile(
          file,
          await readFile(join(this.folder(id), 'project.json')),
          { mode: 0o600 },
        );
      }
      await atomicWrite(join(this.folder(id), 'project.json'), restored);
      await this.prune(id).catch(() => {});
      this.emit('change', {
        projectId: id,
        kind: 'content',
        affectedIds: restored.scenes.map((s) => s.id),
      });
      return this.read(id);
    });
  }
  async assetFile(id: string, assetId: string, thumbnail: boolean) {
    const p = await this.load(id),
      a = p.assets[Id.parse(assetId)];
    if (!a) fail('NOT_FOUND', 'Image not found.', 404);
    validateAssetPaths(assetId, a);
    return join(this.folder(id), thumbnail ? a.thumbnailPath : a.path);
  }
}
export const parseBatch = (input: unknown): BatchData => Batch.parse(input);
