import { holdUntilLoaded } from "./iframe.js";
import { CanvasEngine, type EngineOptions, type FrameMovePhase, type MountedFrame } from "./engine.js";
import { attachInput, moveFrameByKey } from "./input.js";
import { readingOrder, type Direction } from "./layout.js";
import { presenceNotes, type PresenceNote } from "./presence.js";
import type { FrameSpec } from "./types.js";

/** What counts as a control that can take focus inside a screen. */
export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

/** The elements a view layer hands to {@link connectCanvas}. All four sit inside the viewport. */
export type CanvasParts = {
  /** The element that clips the canvas and receives gestures. Class `ic-viewport`. */
  viewport: HTMLElement;
  /** The element screens are mounted into. Class `ic-world`. */
  world: HTMLElement;
  /**
   * An empty ordered list. It is filled with one entry per frame for keyboards and screen readers. Class
   * `ic-list`. Put it before `world` in the document, so Tab reaches it before the controls of live screens.
   */
  list: HTMLElement;
  /** An empty polite live region. Selection is announced through it. Class `ic-sr`. */
  status: HTMLElement;
};

/** Options for {@link connectCanvas}. */
export type ConnectOptions = {
  /** The accessible name of the whole canvas. */
  label: string;
  /** Called when the selected frame changes, by pointer or by keyboard. */
  onSelect?: (id: string | null) => void;
  /**
   * Called as a frame moves, by a drag on its name or by Alt and an arrow key (with `input.frameDrag` on), or by
   * `engine.moveFrame`. `move` comes with every step of a drag, `end` when it is dropped or after a key press, and
   * `cancel` when Escape put the frame back. Save positions on `end`.
   */
  onFrameMove?: (id: string, pos: { x: number; y: number }, phase: FrameMovePhase) => void;
  /**
   * The host's follow control, for example the first button of its list of people at work. The `presence` key (P by
   * default) moves focus to it while the canvas has focus. The canvas renders no control of its own.
   */
  presenceControl?: () => HTMLElement | null;
};

/** What {@link connectCanvas} returns. */
export type CanvasConnection = {
  /** Rebuilds the keyboard list for a new set of frames. Call it after `engine.setFrames`. */
  setFrames(frames: readonly FrameSpec[]): void;
  /** Removes every listener and empties the list. */
  destroy(): void;
};

const ARROWS: Record<string, Direction> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

/**
 * Wires an engine to its elements: pointer, wheel and key input, the keyboard list of every screen, focus
 * travel in and out of live screens, announcements, and the note that a screen was used.
 *
 * A view layer calls this once after `engine.mount`. It is everything about the canvas that is not rendering
 * screens, so every view layer behaves the same for a keyboard and a screen reader.
 *
 * What it sets up:
 *
 * - One tab stop in the list. Arrow keys move to the nearest screen in that direction. Home and End go to the
 *   first and last.
 * - Focus on an entry selects that screen, rings it, pans it into view and announces its name and position.
 * - Enter or Space opens the screen and moves focus to its first control once it is live.
 * - Escape inside a live screen returns focus to that screen's entry.
 * - With `input.frameDrag` on, Alt and an arrow key move the focused screen, and the list is put back in reading
 *   order once a screen has moved.
 */
