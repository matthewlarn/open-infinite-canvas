import { afterEach, describe, expect, it, vi } from "vitest";
import { announcePresence } from "../src/binding";
import { diffPresence, easeOut, glideAt, edgePoint, EDGE_INSET, followCamera, framesToCamera, layoutPresence, normalisePresence, pointCamera, presenceMessages, rectsInView, type Participant } from "../src/presence";
import { keyAction } from "../src/keys";
import { DEFAULT_KEYS } from "../src/types";
import { mountedEngine, spec } from "./fakes";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rosa: Participant = { id: "rosa", label: "Rosa", kind: "human", color: "#1f6feb", frameIds: ["a"] };
const scout: Participant = { id: "scout", label: "Scout", kind: "agent", color: "--presence-2", frameIds: ["b", "c"] };
const frames = [
  { id: "a", name: "Cart", x: 0, y: 0, w: 400, h: 300 },
  { id: "b", name: "Checkout", x: 500, y: 0, w: 400, h: 300 },
  { id: "c", name: "Receipt", x: 1000, y: 0, w: 400, h: 300 },
  { id: "far", name: "Settings", x: 20000, y: 0, w: 400, h: 300 },
];
const view = { w: 800, h: 600 };

describe("presence state", () => {
  it("copies the list and drops participants it cannot draw", () => {
    const input: Participant[] = [rosa, { ...rosa, label: "Again" }, { id: "", label: "No id", kind: "human", color: "red" }, { id: "x", label: "Robot", kind: "robot" as "agent", color: "red" }, { id: "y", label: "Lost", kind: "agent", color: "red", cursor: { x: NaN, y: 0 } }];
    const out = normalisePresence(input);
    expect(out.map((p) => p.id)).toEqual(["rosa", "y"]);
    expect(out[0]).not.toBe(rosa);
    expect(out[0].status).toBe("active");
    expect(out[1].cursor).toBeUndefined();
    expect(normalisePresence(null)).toEqual([]);
  });

  it("reports joins, leaves, frame changes and status changes, and not cursor moves", () => {
    const next: Participant[] = [{ ...rosa, cursor: { x: 1, y: 2 } }, { ...scout, frameIds: ["c"] }, { id: "ada", label: "Ada", kind: "human", color: "green" }];
    const change = diffPresence([rosa, scout, { id: "old", label: "Old", kind: "human", color: "red" }], next);
    expect(change.joined.map((p) => p.id)).toEqual(["ada"]);
    expect(change.left.map((p) => p.id)).toEqual(["old"]);
    expect(change.moved.map((p) => p.id)).toEqual(["scout"]);
    expect(change.status).toEqual([]);
    expect(diffPresence([rosa], [{ ...rosa, status: "resting" }]).status.map((p) => p.id)).toEqual(["rosa"]);
  });

  it("writes the sentences a screen reader hears, with the kind in words", () => {
    const said = presenceMessages(diffPresence([rosa], [{ ...rosa, frameIds: ["a", "b", "c"] }, scout]), { frameName: (id) => frames.find((f) => f.id === id)?.name });
    expect(said).toEqual(["Scout, an agent, joined.", "Scout is working on Checkout and Receipt.", "Rosa is working on Cart, Checkout and 1 more."]);
    expect(presenceMessages(diffPresence([scout], []))).toEqual(["Scout left."]);
    expect(presenceMessages(diffPresence([scout], [{ ...scout, status: "resting" }]))).toEqual(["Scout is resting."]);
  });
});

describe("the presence key", () => {
  it("is P by default, and a host can change it or turn it off", () => {
    expect(keyAction(DEFAULT_KEYS, { key: "p", code: "KeyP", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false })).toBe("presence");
    const { engine } = mountedEngine({ input: { keys: { presence: [] } } });
    expect(engine.input.keys.presence).toEqual([]);
    expect(engine.input.keys.fit).toEqual(DEFAULT_KEYS.fit);
  });
});

