import type { CanvasEngine } from "./engine.js";
import { keyAction } from "./keys.js";

/** Options for {@link attachInput}. */
export type InputOptions = {
  /** Elements that keep their own pointer and wheel behaviour, for example a live frame. */
  isInteractive: (target: Element) => boolean;
  /** A click on a frame, or on empty canvas (null). */
  onSelect?: (id: string | null) => void;
  /** A double click on a frame. */
  onOpen?: (id: string) => void;
  /**
   * The `presence` key was pressed with the canvas focused. Return true if focus moved to the host's follow control,
   * and the key is then taken. Return false, or leave it out, and the key is left alone.
   */
  onPresenceKey?: () => boolean;
};

const ARROW_STEP: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * Moves a frame one step if the key is Alt and an arrow and `input.frameDrag` is on. The step is `input.frameStep`
 * world pixels, ten times that with Shift. The camera follows if the frame leaves the view.
 *
 * @returns True if the key was a frame move, and has been handled.
 */
export function moveFrameByKey(engine: CanvasEngine, e: KeyboardEvent, id: string | null): boolean {
  const step = ARROW_STEP[e.key];
  const f = id ? engine.get(id) : null;
  if (!step || !f || !engine.input.frameDrag || !e.altKey || e.ctrlKey || e.metaKey) return false;
  const size = engine.input.frameStep * (e.shiftKey ? 10 : 1);
  engine.moveFrame(f.id, { x: f.x + step[0] * size, y: f.y + step[1] * size }, "end");
  engine.reveal(f.id);
  e.preventDefault();
  return true;
}

