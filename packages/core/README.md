# open-infinite-canvas

An infinite canvas engine for hundreds of live screens. A few are awake as real DOM, the rest are pictures on one canvas. No framework and no runtime dependencies.

Status: version 0.1.0, early. The API may change before 1.0, and it is measured only on headless Chromium so far.

## Install

```
npm i open-infinite-canvas
```

## Use it

```ts
import { layoutRows, mountCanvas } from "open-infinite-canvas"
import "open-infinite-canvas/styles.css"

const frames = layoutRows(
  [
    { id: "cart", name: "Cart", w: 393, h: 852 },
    { id: "cart-empty", name: "Cart, empty", w: 393, h: 852 },
  ],
  { maxRowWidth: 2000 },
)

const canvas = mountCanvas(document.getElementById("stage")!, {
  label: "Checkout redesign",
  frames,
  renderFrame(frame, host) {
    host.textContent = frame.name
  },
})

// Later: canvas.destroy()
```

Give the container a size. `renderFrame` may return a function that cleans up when the screen is parked.

If TypeScript 6 cannot resolve the CSS import, add a file with `declare module "*.css"`. Vite and Next.js already provide one.

## What is in it

- `mountCanvas(container, options)` builds a complete canvas in plain DOM.
- `createCanvas(options)` makes the engine alone, for a view layer of your own.
- `connectCanvas(engine, parts, options)` adds input, keyboard travel and announcements to that view layer.
- `engine.reconfigure(patch)` changes any setting while the canvas runs, and `engine.getOptions()` reads them all back.
- `engine.onCamera(cb)`, `worldToScreen`, `screenToWorld` and `frameRect(id)` let an overlay follow the world.
- `engine.moveFrame(id, { x, y })` and `engine.onFrameMove(cb)` move frames, and the `input.frameDrag` option lets people do it by dragging a screen's name.
- `input.keys` remaps the shortcut keys, and `input.tool` with `engine.setTool(tool)` switches between a pointer and a hand.
- `engine.setFramePicture(id, source)` supplies a picture for a frame the engine cannot picture, such as an iframe on another origin.
- `engine.setPresence(participants)` draws who is working on the canvas, people and agents, and `engine.follow(id)` keeps one of them in view. `framesToCamera` is the fit maths. It draws presence the host supplies and sends nothing. See [docs/presence.md](https://github.com/matthewlarn/open-infinite-canvas/blob/main/docs/presence.md).

All of these are opt in. They are described in [docs/host-integration.md](https://github.com/matthewlarn/open-infinite-canvas/blob/main/docs/host-integration.md).

## Links

- Full guide: https://github.com/matthewlarn/open-infinite-canvas#readme
- Architecture: https://github.com/matthewlarn/open-infinite-canvas/blob/main/docs/architecture.md
- React binding: https://github.com/matthewlarn/open-infinite-canvas/tree/main/packages/react#readme
- Issues: https://github.com/matthewlarn/open-infinite-canvas/issues
- Changelog: https://github.com/matthewlarn/open-infinite-canvas/blob/main/CHANGELOG.md

MIT licence.