describe("framesToCamera", () => {
  it("fits the frames named, with padding, and never past 100% by default", () => {
    const cam = framesToCamera(["b", "c"], view, 50, { frames })!;
    /* 900 by 300 world pixels into 700 by 500. */
    expect(cam.z).toBeCloseTo(700 / 900);
    const left = 500 * cam.z + cam.x;
    const right = 1400 * cam.z + cam.x;
    expect(left).toBeCloseTo(50);
    expect(right).toBeCloseTo(750);
    expect(framesToCamera(["a"], { w: 4000, h: 3000 }, 50, { frames })!.z).toBe(1);
    expect(framesToCamera(["a"], { w: 4000, h: 3000 }, 50, { frames, maxZoom: 4 })!.z).toBeGreaterThan(1);
  });

  it("skips unknown ids, returns null for none, and takes a map or a function", () => {
    expect(framesToCamera(["nope"], view, 50, { frames })).toBeNull();
    expect(framesToCamera([], view, 50, { frames })).toBeNull();
    const map = new Map(frames.map((f) => [f.id, f]));
    expect(framesToCamera(["a", "nope"], view, 50, { frames: map })).toEqual(framesToCamera(["a"], view, 50, { frames: (id) => map.get(id) }));
  });

  it("keeps the padding below a third of a small viewport", () => {
    const cam = framesToCamera(["a"], { w: 90, h: 90 }, 200, { frames })!;
    expect(cam.z).toBeGreaterThan(0);
    expect(Number.isFinite(cam.x)).toBe(true);
  });
});

describe("following maths", () => {
  const atOrigin = { x: 0, y: 0, z: 1 };
  it("leaves the camera alone while the frames are in view", () => {
    expect(rectsInView([frames[0]], { x: 40, y: 40, z: 1 }, view, 32)).toBe(true);
    expect(followCamera([frames[0]], { x: 40, y: 40, z: 1 }, view, 64)).toBeNull();
  });

  it("pans without zooming when the frames fit at the zoom in force", () => {
    const cam = followCamera([frames[2]], atOrigin, view, 64)!;
    expect(cam.z).toBe(1);
    expect(1200 * cam.z + cam.x).toBeCloseTo(400);
  });

  it("zooms out, never in, when the frames do not fit", () => {
    const cam = followCamera([frames[0], frames[2]], { x: 0, y: 0, z: 0.9 }, view, 64)!;
    expect(cam.z).toBeLessThan(0.9);
    expect(rectsInView([frames[0], frames[2]], cam, view, 0)).toBe(true);
    expect(followCamera([frames[3]], { x: 0, y: 0, z: 0.1 }, view)!.z).toBe(0.1);
  });

  it("centres a cursor that is out of view", () => {
    expect(pointCamera({ x: 100, y: 100 }, atOrigin, view)).toBeNull();
    expect(pointCamera({ x: 10, y: 10 }, atOrigin, view)).not.toBeNull();
    expect(pointCamera({ x: 5000, y: 100 }, atOrigin, view)).toEqual({ z: 1, x: 400 - 5000, y: 300 - 100 });
  });
});

