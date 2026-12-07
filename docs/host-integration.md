# Building a host on the canvas

This page is for an app that puts its own interface on top of the canvas: titles, buttons, comment pins, a toolbar with a hand and a pointer, screens that people can rearrange. Everything here is opt in. With no option set, the canvas behaves as it always has.

Every call is on the engine. In React the engine comes from `useInfiniteCanvas()` or the `onReady` prop. With `mountCanvas` it is `canvas.engine`.

## Follow the camera with an overlay

An overlay that follows the world needs the camera on every frame, and a way to turn world points into screen points.

| Call | What it does |
|---|---|
| `engine.getCamera()` | A copy of the camera: `{ x, y, z }`. A world point maps to the screen as `screen = world * z + (x, y)`. |
| `engine.onCamera(cb)` | Calls `cb(camera)` once for every engine frame in which the camera changed. Returns a function that stops the calls. |
| `engine.onSettle(cb)` | Calls `cb(camera)` once the camera has been still for a moment. |
| `engine.worldToScreen(wx, wy)` | The screen point a world point is drawn at. |
| `engine.screenToWorld(sx, sy)` | The world point under a screen point. |
| `engine.frameRect(id)` | The screen rectangle `{ x, y, w, h }` of a frame, or null. It can lie outside the viewport. |

Screen points are in CSS pixels from the top left corner of the viewport, the same as `zoomAtPoint`. Subtract the viewport's own `getBoundingClientRect()` from a pointer event to get one.

`onCamera` runs in the same engine frame that moves the world layer, so an overlay placed from it never lags the screens by a frame. It needs no polling and does nothing on a frame where the camera did not change. Set a transform in the callback and keep the work small. Moving a frame does not change the camera, so listen to `onFrameMove` as well if the overlay is attached to a frame.

```ts
const pin = document.querySelector<HTMLElement>(".pin")!
const place = () => {
  const r = engine.frameRect("cart")
  if (r) pin.style.transform = `translate(${r.x + r.w}px, ${r.y}px)`
}
engine.onCamera(place)
engine.onFrameMove(place)
place()
```

In React, render an overlay as a child of `InfiniteCanvas`. It floats over the canvas in screen pixels. Mark interactive parts with `data-ic-chrome` so the canvas leaves their pointer events alone.

## Move a frame

```ts
engine.moveFrame("cart", { x: 1200, y: 0 })
```

`moveFrame(id, { x, y }, phase = "end")` puts one frame at a new world position and returns true, or false if there is no such frame or the position is not a number. Nothing is rebuilt. The frame keeps its pictures, a live screen stays mounted with its state, and its picture on the far canvas is drawn at the new place on the next frame. Hit testing follows, and so does the order of the keyboard list once the move ends.

`engine.onFrameMove((id, pos, phase) => ...)` hears every move, whoever started it. `phase` is `move` for each step of a gesture, `end` when it is done, and `cancel` when it was called off and the frame is back where it started. A host that saves positions saves on `end`. `move` is heard only when the position changed. `end` and `cancel` are always heard.

### A new `frames` array that only moves frames

If your positions live in your own state, pass the new array. When it is the same as the old one except for the `x` or `y` of some frames, the canvas moves those frames in place and rebuilds nothing. Any other change replaces everything, as before. `engine.updateFrames(frames)` does the same by hand and returns true if it moved the frames, or false and does nothing if the list differs in any other way.

```tsx
const [frames, setFrames] = useState(initial)
<InfiniteCanvas
  frames={frames}
  renderFrame={renderFrame}
  options={{ input: { frameDrag: true } }}
  onFrameMove={(id, pos, phase) => {
    if (phase === "end") setFrames((all) => all.map((f) => (f.id === id ? { ...f, ...pos } : f)))
  }}
  label="Every screen"
/>
```

The `onFrameMove` prop is not called for a move that came from a new `frames` array, so saving a position and passing it back does not loop. `mountCanvas` takes the same `onFrameMove` option, and `canvas.setFrames(frames)` does the same check.

### Let people drag frames

Set `input.frameDrag` to true, or change it later with `engine.reconfigure({ input: { frameDrag: true } })`.

| Do this | To |
|---|---|
| Drag a screen's name | Move that screen. It is selected as it starts. |
| Press Escape during the drag | Put it back. `onFrameMove` hears `cancel`. |
| Alt and an arrow key, with a screen selected or focused in the list | Move it by `input.frameStep` world pixels, 10 by default. Shift moves it ten times as far. |

A drag starts only on the name the engine draws above a screen, and only where that name is drawn: a screen that is too narrow on screen to show its name cannot be dragged by it. A press must travel 3 pixels before it counts as a drag, and until then it is a click that selects. Nothing snaps. The frame stays under the pointer even if the camera moves during the drag, and there is no glide when it is dropped. A press on empty canvas, or on a screen, pans as before, with the same glide, and a press stops a glide that is still running. A second finger on the glass turns the gesture into a pinch and puts the frame back.

