# Mockup layer

Status: implemented 2026-12-19 (see docs/progress.md). Design agreed with the owner in chat on 2026-12-19. The owner delegated planning and review to the orchestrating agent. Implementation is authorized under the standing approval in AGENTS.md. Do not commit or push without authorization.

## Why

On 2026-12-18 an agent made phone and tablet mockups for the THR10II project. Loom had no place for them, so the agent:

- flattened each phone and tablet pair into one PNG board;
- made a separate named copy (**UI review · Phone + tablet**) and set each board as the scene's main image (an exception to the "real project imagery only" rule);
- left every wire as it was, scene to scene with a text label.

As a result, you cannot see which control on a screen leads where. Devices are baked together. The review copy drifts from the Baseline. Planning then ignores the images anyway, because unverified scene images stay unopened by default (Weekbeam lesson, docs/progress.md).

## Decision

A **mockup layer on the same storyboard**: no copy. The storyboard view stays as it is. A mockup view shows each scene as its screen on one device at a time. Wires start from **hotspots**: named regions on a screen, each bound to an existing storyboard connection.

The mockup layer comes **after the storyboard and before development planning**. Mockups settle direction (look, hierarchy, how you move through the app) while changes are still cheap. Planning becomes mostly technical. Mockups only reach planning once the owner approves the current set. Draft mockups stay illustrative.

Placement in the flow:

1. Vision and storyboard (unchanged).
2. **Mockups (new, optional; interface projects).** An agent defines devices, renders one screen per scene per device, wires hotspots to connections, and adds connections the screens prove are missing. The owner reviews in the mockup view and approves.
3. Plan development. With a current approval, the approved mockups replace the open-ended design research and design direction work. The planner researches only what the mockups leave out.
4. Review plan to Ready. The review also checks that every screen and hotspot path is covered.
5. Development and resync (unchanged). Resync may later replace a screen's image with a verified screenshot.

Games keep the Rehearsal and Foundry path and normally skip this layer.

## Data model

Add an optional `mockups` object to `Project` in `shared/schema.ts`. Add a new `shared/mockups.ts` for the pure helpers that the server and client share.

```ts
mockups?: {
  devices: Device[];   // max 6
  screens: Screen[];   // max 2000
  approval?: {         // owner-only; never set by a batch
    approvedAt: string;        // ISO date-time
    contentRevision: number;   // revision the approval produced
    basis: string;             // mockupBasis() at approval time
  };
}
Device = { id: Id, name: string 1–80, width: int 200–4000, height: int 200–4000 }  // logical px, for aspect ratio
Screen = {
  id: Id,
  sceneId: Id,
  deviceId: Id,
  assetId: Id,                 // kind 'mockup' or 'project-image'
  note?: string max 2000,
  hotspots: Hotspot[],         // max 50
}
Hotspot = {
  id: Id,                      // unique within its screen
  label: string 1–120,         // what the control is: "Tones tab", "Save to amp"
  x, y, width, height: number, // fractions of the image, 0–1
  connectionId: Id,
}
```

Add `'mockup'` to `AssetKind`. A mockup image is imported with `asset import ... {"path", "kind": "mockup"}`.

### Validation (whole model, in `Store.validate`)

- Device IDs are unique and screen IDs are unique. A scene and device pair has at most one screen. Hotspot IDs are unique within a screen.
- A screen's scene, device and asset must exist. The asset kind must be `mockup` or `project-image`.
- A `mockup` asset cannot be a scene attachment or the vision image. The existing project-image rule already rejects new attachments, and the import-time kind conflict covers re-imports. Add the reverse check: the vision visualization cannot be used as a screen.
- Hotspot rectangle: `0 ≤ x, y < 1`, `0 < width, height ≤ 1`, `x + width ≤ 1`, `y + height ≤ 1`.
- A hotspot's connection must exist and its `sourceSceneId` must equal the screen's `sceneId`.
- Referential integrity follows the `DANGLING_CONNECTION` style. Deleting a scene that has screens, deleting a connection a hotspot uses, patching a connection's source away from a hotspot's scene, or deleting a device that has screens fails with `DANGLING_MOCKUP`. The suggestion is to delete or re-set the dependent screens in the same batch.
- Uncovered connections are **not** a validation error. They are the gap report (see below).

### Operations (batch, agent-writable)

