import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { Id } from '../shared/schema.js';
import { Store, StudioError, atomicWrite } from './store.js';

const canonicalKairo = 'storyboard_1a074ef0-9547-4a61-9c79-184dfc3de6d3';
const olderKairo = new Set([
  'kairo-research-1794453064025',
  'storyboard_30ef8768-2c9e-4516-a696-2e2b311d0c61',
]);

type ProjectReport = {
  id: string;
  disposition: 'unchanged' | 'archived';
  reason: string;
  issue?: { code: string; message: string };
};

async function entry(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function requireAbsent(path: string) {
  if (await entry(path)) throw new Error(`Path already exists: ${path}`);
}

function requireOutsidePersonalData(path: string) {
  const personal = join(homedir(), 'Library', 'Application Support');
  const location = relative(personal.toLowerCase(), path.toLowerCase());
  if (!location || (location !== '..' && !location.startsWith('../')))
    throw new Error('Use a disposable copy outside Application Support.');
}

function isRuntimeFile(name: string) {
  return /^(?:runtime\.json(?:\..*\.tmp)?|service\.lock|author\.token|\.env(?:\..*)?)$/i.test(
    name,
  );
}

async function preflightTree(path: string) {
  const info = await lstat(path);
  if (info.isFile()) return;
  if (!info.isDirectory())
    throw new Error(`Expected a regular file or directory: ${path}`);
  for (const name of await readdir(path)) {
    if (!isRuntimeFile(name)) await preflightTree(join(path, name));
  }
}

async function inspect(root: string): Promise<ProjectReport[]> {
  const store = new Store(root);
  const projects = join(root, 'projects');
  const reports: ProjectReport[] = [];
  for (const id of (await readdir(projects)).sort()) {
    const report: ProjectReport = {
      id,
      disposition: 'unchanged',
      reason:
        id === canonicalKairo
          ? 'Canonical Kairo storyboard'
          : 'Current durable shape',
    };
    if (
      !(await entry(join(projects, id)))?.isDirectory() ||
      !Id.safeParse(id).success
    ) {
      reports.push({
        ...report,
        reason: 'Preserved as files outside the project index',
        issue: {
          code: 'UNINDEXED_ENTRY',
          message: 'The entry is not a Loom project directory.',
        },
      });
      continue;
    }
    if (
      olderKairo.has(id) ||
      (await entry(join(projects, id, 'archive.json')))
    ) {
      report.disposition = 'archived';
      report.reason = olderKairo.has(id)
        ? 'Earlier Kairo storyboard'
        : 'Already archived';
    }
    try {
      await store.validateMigrationTarget(id);
    } catch (error) {
      if (!(error instanceof StudioError)) throw error;
      report.disposition = 'archived';
      report.reason += '; original records preserved for inspection';
      report.issue = { code: error.code, message: error.message };
    }
    reports.push(report);
  }
  return reports;
}

export async function migrate(
  inputPath: string,
  outputPath: string,
  apply = false,
) {
  if (!isAbsolute(inputPath) || !isAbsolute(outputPath))
    throw new Error('Supply absolute input and output paths.');
  requireOutsidePersonalData(resolve(inputPath));
  requireOutsidePersonalData(resolve(outputPath));
  const input = await realpath(inputPath);
  const output = join(
    await realpath(dirname(resolve(outputPath))),
    basename(resolve(outputPath)),
  );
  requireOutsidePersonalData(input);
  requireOutsidePersonalData(output);
  if (input === output || dirname(input) !== dirname(output))
    throw new Error('The output must be a separate sibling of the input copy.');
  if (!(await entry(join(input, 'projects')))?.isDirectory())
    throw new Error('The input must contain a projects directory.');
  const backup = `${output}.backup`;
  if (backup === input)
    throw new Error('The backup path would overlap the input.');
  await requireAbsent(output);
  await requireAbsent(backup);
  const inputLock = join(input, 'service.lock');
  if (!apply) {
    await requireAbsent(inputLock);
    await preflightTree(join(input, 'projects'));
    return {
      dryRun: true,
      input,
      output,
      backup,
      projects: await inspect(input),
    };
  }

  // Cooperate with the service without reading its runtime or lock contents.
  await mkdir(inputLock);
  try {
    await preflightTree(join(input, 'projects'));
    const publishLock = join(dirname(output), '.loom-migration.lock');
    await mkdir(publishLock);
    try {
      await requireAbsent(output);
      await requireAbsent(backup);
      const stage = await mkdtemp(join(dirname(output), '.loom-migration-'));
      try {
        const stagedBackup = join(stage, 'backup');
        const stagedOutput = join(stage, 'output');
        await cp(join(input, 'projects'), join(stagedBackup, 'projects'), {
          recursive: true,
          filter: (path) => !isRuntimeFile(basename(path)),
          preserveTimestamps: true,
        });
        await cp(stagedBackup, stagedOutput, {
          recursive: true,
          preserveTimestamps: true,
        });
        const projects = await inspect(stagedOutput);
        for (const project of projects) {
          if (project.disposition !== 'archived') continue;
          const marker = join(
            stagedOutput,
            'projects',
            project.id,
            'archive.json',
          );
          if (!(await entry(marker)))
            await atomicWrite(marker, { reason: project.reason });
        }
        await atomicWrite(join(stagedOutput, 'migration-report.json'), {
          projects,
        });
        await requireAbsent(output);
        await requireAbsent(backup);
        await rename(stagedBackup, backup);
        await rename(stagedOutput, output);
        return { dryRun: false, input, output, backup, projects };
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
    } finally {
      await rmdir(publishLock);
    }
  } finally {
    await rmdir(inputLock);
  }
}
