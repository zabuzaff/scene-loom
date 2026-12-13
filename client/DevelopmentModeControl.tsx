import { useEffect, useState } from 'react';
import type { DevelopmentMode } from '../shared/development-mode';
import type { ProjectData } from '../shared/schema';
import { apiResponse } from './api';

export function DevelopmentModeControl({
  project,
  sceneId,
}: {
  project: ProjectData;
  sceneId?: string;
}) {
  const [state, setState] = useState<{
    data: DevelopmentMode;
    headers: Headers;
  }>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const path = `projects/${project.id}${sceneId ? `/scenes/${sceneId}` : ''}/development-mode`;
  useEffect(() => {
    if (saving) return;
    let current = true;
    void apiResponse<DevelopmentMode>(path).then(
      (response) => {
        if (current) {
          setUnavailable(false);
          setState(response);
        }
      },
      () => {
        if (current) {
          setState(undefined);
          setUnavailable(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [path, project, retry, saving]);

  const data = state?.data;
  const enabled = !!(sceneId ? data?.strictOverride : data?.developmentStarted);
  const label = sceneId ? 'Keep this scene strict' : 'Development started';

  async function toggle() {
    const version = state?.headers.get('ETag');
    if (!version || saving) return;
    setSaving(true);
    setError('');
    try {
      setState(
        await apiResponse<DevelopmentMode>(
          path,
          'PUT',
          { enabled: !enabled },
          { 'If-Match': version },
        ),
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="development-mode-control">
      <button
        className="project-setting"
        type="button"
        role="switch"
        aria-checked={enabled}
        disabled={!data}
        aria-disabled={saving || undefined}
        onClick={() => void toggle()}
      >
        <span>{label}</span>
        <small aria-hidden="true">{enabled ? 'On' : 'Off'}</small>
      </button>
      {data ? (
        <p>
          {data.effectiveMode === 'strict' ? 'Strict mode' : 'Development mode'}
        </p>
      ) : unavailable ? (
        <p>
          Mode unavailable.{' '}
          <button type="button" onClick={() => setRetry((value) => value + 1)}>
            Retry
          </button>
        </p>
      ) : (
        <p>Reading mode…</p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
