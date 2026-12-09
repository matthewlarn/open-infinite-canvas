# Presence and follow

Presence shows who is working on the canvas and where. It works the same for people and for agents. Each participant gets an outline on the screens they work on, a chip with their label, an optional cursor, and a chip on the edge of the view when their work is out of sight. The camera can follow one of them.

It is off by default. With no presence set, the engine draws nothing for it, makes no element for it and does no work for it.

## What it is not

This draws the presence your app supplies. It is not a network layer, a CRDT or a sync service. It does not know who is online. It does not send cursors to anyone. Your app gets presence from its own server, an agent runtime or a test, and passes the whole list to the canvas each time it changes. The canvas draws that list and nothing more.

## Set presence

```ts
engine.setPresence([
  { id: "u-rosa", label: "Rosa Delgado", kind: "human", color: "--presence-1", frameIds: ["cart"], cursor: { x: 120, y: 340 } },
  { id: "agent-scout", label: "Scout", kind: "agent", color: "#1f5fbf", frameIds: ["checkout", "receipt"], status: "resting" },
])
```

A participant has these fields.

| Field | Required | What it does |
|---|---|---|
| `id` | Yes | Unique among the participants. The same id is the same participant from one list to the next. |
| `label` | Yes | What people see on the chip and hear from a screen reader. A name or a callsign. |
| `kind` | Yes | `human` or `agent`. A human gets a round badge, an agent a diamond, so identity never rests on colour alone. |
| `color` | Yes | Any CSS colour, or a custom property such as `--presence-1` or `var(--presence-1)`. A custom property is read from the viewport, so it follows your theme. |
| `frameIds` | No | The frames the participant works on. Each one in view gets an outline. |
| `cursor` | No | `{ x, y }` in world coordinates. Drawn as a pointer. A changed cursor glides to its new place. |
| `status` | No | `active`, the default, or `resting`. Resting is drawn in the `restingStyle`, dashed by default, the cursor stops, and the chip says "resting" in words. |
| `since` | No | A time in milliseconds. The engine passes it on and does not read it. |

Pass an empty list, or null, to clear presence. The presence layer is then removed from the page.

The list is checked and copied. A participant with no id, no label or an unknown kind is dropped, and so is a repeated id. The engine never keeps or changes your array.

After a theme change, call `engine.setColors(...)`. The engine then reads custom property colours again.

## What is drawn

Presence is drawn on one canvas over the screens, in screen pixels. It is not inside the transformed live layer, so it costs the same at 50 screens as at 1000. Each drawing looks up only the frames the participants name. It never walks the whole canvas.

- **Outlines.** One round each frame a participant works on, 5 pixels outside the frame, 2 pixels wide. A second participant on the same frame gets a ring further out. Only frames in view are drawn.
- **Chips.** One for each participant, above the top right corner of the first of their frames in view. The chip has the label and the badge. Its fill and text use the far canvas colours `surface` and `label`, so the text meets the contrast you set for frame names. The participant's colour is the border and the badge.
- **Cursors.** A pointer in the participant's colour with a rim. It carries a chip of its own when none of the participant's frames is in view, and always when they are resting. Pointer and chip are drawn in screen pixels, so they stay the same size and readable at any zoom.
- **Edge indicators.** A participant whose frames and cursor are all out of view gets a chip on the nearest edge of the viewport, in the direction of their work, with a small arrow.

The layer is drawn again only when the camera moves, the presence changes, a frame moves, the viewport changes size, or a cursor is gliding.

## Cursors that glide

Hosts usually get cursor positions a few times a second, not on every frame. So when `setPresence` gives an existing participant a new `cursor`, the engine glides the drawn cursor there, easing out, instead of jumping.

- The glide takes `cursorGlideMs` milliseconds, 300 by default. Set it when the engine is made, or later with `engine.reconfigure({ cursorGlideMs: 500 })`.
- A cursor that changes again mid glide sets off from where it is drawn, so it never jumps back.
- A new cursor appears in place. A cursor that goes away is gone at once.
- With reduced motion, from the system or `reducedMotion: true`, and with `cursorGlideMs: 0`, the cursor jumps.
- The engine asks for animation frames only while a cursor is gliding. A canvas where nothing moves draws nothing.
- `engine.getCursorPositions()` returns where each cursor is drawn now, in world coordinates, and `engine.isCursorGliding()` says whether any is on its way.

## Resting

A participant with `status: "resting"` is shown as idle.

| `restingStyle` | What it draws |
|---|---|
| `dashed`, the default | Outlines dashed 6 on, 4 off, at 55% opacity. The chip has a dashed border. |
| `faded` | Solid outlines at 40% opacity, and a quieter chip |
| `none` | The same as an active participant |

In every style the chip says "resting" in words, so the state never rests on a line style or opacity alone. A resting participant's cursor stops where it is drawn and keeps its own chip. When they are active again it glides on from there.

```ts
createCanvas({ restingStyle: "faded" })
engine.reconfigure({ restingStyle: "none" })
```

The layer never takes the pointer. It is marked `aria-hidden`, because the same information is available as text through `getPresence`, `PresenceList` and the live region.

## Follow

```ts
engine.follow("agent-scout")
engine.onFollowChange((id, reason) => console.log(id, reason))
engine.follow(null)
```