export function connectCanvas(engine: CanvasEngine, parts: CanvasParts, options: ConnectOptions): CanvasConnection {
  const { viewport, world, list, status } = parts;
  const doc = viewport.ownerDocument;
  let order: string[] = [];
  let names = new Map<string, string>();
  let buttons = new Map<string, HTMLButtonElement>();
  let tabStop: string | null = null;
  let opening = 0;

  const setTabStop = (id: string | null) => {
    const next = id ?? order[0] ?? null;
    if (next === tabStop) return;
    if (tabStop) buttons.get(tabStop)?.setAttribute("tabindex", "-1");
    tabStop = next;
    if (next) buttons.get(next)?.setAttribute("tabindex", "0");
  };

  const select = (id: string | null) => {
    engine.select(id);
    setTabStop(id);
    options.onSelect?.(id);
  };

  /* After a frame has moved the reading order may be different. The buttons are put in the new order, and focus
     stays on the one that had it. Reading order is only worked out when a move ends, never during a drag. */
  const reorder = (id: string, phase: FrameMovePhase) => {
    if (phase === "move") return;
    const next = readingOrder(engine.frames);
    if (next.length === order.length && next.every((x, i) => x === order[i])) return;
    order = next;
    const focused = doc.activeElement;
    for (const [i, key] of order.entries()) {
      const button = buttons.get(key);
      if (!button) continue;
      button.setAttribute("aria-posinset", String(i + 1));
      list.appendChild(button.parentElement!);
    }
    if (focused && list.contains(focused)) {
      restoring = true;
      (focused as HTMLElement).focus({ preventScroll: true });
      restoring = false;
    }
    const f = engine.get(id);
    if (f && phase === "end") status.textContent = `${names.get(id) ?? "Screen"} moved. Screen ${order.indexOf(id) + 1} of ${order.length}.`;
  };
  const offMove = engine.onFrameMove((id, pos, phase) => {
    reorder(id, phase);
    options.onFrameMove?.(id, pos, phase);
  });

  const detachInput = attachInput(engine, viewport, {
    isInteractive: (t) => !!t.closest('.ic-frame[data-mode="live"], [data-ic-chrome]'),
    onSelect: select,
    onOpen: (id) => engine.fitFrame(id),
    onPresenceKey: () => {
      const control = options.presenceControl?.();
      if (!control || !control.isConnected) return false;
      control.focus();
      return doc.activeElement === control;
    },
  });

  const idOf = (target: EventTarget | null) => (target as Element | null)?.closest?.<HTMLElement>("[data-frame]")?.dataset.frame ?? null;
  const focusItem = (id: string | undefined) => {
    if (id) buttons.get(id)?.focus();
  };
  const hostOf = (id: string) => world.querySelector<HTMLElement>(`.ic-frame[data-ic-frame="${CSS.escape(id)}"][data-mode="live"]`);

  /** True while focus is being put back after the list was reordered. It must not announce or move the camera. */
  let restoring = false;
  const onFocusIn = (e: FocusEvent) => {
    const id = idOf(e.target);
    if (!id || restoring) return;
    engine.userCamera();
    select(id);
    engine.reveal(id);
    status.textContent = `${names.get(id) ?? "Screen"}. Screen ${order.indexOf(id) + 1} of ${order.length}.`;
  };

  const onListKey = (e: KeyboardEvent) => {
    const id = idOf(e.target);
    if (!id) return;
    const dir = ARROWS[e.key];
    if (moveFrameByKey(engine, e, id)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (dir) {
      focusItem(engine.neighbour(id, dir)?.id);
    } else if (e.key === "Home") {
      focusItem(order[0]);
    } else if (e.key === "End") {
      focusItem(order[order.length - 1]);
    } else if (e.key === "Enter" || e.key === " ") {
      /* Open the screen: zoom to it, wait for it to come alive, then move focus inside. */
      engine.userCamera();
      engine.fitFrame(id);
      status.textContent = `Opening ${names.get(id) ?? "screen"}. Press Escape to return to the list of screens.`;
      let tries = 0;
      cancelAnimationFrame(opening);
      const enter = () => {
        const first = hostOf(id)?.querySelector<HTMLElement>(FOCUSABLE);
        if (first) first.focus({ preventScroll: true });
        else if (tries++ < 120) opening = requestAnimationFrame(enter);
      };
      opening = requestAnimationFrame(enter);
    } else return;
    e.preventDefault();
  };

  /* Escape inside a live screen returns to that screen's entry in the list. */
  const onWorldKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    const id = (e.target as Element).closest<HTMLElement>(".ic-frame")?.dataset.icFrame;
    if (id) {
      e.stopPropagation();
      focusItem(id);
    }
  };

  /* A screen that was used gets a fresh picture when it stops being live. */
  const onTouch = (e: Event) => {
    const id = (e.target as Element | null)?.closest?.<HTMLElement>(".ic-frame")?.dataset.icFrame;
    if (id) engine.touch(id);
  };

  list.addEventListener("focusin", onFocusIn);
  list.addEventListener("keydown", onListKey);
  world.addEventListener("keydown", onWorldKey);
  world.addEventListener("pointerdown", onTouch, true);
  world.addEventListener("keydown", onTouch, true);
  world.addEventListener("input", onTouch, true);

  /* While the first view is made the canvas is marked busy, and a screen reader hears of it only if it takes long
     enough for the preloader to show. The list of screens is there all along. */
  let announced = false;
  const offReveal = engine.onReveal((phase) => {
    if (phase === "shown") {
      announced = true;
      status.textContent = `Loading ${order.length} screens.`;
    } else if (phase === "ready" && announced) {
      announced = false;
      status.textContent = `${order.length} screens ready.`;
    } else if (phase === "loading") announced = false;
  });

  return {
    setFrames(frames) {
      order = readingOrder(frames);
      names = new Map(frames.map((f) => [f.id, f.name]));
      buttons = new Map();
      tabStop = null;
      list.setAttribute("aria-label", `${options.label}: ${frames.length} screens`);
      const fragment = doc.createDocumentFragment();
      order.forEach((id, i) => {
        const li = doc.createElement("li");
        const button = doc.createElement("button");
        button.type = "button";
        button.dataset.frame = id;
        button.tabIndex = -1;
        button.setAttribute("aria-posinset", String(i + 1));
        button.setAttribute("aria-setsize", String(order.length));
        button.textContent = names.get(id)!;
        li.appendChild(button);
        fragment.appendChild(li);
        buttons.set(id, button);
      });
      list.replaceChildren(fragment);
      setTabStop(null);
    },
    destroy() {
      offMove();
      offReveal();
      cancelAnimationFrame(opening);
      detachInput();
      list.removeEventListener("focusin", onFocusIn);
      list.removeEventListener("keydown", onListKey);
      world.removeEventListener("keydown", onWorldKey);
      world.removeEventListener("pointerdown", onTouch, true);
      world.removeEventListener("keydown", onTouch, true);
      world.removeEventListener("input", onTouch, true);
      list.replaceChildren();
    },
  };
}

