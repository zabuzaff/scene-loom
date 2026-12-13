# Workflow redesign: Loom, then Rehearsal, then Foundry

Status: design agreed in discussion on 2026-11-24. Implemented as workflow redesign slices 1–5; see docs/progress.md. Written from the owner's decisions in chat plus a read of the Kairo and Benchwork histories and repos. Claims about code are from labels and call sites only; prompt bodies were not read.

## Why

Evidence from the owner's history:

- Assets were built before Rehearsal, so they arrived at the wrong scale and caused fit loops (Market Desk, 2026-11-16).
- In Kairo, activities were polished on a bare mannequin in Foundry and failed in the real chairs and desks. Five characters were rebuilt as five bodies, not one shared body with different skins. No live-game check was run before commit.
- Early 2D review and correction was spent on assets that would change again once placed in a scene.
- Loom's snapshot of Foundry acceptance drifted from the live state.

Root cause: things were made before their context existed, and nothing stated or measured the invariants that mattered.

## The flow

1. **Loom** takes the project idea and produces the storyboard (for example five scenes). Loom is the big picture only. It does not plan assets.
2. **Rehearsal**, scene by scene, drafts the scene with placeholder props and suggests, as structured items:
   - how large the space should be;
   - which assets the scene needs;
   - where each asset goes;
   - behaviors, animations and interactions, pinned to an asset or to the space.
3. **Owner ticks** the suggestions to keep in Rehearsal. Ticked items form the approved scene spec.
4. **Foundry** receives one request per ticked asset: a standardised 2D concept with the spec already attached (dimensions, pivot, clearance, scale reference, behaviors that touch it). Then 2D to 3D as today.
5. **Accept** in Foundry. Acceptance flows back to Loom live, not as a snapshot.

Removed because the concept now arrives standardised, and early correction is wasted effort: "copy detailed 3D prompt" and the early 2D "copy review and correction".

Gates follow Benchwork's model (`benchwork/src/shared/stages.ts`): a stage cannot leave "not started" until its prerequisites are approved; review is required only on costly stages; a change to an approved stage reopens it and marks dependent work stale.

## Two modes, one explicit switch

The owner flips a per-project **development started** switch.

**Before development (strict).** Hard gates. Owner-only approval (an agent that is told "you have my approval" sends the owner to the app). Reviews on costly stages only.

**After development (flexible).** Gates become advisory. The code is the source of truth and polishing is expected. Still true in this mode:

- Every Foundry change is a recorded revision with a summary of what changed and why.
- The owner approves accepting a revision as the one used in the game, and approves commits.
- A change to a shared invariant must be stated, with its impact shown, before anyone builds it. This is the one strict rule that survives.

## Shared assets

- Assets are per project and referenced by scenes. A chair or mannequin is one asset, not one copy per scene.
- A shared part is a pinned revision. Compositions reference the exact revision.
- Changing a shared part creates a new revision and shows an impact list ("affects N characters and M activities"). The owner chooses whether dependents follow or stay pinned, and can re-pin one at a time or all at once.
- Character games declare a shared-base invariant before any character asset is requested: one body mesh and one rig rest pose, only head, hair, clothes and accessories vary. Review measures it (identical bone rest positions across variants, seat-clip sweep with zero overlap per character) instead of checking by eye.
- Drift is shown, not forbidden: if the game differs from the pinned spec ("chair height differs by 4 cm"), the owner updates the spec or fixes the game.

## Behavior contract (Rehearsal) and motion (game)

Rehearsal pins the contract, not keyframes:

- behavior name and trigger;
- anchor spot and facing;
- reach targets for hands or eyes (for example hands at 0.45 m forward, height 0.74 m);
- clearances the pose needs (seat height, desk underside);
- held or touched props;
- duration and loop rules.

Rehearsal checks reach against the character's limits (a chibi arm reaches about 0.3 m forward of the pelvis in Kairo) and flags unreachable behaviors in the scene draft. The game implements the motion against targets known to be reachable.

## Foundry: clips and the combined-asset tab

- The game owns animation clips (in Kairo they are procedural code). Foundry does not become the source of truth for clips.
- Foundry gets a per-project **combined-asset tab**: the game's own clips baked onto the pinned shared parts, with the pinned furniture and props, for review and polish in context. The result is stored as a revision tied to the game commit that produced it, so drift is visible.
- `PRODUCT.md` already promises "simple compositions using referenced asset revisions"; `docs/progress.md` lists multi-asset compositions as open scope. This tab is that work.
- Placement editing (nudge the keyboard, raise the chair) is included, limited to placement overrides. See "Decisions made after the first draft".

## Review agents

Each reviewed stage has a reviewer. The reviewer spawns its own builder to fix faults. They communicate through a shared file, as the Kairo `CHANNEL.md` setup did, and the reviewer records each round's verdict. The owner sees the result and approves. Each review is given the invariant it checks and measures it. Benchwork's rounds caught real faults this way; how its agents are wired in practice was not verified (notes only).

