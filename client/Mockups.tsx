import { Fragment, memo, useRef, useState, type CSSProperties } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleDashed,
  Smartphone,
  Tablet,
  TriangleAlert,
  Workflow,
} from 'lucide-react';
import { Button, CopyButton } from '@/components/ui/button';
import { mockupBasis, mockupStatus } from '../shared/mockups';
import type {
  DeviceData,
  MockupScreenData,
  ProjectData,
  SceneData,
} from '../shared/schema';
import { api, RequestError } from './api';
import { SceneDialog } from './SceneCard';
import { sceneNumber } from './SceneStatusChip';
import type { sceneDevelopment } from '../shared/development';

export type MockupView = 'storyboard' | 'mockups';

// The mockup node keeps the storyboard card's 300 wide footprint and fits in
// 420 tall, so saved positions never overlap when the view changes.
const STAGE_HEIGHT = 356;
export function frameSize(device?: Pick<DeviceData, 'width' | 'height'>) {
  const { width, height } = device ?? { width: 3, height: 4 };
  const scale = Math.min(300 / width, STAGE_HEIGHT / height);
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}
const sides = [Position.Left, Position.Right, Position.Top, Position.Bottom];
export const hotspotHandle = (hotspotId: string, side: Position) =>
  `${hotspotId}:${side}`;
const deviceIcon = (device: Pick<DeviceData, 'name' | 'width' | 'height'>) =>
  device.width > 700 || /tablet|ipad/i.test(device.name) ? Tablet : Smartphone;

export function useMockupView(project: ProjectData | null) {
  const [, rerender] = useState(0);
  const id = project?.id;
  const read = (key: string) =>
    id ? localStorage.getItem(`scene-loom-${key}:${id}`) : null;
  const write = (key: string, value: string) => {
    if (!id) return;
    localStorage.setItem(`scene-loom-${key}:${id}`, value);
    rerender((n) => n + 1);
  };
  const devices = project?.mockups?.devices ?? [];
  const view: MockupView =
    read('view') === 'mockups' && project?.scenes.length
      ? 'mockups'
      : 'storyboard';
  const saved = read('device');
  return {
    view,
    setView: (next: MockupView) => write('view', next),
    device: devices.find((device) => device.id === saved) ?? devices[0],
    setDevice: (deviceId: string) => write('device', deviceId),
  };
}