describe("layoutPresence", () => {
  it("outlines frames in view, puts one chip on the first, and stacks a second participant on the same frame", () => {
    const both = [rosa, { ...scout, frameIds: ["a", "b"] }];
    const out = layoutPresence(both, frames, { x: 0, y: 0, z: 1 }, view);
    expect(out.outlines.map((o) => [o.participant.id, o.frameId, o.ring])).toEqual([
      ["rosa", "a", 0],
      ["scout", "a", 1],
      ["scout", "b", 0],
    ]);
    expect(out.chips.map((c) => [c.participant.id, c.frameId, c.slot])).toEqual([
      ["rosa", "a", 0],
      ["scout", "a", 1],
    ]);
    expect(out.edges).toEqual([]);
  });

  it("pins a participant whose work is out of view to the nearest edge, pointing at it", () => {
    const away: Participant = { id: "far", label: "Lin", kind: "human", color: "red", frameIds: ["far"] };
    const out = layoutPresence([away], frames, { x: 0, y: 0, z: 1 }, view);
    expect(out.outlines).toEqual([]);
    expect(out.chips).toEqual([]);
    expect(out.edges).toHaveLength(1);
    expect(out.edges[0].x).toBe(view.w - EDGE_INSET);
    expect(Math.abs(out.edges[0].angle)).toBeLessThan(0.05);
  });

  it("draws a cursor in view, and uses a cursor out of view for the edge", () => {
    const pointer: Participant = { id: "p", label: "Mo", kind: "agent", color: "red", cursor: { x: 100, y: 120 } };
    expect(layoutPresence([pointer], frames, { x: 0, y: 0, z: 2 }, view).cursors).toEqual([{ participant: pointer, x: 200, y: 240, chip: true }]);
    const out = layoutPresence([{ ...pointer, cursor: { x: 0, y: -5000 } }], frames, { x: 0, y: 0, z: 1 }, view);
    expect(out.cursors).toEqual([]);
    expect(out.edges[0].y).toBe(EDGE_INSET);
  });

  it("draws nothing for a participant with no frames and no cursor, and scales only with what participants name", () => {
    const idle: Participant = { id: "i", label: "Idle", kind: "human", color: "red" };
    expect(layoutPresence([idle], frames, { x: 0, y: 0, z: 1 }, view)).toEqual({ outlines: [], chips: [], edges: [], cursors: [] });
    let lookups = 0;
    layoutPresence([rosa], (id) => (lookups++, frames.find((f) => f.id === id)), { x: 0, y: 0, z: 1 }, view);
    expect(lookups).toBe(1);
  });

  it("keeps an edge point inside the viewport in every direction", () => {
    for (const [tx, ty] of [[-9000, 300], [9000, 300], [400, -9000], [400, 9000], [-9000, -9000], [400, 300]]) {
      const p = edgePoint(tx, ty, view);
      expect(p.x).toBeGreaterThanOrEqual(EDGE_INSET);
      expect(p.x).toBeLessThanOrEqual(view.w - EDGE_INSET);
      expect(p.y).toBeGreaterThanOrEqual(EDGE_INSET);
      expect(p.y).toBeLessThanOrEqual(view.h - EDGE_INSET);
    }
  });
});

/** A page just real enough for the engine to make the presence layer. */
function withDocument(viewport: HTMLElement, world: HTMLElement) {
  const made: { className: string; removed: boolean }[] = [];
  const ctx = new Proxy({}, { get: (_, k) => (k === "measureText" ? () => ({ width: 40 }) : () => {}), set: () => true });
  const doc = {
    createElement: () => {
      const el = { className: "", removed: false, width: 0, height: 0, style: {} as Record<string, string>, setAttribute() {}, getContext: () => ctx, remove: () => (el.removed = true) };
      made.push(el);
      return el;
    },
  };
  Object.assign(viewport, { ownerDocument: doc });
  Object.assign(world, { after: () => {} });
  return made;
}

describe("the engine", () => {
  const scene = [spec("a", 0, 0), spec("b", 500, 0), spec("c", 1000, 0), spec("far", 20000, 0)];

  it("is off by default: no participants, no layer, no drawing", () => {
    const { engine, tick, viewport, world } = mountedEngine({}, scene);
    const made = withDocument(viewport, world);
    engine.setPresence([]);
    engine.panBy(10, 0);
    tick();
    expect(engine.getPresence()).toEqual([]);
    expect(made).toEqual([]);
    expect(engine.stats().presence).toBe(0);
    expect(engine.stats().presenceDraws).toBe(0);
    expect(engine.getFollowing()).toBeNull();
  });

  it("makes the layer for the first participant, draws on change only, and removes it with the last", () => {
    const { engine, tick, viewport, world } = mountedEngine({}, scene);
    const made = withDocument(viewport, world);
    const heard: string[] = [];
    engine.onPresenceChange((list, change) => heard.push(`${list.length}:${change.joined.length}:${change.left.length}`));
    engine.setPresence([rosa]);
    tick();
    expect(made).toHaveLength(1);
    expect(made[0].className).toBe("ic-presence");
    expect(engine.stats().presenceDraws).toBe(1);
    tick();
    expect(engine.stats().presenceDraws).toBe(1);
    engine.panBy(5, 0);
    tick();
    expect(engine.stats().presenceDraws).toBe(2);
    engine.setPresence([]);
    tick();
    expect(made[0].removed).toBe(true);
    expect(heard).toEqual(["1:1:0", "0:0:1"]);
    expect(engine.getPresence()).toEqual([]);
  });

  it("returns copies, so the host cannot change what is drawn by accident", () => {
    const { engine } = mountedEngine({}, scene);
    const list: Participant[] = [{ ...rosa, frameIds: ["a"] }];
    engine.setPresence(list);
    (list[0].frameIds as string[]).push("b");
    const got = engine.getPresence();
    expect(got[0].frameIds).toEqual(["a"]);
    (got[0].frameIds as string[]).push("c");
    expect(engine.getPresence()[0].frameIds).toEqual(["a"]);
  });
});

