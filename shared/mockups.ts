import type { ProjectData } from './schema.js';

// Pure helpers shared by the server and the browser. No Node-only APIs.
type MockupProject = Pick<ProjectData, 'mockups'> &
  Partial<Pick<ProjectData, 'connections' | 'scenes'>>;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

// cyrb53: small, stable, non-cryptographic. Same result in Node and browsers.
function cyrb53(text: string) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

const byId = <T extends { id: string }>(items: T[]) =>
  [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Identity of everything the owner reviews: devices, screens, and the wires. */
export function mockupBasis(project: MockupProject) {
  const { devices = [], screens = [] } = project.mockups ?? {};
  return cyrb53(
    canonical({
      devices: byId(devices),
      screens: byId(screens).map((screen) => ({
        ...screen,
        hotspots: byId(screen.hotspots),
      })),
      connections: byId(project.connections ?? []).map(
        ({ id, sourceSceneId, targetSceneId, trigger }) => ({
          id,
          sourceSceneId,
          targetSceneId,
          system: trigger === 'system',
        }),
      ),
    }),
  ).toString(36);
}

export type MockupGap = {
  screenId: string;
  sceneId: string;
  deviceId: string;
  connectionIds: string[];
};
export type MockupStatus = {
  state: 'none' | 'draft' | 'approved' | 'changed';
  /** Control connections leaving a screen's scene that no hotspot on it covers. System moves need no hotspot. */
  gaps: MockupGap[];
  unwired: number;
  /** Scene and device pairs with no screen. */
  missing: { sceneId: string; deviceId: string }[];
};

export function mockupStatus(project: MockupProject): MockupStatus {
  const { devices = [], screens = [], approval } = project.mockups ?? {};
  const connections = project.connections ?? [];
  const gaps: MockupGap[] = [];
  for (const screen of screens) {
    const wired = new Set(screen.hotspots.map((h) => h.connectionId));
    const connectionIds = connections
      .filter(
        (c) =>
          c.sourceSceneId === screen.sceneId &&
          c.trigger !== 'system' &&
          !wired.has(c.id),
      )
      .map((c) => c.id);
    if (connectionIds.length)
      gaps.push({
        screenId: screen.id,
        sceneId: screen.sceneId,
        deviceId: screen.deviceId,
        connectionIds,
      });
  }
  const have = new Set(screens.map((s) => `${s.sceneId}:${s.deviceId}`));
  const missing = devices.flatMap(({ id: deviceId }) =>
    (project.scenes ?? [])
      .filter(({ id }) => !have.has(`${id}:${deviceId}`))
      .map(({ id: sceneId }) => ({ sceneId, deviceId })),
  );
  const state = !screens.length
    ? 'none'
    : !approval
      ? 'draft'
      : approval.basis === mockupBasis(project)
        ? 'approved'
        : 'changed';
  return {
    state,
    gaps,
    unwired: gaps.reduce((sum, gap) => sum + gap.connectionIds.length, 0),
    missing,
  };
}
