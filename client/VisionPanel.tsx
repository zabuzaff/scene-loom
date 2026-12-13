import { useEffect, useRef } from 'react';
import { X, ArrowUpRight } from 'lucide-react';
import type { ProjectData } from '../shared/schema';
const sections = [
  ['summary', 'Summary'],
  ['originalIdea', 'Original idea'],
  ['purpose', 'Purpose'],
  ['audience', 'Who it is for'],
  ['projectType', 'Project type'],
  ['platforms', 'Platforms'],
  ['coreExperience', 'Core experience'],
  ['essentialFeatures', 'Essential features'],
  ['exclusions', 'Out of scope'],
  ['creativePillars', 'Creative pillars'],
  ['visualDirection', 'Visual direction and tone'],
  ['constraints', 'Constraints'],
  ['confirmedDecisions', 'Confirmed decisions'],
  ['assumptions', 'Agent assumptions'],
  ['openQuestions', 'Open questions'],
] as const;
function DesignDirectionSection({
  direction,
}: {
  direction: NonNullable<ProjectData['designDirection']>;
}) {
  return (
    <section className="design-direction" aria-label="Design direction">
      <h3>Design direction</h3>
      <p>
        <strong>{direction.name}</strong>
      </p>
      <p>{direction.summary}</p>
      <ul className="design-direction-palette">
        {direction.palette.map((entry, index) => (
          <li key={index}>{entry}</li>
        ))}
      </ul>
      <p>Type: {direction.typePairing}</p>
      <p>Layout: {direction.layoutIdea}</p>
      {direction.sources.length > 0 && (
        <ul>
          {direction.sources.map((source, index) => (
            <li key={index}>
              <a href={source.url} target="_blank" rel="noreferrer">
                {source.url}
              </a>
              <p>{source.observedTrait}</p>
            </li>
          ))}
        </ul>
      )}
      {direction.rejectedAlternatives.length > 0 && (
        <details>
          <summary>
            {direction.rejectedAlternatives.length} rejected{' '}
            {direction.rejectedAlternatives.length === 1
              ? 'alternative'
              : 'alternatives'}
          </summary>
          <ul>
            {direction.rejectedAlternatives.map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ul>
        </details>
      )}
      <small>
        Chosen {direction.chosenAt.slice(0, 10)} · written by the planning agent
      </small>
    </section>
  );
}

export function VisionPanel({
  project,
  close,
  copy,
}: {
  project: ProjectData;
  close: () => void;
  copy: () => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      previous?.focus();
    };
  }, [close]);
  const vision = project.vision;
  return (
    <aside className="help-panel vision-panel" aria-label="Project Vision">
      <div className="help-heading">
        <h2>Project Vision</h2>
        <button
          ref={closeButton}
          className="icon-button"
          aria-label="Close Project Vision"
          onClick={close}
        >
          <X size={18} />
        </button>
      </div>
      <p className="vision-project-name">{project.title}</p>
      {!project.archived && (
        <button className="primary-button" onClick={copy}>
          {vision ? 'Copy refine vision prompt' : 'Copy define vision prompt'}
          <ArrowUpRight size={16} />
        </button>
      )}
      {project.designDirection && (
        <DesignDirectionSection direction={project.designDirection} />
      )}
      {!!project.assetSuggestions?.length && (
        <details>
          <summary>Historical asset suggestions</summary>
          {project.assetSuggestions.map((suggestion) => (
            <section key={suggestion.id}>
              <h3>{suggestion.name}</h3>
              <p>{suggestion.description}</p>
              <p>{suggestion.explanation}</p>
              <p>Scenes: {suggestion.sceneIds.join(', ')}</p>
              {suggestion.retired && <p>Retired</p>}
              {suggestion.result && (
                <p>
                  <code>
                    {suggestion.result.libraryId} / {suggestion.result.assetId}{' '}
                    / {suggestion.result.revisionId}
                  </code>
                </p>
              )}
            </section>
          ))}
        </details>
      )}
      {!vision ? (
        <p>
          No vision yet. Develop one with your agent using your idea and any
          existing scenes. Your storyboard stays in place.
        </p>
      ) : (
        <>
          <section>
            <h3>Project name</h3>
            <p>{vision.nameMeaning || vision.name}</p>
            <small>
              {vision.nameStatus === 'confirmed'
                ? 'Creator-confirmed name'
                : 'Provisional agent choice'}
            </small>
          </section>
          {vision.visualizationAssetId && (
            <section>
              <h3>Approved visualization</h3>
              <img
                className="vision-visualization"
                src={`/api/projects/${project.id}/assets/${vision.visualizationAssetId}`}
                alt={vision.visualDirection || 'Approved project visualization'}
              />
            </section>
          )}
          {sections.map(([key, label]) =>
            vision[key] ? (
              <section key={key}>
                <h3>{label}</h3>
                <p>{vision[key]}</p>
              </section>
            ) : null,
          )}
          <section>
            <h3>References</h3>
            {vision.references.length ? (
              <ul>
                {vision.references.map((reference, index) => (
                  <li key={index}>
                    <a href={reference.url} target="_blank" rel="noreferrer">
                      {reference.url}
                    </a>
                    <p>{reference.relevance}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No references recorded.</p>
            )}
          </section>
          <section>
            <h3>Naming research</h3>
            {vision.namingCheck.checkedAt && (
              <small>Checked {vision.namingCheck.checkedAt}</small>
            )}
            <p>{vision.namingCheck.notes || 'No web check recorded.'}</p>
            <small>
              Preliminary screening; legal availability is not established.
            </small>
          </section>
        </>
      )}
    </aside>
  );
}