describe("follow", () => {
  const scene = [spec("a", 0, 0), spec("b", 500, 0), spec("c", 1000, 0), spec("far", 20000, 0)];

  it("jumps to the participant's frames with reduced motion, and reports why it started", () => {
    const { engine } = mountedEngine({ reducedMotion: true }, scene);
    const heard: [string | null, string][] = [];
    engine.onFollowChange((id, reason) => heard.push([id, reason]));
    engine.setPresence([{ ...rosa, frameIds: ["far"] }]);
    expect(engine.follow("nobody")).toBe(false);
    expect(engine.follow("rosa")).toBe(true);
    expect(engine.getFollowing()).toBe("rosa");
    expect(heard).toEqual([["rosa", "follow"]]);
    const r = engine.frameRect("far")!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(800);
  });

  it("glides over several frames without reduced motion", () => {
    const { engine } = mountedEngine({ reducedMotion: false }, scene);
    /* Every animation frame asked for runs when `step` is called, at the time given. */
    let queue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => queue.push(cb));
    const step = (ms: number) => {
      vi.spyOn(performance, "now").mockReturnValue(ms);
      const run = queue;
      queue = [];
      for (const cb of run) cb(ms);
    };
    const t0 = performance.now();
    step(t0);
    engine.setPresence([{ ...rosa, frameIds: ["far"] }]);
    step(t0);
    const before = engine.getCamera();
    engine.follow("rosa");
    expect(engine.getCamera()).toEqual(before);
    step(t0 + 100);
    const mid = engine.getCamera();
    expect(mid.x).not.toBe(before.x);
    expect(engine.frameRect("far")!.x).toBeGreaterThan(800);
    step(t0 + 1000);
    step(t0 + 1020);
    const r = engine.frameRect("far")!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(800);
    expect(engine.getFollowing()).toBe("rosa");
    vi.restoreAllMocks();
  });

  it("moves again only when the participant's work leaves the view", () => {
    const { engine } = mountedEngine({ reducedMotion: true }, scene);
    engine.setPresence([rosa]);
    engine.follow("rosa");
    const there = engine.getCamera();
    engine.setPresence([{ ...rosa, cursor: { x: 10, y: 10 } }]);
    expect(engine.getCamera()).toEqual(there);
    engine.setPresence([{ ...rosa, frameIds: ["far"] }]);
    expect(engine.getCamera()).not.toEqual(there);
    expect(engine.getFollowing()).toBe("rosa");
  });

  it("stops the moment somebody pans or zooms by hand, the host moves the camera, or the participant leaves", () => {
    const { engine } = mountedEngine({ reducedMotion: true }, scene);
    const heard: [string | null, string][] = [];
    engine.onFollowChange((id, reason) => heard.push([id, reason]));
    engine.setPresence([rosa, scout]);

    engine.follow("rosa");
    engine.userCamera();
    engine.panBy(30, 0);
    expect(engine.getFollowing()).toBeNull();

    engine.follow("rosa");
    engine.setCamera({ x: 0, y: 0, z: 0.5 });
    expect(engine.getFollowing()).toBeNull();

    engine.follow("scout");
    engine.setPresence([rosa]);
    expect(engine.getFollowing()).toBeNull();

    engine.follow("rosa");
    engine.follow(null);
    expect(heard).toEqual([
      ["rosa", "follow"],
      [null, "user"],
      ["rosa", "follow"],
      [null, "camera"],
      ["scout", "follow"],
      [null, "left"],
      ["rosa", "follow"],
      [null, "unfollow"],
    ]);
  });

  it("follows a cursor when the participant names no frames", () => {
    const { engine } = mountedEngine({ reducedMotion: true }, scene);
    engine.setPresence([{ id: "p", label: "Mo", kind: "agent", color: "red", cursor: { x: 9000, y: 50 } }]);
    engine.follow("p");
    const s = engine.worldToScreen(9000, 50);
    expect(s.x).toBeCloseTo(400);
    expect(s.y).toBeCloseTo(300);
  });
});

