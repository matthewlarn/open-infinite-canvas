# @open-infinite-canvas/react

The React binding for [open-infinite-canvas](https://github.com/matthewlarn/open-infinite-canvas/tree/main/packages/core#readme). It works with React 18 and React 19.

Status: version 0.1.0, early. The API may change before 1.0.

## Install

```
npm i @open-infinite-canvas/react open-infinite-canvas
```

React and React DOM are peer dependencies, and so is `open-infinite-canvas`.

## Use it

```tsx
import { InfiniteCanvas } from "@open-infinite-canvas/react"
import type { FrameSpec } from "open-infinite-canvas"
import "open-infinite-canvas/styles.css"

const frames: FrameSpec[] = [
  { id: "cart", name: "Cart", x: 0, y: 0, w: 393, h: 852 },
  { id: "cart-empty", name: "Cart, empty", x: 473, y: 0, w: 393, h: 852 },
]

const renderFrame = (frame: FrameSpec) => <h1>{frame.name}</h1>

export function Board() {
  return (
    <div style={{ height: "100vh" }}>
      <InfiniteCanvas label="Checkout redesign" frames={frames} renderFrame={renderFrame} />
    </div>
  )
}
```

Give the parent element a size. Keep `frames` and `renderFrame` stable between renders.

If TypeScript 6 cannot resolve the CSS import, add a file with `declare module "*.css"`. Vite and Next.js already provide one.

With React 19.2 or later a parked screen keeps its state and has its effects turned off, through `Activity`. With an older React a parked screen keeps its state and is hidden, and its effects go on running.

A new `frames` array that differs only in the `x` or `y` of some frames moves those frames in place and rebuilds nothing. The `onFrameMove` prop is called as a frame moves, with `move`, `end` or `cancel`, when `options.input.frameDrag` is on. Save positions on `end`. See [docs/host-integration.md](https://github.com/matthewlarn/open-infinite-canvas/blob/main/docs/host-integration.md).

Hooks: `useInfiniteCanvas()` returns the engine. `useFrame()` tells a screen whether it is live, parked or staging.

Presence: the `presence` prop draws who is working on the canvas, people and agents alike. `announcePresence` reads changes through a polite live region. `usePresence`, `usePresenceList` and the headless `PresenceList` give your app the list as data and follow functions. It draws the presence your app supplies and sends nothing. See [docs/presence.md](https://github.com/matthewlarn/open-infinite-canvas/blob/main/docs/presence.md).

## Links

- Full guide: https://github.com/matthewlarn/open-infinite-canvas#readme
- Architecture: https://github.com/matthewlarn/open-infinite-canvas/blob/main/docs/architecture.md
- Engine package: https://github.com/matthewlarn/open-infinite-canvas/tree/main/packages/core#readme
- Issues: https://github.com/matthewlarn/open-infinite-canvas/issues

MIT licence.