Alt and an arrow key work from the canvas, or from the list of screens that keyboard and screen reader users walk. The list is put back in reading order when a move ends, focus stays where it was, and a screen reader hears where the screen now sits.

`engine.labelAt(sx, sy)` returns the frame whose name is under a screen point, if you want to build your own gesture.

## Keys

`input.keys` sets the keys of the shortcuts the canvas owns. Each action takes a list of keys, and a list you give replaces that action's default. Actions you leave out keep theirs. An empty list turns an action off.

| Action | Default keys |
|---|---|
| `fit` | `1` |
| `zoomToSelection` | `2` |
| `zoom100` | `0` |
| `zoomIn` | `+` and `=` |
| `zoomOut` | `-` |

A key is a name with modifiers in front, joined with plus signs: `1`, `Shift+1`, `Alt+ArrowLeft`, `Cmd+K`. The modifiers are `Alt`, `Ctrl`, `Meta` (or `Cmd`) and `Shift`. They must match exactly. A digit or letter matches what it types, or its place on the keyboard, so `Shift+1` works on layouts where Shift turns 1 into another character. A plain `1` does not fire on Shift and 1. Punctuation written without Shift, like `+`, ignores Shift as it always did. Ctrl or Cmd with plus or minus belong to the browser's own zoom, and are left alone unless you name them.

```ts
import { DEFAULT_KEYS } from "open-infinite-canvas"

createCanvas({
  input: {
    keys: {
      fit: [...DEFAULT_KEYS.fit, "Shift+1"],
      zoomToSelection: ["Shift+2"],
      zoom100: ["Shift+0"],
    },
  },
})
```

The canvas acts on its keys only while the canvas itself has focus, never while a control inside a screen does. Because the canvas owns these keys, a host that wants the same shortcut does not need a second handler on the window, and the two cannot fight.

## Tools

`input.tool` decides what a plain drag does, and `engine.setTool(tool)` changes it while the canvas runs. `engine.getTool()` reads it, and `engine.onTool(cb)` hears changes, for a toolbar that shows the current tool.

| Tool | A drag on empty canvas | A drag on a screen that is not live | A drag on a live screen |
|---|---|---|---|
| `auto` (default) | Pans | Pans | The screen handles it |
| `select` | Pans | Left to the host. A click still selects. | The screen handles it |
| `hand` | Pans | Pans | Pans |

Holding Space acts as the hand for as long as it is held, whatever the tool, unless `input.spaceDrag` is off. The middle button, or the one `input.panButton` names, pans from anywhere in every tool.

While the hand is active the viewport carries `data-ic-hand`. The stylesheet then gives live screens and their iframes `pointer-events: none`, so a drag that starts over one reaches the canvas and pans. An iframe is its own document and keeps every pointer event for itself, so without this a drag could never pan from inside one. In `select` mode an iframe still keeps its events, because that is the point of the mode. The viewport also carries `data-ic-tool`, for a cursor of your own.

Two limits. A key press made while focus is inside an iframe goes to the iframe, so Space cannot turn the hand on from there. Click the canvas first, or use the toolbar. And a frame's own controls cannot be used while the hand is active, which is what a hand means.

```ts
const engine = createCanvas({ input: { tool: "select" } })
window.addEventListener("keydown", (e) => e.key === "h" && engine.setTool("hand"))
```

## Pictures for screens the engine cannot picture

A screen in iframe mode (a frame with `src`) is pictured from the iframe's own document, which only works when the page is on the same origin. For a page on another origin the picture fails, `onPictureError` is called, and the frame stays a placeholder. A host that can make a snapshot, for example on a server, can hand it over:

```ts
engine.setFramePicture("dashboard", "/snapshots/dashboard.png")
engine.setFramePicture("dashboard", await renderSnapshotBlob())
engine.setFramePicture("dashboard", null) // take it away again
```

`setFramePicture(id, source)` takes an image address (`data:` and `blob:` addresses work), a `Blob`, or null, and returns false if there is no such frame. The image can be any size, and is fitted to the frame. It beats the frame's own `picture`, it survives `invalidatePictures`, and a picture of the screen itself never overwrites it. It replaces the old picture once it has loaded, so nothing flashes, and it can be called again whenever the snapshot is out of date. A `Blob` is turned into an address the engine revokes when it is replaced.

Until a frame has a picture it is drawn as a placeholder, a flat neutral box with a few bars, in the far canvas's `skeleton` colour (override it with the `placeholder` colour in `colors`). It is no longer the screen's own white, so a screen that is on its way does not look like a blank page. It is a single fill, so it costs nothing extra to draw.