describe("announcePresence", () => {
  it("announces joins, leaves and work, throttled and gathered, and never cursor moves", () => {
    vi.useFakeTimers();
    const { engine } = mountedEngine({}, [spec("a", 0, 0, { name: "Cart" }), spec("b", 500, 0, { name: "Checkout" })]);
    const region = { textContent: "" } as HTMLElement;
    const stop = announcePresence(engine, region, { throttleMs: 1000 });
    engine.setPresence([rosa]);
    vi.advanceTimersByTime(0);
    expect(region.textContent).toBe("Rosa joined. Rosa is working on Cart.");

    engine.setPresence([{ ...rosa, frameIds: ["b"] }]);
    engine.setPresence([{ ...rosa, frameIds: ["a"] }]);
    engine.setPresence([{ ...rosa, frameIds: ["a"], cursor: { x: 1, y: 1 } }]);
    vi.advanceTimersByTime(500);
    expect(region.textContent).toBe("Rosa joined. Rosa is working on Cart.");
    vi.advanceTimersByTime(600);
    /* The two moves were gathered, and only the newer one is read. */
    expect(region.textContent).toBe("Rosa is working on Cart.");

    engine.setPresence([{ ...rosa, frameIds: ["a"] }, scout, { id: "x", label: "Ada", kind: "human", color: "red" }, { id: "y", label: "Lin", kind: "human", color: "red" }]);
    vi.advanceTimersByTime(1100);
    expect(region.textContent).toBe("Scout, an agent, joined. Ada joined. Lin joined. And 1 more change.");
    stop();
    expect(region.textContent).toBe("");
  });
});