/** True if `target` or an ancestor up to `stop` can scroll further in the direction of the wheel. */
function canScroll(target: Element | null, stop: Element, dx: number, dy: number): boolean {
  const sideways = Math.abs(dx) > Math.abs(dy);
  for (let node = target; node && node !== stop; node = node.parentElement) {
    if (!(node instanceof HTMLElement)) continue;
    if (sideways ? node.scrollWidth <= node.clientWidth + 1 : node.scrollHeight <= node.clientHeight + 1) continue;
    const cs = getComputedStyle(node);
    if (!/(auto|scroll)/.test(sideways ? cs.overflowX : cs.overflowY)) continue;
    if (sideways) {
      if (dx < 0 ? node.scrollLeft > 0 : node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true;
    } else if (dy < 0 ? node.scrollTop > 0 : node.scrollTop + node.clientHeight < node.scrollHeight - 1) return true;
  }
  return false;
}

/**
 * Pointer, wheel, pinch and keyboard handling for one viewport.
 *
 *   Scroll or two-finger drag    pan (or zoom, with `input.wheel` set to `zoom`)
 *   Pinch, or Ctrl/Cmd + scroll  zoom toward the pointer
 *   Drag empty canvas            pan, with a short glide on release
 *   Middle button, or Space      pan from anywhere (the button and Space are settings)
 *   Arrow keys                   pan (Shift for larger steps)
 *   + and -                      zoom about the centre
 *   0                            100%
 *   1                            fit everything
 *   2                            fit the selected frame
 *   Drag a frame's name          move that frame, with `input.frameDrag`. Escape cancels.
 *   Alt + arrow keys             move the selected frame, with `input.frameDrag`. Shift for ten times as far.
 *
 * The keys from plus to 2 are the defaults of `input.keys`, and the host can change them. Ctrl/Cmd + plus and
 * minus are left alone. They belong to the browser's own zoom, which some people depend on.
 *
 * `input.tool` decides what a drag on a screen does. `hand`, and Space while it is held, pan from everywhere.
 *
 * The settings are read from `engine.input` on every event, so `engine.reconfigure({ input })` takes effect at once.
 *
 * @returns A function that removes every listener.
 */
export function attachInput(engine: CanvasEngine, viewport: HTMLElement, options: InputOptions): () => void {
  const rect = () => viewport.getBoundingClientRect();
  let space = false;
  /* The hand is the tool, or Space while it is held. While it is on, live screens stop taking the pointer. */
  const syncHand = () => viewport.toggleAttribute("data-ic-hand", engine.input.tool === "hand" || (space && engine.input.spaceDrag));
  const offTool = engine.onTool(syncHand);
  syncHand();

  const onWheel = (e: WheelEvent) => {
    const target = e.target as Element | null;
    const pinch = e.ctrlKey || e.metaKey;
    if (!pinch && target && options.isInteractive(target) && canScroll(target, viewport, e.deltaX, e.deltaY)) return;
    /* Shift and a scroll always pans sideways, so a mouse still has a way to pan when the wheel zooms. */
    const zooming = pinch || (engine.input.wheel === "zoom" && !e.shiftKey);
    e.preventDefault();
    engine.userCamera();
    const r = rect();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
    let dx = e.deltaX * unit;
    let dy = e.deltaY * unit;
    if (zooming) {
      /* A pinch arrives as small steps, a wheel notch as a large one. The cap keeps a notch from jumping. */
      const step = Math.max(-50, Math.min(50, dy));
      engine.zoomGlide(engine.getZoomGoal() * Math.exp(-step * engine.input.zoomSpeed), e.clientX - r.left, e.clientY - r.top);
      return;
    }
    if (e.shiftKey && dx === 0) [dx, dy] = [dy, 0];
    engine.panBy(-dx, -dy);
  };

  /* Safari sends a trackpad pinch as gesture events, not as ctrl + wheel. */
  let gestureZ = 1;
  type GestureEvent = Event & { scale: number; clientX: number; clientY: number };
  const onGestureStart = (e: Event) => {
    e.preventDefault();
    engine.userCamera();
    gestureZ = engine.getCamera().z;
  };
  const onGestureChange = (e: Event) => {
    e.preventDefault();
    const g = e as GestureEvent;
    const r = rect();
    engine.zoomAtPoint(gestureZ * g.scale, g.clientX - r.left, g.clientY - r.top);
  };

  /* Drag to pan, and two touches to pinch. */
  const pointers = new Map<number, { x: number; y: number }>();
  type Drag = {
    id: number;
    x: number;
    y: number;
    moved: boolean;
    onFrame: string | null;
    samples: { t: number; x: number; y: number }[];
    /** Set when the drag moves a frame instead of the camera. `grab` is the world distance from the frame's corner to the pointer. */
    frame?: { id: string; origin: { x: number; y: number }; grab: { x: number; y: number } };
  };
  let drag: Drag | null = null;
  let pinch: { d: number; z: number } | null = null;
  let glide = 0;

  const stopGlide = () => {
    if (glide) cancelAnimationFrame(glide);
    glide = 0;
  };

  const onPointerDown = (e: PointerEvent) => {
    stopGlide();
    const target = e.target as Element;
    const { panButton, spaceDrag, tool } = engine.input;
    const panWith = panButton === "middle" ? 1 : panButton === "right" ? 2 : -1;
    const hand = tool === "hand" || (space && spaceDrag);
    const forced = hand || e.button === panWith;
    if (e.button !== 0 && !forced) return;
    if (!forced && options.isInteractive(target)) return;
    const r = rect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    /* A click that pans with the hand tool still selects the frame under it. Space and the pan button do not. */
    const hit = space || e.button === panWith ? null : engine.frameAt(sx, sy);
    /* In select mode a screen's body belongs to the host. The press is not taken, so nothing pans. A click still selects. */
    if (!forced && tool === "select" && hit) {
      selectPress = { id: e.pointerId, x: e.clientX, y: e.clientY, frame: hit.id };
      return;
    }
    e.preventDefault();
    viewport.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: engine.getCamera().z };
      cancelFrameDrag();
      drag = null;
      return;
    }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, onFrame: hit?.id ?? null, samples: [] };
    /* A drag from a frame's name moves the frame. Anything else is a pan. */
    const label = !forced && engine.input.frameDrag ? engine.labelAt(sx, sy) : null;
    if (label) {
      const w = engine.screenToWorld(sx, sy);
      drag.onFrame = label.id;
      drag.frame = { id: label.id, origin: { x: label.x, y: label.y }, grab: { x: w.x - label.x, y: w.y - label.y } };
    }
  };

  /* A press on a screen in select mode, waiting to see whether it was a click. */
  let selectPress: { id: number; x: number; y: number; frame: string } | null = null;

  /** Puts the frame being dragged back where it started. */
  const cancelFrameDrag = () => {
    const f = drag?.frame;
    if (!f || !drag) return;
    if (drag.moved) engine.moveFrame(f.id, f.origin, "cancel");
    drag = null;
  };

  const onPointerMove = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (pinch && pointers.size === 2) {
      p.x = e.clientX;
      p.y = e.clientY;
      const [a, b] = [...pointers.values()];
      const r = rect();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      engine.userCamera();
      engine.zoomAtPoint((pinch.z * d) / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (drag.frame) {
      /* The frame follows the pointer in world space, so it stays under it if the camera moves in the meantime. */
      if (!drag.moved) options.onSelect?.(drag.frame.id);
      drag.moved = true;
      const r = rect();
      const w = engine.screenToWorld(e.clientX - r.left, e.clientY - r.top);
      engine.moveFrame(drag.frame.id, { x: w.x - drag.frame.grab.x, y: w.y - drag.frame.grab.y }, "move");
      return;
    }
    drag.moved = true;
    drag.x = e.clientX;
    drag.y = e.clientY;
    p.x = e.clientX;
    p.y = e.clientY;
    drag.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (drag.samples.length > 6) drag.samples.shift();
    engine.userCamera();
    engine.panBy(dx, dy);
  };

  const onPointerUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    const press = selectPress;
    if (press && press.id === e.pointerId) {
      selectPress = null;
      if (e.type === "pointerup" && Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) < 3) options.onSelect?.(press.frame);
      return;
    }
    const d = drag;
    if (!d || d.id !== e.pointerId) return;
    if (d.frame && d.moved && e.type === "pointercancel") {
      cancelFrameDrag();
      return;
    }
    drag = null;
    if (!d.moved) {
      options.onSelect?.(d.onFrame);
      return;
    }
    /* A frame stays where it was dropped. There is no glide. */
    if (d.frame) {
      const f = engine.get(d.frame.id);
      if (f) engine.moveFrame(f.id, { x: f.x, y: f.y }, "end");
      return;
    }
    /* A short glide after a flick. Skipped for anyone who asked for less motion. */
    if (engine.reducedMotion || !engine.input.inertia || d.samples.length < 2) return;
    const first = d.samples[0];
    const last = d.samples[d.samples.length - 1];
    const dt = last.t - first.t;
    if (dt <= 0 || e.timeStamp - last.t > 60) return;
    let vx = (last.x - first.x) / dt;
    let vy = (last.y - first.y) / dt;
    if (Math.hypot(vx, vy) < 0.3) return;
    let prev = performance.now();
    const step = (now: number) => {
      const elapsed = Math.min(40, now - prev);
      prev = now;
      engine.panBy(vx * elapsed, vy * elapsed);
      const decay = Math.pow(1 - engine.input.friction, elapsed / 16.7);
      vx *= decay;
      vy *= decay;
      glide = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    glide = requestAnimationFrame(step);
  };

  const onDoubleClick = (e: MouseEvent) => {
    if (options.isInteractive(e.target as Element)) return;
    const r = rect();
    const hit = engine.frameAt(e.clientX - r.left, e.clientY - r.top);
    if (hit) {
      engine.userCamera();
      options.onOpen?.(hit.id);
    }
  };

  const typing = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.code === "Space" && engine.input.spaceDrag && !typing(e.target) && !options.isInteractive(e.target as Element)) {
      space = true;
      syncHand();
    }
    /* Escape calls off a frame drag in progress. */
    if (e.key === "Escape" && drag?.frame) {
      cancelFrameDrag();
      e.preventDefault();
      return;
    }
    /* Shortcuts act only when the canvas itself has focus, never while a control inside a screen does. */
    if (e.target !== viewport) return;
    if (moveFrameByKey(engine, e, engine.getSelected()?.id ?? null)) return;
    const cam = engine.getCamera();
    const { w, h } = engine.getViewport();
    const action = keyAction(engine.input.keys, e);
    if (action === "presence") {
      if (options.onPresenceKey?.()) e.preventDefault();
      return;
    }
    if (action) {
      engine.userCamera();
      switch (action) {
        case "zoomIn": engine.zoomAtPoint(cam.z * 1.25, w / 2, h / 2); break;
        case "zoomOut": engine.zoomAtPoint(cam.z / 1.25, w / 2, h / 2); break;
        case "zoom100": engine.zoomAtPoint(1, w / 2, h / 2); break;
        case "fit": engine.fit(); break;
        case "zoomToSelection": {
          const s = engine.getSelected();
          if (s) engine.fitFrame(s.id);
          break;
        }
      }
      e.preventDefault();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const step = engine.input.keyStep * (e.shiftKey ? 4 : 1);
    if (e.key in ARROW_STEP) engine.userCamera();
    switch (e.key) {
      case "ArrowLeft": engine.panBy(step, 0); break;
      case "ArrowRight": engine.panBy(-step, 0); break;
      case "ArrowUp": engine.panBy(0, step); break;
      case "ArrowDown": engine.panBy(0, -step); break;
      default: return;
    }
    e.preventDefault();
  };
  /* With the right button set to pan, its menu would open at the end of every drag. */
  const onContextMenu = (e: MouseEvent) => {
    if (engine.input.panButton === "right") e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === "Space") {
      space = false;
      syncHand();
    }
  };
  const onBlur = () => {
    space = false;
    syncHand();
  };

  /* When focus moves to a control that is partly out of view, the browser scrolls the viewport to show it.
     The viewport must never scroll, so the scroll is turned into a camera move. The camera follows focus. */
  const onScroll = () => {
    const dx = viewport.scrollLeft;
    const dy = viewport.scrollTop;
    if (!dx && !dy) return;
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    engine.userCamera();
    engine.panBy(-dx, -dy);
  };
  viewport.addEventListener("scroll", onScroll);

  viewport.addEventListener("wheel", onWheel, { passive: false });
  viewport.addEventListener("gesturestart", onGestureStart);
  viewport.addEventListener("gesturechange", onGestureChange);
  viewport.addEventListener("pointerdown", onPointerDown);
  viewport.addEventListener("pointermove", onPointerMove);
  viewport.addEventListener("pointerup", onPointerUp);
  viewport.addEventListener("pointercancel", onPointerUp);
  viewport.addEventListener("dblclick", onDoubleClick);
  viewport.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  return () => {
    stopGlide();
    offTool();
    viewport.removeAttribute("data-ic-hand");
    viewport.removeEventListener("scroll", onScroll);
    viewport.removeEventListener("wheel", onWheel);
    viewport.removeEventListener("gesturestart", onGestureStart);
    viewport.removeEventListener("gesturechange", onGestureChange);
    viewport.removeEventListener("pointerdown", onPointerDown);
    viewport.removeEventListener("pointermove", onPointerMove);
    viewport.removeEventListener("pointerup", onPointerUp);
    viewport.removeEventListener("pointercancel", onPointerUp);
    viewport.removeEventListener("dblclick", onDoubleClick);
    viewport.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
  };
}
