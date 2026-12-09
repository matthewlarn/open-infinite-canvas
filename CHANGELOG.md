# Changelog

All notable changes to this project are written here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Cursors that glide. When `setPresence` gives a participant a new `cursor`, the engine glides the drawn cursor there, easing out, over `cursorGlideMs` (300 by default). It jumps with reduced motion or a glide of 0. Animation frames are asked for only while a cursor is gliding, so a still canvas draws nothing. `getCursorPositions()` and `isCursorGliding()` read it.
- `restingStyle`: `dashed` (the default, the look resting already had), `faded` or `none`. A resting participant's cursor stops where it is and keeps its chip, and the chip says "resting" in every style.
- The demo's Presence group is on by default with one person and two agents. Their cursors travel between screens, pause to read and drift, one of them is always resting, and the group has controls for the resting style and the cursor glide. The benchmark page takes `&cursors=1` to animate presence cursors.
- Presence and follow. `engine.setPresence(participants)` shows who is working on the canvas, people and agents alike. Each participant has an `id`, a `label`, a `kind` (`human` or `agent`), a `color` (any CSS colour or a custom property such as `--presence-1`) and optional `frameIds`, `cursor`, `status` and `since`. The engine draws an outline round each of their frames in view, a chip with their label and a badge (a circle for a human, a diamond for an agent), an optional cursor, and a chip on the edge of the view for anyone whose work is out of sight. Resting participants are drawn quieter and say so. It is drawn on one canvas in screen pixels, made with the first participant and removed with the last, so with no presence nothing is drawn or kept. `getPresence` and `onPresenceChange` read it. `engine.follow(id)` glides the camera to a participant's frames and keeps them in view, jumps with reduced motion, and stops the moment somebody pans or zooms by hand. `onFollowChange` reports why it started or stopped. `framesToCamera` and `followCamera` are the pure fit helpers. `announcePresence` announces joins, leaves and "X is working on Y" through a polite live region, throttled. A new key action, `presence` (P by default), moves focus to the host's follow control given as `presenceControl`. `stats()` reports `presence`, `presenceDraws` and `following`. This draws presence the host supplies. It is not a network or CRDT layer. See `docs/presence.md`.
- React: the `presence`, `announcePresence` and `presenceControl` props, the `usePresence` and `usePresenceList` hooks, and `PresenceList`, a headless list that renders nothing of its own.
- The demo has a Presence group in its control panel: one to five simulated people and agents that wander across the screens, a Follow selector, a resting switch, cursors, announcements and a debug view.
- The benchmark page takes `?presence=N` to measure the cost of drawing presence.
- Moving frames. `engine.moveFrame(id, { x, y })` repositions one frame without rebuilding anything: pictures, live DOM and state are kept, and hit testing, the far canvas and the keyboard list follow. `engine.onFrameMove(cb)` reports `move`, `end` and `cancel`. The new `input.frameDrag` option lets people drag a screen by its name (3 pixel threshold, nothing snaps, Escape cancels, no glide on drop, the camera glide and panning from empty canvas are untouched), and Alt with an arrow key moves the selected screen (`input.frameStep`, Shift for ten times as far). `InfiniteCanvas` and `mountCanvas` take `onFrameMove`. A new `frames` array that differs only in `x` or `y` moves those frames in place (`engine.updateFrames`) instead of rebuilding the canvas.
- Camera access for overlays. `engine.onCamera(cb)` is called once for every engine frame in which the camera changed, in the same frame that moves the world layer. `engine.worldToScreen`, `engine.screenToWorld` and `engine.frameRect(id)` turn world points and frames into viewport pixels.
- Key remapping. `input.keys` sets the keys of `fit`, `zoomToSelection`, `zoom100`, `zoomIn` and `zoomOut`, such as `Shift+1`, per action, and `DEFAULT_KEYS` holds the defaults. Modifiers match exactly, and a plain `1` no longer fires on Shift and 1.
- Tools. `input.tool` is `auto` (the default, as before), `select` or `hand`, and `engine.setTool`, `getTool` and `onTool` change and read it. In `hand`, and while Space is held, the viewport carries `data-ic-hand` and live screens and their iframes stop taking the pointer, so a drag pans from anywhere. In `select` a drag on a screen is left to the host and a click still selects.
- `engine.setFramePicture(id, source)` lets a host supply a picture for a frame, for example a snapshot of an iframe screen on another origin, which the engine cannot picture. It takes an address, a `Blob` or null, replaces the old picture without a flash, survives `invalidatePictures` and is never overwritten by a picture of the screen.
- A `placeholder` colour for the far canvas, which defaults to `skeleton`.
- `docs/host-integration.md`, for apps that draw their own interface over the canvas.
- `reveal` option. `preloader` holds the canvas back behind a short, calm preloader while the engine makes the first view's pictures, then shows every screen in view with its picture in one step. The preloader shows only after 150 ms and then stays at least 300 ms. The canvas is marked `aria-busy`, and the list of screens stays reachable. `progressive`, the default, keeps the old behaviour. The demo uses `preloader`. `stats()` reports `revealed`, `revealMs` and `preloaderShown`, and `onReveal` reports the stages.

