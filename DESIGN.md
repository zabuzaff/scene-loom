# Scene Loom design direction

## Glass studio

The approved vvd shell, as used in the owner's Kairo v2 reference, has a 60px icon rail on the backdrop and a single work surface. The canvas sits 8px from the top, right and bottom with a 14px radius. The 52px status row contains the project and storyboard picker, scene and connection counts and the live connection state. The mark slides into that row as the rail fades and the canvas widens over half a second. The rail preference persists locally. A first visit at 760px or below starts with the rail hidden.

The generated backdrop shows threads of light forming soft scene frames. Indigo and plum support the top left and centre, with dusty rose, a muted teal thread and a warm amber glow lower on the right. The fixed image blurs at 12px with brightness .85 and a 30% black overlay. Its canvas copy blurs at 22px with saturation 1.15, brightness .8 and a darkening vertical gradient. Both drift over 48 seconds. The 2560 × 1600 WebP and PNG source live in `public/`. The image path is set in `client/tokens.css`.

## Type and surfaces

- Syne Variable sets the wordmark and display headings, including the 32px production scene title. Space Grotesk 400 and 500 set UI text. JetBrains Mono 400 and 500 set scene numbers, counts and identifiers.
- Text is `#f7f6f3`, with soft and faint treatments at 72% and 48%. Glass uses `rgb(20 22 30 / 38%)` with 20px blur and 1.2 saturation. Floating glass uses `rgb(18 20 28 / 66%)` and 28px blur. Edges are white at 11% and top highlights at 16%.
- Pale blue `#abbcff` marks focus and open relationships. Done is `#8fe6c4`, Rehearsal `#c9b8ff`, blocked `#ff9fb4`, and waiting uses white at 40%. Statuses pair an icon with a word.
- Radix Nova shadcn/ui primitives take their tokens from the same palette. The dot grid follows the canvas zoom with 32px spacing and white at 9%. Edge labels sit on small glass pills.

## Cards and motion

Cards are 300 canvas units wide with 16px corners. Main images use a 150px cover crop and zoom slightly on hover. Text scenes use a three-line preview. Cards lift 4px on hover. An open card has an accent ring and 80% glass. Connected edges gain an animated dash, neighbors stay at full strength, and unrelated cards and edges fade. Closing the scene clears that treatment.

Motion uses `cubic-bezier(.2,.9,.25,1.15)` for the spring and `cubic-bezier(.2,.8,.2,1)` for ease. Opening any scene first focuses the camera on its card, then its details zoom from the card into a strong-glass dialog with a masked cover. The close icon rotates inside a stationary button. New cards pop, updated cards glow, new connections draw in, and live updates pulse the status dot once.

## Interaction rules

- Search opens from the canvas control or Command/Ctrl+K. It selects, opens and focuses a scene, including refocusing an already-open result.
- React Flow owns outer positioning. Motion animates inner content. Connections choose sides by geometry, opposing arrows take distinct routes, and self-loops wrap around the top right.
- A card shows its status once: the chip, then the current development slice name, or the scene notes when there is no plan. Below it, the card shows only the next development action, if there is one. Clicking a card always opens its details in the dialog.
- Dragging never opens a card or triggers a copy. Text selection and detail scrolling never pan the canvas. Saved positions persist. Live changes preserve the camera.
- Arrange scenes explicitly lays out connected groups, branches and disconnected cards, then saves the final positions. Fit all scenes is independent. Phone fit uses at least 50% and starts at the first scene when the board is wider.
- Help and Project Vision are mutually exclusive sheets. Escape closes them and restores focus. The canvas stays mounted. Toasts appear over dialogs and sheets. Older scene records remain expandable under Earlier evidence.
- Archived storyboards are read-only. Keyboard focus and button labels identify available actions. Reduced-motion implementation is outside the approved scope.

## Mockup view

A Storyboard / Mockups segmented control sits in the status row. The choice persists per storyboard. Both views share one canvas, camera and saved positions. In Mockups, a glass bar below the status row holds the device chips (when there is more than one device), the approval chip (Draft and No mockups use waiting, Approved uses done, Changed since approval uses blocked) and the gap count, which is hidden at 760px and below.

Each scene renders as its screen inside a 300 × 420 footprint: a frame of up to 300 × 356 in the image's own aspect ratio, hung from the top so rows align and the scene number and title sit directly beneath. A connection marked as a system move draws dotted with its label in italics and is not a gap. A scene with no screen for the device shows a dashed glass placeholder. Hotspots are thin white outlines at 40% with a faint dark outer ring, and turn pale blue on hover and focus. Each hotspot wire starts at its region and carries the hotspot label on a wider pill. A connection with no hotspot draws dashed at waiting strength with an Unwired pill. Clicking a hotspot selects and frames its target without opening it. Arrange is disabled in this view. The scene dialog shows each device's full screen with numbered hotspots, the hotspot list (label → target) and unwired paths.

## Studio mark and browser identity

The original Scene Loom mark uses two linked scene frames in pale blue. Its source is `public/scene-loom-mark.svg`. The same asset appears on the rail toggle and empty studio. Browser variants use the charcoal ground behind the mark. Run `npm run icons` after changing the source to regenerate `favicon.svg`, `favicon.ico`, `favicon-32.png`, `apple-touch-icon.png`, and `icon-512.png`.

The browser theme uses the charcoal identity color `#15181c`. The active project appears as “Project title — Scene Loom”. An empty studio uses “Scene Loom — Storyboard studio”.
