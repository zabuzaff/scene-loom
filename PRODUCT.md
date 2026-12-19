# Scene Loom product brief

## Purpose and audience

A personal local studio for seeing, understanding, and evolving software storyboards maintained by external AI agents through any compatible harness. The owner prompts the agent externally, then reviews the results visually. Scene Loom itself does not need an AI service or API key.

## Agreed workflow

1. Open a software project. Each storyboard has its own zoomable canvas. Use the project switcher to choose the Baseline or a named storyboard.
2. In your preferred agent harness, discuss ideas and request complete scene material, including images.
3. The agent imports images and submits structured scene and connection updates.
4. Scene Loom displays the successful update automatically without manual importing or reloading.
5. Pan, zoom, fit the canvas, drag cards, and open scene details. Positions persist.
6. Use Edit to revise the exact scene with a Loom agent. Use Continue in Rehearsal to draft that scene with a Rehearsal builder.
7. To explore a storyboard revamp separately, create a named copy first.
8. Interface projects can add a mockup layer on the same storyboard, after the storyboard and before development planning. Use Copy mockup prompt; the agent renders one screen per scene per device and wires hotspots to connections. Review the Mockups view and approve it as the owner. An approved set replaces open-ended design research in planning; draft mockups stay illustrative.

## Content and interaction

- Each card represents a screen, interaction, workflow step, or gameplay moment, not necessarily a cinematic shot.
- Planned scenes start as text with the user goal, action, response, and relevant states. Scene attachments are reserved for real project imagery.
- A scene can have a main image and supporting images. Repository resync can attach verified screenshots to an existing text scene.
- Card details contain a description and notes; meaningful titles remain visible on the canvas.
- Arrows support branches, joins, loops, and optional short labels.
- Users can drag cards or choose Arrange scenes to organize connected flows. Agents preserve the saved arrangement unless explicitly asked to reorganize it.
- Copy buttons carry stable project, storyboard, and scene references and instructions to read current content, not stale copies of all notes. Nothing is automatically sent to a chat.

## Approved design and tools

The glass studio uses a narrow rail, a single rounded canvas and translucent surfaces over a drifting loom backdrop. React Flow and Motion approved. Impeccable approved and installed in the owner's Codex skills directory. No reduced-motion support work requested.

## First-version additions

Search/focus a scene, fit all, subtle recent-update feedback, and local recovery snapshots. Included through approval of the implementation plan on 2026-11-05.

## Exclusions

Built-in chat or image generation, game engine integration, 3D asset studio, multiplayer, cloud accounts/sync, hosting, mobile-first interface, nested boards, simultaneous comparison views, manual scene-content authoring UI, general drawing/whiteboard tools, background global rearrangement, and media timelines.

## Project Vision enhancement

Software projects include games, websites, web systems, mobile and desktop apps, and developer tools. Copy a new-project starter, provide a rough idea and optional name/type/audience/experience/visual direction/must-haves/boundaries/starting point. The external agent asks a few meaningful questions, researches references and naming collisions when available, develops a written vision and a full connected text storyboard. Games and projects with core 3D work also review visualization options. After explicit approval, the agent publishes the vision, storyboard, and any approved visualization reference in one content batch. Existing projects can define a vision without rewriting their scenes.

Project Vision preserves original intent, confirmed decisions, assumptions, exclusions, and research. Edit reads it and exercises creative judgment when direction is blank, defaulting to one scene. Refine vision changes the brief only unless scene updates are requested. See docs/project-vision-scope.md for the delivery scope and limits.

## Scene Rehearsal handoff

Loom holds the idea, vision and storyboard. Rehearsal turns a scene into tickable suggestions for space, assets, placements and behavior. The owner finalizes the checklist in Rehearsal, and Foundry produces and accepts revisions scoped to that checklist.

## Repository workflows

The project menu copies separate prompts to plan development, review the plan in a fresh agent session, and build from the reviewed plan. The agent researches and chooses the stack during planning. Planning Markdown lives in the software repository. The resync prompt updates the storyboard from verified repository behavior. Resync preserves planned scenes and distinguishes them from implemented behavior. The external agent resolves the target repository from the workspace or creator direction.

## Development mode

The owner sets the project mode and can keep individual scenes strict. The in-game review prompt is available after development starts and asks for measured evidence from the running game. Earlier orchestration evidence remains visible on the scene.