- `follow(id)` glides the camera to fit the participant's frames, at 100% at most. With no frames, it centres their cursor.
- After that the camera moves only when their work leaves the view. It pans if the work still fits at the zoom in force, and zooms out if it does not. It never zooms in to follow.
- Following stops the moment somebody pans or zooms by hand: a drag, a scroll, a pinch, a camera key, or focus moving through the list of screens. `onFollowChange` hears `null` and the reason `user`.
- It also stops when the host moves the camera with code (`camera`), when the participant leaves (`left`) and on `follow(null)` (`unfollow`).
- With reduced motion, from the system or `reducedMotion: true`, the camera jumps instead of gliding.
- `getFollowing()` returns the id, or null. `stats().following` reports it too.

A host with its own camera gestures calls `engine.userCamera()` before it moves the camera, so following stops with the reason `user`.

### The fit maths

`framesToCamera(frameIds, viewport, padding, { frames })` is the pure helper behind the first fit. It returns the camera that shows every named frame in a viewport of `viewport.w` by `viewport.h` with `padding` pixels round them, or null when none of the ids names a frame. `frames` can be a list of frames, a `Map` or a function. Padding is never more than a third of the viewport. The zoom stops at `maxZoom`, which defaults to 1.

`followCamera(rects, camera, viewport, padding)` is the helper behind each later move. It returns null when the rectangles are already in view.

## React

```tsx
import { InfiniteCanvas, PresenceList } from "@open-infinite-canvas/react"

const followControl = useRef<HTMLButtonElement>(null)

<InfiniteCanvas
  label="Checkout redesign"
  frames={frames}
  renderFrame={renderFrame}
  presence={participants}
  announcePresence
  presenceControl={followControl}
  onReady={setEngine}
/>

<PresenceList engine={engine}>
  {(items) => (
    <ul aria-label="At work on the canvas">
      {items.map((p, i) => (
        <li key={p.id}>
          <button ref={i === 0 ? followControl : undefined} type="button" aria-pressed={p.following} onClick={p.toggle}>
            Follow {p.label}{p.kind === "agent" ? ", agent" : ""}
          </button>
          <span>{p.frameNames.join(", ")}</span>
        </li>
      ))}
    </ul>
  )}
</PresenceList>
```

| Prop or export | What it does |
|---|---|
| `presence` | The presence list. Left out, the canvas never touches presence, so you can call `engine.setPresence` yourself. |
| `announcePresence` | `true`, or `{ throttleMs, maxMessages }`. Adds a polite live region and announces through it. Off by default. |
| `presenceControl` | A ref, or a function, for your follow control. The P key reaches it. |
| `usePresence(engine?)` | `{ participants, following, follow }`, kept up to date. |
| `usePresenceList(engine?)` | The participants with `frameNames`, `following`, `follow()` and `toggle()`. |
| `PresenceList` | The same data through a render function. It renders nothing of its own. |

Inside `InfiniteCanvas` the hooks find the engine by themselves. In a side panel outside it, pass the engine that `onReady` gave you.

Without React, `announcePresence(engine, region, options)` does the announcing for any polite live region, and `mountCanvas` takes `presenceControl`.

## Accessibility

- **Never colour alone.** The badge shape says human or agent. The chip says the label. Resting is said in words.
- **Announcements are polite and throttled.** Joins, leaves, "X is working on Y", resting and back are read at most once every two seconds by default. Changes that arrive in between are gathered. A newer note about the same person replaces an older one still waiting. Joins, leaves and resting are read before who works on what, and more than three are counted, not read. Cursor moves are never announced.
- **A way to the follow control by keyboard.** The library renders no buttons. Your follow control is a normal button or select in your page. Pass it as `presenceControl` and the P key, while the canvas has focus, moves focus to it. Change the key with `input.keys.presence`, or turn it off with an empty list. With no control given, P is left alone.
- **Following never fights the user.** Any pan or zoom by hand stops it at once.
- **Reduced motion.** Following jumps, and so do cursors.
- **Forced colours.** The presence layer is a canvas and keeps its colours in forced colours mode, like the far canvas. The same information is available as text through `PresenceList` and the live region.

## Limits

- It draws presence that the host supplies. Getting presence from other people is the host's job.
- There are no avatars, pictures or initials. The chip carries the label and the badge.
- A frame's chips sit at its top right corner, so at small zooms they can cover the end of a long frame name. Chips of participants on neighbouring frames can overlap. Only edge chips are moved apart.
- Many participants on one frame stack their outlines outward, 4 pixels apart. Past five or so that gets busy.
- The edge indicator shows one chip for each participant, pointing at the middle of all their frames.
- The colour of a custom property is read once and kept until `setColors` is called.
- Nothing here was tried with a real screen reader. The live region was checked by script.

## Tests

`packages/core/test/presence.test.ts` covers the presence state, the change list, the sentences, `framesToCamera`, `followCamera`, the layout of outlines, chips, cursors and edge indicators, following, the cursor glide maths, the jump with reduced motion, that no animation frame is asked for while nothing moves, and the resting styles. `bench/tests/presence.spec.ts` checks in a browser that outlines and chips are drawn, that follow moves the camera and stops on a pan by hand, that reduced motion jumps, that the live region announces, that cursors move over time, that a resting participant is drawn dashed and the option switches the style, and that nothing is drawn or made with no presence.