| Operation              | Effect                                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `mockup.device.set`    | Upsert `{ device }` by ID.                                                                                                                   |
| `mockup.device.delete` | `{ id }`. Fails while screens use it, unless they are deleted in the same batch.                                                             |
| `mockup.screen.set`    | Upsert `{ screen }` by ID, whole screen including hotspots. Moving a screen to another scene or device pair is allowed if that pair is free. |
| `mockup.screen.delete` | `{ id }`.                                                                                                                                    |

- A batch can mix mockup operations with scene and connection operations, so an agent can add a missing connection and the hotspot that uses it atomically.
- Mockup operations go into `affectedIds` as the screen's scene ID.
- A batch with **only** mockup operations is workflow-only: it does not advance `rehearsalInputRevision`.
- Mockups are not part of the per-scene input hash, so `sceneInputRevisions` are unaffected.
- No operation can write `approval`.

### Basis and status (shared helper)

`mockupBasis(project)` is a stable, non-cryptographic hash (for example cyrb53 over canonical JSON) of the devices, the screens (sorted by ID, hotspots sorted by ID) and the `{id, sourceSceneId, targetSceneId}` of every connection. It must give the same result in Node and the browser.

`mockupStatus(project)` returns:

- `none`: no screens.
- `draft`: screens exist but there is no approval.
- `approved`: the approval basis equals the current basis.
- `changed`: there is an approval, but the basis differs.

It also returns `gaps`: for each device and each screen, the connections leaving that screen's scene that have no hotspot on it. It also lists `missing` scene and device pairs with no screen.

### Owner approval

- `POST /api/projects/:id/mockups/approval`, guarded by `requireOwner` like the settings route. Body: `{ expectedContentRevision, basis }`.
- The server re-reads the project, requires at least one screen, and requires a matching revision and basis. Otherwise it returns 409 `STALE_MOCKUPS`.
- It sets `approval`, advances `contentRevision` as workflow-only, snapshots, and emits a change.
- Agents cannot approve. A message in chat is never approval.

### Storyboard copies, backups, migration

- A named copy keeps `devices` and `screens` and drops `approval`, like `development`. Assets are already copied.
- Backups and restore are covered because the data lives in `project.json`.
- The field is optional, so existing projects load unchanged and no migration is needed.

## Studio

- **View switch.** A Storyboard / Mockups segmented control in the status row, shown for any storyboard with scenes. The choice persists per storyboard in localStorage. The canvas, camera and positions are shared between views.
- **Device chips.** With more than one device, chips such as Phone and Tablet pick the device shown. One device is shown at a time.
- **Screen nodes.** In mockup view each scene renders as its screen thumbnail, fitted inside a 300 × 420 box at the device aspect ratio, with the scene number and title beneath. This keeps it inside the storyboard card footprint, so shared positions never overlap. A scene with no screen for that device renders as a faint dashed placeholder showing its title and "No tablet screen".
- **Hotspot wires.**
  - Each hotspot shows as a thin outlined region on the screen and gets its own React Flow source handle at that region. Its wire runs from the hotspot to the target scene's node. The pill label is the hotspot label.
  - A connection with no hotspot on this device still draws, dashed and faint, from the node edge with an "Unwired" pill.
  - A connection with `trigger: "system"` (added after the THR10II trial: 9 of its 48 connections are system moves such as "Lost connection" or "State verified") needs no hotspot. It draws dotted with its label in italics and does not count as a gap.
  - Self-loops follow the existing self-loop route.
  - The accent and fade behavior when a node is open matches the storyboard view.
- **Follow a wire.** Clicking a hotspot focuses and selects the target node without opening it: click-through review. Clicking elsewhere on the node opens the scene dialog as usual.
- **Scene dialog (mockup view).** Shows the full-resolution screen for each device, with hotspots overlaid and listed (label → target scene title), plus unwired connections for that scene. A per-scene "Copy mockup revision prompt" button.
- **Mockup status.**
  - In mockup view the status row shows a chip: Draft, Approved, or Changed since approval, plus a count of "N unwired paths · M missing screens" when there are any.
  - Project actions gets **Copy mockup prompt** and, when screens exist, **Approve mockups**. If there are gaps, the approve button first states them in an inline confirmation.
- **Disabled in mockup view.** Arrange (node sizes differ), dragging on archived storyboards (already blocked), and any editing.
- **Look.** Follows DESIGN.md: glass surfaces and the pale blue `#abbcff` for wires and focus. Hotspot outlines are white at 40% and turn pale blue on hover. Unwired uses the waiting treatment (white at 40%) with its word. Use the Impeccable skill for the rendered pass.