export function ViewSwitch({
  view,
  setView,
}: {
  view: MockupView;
  setView: (view: MockupView) => void;
}) {
  return (
    <div className="view-switch" role="group" aria-label="Canvas view">
      {(
        [
          ['storyboard', 'Storyboard', Workflow],
          ['mockups', 'Mockups', Smartphone],
        ] as const
      ).map(([value, label, Icon]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          aria-label={label}
          onClick={() => setView(value)}
        >
          <Icon size={14} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

export function MockupBar({
  project,
  device,
  setDevice,
}: {
  project: ProjectData;
  device?: DeviceData;
  setDevice: (id: string) => void;
}) {
  const status = mockupStatus(project);
  const devices = project.mockups?.devices ?? [];
  const label = {
    none: 'No mockups yet',
    draft: 'Draft',
    approved: 'Approved',
    changed: 'Changed since approval',
  }[status.state];
  const Icon =
    status.state === 'approved'
      ? Check
      : status.state === 'changed'
        ? TriangleAlert
        : CircleDashed;
  const gaps = [
    status.unwired &&
      `${status.unwired} unwired ${status.unwired === 1 ? 'path' : 'paths'}`,
    status.missing.length &&
      `${status.missing.length} missing ${status.missing.length === 1 ? 'screen' : 'screens'}`,
  ].filter(Boolean);
  return (
    <div className="mockup-bar" role="group" aria-label="Mockup view">
      {devices.length > 1 && (
        <div className="device-chips" role="group" aria-label="Device">
          {devices.map((item) => {
            const DeviceIcon = deviceIcon(item);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === device?.id}
                onClick={() => setDevice(item.id)}
              >
                <DeviceIcon size={14} aria-hidden="true" />
                {item.name}
              </button>
            );
          })}
        </div>
      )}
      <span
        className="scene-chip mockup-status"
        data-tone={
          status.state === 'approved'
            ? 'done'
            : status.state === 'changed'
              ? 'blocked'
              : 'waiting'
        }
        role="status"
      >
        <Icon size={13} aria-hidden="true" />
        {label}
      </span>
      {gaps.length > 0 && (
        <span className="mockup-gaps">{gaps.join(' · ')}</span>
      )}
    </div>
  );
}

export function ApproveMockups({
  project,
  refresh,
  notify,
}: {
  project: ProjectData;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const status = mockupStatus(project);
  if (project.archived || !project.mockups?.screens.length) return null;
  const approved = status.state === 'approved';
  async function approve() {
    setSaving(true);
    try {
      await api(`projects/${project.id}/mockups/approval`, 'POST', {
        expectedContentRevision: project.contentRevision,
        basis: mockupBasis(project),
      });
      setConfirming(false);
      await refresh();
      notify('Mockups approved. Planning now treats them as requirements.');
    } catch (error) {
      setConfirming(false);
      notify(
        error instanceof RequestError && error.detail.code === 'STALE_MOCKUPS'
          ? 'The mockups changed. Review them again before approving.'
          : `Could not approve the mockups. ${(error as Error).message}`,
      );
      await refresh().catch(() => undefined);
    } finally {
      setSaving(false);
    }
  }
  const gaps = [
    status.unwired &&
      `${status.unwired} unwired ${status.unwired === 1 ? 'path' : 'paths'}`,
    status.missing.length &&
      `${status.missing.length} missing ${status.missing.length === 1 ? 'screen' : 'screens'}`,
  ].filter(Boolean);
  return (
    <>
      <Button
        disabled={approved || saving}
        onClick={() => {
          if (gaps.length) setConfirming(true);
          else void approve();
        }}
      >
        {approved ? 'Mockups approved' : 'Approve mockups'}
        <Check size={15} aria-hidden="true" />
      </Button>
      {confirming && !approved && (
        <div
          className="mockup-confirm"
          role="group"
          aria-label="Confirm approval"
        >
          <p>{gaps.join(' and ')} remain. Approve these mockups anyway?</p>
          <div>
            <Button
              variant="primary"
              disabled={saving}
              onClick={() => void approve()}
            >
              Approve anyway
            </Button>
            <Button onClick={() => setConfirming(false)}>Keep reviewing</Button>
          </div>
        </div>
      )}
    </>
  );
}

export type MockupData = {
  scene: SceneData;
  project: ProjectData;
  number: number;
  device?: DeviceData;
  expanded: boolean;
  recent: boolean;
  fresh: boolean;
  dimmed: boolean;
  development: ReturnType<typeof sceneDevelopment>;
  toggle: (id: string) => void;
  follow: (targetId: string) => void;
  copy: (id: string, action: 'mockup') => Promise<boolean>;
};
export type MockupNode = Node<MockupData, 'mockup'>;

const imageUrl = (project: ProjectData, assetId: string, thumbnail = true) =>
  `/api/projects/${project.id}/assets/${assetId}${thumbnail ? '?thumbnail=true' : ''}`;

function titleOf(project: ProjectData, sceneId: string) {
  const index = project.scenes.findIndex(({ id }) => id === sceneId);
  return sceneNumber(project.scenes[index]?.title ?? sceneId, index + 1).title;
}

export const MockupCard = memo(function MockupCard({
  id,
  data,
  selected,
}: NodeProps<MockupNode>) {
  const card = useRef<HTMLElement>(null);
  const disclosure = useRef<HTMLButtonElement>(null);
  const { project, device, scene } = data;
  const { number, title } = sceneNumber(scene.title, data.number);
  const screen = project.mockups?.screens.find(
    (item) => item.sceneId === id && item.deviceId === device?.id,
  );
  // The frame takes the image's own shape, so hotspot fractions stay exact.
  const size = frameSize(screen ? project.assets[screen.assetId] : device);
  return (
    <article
      ref={card}
      className="mockup-card"
      data-selected={selected || undefined}
      data-open={data.expanded || undefined}
      data-dimmed={data.dimmed || undefined}
      data-update={data.fresh ? 'new' : undefined}
      aria-label={scene.title}
    >
      <div className="mockup-stage">
        <div
          className="mockup-frame"
          style={size}
          data-empty={!screen || undefined}
        >
          {sides.map((side) => (
            <Fragment key={side}>
              <Handle
                id={side}
                type="target"
                position={side}
                isConnectable={false}
              />
              <Handle
                id={side}
                type="source"
                position={side}
                isConnectable={false}
              />
            </Fragment>
          ))}
          {screen ? (
            <img
              className="mockup-image"
              src={imageUrl(project, screen.assetId)}
              alt={`${scene.title} on ${device?.name}`}
              loading="lazy"
              draggable={false}
            />
          ) : (
            <div className="mockup-placeholder">
              <span>
                {device
                  ? `No ${device.name.toLowerCase()} screen`
                  : 'No screens yet'}
              </span>
            </div>
          )}
          {screen?.hotspots.map((hotspot) => {
            const connection = project.connections.find(
              ({ id: connectionId }) => connectionId === hotspot.connectionId,
            );
            const target = connection?.targetSceneId ?? id;
            const area = {
              left: `${hotspot.x * 100}%`,
              top: `${hotspot.y * 100}%`,
              width: `${hotspot.width * 100}%`,
              height: `${hotspot.height * 100}%`,
            };
            return (
              <Fragment key={hotspot.id}>
                <button
                  type="button"
                  className="mockup-hotspot nodrag nopan"
                  style={area}
                  aria-label={`${hotspot.label}, goes to ${titleOf(project, target)}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    data.follow(target);
                  }}
                />
                {sides.map((side) => (
                  <Handle
                    key={side}
                    id={hotspotHandle(hotspot.id, side)}
                    type="source"
                    position={side}
                    isConnectable={false}
                    style={{
                      ...area,
                      right: 'auto',
                      bottom: 'auto',
                      transform: 'none',
                      minWidth: 0,
                      minHeight: 0,
                    }}
                  />
                ))}
              </Fragment>
            );
          })}
        </div>
      </div>
      <div className="mockup-caption">
        <span className="scene-number">{number}</span>
        <h2 aria-label={scene.title}>{title}</h2>
        <button
          ref={disclosure}
          className="icon-button nodrag"
          aria-label={`${data.expanded ? 'Collapse' : 'Open'} ${scene.title}`}
          aria-expanded={data.expanded}
          onClick={(event) => {
            event.stopPropagation();
            data.toggle(id);
          }}
        >
          <ChevronDown size={17} className={data.expanded ? 'rotated' : ''} />
        </button>
      </div>
      {data.expanded && (
        <SceneDialog
          data={data}
          title={title}
          number={number}
          origin={card}
          disclosure={disclosure}
          close={() => data.toggle(id)}
        >
          <MockupDetails data={data} />
        </SceneDialog>
      )}
    </article>
  );
});

function MockupDetails({ data }: { data: MockupData }) {
  const { project, scene } = data;
  const devices = project.mockups?.devices ?? [];
  const outgoing = project.connections.filter(
    ({ sourceSceneId }) => sourceSceneId === scene.id,
  );
  return (
    <div className="scene-detail-inner mockup-details">
      <p className="scene-description">{scene.description}</p>
      {!project.archived && (
        <div className="scene-actions nodrag nopan">
          <CopyButton
            variant="primary"
            aria-label="Copy mockup revision prompt"
            copy={() => data.copy(scene.id, 'mockup')}
          >
            <ArrowUpRight size={14} aria-hidden="true" /> Copy mockup revision
            prompt
          </CopyButton>
        </div>
      )}
      {!devices.length && (
        <section>
          <h3>No mockups yet</h3>
          <p>
            Use Copy mockup prompt in Project prompts. Your agent defines the
            devices and publishes a screen for each scene.
          </p>
        </section>
      )}
      {devices.map((device) => {
        const screen = project.mockups?.screens.find(
          (item) => item.sceneId === scene.id && item.deviceId === device.id,
        );
        return (
          <MockupDeviceSection
            key={device.id}
            project={project}
            device={device}
            screen={screen}
            outgoing={outgoing}
          />
        );
      })}
    </div>
  );
}

function MockupDeviceSection({
  project,
  device,
  screen,
  outgoing,
}: {
  project: ProjectData;
  device: DeviceData;
  screen?: MockupScreenData;
  outgoing: ProjectData['connections'];
}) {
  const wired = new Set(screen?.hotspots.map((h) => h.connectionId));
  const unwired = outgoing.filter(
    ({ id, trigger }) => trigger !== 'system' && !wired.has(id),
  );
  const system = outgoing.filter(
    ({ id, trigger }) => trigger === 'system' && !wired.has(id),
  );
  return (
    <section className="mockup-device" aria-label={device.name}>
      <h3>{device.name}</h3>
      {screen ? (
        <div className="mockup-device-body">
          <a
            className="mockup-shot"
            style={
              {
                '--ratio':
                  (project.assets[screen.assetId]?.width ?? device.width) /
                  (project.assets[screen.assetId]?.height ?? device.height),
              } as CSSProperties
            }
            href={imageUrl(project, screen.assetId, false)}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open the full ${device.name} screen`}
          >
            <img
              src={imageUrl(project, screen.assetId, false)}
              alt={`${device.name} screen`}
              draggable={false}
            />
            {screen.hotspots.map((hotspot, index) => (
              <span
                key={hotspot.id}
                className="mockup-hotspot"
                data-static
                style={{
                  left: `${hotspot.x * 100}%`,
                  top: `${hotspot.y * 100}%`,
                  width: `${hotspot.width * 100}%`,
                  height: `${hotspot.height * 100}%`,
                }}
              >
                <b aria-hidden="true">{index + 1}</b>
              </span>
            ))}
          </a>
          <div className="mockup-device-side">
            {screen.note && <p>{screen.note}</p>}
            {screen.hotspots.length > 0 && (
              <ol className="mockup-hotspot-list" aria-label="Hotspots">
                {screen.hotspots.map((hotspot) => {
                  const connection = project.connections.find(
                    ({ id }) => id === hotspot.connectionId,
                  );
                  return (
                    <li key={hotspot.id}>
                      <strong>{hotspot.label}</strong>
                      <span aria-hidden="true">→</span>
                      <span>
                        {titleOf(
                          project,
                          connection?.targetSceneId ?? screen.sceneId,
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
            {system.length > 0 && (
              <ul className="mockup-unwired" aria-label="System moves">
                {system.map((connection) => (
                  <li key={connection.id}>
                    <span className="unwired-pill" data-system>
                      System
                    </span>
                    <span>
                      → {titleOf(project, connection.targetSceneId)}
                      {connection.label ? ` · ${connection.label}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {unwired.length > 0 && (
              <ul className="mockup-unwired" aria-label="Unwired connections">
                {unwired.map((connection) => (
                  <li key={connection.id}>
                    <span className="unwired-pill">Unwired</span>
                    <span>
                      → {titleOf(project, connection.targetSceneId)}
                      {connection.label ? ` · ${connection.label}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <p>No {device.name.toLowerCase()} screen for this scene yet.</p>
      )}
    </section>
  );
}