/** Options for {@link mountCanvas}. */
export type MountOptions = EngineOptions & {
  frames: readonly FrameSpec[];
  /** The accessible name of the whole canvas. */
  label: string;
  /**
   * Fills the host element of a screen that is being mounted. May return a function that cleans up when the
   * screen is unmounted. Not called for a frame with `src`, which is given an iframe.
   */
  renderFrame: (frame: FrameSpec, host: HTMLElement) => void | (() => void);
  /** Called when the selected frame changes. */
  onSelect?: (id: string | null) => void;
  /** Called as a frame moves. See {@link ConnectOptions.onFrameMove}. */
  onFrameMove?: ConnectOptions["onFrameMove"];
  /** The host's follow control, which the `presence` key focuses. See {@link ConnectOptions.presenceControl}. */
  presenceControl?: ConnectOptions["presenceControl"];
};

/** What {@link mountCanvas} returns. */
export type MountedCanvas = {
  engine: CanvasEngine;
  /** The viewport element that was added to the container. */
  element: HTMLElement;
  /**
   * Gives the canvas new frames. If only some positions changed, those frames move in place and nothing else is
   * touched. Anything else replaces every frame.
   */
  setFrames(frames: readonly FrameSpec[]): void;
  /** Unmounts every screen, removes the viewport and destroys the engine. */
  destroy(): void;
};

/**
 * A complete canvas in plain DOM, with no framework.
 *
 * It builds the viewport inside `container`, mounts and unmounts screens as the engine asks, and wires up
 * input and the keyboard list. Import `open-infinite-canvas/styles.css` once, and give the container a size.
 *
 * A parked screen is hidden with `display: none`. Its DOM and state are kept, but nothing pauses its timers.
 * The React binding pauses effects as well.
 *
 * @example
 * const canvas = mountCanvas(document.getElementById("stage"), {
 *   label: "Every screen",
 *   frames,
 *   renderFrame(frame, host) {
 *     host.innerHTML = `<h1>${frame.name}</h1>`;
 *   },
 * });
 */