## Prompts (`client/api.ts`)

- **Copy mockup prompt** (project). The agent:
  - reads the vision and the whole storyboard;
  - runs the existing three-lane design research;
  - writes three candidate directions and records the chosen one with `project.design-direction.set` (there is no repository yet, so no DESIGN.md or Impeccable contract at this stage);
  - asks which devices matter if the vision does not say;
  - renders one screen per scene per device and imports them with kind `mockup`;
  - publishes `mockup.device.set` and `mockup.screen.set` with hotspots for every outgoing connection;
  - adds connections or scenes where a screen needs a path the storyboard lacks, with labels and the numbering rules, and reports those changes;
  - dry-runs, then applies;
  - reports gaps and asks the owner to review the mockup view and approve there.

  Static images only: no app code. Sample data is fictional.

- **Copy mockup revision prompt** (scene). Revises that scene's screens and hotspots and keeps other scenes unchanged.
- **Plan prompt.**
  - When `mockupStatus` is `approved`, replace `designResearchGuidance` and `designDirectionGuidance` with approved-mockup guidance. Open every approved screen at full resolution. Treat layout, hierarchy, controls and hotspot paths as confirmed requirements. Carry the recorded design direction into the repository design brief and write the Impeccable direction contract from it. Research only what the mockups do not show (motion, loading, empty, error and permission states, accessibility, responsive breakpoints between devices). Give each hotspot path an acceptance check in its slice.
  - When the status is `draft` or `changed`, keep today's guidance and say the mockups are illustrative until approved.
- **Review prompt.** With approved mockups, also verify that every screen maps to a slice and every hotspot path has an acceptance check.
- **Develop and continue prompts.** With approved mockups, they are the visual baseline for their scenes and are opened at full resolution. This is an exception to "keep unverified scene images unopened".
- **Workflow guide prompt.** For software projects, add a step between the storyboard and Loom build: "Loom, mockups (optional, interface projects). Buttons: Copy mockup prompt, then the owner reviews the Mockups view and uses Approve mockups."

## Docs to update

- `docs/agent-interface.md`: a new "Mockup layer" section (operations, validation, kinds, approval is owner-only), and the plan-prompt change.
- `PRODUCT.md`: an agreed workflow line for the mockup layer.
- `DESIGN.md`: the mockup view, after the rendered pass.
- `docs/progress.md`: a checkpoint entry.

## Acceptance checks

Node (`tests/store.test.ts` or a new `tests/mockups.test.ts`, temporary `SCENE_LOOM_DATA_DIR`):

1. A full happy path: import a mockup asset, then device, screens and hotspots in one batch. Reading it back round-trips.
2. Each validation rule rejects with its code, and the batch is atomic: no partial change.
3. Deleting a scene or connection referenced by mockups fails unless the dependents are fixed in the same batch.
4. A mockup asset is rejected as a scene attachment. A visualization asset is rejected as a screen.
5. A mockup-only batch leaves `rehearsalInputRevision` and `sceneInputRevisions` unchanged.
6. Approval: the owner route works from the browser and is rejected without the owner cookie, with a stale revision or basis, or with no screens. A later screen change makes the status `changed`. A connection change does too.
7. A named copy keeps the screens and drops the approval.
8. `mockupBasis` is stable across key order and identical in Node for the same data (a pure-function test).
9. Prompt tests: the plan prompt switches its guidance on `approved` and not on `draft` or `changed`.

Chrome (`tests/browser/mockups.spec.ts`):

1. Seed three scenes, two connections and one hotspot on phone only.
2. Toggle to Mockups. Phone shows a hotspot wire and one Unwired pill. Tablet shows placeholders.
3. Clicking the hotspot focuses the target node. The dialog shows the hotspot list.
4. Approve mockups from Project actions. The chip reads Approved. A CLI batch that changes a hotspot turns it to Changed since approval live.
5. The view choice survives a reload.

Also run the existing checks: typecheck, lint, format:check, test, build, test:browser. Inspect the rendered result at 1440 × 960 and 390 × 650.

## Out of scope (v1)

- Editing hotspots in the browser. Agents supply all content.
- Showing several devices side by side on the canvas.
- Animated prototype playback.
- Migrating the THR10II review copy's flattened boards. Re-run Copy mockup prompt on its Baseline instead.