### Fixed

- A screen that has no picture yet is drawn as a neutral placeholder, not as a white box. With 300 screens at fit-all most placeholders were 20 pixels wide, so they were plain white rectangles that looked like blank pages. They now use the `skeleton` colour, with the bars drawn in the surface colour, so they follow the theme and cost the same to draw.
- A screen in iframe mode no longer flashes white when it goes live. A new iframe is a white page until its document has loaded, and the frame covered its picture with it, so the screen showed a white box and then filled in, as if it were reloading. It happened whenever an iframe screen was mounted or came back after it was evicted. The picture now stays on show until the page inside has loaded (`holdUntilLoaded`, `data-ic-wait`). The demo runs four of its desktop screens this way, which is why it was seen on desktop screens.
- A theme change, a new provider or `invalidatePictures()` no longer blanks the canvas. Every picture used to be thrown away at once, so every screen showed a placeholder until its new picture was made, about 1.7 s with 300 screens. The old pictures now stay on show. The frames in view are made again first, and their new pictures are swapped in together. A picture started before the last invalidation is dropped when it arrives.

### Changed

- After the first view is shown, the screens nearest the view are brought to the sharper picture sizes in the background, and `warm` turns true once that is done.
- The SVG provider hands the image to the browser as a blob, not as a percent-encoded data address.

## [0.1.0] - 2026-11-15

The first packaged version. It turns a research spike into two packages, a demo and a benchmark. It has not been published to npm.

### Added

- `open-infinite-canvas`, the engine, with no framework and no runtime dependencies.
  - A camera with zoom to cursor, wheel pan, trackpad pinch, drag to pan with a glide, and fit to a rectangle.
  - A grid index over frame rectangles.
  - A level of detail scheduler with four tiers: live, parked, picture and placeholder. The defaults are 24 live and 24 parked, and both are settings.
  - A far layer that draws every picture on one canvas and lets the compositor move it between drawings.
  - Picture providers: HTML in Canvas, SVG and build-time screenshots. The default provider falls back from HTML in Canvas to SVG.
  - Keyboard travel between screens, focus in and out of a live screen, a list of every screen for screen readers, and announcements.
  - Reduced motion, followed from the system setting unless told otherwise.
  - A floating DOM origin, so a world millions of pixels wide still lays out exactly.
  - `mountCanvas`, a complete canvas in plain DOM.
  - `layoutRows`, a pure layout function.
- `@open-infinite-canvas/react`, the React binding, for React 18 and 19. It uses `Activity` where React has it and hides parked screens with CSS where it does not.
- Iframe mode for a single screen, through `src` on a frame.
- A demo with 300 screens.
- Playwright benchmarks, baselines and behaviour checks, and unit tests for the camera, the grid index, the scheduler and the layout helpers.

### Changed from the spike

- The scheduler is its own class with no DOM in it, so it can be tested alone.
- The keyboard list is built by the engine in plain DOM. In the spike React rendered it.
- The keyboard list now comes before the screens in the document, so Tab reaches it first.
- A picture provider is given the frame as well as the element.
- A failed picture is reported through `onPictureError`. The spike dropped the error.
- The engine follows the reduced motion setting by itself. In the spike only the React binding read it.
- SVG pictures leave scroll bars out. In the spike a picture showed scroll bars that the live screen did not.
- The grid index, the camera maths, the far renderer and the frame loop are unchanged.

### Known gaps

- Measured only on headless Chromium with no real GPU. Safari and Firefox have not been run.
- Not tested with a screen reader, on touch devices or on a display with a device pixel ratio of 2.
- Frames cannot be moved or resized. There is no marquee selection and no anchor layer.