export function mountCanvas(container: HTMLElement, options: MountOptions): MountedCanvas {
  const doc = container.ownerDocument;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
    const el = doc.createElement(tag);
    el.className = className;
    return el;
  };
  const viewport = make("div", "ic-viewport");
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "group");
  viewport.setAttribute("aria-roledescription", "canvas");
  viewport.setAttribute("aria-label", options.label);
  const far = make("canvas", "ic-far");
  far.setAttribute("aria-hidden", "true");
  const world = make("div", "ic-world");
  const list = make("ol", "ic-list");
  const status = make("div", "ic-sr");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  /* The list comes before the screens, so Tab reaches it first and the controls of live screens after it. */
  viewport.append(far, list, world, status);
  container.appendChild(viewport);

  const engine = new CanvasEngine(options);
  engine.mount(viewport, world, far);
  const connection = connectCanvas(engine, { viewport, world, list, status }, { label: options.label, onSelect: options.onSelect, onFrameMove: options.onFrameMove, presenceControl: options.presenceControl });

  let byId = new Map<string, FrameSpec>();
  const hosts = new Map<string, { el: HTMLElement; mode: MountedFrame["mode"]; cleanup: void | (() => void) }>();

  const unmount = (id: string) => {
    const host = hosts.get(id);
    if (!host) return;
    hosts.delete(id);
    engine.attach(id, null);
    try {
      host.cleanup?.();
    } finally {
      host.el.remove();
    }
  };

  const render = () => {
    const wanted = new Map(engine.getStructure().mounted.map((m) => [m.id, m]));
    for (const id of [...hosts.keys()]) if (!wanted.has(id)) unmount(id);
    for (const m of wanted.values()) {
      const frame = byId.get(m.id);
      if (!frame) continue;
      let host = hosts.get(m.id);
      if (!host) {
        const el = make("div", "ic-frame");
        el.dataset.icFrame = frame.id;
        el.dataset.mode = m.mode;
        el.style.width = `${frame.w}px`;
        el.style.height = `${frame.h}px`;
        el.inert = m.mode !== "live";
        world.appendChild(el);
        let cleanup: void | (() => void) = undefined;
        if (frame.src) {
          const iframe = doc.createElement("iframe");
          iframe.className = "ic-iframe";
          iframe.title = frame.name;
          iframe.src = frame.src;
          el.appendChild(iframe);
          holdUntilLoaded(iframe);
        } else cleanup = options.renderFrame(frame, el);
        host = { el, mode: m.mode, cleanup };
        hosts.set(m.id, host);
        engine.attach(frame.id, el);
        if (m.mode === "live") engine.shown(frame.id);
      } else if (host.mode !== m.mode) {
        host.mode = m.mode;
        host.el.dataset.mode = m.mode;
        host.el.inert = m.mode !== "live";
        if (m.mode === "live") engine.shown(frame.id);
      }
    }
  };
  const unsubscribe = engine.subscribe(render);

  const setFrames = (frames: readonly FrameSpec[]) => {
    if (engine.updateFrames(frames)) {
      byId = new Map(frames.map((f) => [f.id, f]));
      return;
    }
    for (const id of [...hosts.keys()]) unmount(id);
    byId = new Map(frames.map((f) => [f.id, f]));
    engine.setFrames(frames);
    connection.setFrames(frames);
    engine.fit(undefined, { animate: false });
  };
  setFrames(options.frames);

  return {
    engine,
    element: viewport,
    setFrames,
    destroy() {
      unsubscribe();
      for (const id of [...hosts.keys()]) unmount(id);
      connection.destroy();
      engine.destroy();
      viewport.remove();
    },
  };
}

/** Options for {@link announcePresence}. */
export type AnnouncePresenceOptions = {
  /**
   * The least time between two announcements, in milliseconds. Changes that arrive in between are gathered and read
   * together, at most `maxMessages` of them. Defaults to 2000.
   */
  throttleMs?: number;
  /** The most sentences read in one announcement. The rest are counted, not read. Defaults to 3. */
  maxMessages?: number;
  /** The name of a frame, for "X is working on Y". Defaults to the frame's own name. */
  frameName?: (id: string) => string | undefined;
};

/**
 * Announces presence through a polite live region: who joined, who left, "X is working on Y" and who is resting.
 * Cursor moves are never announced. Announcements are throttled, so an agent that changes screen every second does
 * not flood a screen reader. Returns a function that stops it and empties the region.
 *
 * The region should be an element with `role="status"` and `aria-live="polite"` that is already in the page. The
 * React binding makes one when `announcePresence` is set.
 */
export function announcePresence(engine: CanvasEngine, region: HTMLElement, options: AnnouncePresenceOptions = {}): () => void {
  const throttle = Math.max(0, options.throttleMs ?? 2000);
  const most = Math.max(1, options.maxMessages ?? 3);
  const frameName = options.frameName ?? ((id: string) => engine.get(id)?.name);
  let queue: PresenceNote[] = [];
  let timer = 0;
  let lastAt = -Infinity;

  const flush = () => {
    timer = 0;
    if (!queue.length) return;
    /* Who came, who went and who rests are read before who works on what, which changes most often. */
    const order = { join: 0, leave: 1, status: 2, work: 3 };
    const sorted = queue.map((n, i) => ({ n, i })).sort((a, b) => order[a.n.topic] - order[b.n.topic] || a.i - b.i).map((x) => x.n);
    const read = sorted.slice(0, most);
    const rest = sorted.length - read.length;
    queue = [];
    lastAt = performance.now();
    const text = read.map((n) => n.text).join(" ");
    region.textContent = rest > 0 ? `${text} And ${rest} more ${rest === 1 ? "change" : "changes"}.` : text;
  };

  const off = engine.onPresenceChange((_list, change) => {
    const notes = presenceNotes(change, { frameName });
    if (!notes.length) return;
    /* A newer note about the same person and the same thing replaces the older one still waiting. */
    for (const n of notes) {
      queue = queue.filter((q) => q.id !== n.id || q.topic !== n.topic);
      queue.push(n);
    }
    if (timer) return;
    const wait = Math.max(0, lastAt + throttle - performance.now());
    timer = window.setTimeout(flush, wait);
  });

  return () => {
    off();
    clearTimeout(timer);
    queue = [];
    region.textContent = "";
  };
}
