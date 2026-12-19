# Agent interface

Scene Loom is fed by external agents through any harness that can run its local CLI. No Codex-specific API, plugin, or chat session is required. Use the CLI and versioned JSON schemas; do not edit project files directly. Image generation happens externally with whatever tools the agent has available.

## Connect and discover

Start the service as described in [README](../README.md). Run from this repository, or use the complete command copied from a scene card. For machine-readable output, keep npm's `--silent` flag:

```sh
npm --silent run cli -- --help
npm --silent run cli -- schema batch
npm --silent run cli -- schema project
npm --silent run cli -- project list
```

Schemas are available for `batch`, `project`, `layout`, `createProject`, `createStoryboard`, `importAsset`, `restore`, and `viewport`. `schema` and help work without the service. Other commands read `runtime.json` from the active data directory. Set the same absolute `SCENE_LOOM_DATA_DIR` used by the service; no explicit token or port is needed in a prompt.

Project listing returns a summary per project with `status: "ready"` for readable projects, including `sceneCount` and `updatedAt`. Damaged or missing project files return `status: "unreadable"` with the project folder ID and a structured `error`; they do not block other projects. Use the listed ID with backup/recovery commands. The studio marks unreadable entries as needing recovery and selects only readable projects.

All results use `{ "success": true, "data": ... }`. Errors use `{ "success": false, "error": { "code", "message", "location"?, "suggestion" } }` and a nonzero exit status. Transport/input failures use `CLI_ERROR`. Write creative text into JSON files or stdin, not interpolated shell arguments. Every mutation takes a JSON file path or `-` for stdin.

## Create and target a named storyboard

An existing project ID also addresses its Baseline storyboard. `project list` groups named copies under the owning project's optional `storyboards` array, with each copy's ID, name, and readiness. The CLI commands that take a project ID also accept a storyboard target ID. For batches, use that same target ID in the `projectId` field and read the target's current revision before publishing.

```sh
npm --silent run cli -- storyboard create SOURCE_TARGET_ID /absolute/storyboard-input.json
npm --silent run cli -- project read STORYBOARD_TARGET_ID
npm --silent run cli -- scene read STORYBOARD_TARGET_ID SCENE_ID
```

Use `{"name":"3D Research Office"}` as the creation input. Names are unique within the software project, including the reserved Baseline name. The result includes the new target ID and `storyboard` metadata identifying the owning project, source target, and source content revision at copy time. A copy starts with its own revision counters, backups, and viewport. It inherits scenes, connections, card positions, vision, settings, and owned images. Later changes are independent. Shared scene IDs can exist on multiple storyboards, so use the exact target from the prompt for every read and write. Resolve owned image paths under `SCENE_LOOM_DATA_DIR/projects/STORYBOARD_TARGET_ID/`.

## Create a project and import images

```sh
npm --silent run cli -- project create /absolute/project-input.json
npm --silent run cli -- project read PROJECT_ID
npm --silent run cli -- asset import PROJECT_ID /absolute/asset-input.json
```

Project input: `{ "id": "my_game", "title": "My game" }`. ID is optional on creation; keep the returned ID.

Asset input: `{ "path": "/absolute/local/image.png", "kind": "project-image" }`. Use `project-image` for verified screenshots and actual project assets. Use `visualization` for creative visualizations and `mockup` for screens of the mockup layer. New scene attachments require `project-image`, new Project Vision image references require `visualization`, and a mockup screen takes `mockup` or `project-image`. A `mockup` image can never be a scene attachment or the vision image. Imports without a kind remain unclassified until reimported with an explicit kind. Existing attachments can stay in place. The service enforces the declared kind, which callers must supply accurately. Use static PNG, JPEG, WebP, or AVIF, at most 30 MB and 40 million pixels. The service decodes the image, owns its copies, generates a thumbnail, and returns an asset ID. SVG and animated images are rejected. Reimporting the same bytes returns the existing ID and repairs missing derived files. Once classified, an image cannot be reimported with a conflicting kind in the same storyboard. Main and supporting images are optional. Every referenced image must be imported.

Import all needed images before reading the revision and preparing a batch. Import updates the asset manifest but does not advance the storyboard content revision. Exact supplied bytes are retained as `.source`; normalized display copies are WebP. The viewer's full-image link opens the full-resolution display copy.

