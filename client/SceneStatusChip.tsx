import { Check, CircleDashed, Diamond, TriangleAlert } from 'lucide-react';
import {
  developmentLabels,
  type sceneDevelopment,
} from '../shared/development';
import type { SceneData } from '../shared/schema';

export function sceneNumber(title: string, index: number) {
  const match = /^([1-9]\d*(?:\.[1-9]\d*)*) — (\S.*)$/.exec(title);
  return match
    ? { number: match[1], title: match[2] }
    : { number: String(index).padStart(2, '0'), title };
}

export function SceneStatusChip({
  scene,
  development,
}: {
  scene: SceneData;
  development: ReturnType<typeof sceneDevelopment>;
}) {
  const slice = development?.next;
  const blocked = slice?.prerequisite || slice?.status === 'blocked';
  const verified = slice?.status === 'verified';
  const rehearsing =
    !!scene.rehearsalEvents?.length && (!slice || slice.status === 'planned');
  const tone = blocked
    ? 'blocked'
    : verified
      ? 'done'
      : rehearsing
        ? 'rehearsal'
        : 'waiting';
  const Icon = blocked
    ? TriangleAlert
    : verified
      ? Check
      : rehearsing
        ? Diamond
        : CircleDashed;
  const label = blocked
    ? 'Blocked'
    : rehearsing
      ? 'In Rehearsal'
      : slice
        ? developmentLabels[slice.status]
        : 'Planned';
  return (
    <span className="scene-chip" data-tone={tone}>
      <Icon size={13} aria-hidden="true" />
      {label}
    </span>
  );
}