## Copy-prompt buttons

Every button in all three tools is revised to follow this redesign. Every prompt should state its stage, the invariants it must check, and who it hands off to. Inventory is from labels and call sites in the repos; prompt bodies not yet read. The "merge or drop" items need a read of the bodies before deciding.

### Scene Loom (about 20)

| Button                                                                                                     | Proposed fate                                                                                                             |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| New project starter, starter storyboard, workflow guide, define or refine vision                           | Keep, reword. Loom stays the big picture and says it does not plan assets.                                                |
| Asset suggestion (`VisionPanel.tsx`)                                                                       | Remove from Loom. Rehearsal suggests assets. Loom keeps only high-level scene needs.                                      |
| Plan development, review development plan, start development, continue development, resync with repository | Keep, reduce. Gate-aware: read stage state and the development switch.                                                    |
| Scene card: continue from this scene, edit or revise this scene, scene status resync                       | Keep. Continue hands off to Rehearsal for that scene.                                                                     |
| Rehearsal draft (`client/api.ts`)                                                                          | Rewrite. The key handoff: carries the scene and asks for space, assets, placements and behaviors as tickable suggestions. |
| Scene orchestrator planner, accepted-asset sync, start implementation                                      | Merge or drop. Read bodies first to find overlap with the new gates.                                                      |
| In-game scene review                                                                                       | Move to the development stage, available after the switch, checking stated invariants by measurement.                     |

Text that names buttons by label (for example `api.ts` around lines 332 and 374) must be updated when buttons are renamed or removed.

### Scene Rehearsal

| Button                             | Proposed fate                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Fresh handoff prompt (`server.ts`) | Rewrite. Sends the ticked checklist to Foundry as per-asset requests with specs and behavior contracts. |
| Review prompt (`src/main.tsx`)     | Keep. Add a reach and clearance check against pinned character limits.                                  |

### Mesh Foundry

| Button                                                     | Proposed fate                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Detailed 2D concept, new concept                           | Replace with one standard concept prompt that arrives with spec fields filled.      |
| Concept, 3D prototype and developed-model revision prompts | Keep, shorten. They no longer rebuild scene context.                                |
| Correction and review (early 2D)                           | Remove for 2D. Keep review prompts for 3D and later.                                |
| Animation                                                  | Reframe as "bake the game's clips onto the pinned parts" in the combined-asset tab. |
| Accepted-asset handoff                                     | Keep. Carry the spec digest and pinned revision.                                    |

### New

Development switch, amendment with impact list, and drift display are mostly UI. Add prompts only where an agent needs them.

## Reuse from the existing feature branches

The branches `simplify-rehearsal-flow` in scene-loom (`7fd8f49`) and scene-rehearsal (`ef28ccf`) are replaced by this redesign and will not be merged as they are. Pieces to lift, after checking they separate cleanly in the code (not yet checked):

- Rehearsal spec export with content digest and staleness check.
- Foundry `asset.spec` intake (already on Foundry `main`, `711c847`).
- Loom live Foundry acceptance read and owner-only resolution.
- `npm run up` and the status reporting.

Replaced: the stage and prompt flow, the `game-review` stage (non-empty evidence only), and the existing prompt buttons.

## Known gaps carried over