## Publish an atomic scene batch

```sh
npm --silent run cli -- project apply PROJECT_ID /absolute/batch.json --dry-run
npm --silent run cli -- project apply PROJECT_ID /absolute/batch.json
```

Replace `asset_imported` below with the returned image ID. Read the project first to get `contentRevision` and existing IDs.

```json
{
  "schemaVersion": 1,
  "projectId": "my_game",
  "requestId": "create_arrival_001",
  "expectedContentRevision": 0,
  "operations": [
    {
      "type": "scene.create",
      "scene": {
        "id": "arrival",
        "title": "Arrival",
        "description": "The player reaches a silent station.",
        "notes": "Let the player explore before the next beat.",
        "mainAssetId": "asset_imported",
        "supportingAssetIds": []
      }
    }
  ]
}
```

Supported operations:

| Operation             | Fields                                                                                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scene.create`        | `scene`; optional `placement: { "nearSceneId": "existing_scene" }`                                                                                                                                       |
| `scene.patch`         | `id`, `changes` containing only intended scene fields (excluding ID)                                                                                                                                     |
| `scene.status.record` | `id`, `report` with `foundry`, `rehearsal`, `implementation`, `next` summaries; must be the only operation in its batch. Shown under "Where you left off"; does not change workflow state or reopen work |
| `scene.delete`        | `id`                                                                                                                                                                                                     |
| `connection.create`   | `connection: { "id", "sourceSceneId", "targetSceneId", "label"? }`                                                                                                                                       |
| `connection.patch`    | `id`, `changes` containing only intended connection fields (excluding ID)                                                                                                                                |
| `connection.delete`   | `id`                                                                                                                                                                                                     |

Scene creation requires the fields shown above except `mainAssetId`, which may be omitted or set to `null` for a text-only scene. Pass an empty `supportingAssetIds` array when there are no supporting images. In a patch, omission preserves the existing image, an imported ID attaches or replaces it, and `null` clears it. IDs accept letters, numbers, hyphens, underscores, begin with a letter/number, and are at most 96 characters. A batch accepts up to 1000 operations within a 4 MB request body. Unknown input fields are rejected.

Connections may branch, join, loop, or point back to the same scene. Endpoints must exist in the final graph, including scenes created in this batch. Deleting a scene requires explicit deletion of its incident connections in the same batch. A dry-run validates without saving scenes, backups, or request receipts.

The service validates the complete resulting model, assets, and graph, then publishes atomically. The result contains `projectId`, `contentRevision`, `affectedIds`, and `warnings`. New cards are placed in unoccupied nearby positions; existing positions are unchanged. Prefer referencing an earlier/existing scene for placement.

Use a unique `requestId` per intended mutation. The most recent **100 successful request IDs per project** are persisted. Replaying identical input within that window returns its original result; reusing the ID with different input is an error. On a conflict, reread current state and prepare a new request with a new ID. Never blindly overwrite or repeatedly replay an ID outside the deduplication window.

```sh
npm --silent run cli -- scene read PROJECT_ID SCENE_ID
```

## Explicit layout changes

Users arrange cards in the studio. Only change positions if asked:

```sh
npm --silent run cli -- layout patch PROJECT_ID /absolute/layout.json
```

```json
{
  "expectedLayoutRevision": 0,
  "positions": { "arrival": { "x": 0, "y": 0 } }
}
```

Read `layoutRevision` first and submit only intended positions. Use optional `expectedContentRevision` when the positions depend on the scene graph you reviewed. The service rejects stale content revisions before writing. Content and layout revisions are independent; stale layout patches fail. Viewport is saved separately by the viewer. Copied Continue/Edit prompts preserve unrelated content and positions and include the guide path and data-root-aware CLI invocation. No prompt is sent automatically.

## Backups and recovery

```sh
npm --silent run cli -- backup list PROJECT_ID
npm --silent run cli -- backup restore PROJECT_ID /absolute/restore.json
```

Normal restore input:

```json
{
  "backupId": "RETURNED_BACKUP_FILENAME.json",
  "expectedContentRevision": 3,
  "expectedLayoutRevision": 1
}
```

A content update snapshots the prior project; keep the latest 20 snapshots. Restoration snapshots the current state and advances both revisions. Imported assets are retained, including those needed by backups. There is no automatic asset garbage collection in v1. Recovery is not a visible alternate-idea workflow.

If `project.json` is corrupt, backup listing still works. Explicit corrupt-state restore input:

```json
{
  "backupId": "RETURNED_BACKUP_FILENAME.json",
  "recoverCorrupt": true
}
```

This mode works only when current JSON/schema is unreadable, validates the selected backup, preserves damaged bytes in `recovery/`, and assigns fresh revisions that invalidate stale clients. It cannot bypass revision checks on a healthy project. Inspect the selected backup and owner intent before an intentional rollback; never silently undo creative work.

For an executable branching example, run `npm run demo -- IMAGE1 IMAGE2 IMAGE3 IMAGE4` with four absolute local image paths while the service runs. It uses this CLI to create an explicitly labeled example project.

## Project Vision and creative starter

Scene Loom supports software projects beyond games: websites, web systems, mobile/desktop apps, and developer tools. Scenes represent screens, workflow steps, interactions, or gameplay moments. The studio's New project action copies a starter template with a required rough idea and optional name, type, audience, experience, visual direction, must-haves, boundaries, and starting point. Research and generation happen in the external agent, not the studio.

Discover the complete vision schema with `schema project` or `schema batch`. Existing version-1 projects and backups may omit `vision`; no migration or compulsory setup is needed. New optional fields remain strictly validated. A batch operation replaces the complete vision and synchronizes the project title to its name:

```json
{
  "type": "project.vision.set",
  "vision": {
    "name": "Working project name",
    "nameMeaning": "Why this name fits",
    "nameStatus": "provisional",
    "originalIdea": "The creator's original words",
    "summary": "A concise developed concept",
    "purpose": "What it achieves",
    "audience": "Who uses it",
    "projectType": "Web system",
    "platforms": "Desktop and mobile browsers",
    "coreExperience": "The main user journey or loop",
    "essentialFeatures": "Essential scope",
    "exclusions": "What it will not include",
    "creativePillars": "Principles guiding creative choices",
    "visualDirection": "Aesthetic and tone",
    "constraints": "Relevant limits",
    "confirmedDecisions": "Creator-confirmed requirements",
    "assumptions": "Unconfirmed agent choices",
    "openQuestions": "Remaining questions",
    "references": [],
    "namingCheck": {
      "notes": "Unchecked working name; no availability claim"
    }
  }
}
```

All fields shown are required. The optional `visualizationAssetId` references a decoded image imported into the same storyboard target. It appears in Project Vision and cannot be used as a scene attachment in that storyboard. Text fields accept up to 50,000 characters except `name` and `projectType` (200); references accept up to 50 HTTP(S) URLs with relevance notes (2,000 characters). `namingCheck.checkedAt` is an optional ISO date (`YYYY-MM-DD`). Use `nameStatus: "confirmed"` for a creator-confirmed name; delegated agent choices may remain `provisional`. References store naming research links as well as design inspiration, with relevance notes identifying their purpose. The existing 4 MB batch limit applies.

Use the normal `project apply` command with a unique request ID and current content revision. Dry runs, deduplication, conflicts, atomicity, notifications, and recovery snapshots work exactly as for scenes. Vision-only mutations return no scene IDs in `affectedIds`. They preserve layout and viewport. Vision and scenes can also be published in one atomic batch after importing images.

For discovery, ask a few consequential questions with concrete suggested answers, a recommendation, and free-text/delegate options. Preserve original intent and distinguish confirmed decisions from assumptions. If no name is supplied, develop meaningful expressive options and screen the web for obvious exact/near-name collisions with established related products when browsing is available. Record links, date, and limits; never claim legal availability from web searching.

The starter publishes a written vision and full connected text storyboard after explicit approval. Games and projects with core 3D work also review and approve a visualization. The starter defaults to three image options per round for those projects. Import only the chosen image and publish its reference in the same content batch. Existing-project vision adoption preserves existing scenes.

Edit reads current vision and content. Blank direction delegates creative judgment about the selected scene. Continue sends the exact scene to Rehearsal. Respect confirmed foundations and exclusions, preserve unrelated content/positions, and reuse images for appropriate text-only changes. Refine vision updates only the brief unless scene changes are explicitly requested; explain possible scene mismatches in the external conversation.

## Design direction

Projects with a new frontend surface can carry an optional project-level `designDirection`, written by the planning agent in its own batch with `project.design-direction.set`. It is content, not approval, and it replaces the previous value. The repository plan prompt asks for it alongside the repository design brief. Fields: `name`, `summary`, `palette` (1-20 strings), `typePairing`, `layoutIdea`, `sources` (`[{url, observedTrait}]`, HTTP or HTTPS), `rejectedAlternatives` (strings) and `chosenAt` (ISO date-time). Older projects omit it and load unchanged. `project read` returns it, so the plan prompt has agents read it from the other Scene Loom projects (`project list`, then `project read`) in addition to sibling `DESIGN.md` files, and keep the new direction distinct. The Project Vision panel shows it read-only.

```json
{
  "type": "project.design-direction.set",
  "designDirection": {
    "name": "Signal Ledger",
    "summary": "Dense ink-on-paper tables with one hot accent.",
    "palette": ["#101418 ink", "#f2efe6 paper", "#ff4f1f accent"],
    "typePairing": "Space Grotesk headings, IBM Plex Mono data",
    "layoutIdea": "Left rail index with a wide ledger column.",
    "sources": [
      { "url": "https://example.com/ledger", "observedTrait": "Hairline rules" }
    ],
    "rejectedAlternatives": ["Glassy dashboard: too close to a sibling."],
    "chosenAt": "2026-11-22T10:00:00.000Z"
  }
}
```

## Mockup layer

Interface projects can add static screens after the storyboard and before development planning, on the same storyboard (no copy). The studio's Mockups view shows each scene as its screen on one device at a time, and draws wires from **hotspots**: named regions of a screen, each bound to an existing connection. Games normally skip it. The owner approves the set in the studio; until then mockups are illustrative.

Import each screen image with kind `mockup`, rendered at its device's exact aspect ratio, then publish devices and screens in a batch. Hotspot rectangles are fractions of the image.

```json
{
  "type": "mockup.device.set",
  "device": { "id": "phone", "name": "Phone", "width": 390, "height": 844 }
}
```

```json
{
  "type": "mockup.screen.set",
  "screen": {
    "id": "home-phone",
    "sceneId": "home",
    "deviceId": "phone",
    "assetId": "asset_imported",
    "note": "Optional note, up to 2000 characters.",
    "hotspots": [
      {
        "id": "tones-tab",
        "label": "Tones tab",
        "x": 0.05,
        "y": 0.88,
        "width": 0.3,
        "height": 0.1,
        "connectionId": "home-tones"
      }
    ]
  }
}
```

| Operation              | Fields                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `mockup.device.set`    | `device` (`id`, `name` 1-80 characters, `width` and `height` 200-4000 logical pixels). Upserts by ID. At most 6 devices. |
| `mockup.device.delete` | `id`. Fails with `DANGLING_MOCKUP` while screens use the device, unless they are deleted in the same batch.              |
| `mockup.screen.set`    | `screen`. Upserts the whole screen, hotspots included, by ID. At most 2000 screens and 50 hotspots per screen.           |
| `mockup.screen.delete` | `id`.                                                                                                                    |

Validation covers the whole resulting model:

- IDs are unique (`DUPLICATE_ID`); a scene has at most one screen per device (`DUPLICATE_SCREEN`).
- A screen's scene, device and image must exist. The image has kind `mockup` or `project-image` (`INVALID_ASSET_KIND`) and is never the Project Vision image (`VISION_IMAGE_IN_MOCKUP`).
- A hotspot lies inside the image: `0 <= x, y < 1`, width and height above 0, `x + width <= 1`, `y + height <= 1` (`INVALID_HOTSPOT`).
- A hotspot's connection exists and leaves the screen's scene. Deleting a scene that has screens, deleting a connection a hotspot uses, patching such a connection's source away, or deleting a device that has screens fails with `DANGLING_MOCKUP`; delete or re-set the dependent screens in the same batch.
- Connections without a hotspot are not errors. The studio reports them as unwired paths, and scene and device pairs without a screen as missing screens.
- A connection that happens without any control (a verification result, a timeout, a lost connection, an outside event) carries `trigger: "system"`; set it with `connection.patch`. A system move needs no hotspot, never counts as unwired, and draws dotted with its label in the Mockups view. `trigger: "control"` or no trigger means a control the user presses. The trigger is part of the approval basis.

A batch can mix mockup operations with scene and connection operations, so an agent can add a missing connection and the hotspot that uses it atomically. Mockup operations add the screen's scene ID to `affectedIds`. A batch with only mockup operations is workflow-only: it advances `contentRevision` but not `rehearsalInputRevision`, and mockups are not part of the per-scene input hash. A named storyboard copy keeps the devices and screens and drops the approval.

**Approval is owner-only.** The studio's Project prompts menu has Approve mockups, which calls `POST /api/projects/:id/mockups/approval` with `{ expectedContentRevision, basis }` from the owner's browser session. No batch operation can write the approval, the CLI cannot approve, and a chat message is never approval. The status is `draft` without an approval, `approved` while the approval matches the current devices, screens, hotspots and connection endpoints, and `changed` after any later edit. Re-run the approval after changes. The server answers 409 `STALE_MOCKUPS` for a stale revision or basis or when there are no screens.

Prompts. **Copy mockup prompt** (Project prompts) asks an agent to run the three design research lanes, write three candidate directions, record the choice with `project.design-direction.set`, ask which devices matter, render and import one screen per scene per device, publish devices, screens and hotspots (adding connections or scenes the screens prove missing), dry-run, apply, and report gaps. **Copy mockup revision prompt** (scene dialog in the Mockups view) revises one scene's screens. The plan prompt depends on the status. With `approved` mockups it replaces the design research and design direction guidance: the planner opens every approved screen at full resolution, treats layout, hierarchy, controls and hotspot paths as confirmed requirements, carries the recorded design direction into the repository design brief and Impeccable contract, researches only what the mockups leave out (motion, loading, empty, error and permission states, accessibility, responsive breakpoints), and gives each hotspot path an acceptance check. With `draft` or `changed` mockups the guidance is unchanged and says the mockups are illustrative. The review prompt also checks that every screen maps to a slice and every hotspot path has an acceptance check, and the develop and continue prompts treat approved screens as the visual baseline for their scenes, opened at full resolution.

## Mesh Foundry handoff

**Continue in Rehearsal** hands the exact scene to Rehearsal. The prompt carries the scene and a source tuple with `loomProjectId`, `storyboardId`, `sceneId` and `loomContentRevision`. Rehearsal checks the current Loom identity and revision, proposes tickable items and lets the owner finalize the checklist. Foundry receives requests tied to that finalized revision and digest.

## Storyboard image fidelity

Starter, First Scene, and Edit reserve scene image slots for real project imagery. Planned and unverified scenes default to text describing the user goal, action, system response, and relevant states. The approved generated visualization belongs in Project Vision. Resync can attach verified screenshots to the same scene later.

## Development and repository resync

The project menu copies repository prompts that use the active Scene Loom project's stable ID and the current CLI configuration. Paste one into an agent session in the software repository or add the target path to the prompt. Scene Loom does not store a repository association.

**Copy plan development prompt** asks an agent to read the storyboard, Project Vision, and target repository, research current technical and design options, and select a stack and coherent development slices. It writes or updates planning Markdown in that repository, maps its ordered slices in Scene Loom, and reports the paths. The plan records confirmed requirements, existing behavior, assumptions, open decisions, sources, and acceptance checks. The planning run ends before implementation.

**Design direction in repository prompts.** For new or redesigned surfaces the plan prompt requires three research lanes (same-task products, community-curated design sources such as Reddit, X, Dribbble, Awwwards and trending galleries, and one source from a completely different world), each with a dated link, what it shows and one borrowed trait. Reference pages remain evidence, creator references and brand requirements are honored, and unavailable browsing is stated. The agent writes at least three named candidate directions (palette, type pairing, layout idea), records the choice and why in the repository's design brief, and lists sibling local projects' palettes and fonts (from DESIGN.md files under the repository's parent directory) to choose a clearly distinct direction, avoiding default clusters such as warm cream, serif and terracotta or green. Impeccable's Direction contract must exist in the brief before any UI code; the review prompt flags its absence as a material finding and the start prompt writes it first. Web frontends use shadcn/ui with project theme tokens for colour, radius, density and type. Keep an existing web component library and flag it in the plan until the owner requests migration. Games and mobile apps use their engine or platform UI. Other frontends use a maintained accessible component library with the same theme-token approach.

**Copy review development plan prompt** asks a fresh agent to check the current plan against the storyboard, implementation, and cited sources. It gives a Ready or Needs revision verdict with findings and a SHA-256 fingerprint of each plan file reviewed. Send material findings back to the planning agent and review the revised files. For a mapped plan, save the independent verdict on the exact mapping. For a legacy plan with no map, pass the Ready result and plan paths to the implementation agent or map the plan to enable card actions.

**Copy start development prompt** in the project menu is available for an unmapped storyboard. It requires a Ready verdict and matching paths and SHA-256 fingerprints for the current Markdown, then implement the reviewed scope. A missing plan, missing review, or unresolved material finding stops the run before coding. The agent documents routine technical adjustments and sends material changes back through planning and review. It builds through the normal startup path, verifies the effective local datastore before writing data, and provides startup and sign-in instructions. Frontend work uses the planned accessible component library, shared layouts, and route transitions where applicable. The agent verifies the primary flow in a running browser, including relevant viewports and keyboard use, and reports observed results or blockers. The project menu keeps planning and review available once the board has scenes. On mapped boards, start and continue are on the cards.

**Copy resync with repository prompt** asks the agent to inspect the code and update the storyboard with verified behavior. Planned scenes remain visible. Resync reviews hierarchical title prefixes across the board, preserving numbers that still fit and using labeled connections for cross-branch relationships. Resync writes or updates a Repository verification block in the notes of each verified scene, even when the scene already matches. It records the repository revision, relevant working-tree changes, evidence, verified scope, and main image asset ID when present. Development uses current verification or explicit creator direction to identify baseline scenes. A representative screenshot fills an empty main image or replaces an outdated or speculative one. The batch publishes the new image reference and verification notes together. When capture is unavailable, resync preserves the existing image state and marks outdated or speculative imagery as unverified. The agent submits evidence-backed patches through the CLI with a dry run and the content revision it actually reviewed. If that revision advances, the agent rereads the storyboard and recomputes the affected changes before retrying. Resync is also available on an empty board so it can document an existing implementation.

### Development slice writeback

Keep the Markdown in the target software repository. Include the owning project and storyboard IDs, stable slice IDs and names, exact mapped scene IDs, prerequisite slice IDs, order, and observable acceptance checks. Reuse a slice ID only for the same intended scope. The Scene Loom model stores shared slices once, at the storyboard level. Named copies start without a development map because a source storyboard's independent review does not cover another target.

Read the exact target with `project read STORYBOARD_ID`. Use `schema batch` for operation shapes. Every development operation goes in its own batch with the target as `projectId`, the observed `expectedContentRevision`, and a unique `requestId`. Dry-run and apply via the existing CLI. Development changes advance the content revision without moving cards or invalidating rehearsal inputs.

| Operation                 | Writeback                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `development.plan.set`    | Save `plan.files` (repository-relative `path` and SHA-256 `sha256` of each exact file) and ordered `plan.slices` (`id`, `name`, `sceneIds`, `dependencies`). Prerequisites must exist and cannot form a cycle. Update the map before deleting a referenced scene; an empty slice list withdraws the map’s active scope while preserving its history. Do not resubmit an unchanged map.                                                                                                                                                                                                |
| `development.plan.review` | Record the observed `planRevision` and `review: { verdict, evidence }`. Independently inspect the exact files, fingerprints, scene links, order, and acceptance checks. Use `ready` only when clear of material findings; otherwise use `needs-revision`. If the files or map differ, have the planning agent save the revised mapping first.                                                                                                                                                                                                                                         |
| `development.start`       | Before editing, verify the exact reviewed file digests on disk and select the card’s default slice or another eligible slice in its scene details. Send `planRevision`, `sceneId`, `sliceId`, a new `claimId`, and `afterClaimId` (the current slice's latest start/checkpoint claim, or null for an untouched slice on this plan). An existing open claim requires `replacesClaimId` with its exact ID; confirm the previous agent has stopped before taking over. Reread after a successful start to verify the claim is still current, especially after replaying a lost response. |
| `development.checkpoint`  | Use the same `planRevision`, `sliceId`, and `claimId`. Save `checkpoint: { status, changed, remaining, resume, evidence }`; include a `blocker` for `blocked`. Use `in-development` when pausing, `needs-verification` when checks remain, and `verified` only with concrete observed evidence. A checkpoint closes the claim, so continuation acquires a new one.                                                                                                                                                                                                                    |

| `development.plan.propose-minor` | Propose a small correction to a Ready plan: `planRevision`, the complete new `files` list with digests, `affectedSliceIds`, and a plain `summary`. Nothing changes until the owner approves it in the browser. |

### Small changes, minor plan edits and waivers

Small changes (look, feel, layout, timing, wording, fixes) go straight to one builder: no studio round, no plan review, no slice claim and no Loom write. Log them in the project's `docs/CHANGELOG.md`, kept outside the mapped plan files. Big changes (rules, features, scenes, saved data, online) are planned and reviewed. A project's own instructions may be stricter; tell the owner when they are.

**Minor plan edit.** Checkpoint any open claim, edit the plan, then submit `development.plan.propose-minor`. Slice IDs, names, scenes, order, dependencies and the repository cannot change this way; use `development.plan.set` for those. The owner sees the summary, changed file paths and affected slices under Project prompts and chooses **Approve minor edit** or **Reject**. Loom does not read or compare file contents, so state the change fully. Approval creates a new plan revision that keeps the Ready verdict and the records of unlisted slices. Listed slices that had work return to Needs verification. A newer proposal replaces the pending one.

**Waiver.** Agents cannot record one. On a slice that needs verification or is blocked, the owner uses **Skip checks** in the scene's slice details and gives each check and reason. The slice reads **Accepted with skips**, never Verified. Later slices may start. The skipped checks stay listed until a later Verified checkpoint on that slice. A full plan remap clears the acceptance like any other record.

Both owner decisions use `POST /api/projects/:id/development/decision`, which requires the owner browser session. There is no CLI command.

Cards prefer an active or unfinished ready slice and otherwise start ready slices in plan order. A prerequisite must be Verified, or Accepted with skips, under the current review. Changing the map or, except through an approved minor edit, a shared file digest creates a fresh mapping and clears its Ready review and current claims, conservatively requiring re-review and re-verification of the slices covered by the shared plan. Earlier plan metadata and checkpoints remain available in `development.priorPlans` and `development.records`. The service validates stored evidence and claim identity; the agent must compare files on disk. Unless the owner has approved a minor edit, stop when a digest changes even if Scene Loom has not yet received a revised map.

On conflict, reread. An unrelated content edit may allow a fresh batch after reconciling the same claim and plan. A replaced claim or plan must never receive old results. If a response was lost, replay the original batch with its original request ID, then check current state before acting.

## Scene handoff and historical records

Rehearsal owns placeholder drafts and checklist finalization. Use the copied scene handoff with the current exact storyboard and scene. Foundry owns asset requests and acceptance. Development uses the reviewed repository plan, exact accepted pins and observations from the running build.

Earlier Loom asset suggestions, briefs, selected assets, sync and plan records, draft links, fit records and game reviews remain readable in Project Vision, scene details and project reads. They are historical evidence. They do not approve current work, and the CLI schema no longer exposes their write operations. New named storyboard copies start without this historical handoff data. The original target retains its history. Explicit scene deletion still removes the scene and its attached records from the current storyboard, with the pre-delete state in the normal recovery snapshots. Project-level historical suggestions retain their original links.

The existing Foundry read remains available on older targets with **Mesh Foundry handoff** enabled and historical selections. `scene accepted-assets STORYBOARD_ID SCENE_ID` reads eligible accepted Foundry revisions live. `GET /api/projects/ID/scenes/SCENE/workflow` retains its legacy read shape for consumers. Use `live` to distinguish current read results from the last recorded state. The latter is shown as **Not live** and cannot establish current acceptance. The response's legacy `next` and `action` fields describe the earlier workflow and have no writable counterpart.

## Development mode (read only for agents)

The owner sets **Development started** in Project prompts. It applies to the Baseline and all named storyboards of that project. The scene detail switch **Keep this scene strict** applies to that scene on the current storyboard. Each change records its UTC timestamp. Content restores preserve these owner settings. Scene overrides follow the stable scene ID on that storyboard, including when a scene is restored.

Use the existing Scene Loom CLI connection and its configured absolute data root:

```sh
npm --silent run cli -- project development-mode STORYBOARD_TARGET_ID
npm --silent run cli -- scene development-mode STORYBOARD_TARGET_ID SCENE_ID
```

The corresponding bearer-authenticated GETs are `/api/projects/:id/development-mode` and `/api/projects/:id/scenes/:sceneId/development-mode`. They return the normal success envelope with `projectId`, `storyboardId`, `developmentStarted`, `effectiveMode`, and `readAt`. Scene reads also return `sceneId` and `strictOverride`. Read the exact scene target before taking a scene action. On timeout, connection failure, invalid response, or missing target, show **Not live** and treat the mode as strict. Agent and CLI paths can read the mode. Changes require the owner browser session.

## Offline migration and archive access

Stop the service for a disposable data copy and run the dry run before applying. Supply absolute paths to the input copy and a new sibling directory.

```sh
npm run migrate -- /tmp/loom-copy /tmp/loom-migrated
npm run migrate -- /tmp/loom-copy /tmp/loom-migrated --apply
```

Apply creates a separate `loom-migrated.backup` alongside the new output. The input remains in place. The backup contains the original project tree, including assets, snapshots and layout. The output contains that tree plus archive markers and `migration-report.json`. Service discovery files and credentials are excluded. Review each disposition and issue in the report before pointing a service at the output. Undecodable records remain as original files in the output and backup for inspection.

Archived storyboards appear under **Archived** in the studio and carry `archived: true` in project reads and list entries. The studio can browse decodable scenes, history and Project Vision. Mutations and development-mode reads return `PROJECT_ARCHIVED`. Archiving applies to one target and is never inherited. A named storyboard under an archived Baseline stays fully active, including content, layout, assets, restore, copies and development mode. The owning project ID remains the project identity: in `project list` its entry carries `archived: true` and still lists its active storyboards under `storyboards`. The project-wide **Development started** switch is stored with the Baseline but is not project content, so the owner changes it through an active storyboard target. Use that storyboard target ID for development-mode reads; the Baseline target returns `PROJECT_ARCHIVED`.

## Live scene prerequisites

Enable **Mesh Foundry handoff** in Project prompts to use the Rehearsal and Foundry gates. The browser owner controls this setting.

```sh
npm --silent run cli -- scene gates STORYBOARD_TARGET_ID SCENE_ID
```

The equivalent read endpoint is `GET /api/projects/:id/scenes/:sceneId/gates`. Loom resolves the latest owner-finalized checklist for the exact project, storyboard and scene. It verifies the checklist digest and uses the live Foundry project to check that every ticked asset has an eligible accepted 3D revision. When an owner explicitly carries a currently accepted revision to a new request, the carried pin can meet that request. A finalized checklist with zero assets meets the asset gate.

Strict mode requires these stages for starting mapped development. The service rechecks the mapped scenes on the development start write. Development mode reports the same gaps as advisory. A verified checklist edit or scene input change makes earlier dependent work stale. When a service cannot be verified, Loom shows **Not live**. Last observations from the running Loom session are evidence only. A service outage alone cannot mark a stage stale. Completed development checkpoints remain historical evidence under their reviewed plan.

Set absolute `SCENE_REHEARSAL_CHECKOUT` and `SCENE_REHEARSAL_DATA_DIR` as needed. Defaults use the sibling checkout and the standard local data folder. Loom checks Rehearsal's own status command before reading through its CLI. If Rehearsal is down, the read returns **Not live** without starting it.