describe("cursor glide", () => {
  const scene = [spec("a", 0, 0), spec("b", 500, 0)];
  /** An engine whose animation frames run only when `step` is called, at the time given, and a count of those asked for. */
  function clocked(options: Parameters<typeof mountedEngine>[0] = {}) {
    const made = mountedEngine({ reducedMotion: false, ...options }, scene);
    let queue: FrameRequestCallback[] = [];
    let asked = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => (asked++, queue.push(cb)));
    const step = (ms: number) => {
      vi.spyOn(performance, "now").mockReturnValue(ms);
      const run = queue;
      queue = [];
      for (const cb of run) cb(ms);
    };
    return { ...made, step, pending: () => queue.length, asked: () => asked };
  }
  const mo = (x: number, y: number, extra: Partial<Participant> = {}): Participant => ({ id: "mo", label: "Mo", kind: "agent", color: "red", cursor: { x, y }, ...extra });

  it("eases out: fast at first, there at the end, and a glide of 0 ms has arrived", () => {
    const g = { fromX: 0, fromY: 0, toX: 100, toY: 40, start: 1000, ms: 300 };
    expect(glideAt(g, 1000)).toEqual({ x: 0, y: 0, done: false });
    expect(glideAt(g, 1150)).toEqual({ x: 87.5, y: 35, done: false });
    expect(glideAt(g, 1300)).toEqual({ x: 100, y: 40, done: true });
    expect(glideAt({ ...g, ms: 0 }, 1000).done).toBe(true);
    expect(easeOut(0.1)).toBeGreaterThan(0.1);
    expect(easeOut(2)).toBe(1);
  });

  it("glides a changed cursor over cursorGlideMs, then asks for no more frames", () => {
    const { engine, step, pending } = clocked();
    const t0 = 5000;
    step(t0);
    engine.setPresence([mo(0, 0)]);
    step(t0);
    expect(engine.getCursorPositions()).toEqual({ mo: { x: 0, y: 0 } });
    expect(engine.isCursorGliding()).toBe(false);
    engine.setPresence([mo(200, 100)]);
    expect(engine.isCursorGliding()).toBe(true);
    step(t0 + 150);
    expect(engine.getCursorPositions().mo).toEqual({ x: 175, y: 87.5 });
    expect(pending()).toBeGreaterThan(0);
    step(t0 + 300);
    step(t0 + 316);
    expect(engine.getCursorPositions().mo).toEqual({ x: 200, y: 100 });
    expect(engine.isCursorGliding()).toBe(false);
    expect(pending()).toBe(0);
    vi.restoreAllMocks();
  });

  it("asks for no animation frame while nothing moves, cursors included", () => {
    const { engine, step, pending, asked } = clocked();
    step(1000);
    engine.setPresence([mo(10, 10), rosa]);
    step(1000);
    step(1016);
    expect(pending()).toBe(0);
    const before = asked();
    engine.setPresence([mo(10, 10), rosa]);
    step(1100);
    step(1200);
    expect(pending()).toBe(0);
    expect(asked() - before).toBeLessThanOrEqual(1);
    vi.restoreAllMocks();
  });

  it("retargets from where the cursor is drawn, mid glide", () => {
    const { engine, step } = clocked({ cursorGlideMs: 400 });
    step(0);
    engine.setPresence([mo(0, 0)]);
    engine.setPresence([mo(400, 0)]);
    step(200);
    const mid = engine.getCursorPositions().mo.x;
    engine.setPresence([mo(400, 400)]);
    expect(engine.getCursorPositions().mo.x).toBeCloseTo(mid);
    step(800);
    expect(engine.getCursorPositions().mo).toEqual({ x: 400, y: 400 });
    vi.restoreAllMocks();
  });

  it("jumps with reduced motion and with cursorGlideMs 0", () => {
    for (const options of [{ reducedMotion: true }, { cursorGlideMs: 0 }]) {
      const { engine } = clocked(options);
      engine.setPresence([mo(0, 0)]);
      engine.setPresence([mo(300, 30)]);
      expect(engine.isCursorGliding()).toBe(false);
      expect(engine.getCursorPositions().mo).toEqual({ x: 300, y: 30 });
      vi.unstubAllGlobals();
    }
  });

  it("stops a resting participant's cursor where it is, and glides on once they are back", () => {
    const { engine, step } = clocked();
    step(0);
    engine.setPresence([mo(0, 0)]);
    engine.setPresence([mo(100, 0, { status: "resting" })]);
    expect(engine.isCursorGliding()).toBe(false);
    expect(engine.getCursorPositions().mo).toEqual({ x: 0, y: 0 });
    engine.setPresence([mo(100, 0)]);
    expect(engine.isCursorGliding()).toBe(true);
    step(1000);
    expect(engine.getCursorPositions().mo).toEqual({ x: 100, y: 0 });
    engine.setPresence([]);
    expect(engine.getCursorPositions()).toEqual({});
    vi.restoreAllMocks();
  });

  it("takes restingStyle and cursorGlideMs as options, at start and while running", () => {
    const { engine } = mountedEngine({}, scene);
    expect(engine.getOptions()).toMatchObject({ restingStyle: "dashed", cursorGlideMs: 300 });
    engine.reconfigure({ restingStyle: "faded", cursorGlideMs: 120 });
    expect(engine.getOptions()).toMatchObject({ restingStyle: "faded", cursorGlideMs: 120 });
    engine.reconfigure({ restingStyle: "zigzag" as "none", cursorGlideMs: -5 });
    expect(engine.getOptions()).toMatchObject({ restingStyle: "dashed", cursorGlideMs: 0 });
    expect(mountedEngine({ restingStyle: "none" }).engine.getOptions().restingStyle).toBe("none");
  });

  it("gives a resting participant's cursor its own chip", () => {
    const resting: Participant = { ...rosa, status: "resting", cursor: { x: 50, y: 50 } };
    expect(layoutPresence([resting], frames, { x: 0, y: 0, z: 1 }, view).cursors[0].chip).toBe(true);
    expect(layoutPresence([{ ...resting, status: "active" }], frames, { x: 0, y: 0, z: 1 }, view).cursors[0].chip).toBe(false);
  });
});