- Review evidence is only checked for non-empty categories today. Invariant-based measurement is the fix.
- No shared owner or maker profile and no amendment mechanism (Benchwork `docs/generic-notes.md`, gaps 1 to 3). The amendment and impact list above covers part of this.
- Nothing has run end to end with a real agent. A small throwaway game should trial the full flow before the redesign is trusted.
- Rehearsal import code for old Foundry-bound drafts (Kairo's draft, v1 and v2) stays until no draft needs it.

## Decisions made after the first draft (2026-11-24)

1. **Combined-asset tab includes placement editing, limited to placement.** The owner nudges position, rotation and scale of pinned parts with a gizmo and numeric fields. Each change is saved as an override on the composition (position, rotation, scale, note), never as an edit to the asset. The tab shows live clearance and reach numbers while dragging. Each tweak is a recorded composition revision. "Apply to game" outputs the overrides as a small patch for the agent to apply to code. Geometry and clip changes still go through the agent.
2. **Shared-base invariant is generic: base families.** A project declares a base asset plus the measurable properties every variant must keep (mannequin: rest-pose bones and proportions; chair family: seat height and depth; desk family: top height, underside height, knee clearance). Foundry stores the base's measured properties and review compares each variant's numbers. A mismatch is a failed check. Start with a small fixed set (dimensions, pivot, key heights, rest-pose bone positions).
3. **Reviewer-builder channel files live in the project's data folder** under `channels/`, one file per review round named by stage and scene, append-only (findings, fixes, verdict). Loom or Foundry links the final file from the review record. Archive when the stage is accepted, delete after an owner-set retention period, never touch an open round. Channel files stay out of the code repository.
4. **Migrate everything; the old flow is not kept.** Migration works on a copy with a backup and reports what it could not convert. Unconvertible records are kept as read-only history, not dropped.

## Migration inventory (read-only look, 2026-11-24)

Counts only; no content or credential files were read. Data lives under `~/Library/Application Support/`.

**Scene Loom** (76 MB, 8 projects): Benchwork (16 scenes), Kairo as three separate projects (`kairo-research-…` 7 scenes, two `storyboard_…` projects with 20 and 13 scenes), Pondshift (3), Saujana Gatebook (12), Scene Rehearsal (14), Weekbeam (7). Each has `project.json`, assets, backups, thumbnails, viewport. Two Kairo storyboards and one other also carry `storyboard.json`. Two projects carry `rehearsalInputRevision`.

**Mesh Foundry** (1.1 GB, mostly `blobs/`): 3 projects. `scene-loom-6e02…` (Kairo) is the bulk: 19 assets, 138 revisions (sketch 27, study 83, model 28), 12 decisions, 2 feedback items, version 216. Assets: office shell, desk kit, researcher rig, station cue, market desk, evidence archive, RT1 display, review board, signal outbox, coffee bar, games table, window nook, communal table, arcade cabinet, four researcher bodies (bun, curls, beard, headphones; no separate cap asset), practice ledger. The other two (`fridge-cue-mamak`, `pondshift`) are tiny.

**Scene Rehearsal** (14 MB): main `review.sqlite` has 13 drafts, 13 revisions, 1 asset. Two per-project databases (`Kairo-3D-Research-Office-office`, `Kairo-Cozy-3D-Orchestration`) exist, but could not be opened from the inventory session, so their contents are unknown.

**Migration implications**

- Kairo is split across three Loom projects and one Foundry project. Migration must pick one canonical Kairo storyboard and say what happens to the others.
- Kairo's 83 "study" revisions are the inspect-N rounds; they become read-only history under the new combined-asset tab, not live assets.
- The four researcher bodies are separate assets, which is the shared-base problem. They need a base-family declaration; this is a design task, not an automatic conversion.
- Old drafts that still carry fit-loop or `rehearsal.link` data load as read-only history.
- The two Rehearsal databases that could not be read need inspecting before migration is scoped.
- Benchwork and the Scene Rehearsal project are Loom-only (no Foundry assets) and migrate with the Loom changes alone.

## Resolved after the migration inventory (2026-11-24)

1. **Canonical Kairo storyboard:** the 3D cozy office one, Loom project `storyboard_1a074ef0-…` (20 scenes, content revision 201, last updated 2026-11-19). Correction (2026-11-26): `kairo-research-1794453064025` is the owning Loom project (its Baseline, 7 scenes) and both `storyboard_…` entries are named storyboards under it. The Baseline and `storyboard_30ef8768-…` (13 scenes) are older drafts and migrate as read-only history; the owning project id stays the project identity (Foundry `sceneLoomProjectId`), and the canonical storyboard stays active.
2. **Per-project Rehearsal databases:** they open fine with an absolute path (the earlier failure was a relative path in my inventory script, not a damaged file). `Kairo-3D-Research-Office-office` holds 11 revisions and 2 assets; `Kairo-Cozy-3D-Orchestration` is empty (0 revisions, 0 assets). Which draft belongs to which Loom project is not yet mapped.
3. **First base-family property set for the Kairo bodies (proposal; the owner has no preference):** overall height, head height, pelvis height, thigh and shin length, upper-arm and forearm length (arm reach about 0.31 m), hip thickness (about 0.16 m), shoulder width, foot length, and rest-pose positions of every bone. Rest-pose bones must match exactly; other values within a small tolerance (start at 2 percent). The rig has 14 bones (owner, 2026-11-24; earlier chats said 12, from the original mannequin). Per-bone rest poses still need to be measured from the four body assets.
4. **Development switch lives in Loom** (project level), the place that already ties the three tools together by Loom project id (Foundry stores `sceneLoomProjectId`). Foundry and Rehearsal read it live and show it, and never set it. Only the owner flips it, in the browser, using the existing owner-only mechanism. Each flip is logged with a timestamp and is reversible. If Loom is unreachable, the other tools show "Not live" and behave as strict.

## Open questions

1. ~~Which Rehearsal draft belongs to which Loom project?~~ Resolved: existing Rehearsal drafts are abandoned (the workflow changes), so they are not migrated. Back them up once, then archive; do not delete.
2. Kairo's role: evidence for the redesign and a retrofit candidate, not the design's template. The design stays generic. The full flow is trialed first on a small throwaway game.
3. Switch granularity (proposal, awaiting owner reply): project-level switch, plus a per-scene override back to strict, so a scene added after development started goes through the strict flow while the rest stays flexible. Shared parts follow the impact-list rule in either mode.
4. Per-bone rest poses of the four Kairo body assets (the rig has 14 bones). Read-only measurement, not yet done.
