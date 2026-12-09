import { clamp, fitRect, intersects, unionRects } from "./camera.js";
import type { Camera, Rect } from "./types.js";

/**
 * Presence: who is working on the canvas, and where. The host supplies it. The engine draws it in screen pixels
 * and can follow one participant with the camera. Nothing here talks to a network.
 */

/** A person or an agent at work on the canvas. Everything but `id`, `label`, `kind` and `color` is optional. */
export type Participant = {
  /** Unique among the participants. */
  id: string;
  /** What people see and hear, for example a name or a callsign. */
  label: string;
  /** Drawn as a circle badge for a human and a diamond badge for an agent, so identity never rests on colour alone. */
  kind: "human" | "agent";
  /**
   * Any CSS colour, or a custom property the page defines, such as `--presence-1` or `var(--presence-1)`. A custom
   * property is read from the viewport, so it follows the theme. Call `engine.setColors` after a theme change to
   * read it again.
   */
  color: string;
  /** The frames this participant is working on. Each gets an outline in the participant's colour. */
  frameIds?: readonly string[];
  /** Where the participant's pointer is, in world coordinates. */
  cursor?: { x: number; y: number };
  /** `resting` is drawn in the engine's `restingStyle`, and its cursor stops. Defaults to `active`. */
  status?: "active" | "resting";
  /** When the participant joined or last changed what they work on, in milliseconds since the epoch. The engine only passes it on. */
  since?: number;
};

/** What changed between two presence lists. See {@link diffPresence}. */
export type PresenceChange = {
  joined: Participant[];
  left: Participant[];
  /** Participants whose `frameIds` changed. Cursor moves alone are not here. */
  moved: Participant[];
  /** Participants whose `status` changed. */
  status: Participant[];
};

/** Why following started or stopped. See `engine.onFollowChange`. */
export type FollowReason =
  /** `engine.follow(id)` started it. */
  | "follow"
  /** `engine.follow(null)` stopped it. */
  | "unfollow"
  /** Somebody panned or zoomed by hand: a drag, a scroll, a pinch or a key. */
  | "user"
  /** The host moved the camera with code, for example `fit` or `setCamera`. */
  | "camera"
  /** The participant left the presence list. */
  | "left";

/** A frame as presence needs it: an id, a name and a world rectangle. */
export type PresenceFrame = Rect & { id: string; name?: string };

/** Looks a frame up by id. A map, a function or a list all work. */
export type FrameLookup = ReadonlyMap<string, Rect> | ((id: string) => Rect | null | undefined) | readonly PresenceFrame[];

const lookupOf = (frames: FrameLookup): ((id: string) => Rect | null) => {
  if (typeof frames === "function") return (id) => frames(id) ?? null;
  if (frames instanceof Map) return (id) => frames.get(id) ?? null;
  const map = new Map((frames as readonly PresenceFrame[]).map((f) => [f.id, f]));
  return (id) => map.get(id) ?? null;
};

/** Options for {@link framesToCamera}. */
export type FramesToCameraOptions = {
  /** Where the frames are. Required to turn ids into rectangles. */
  frames: FrameLookup;
  /** The smallest zoom allowed. Defaults to 0.02. */
  minZoom?: number;
  /** The largest zoom the fit may reach. Defaults to 1, so a single small frame is shown at 100% and not blown up. */
  maxZoom?: number;
};

/**
 * The camera that shows every frame in `frameIds` in a viewport of `viewport.w` by `viewport.h` CSS pixels, with
 * `padding` screen pixels round them. Ids with no frame are skipped. Pure.
 *
 * @returns The camera, or null when none of the ids names a frame.
 *
 * @example
 * framesToCamera(["cart", "checkout"], { w: 1440, h: 900 }, 64, { frames: engine.frames });
 */
export function framesToCamera(frameIds: readonly string[], viewport: { w: number; h: number }, padding = 64, options: FramesToCameraOptions): Camera | null {
  const find = lookupOf(options.frames);
  const rects: Rect[] = [];
  for (const id of frameIds) {
    const r = find(id);
    if (r) rects.push(r);
  }
  if (!rects.length) return null;
  const w = Math.max(1, viewport.w);
  const h = Math.max(1, viewport.h);
  /* Padding can never eat more than a third of the viewport, or a small viewport would zoom out for ever. */
  const pad = Math.max(0, Math.min(padding, w / 3, h / 3));
  return fitRect(unionRects(rects), w, h, pad, options.minZoom ?? 0.02, options.maxZoom ?? 1);
}

/** True when every rectangle is fully on screen, at least `inset` screen pixels inside each edge. Pure. */
export function rectsInView(rects: readonly Rect[], cam: Camera, viewport: { w: number; h: number }, inset = 0): boolean {
  for (const r of rects) {
    const x = r.x * cam.z + cam.x;
    const y = r.y * cam.z + cam.y;
    if (x < inset || y < inset || x + r.w * cam.z > viewport.w - inset || y + r.h * cam.z > viewport.h - inset) return false;
  }
  return true;
}

/**
 * The camera that brings `rects` back into view with as little change as it can, or null when they are already in
 * view at least `padding / 2` pixels inside every edge. What following does on each update. Pure.
 *
 * - Already in view: null, the camera stays.
 * - They fit at the current zoom: a pan that centres them, the zoom unchanged.
 * - They do not fit: the camera that fits them, as {@link framesToCamera} would.
 */
export function followCamera(rects: readonly Rect[], cam: Camera, viewport: { w: number; h: number }, padding = 64, minZoom = 0.02, maxZoom = 1): Camera | null {
  if (!rects.length) return null;
  const pad = Math.max(0, Math.min(padding, viewport.w / 3, viewport.h / 3));
  if (rectsInView(rects, cam, viewport, pad / 2)) return null;
  const u = unionRects(rects);
  if (u.w * cam.z <= viewport.w - pad * 2 && u.h * cam.z <= viewport.h - pad * 2) {
    return { z: cam.z, x: viewport.w / 2 - (u.x + u.w / 2) * cam.z, y: viewport.h / 2 - (u.y + u.h / 2) * cam.z };
  }
  return fitRect(u, viewport.w, viewport.h, pad, minZoom, Math.max(minZoom, Math.min(maxZoom, cam.z)));
}

/** The camera that puts a world point in the middle of the view at the same zoom, or null when it is already in view. Pure. */
export function pointCamera(p: { x: number; y: number }, cam: Camera, viewport: { w: number; h: number }, inset = 32): Camera | null {
  const sx = p.x * cam.z + cam.x;
  const sy = p.y * cam.z + cam.y;
  if (sx >= inset && sy >= inset && sx <= viewport.w - inset && sy <= viewport.h - inset) return null;
  return { z: cam.z, x: viewport.w / 2 - p.x * cam.z, y: viewport.h / 2 - p.y * cam.z };
}

/**
 * What changed from `prev` to `next`: who joined, who left, whose frames changed and whose status changed. Pure.
 * A participant that keeps its id is the same participant, whatever else changes.
 */
export function diffPresence(prev: readonly Participant[], next: readonly Participant[]): PresenceChange {
  const before = new Map(prev.map((p) => [p.id, p]));
  const out: PresenceChange = { joined: [], left: [], moved: [], status: [] };
  for (const p of next) {
    const old = before.get(p.id);
    if (!old) {
      out.joined.push(p);
      continue;
    }
    before.delete(p.id);
    if (!sameList(old.frameIds, p.frameIds)) out.moved.push(p);
    if ((old.status ?? "active") !== (p.status ?? "active")) out.status.push(p);
  }
  out.left.push(...before.values());
  return out;
}

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined) => {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/**
 * Checks and copies a presence list. A participant with no id, no label, a kind other than `human` or `agent`, or a
 * repeated id is dropped. A cursor that is not two finite numbers is dropped. The input is never kept or changed.
 */
export function normalisePresence(list: readonly Participant[] | null | undefined): Participant[] {
  const out: Participant[] = [];
  const seen = new Set<string>();
  for (const p of list ?? []) {
    if (!p || typeof p.id !== "string" || !p.id || seen.has(p.id) || typeof p.label !== "string" || (p.kind !== "human" && p.kind !== "agent")) continue;
    seen.add(p.id);
    const copy: Participant = { id: p.id, label: p.label, kind: p.kind, color: typeof p.color === "string" && p.color ? p.color : "currentColor", status: p.status === "resting" ? "resting" : "active" };
    if (p.frameIds?.length) copy.frameIds = p.frameIds.filter((id) => typeof id === "string");
    if (p.cursor && Number.isFinite(p.cursor.x) && Number.isFinite(p.cursor.y)) copy.cursor = { x: p.cursor.x, y: p.cursor.y };
    if (typeof p.since === "number") copy.since = p.since;
    out.push(copy);
  }
  return out;
}

/* ------------------------------------------------------------ cursor glide */

/** How a resting participant is drawn. `dashed`, the default, uses a dashed line at lower opacity. `faded` a solid one at lower opacity. `none` draws it like everyone else. Every style says "resting" on the chip. */
export type RestingStyle = "dashed" | "faded" | "none";

/** What each resting style does: the opacity of outlines and cursors, of chips, and the dash, if any. */
export const RESTING_STYLES: Record<RestingStyle, { alpha: number; chipAlpha: number; dash: number[]; chipDash: number[] }> = {
  dashed: { alpha: 0.55, chipAlpha: 0.7, dash: [6, 4], chipDash: [4, 3] },
  faded: { alpha: 0.4, chipAlpha: 0.6, dash: [], chipDash: [] },
  none: { alpha: 1, chipAlpha: 1, dash: [], chipDash: [] },
};

/** A cursor on its way from one world point to another. */
export type CursorGlide = { fromX: number; fromY: number; toX: number; toY: number; start: number; ms: number };

/** Ease out: fast at first, slow at the end. Pure. */
export const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

/**
 * Where a gliding cursor is at time `now`, and whether it has arrived. A glide of 0 ms has always arrived. Pure.
 *
 * @example
 * glideAt({ fromX: 0, fromY: 0, toX: 100, toY: 0, start: 0, ms: 300 }, 150) // { x: 87.5, y: 0, done: false }
 */
export function glideAt(g: CursorGlide, now: number): { x: number; y: number; done: boolean } {
  const t = g.ms > 0 ? (now - g.start) / g.ms : 1;
  if (t >= 1) return { x: g.toX, y: g.toY, done: true };
  const e = easeOut(t);
  return { x: g.fromX + (g.toX - g.fromX) * e, y: g.fromY + (g.toY - g.fromY) * e, done: false };
}

/* ----------------------------------------------------------------- layout */

/** An outline round one frame, in screen pixels. `ring` counts the participants already drawn round that frame. */
export type PresenceOutline = { participant: Participant; frameId: string; x: number; y: number; w: number; h: number; ring: number };
/** A label chip, its top left corner in screen pixels. `slot` counts the chips already placed on that frame. */
export type PresenceChip = { participant: Participant; frameId: string; x: number; y: number; slot: number };
/** A participant who is out of view, pinned to the nearest edge. `angle` points from the centre of the view toward them, in radians. */
export type PresenceEdge = { participant: Participant; x: number; y: number; angle: number };
/** A cursor in view, in screen pixels. `chip` is true when the cursor carries the label: when the participant has no chip on a frame in view, or is resting. */
export type PresenceCursor = { participant: Participant; x: number; y: number; chip: boolean };

/** Everything the presence layer draws for one camera. */
export type PresenceLayout = { outlines: PresenceOutline[]; chips: PresenceChip[]; edges: PresenceEdge[]; cursors: PresenceCursor[] };

/** The inset of an edge indicator from the viewport edge, in screen pixels. */
export const EDGE_INSET = 20;

/**
 * Works out what the presence layer draws for a camera, in screen pixels. Pure, and linear in the number of
 * participants and the frames they name, never in the number of frames on the canvas.
 *
 * - A frame a participant works on gets an outline if it is in view.
 * - The participant's chip sits above the first of their frames in view. With none in view but a cursor in view, it
 *   sits by the cursor.
 * - A participant with frames or a cursor but nothing of them in view is pinned to the nearest viewport edge, in the
 *   direction of the middle of what they work on.
 */
export function layoutPresence(participants: readonly Participant[], frames: FrameLookup, cam: Camera, viewport: { w: number; h: number }): PresenceLayout {
  const find = lookupOf(frames);
  const out: PresenceLayout = { outlines: [], chips: [], edges: [], cursors: [] };
  const view: Rect = { x: -cam.x / cam.z, y: -cam.y / cam.z, w: viewport.w / cam.z, h: viewport.h / cam.z };
  const rings = new Map<string, number>();
  const slots = new Map<string, number>();
  for (const p of participants) {
    const own: Rect[] = [];
    let chipOn: string | null = null;
    for (const id of p.frameIds ?? []) {
      const r = find(id);
      if (!r) continue;
      own.push(r);
      if (!intersects(r, view)) continue;
      const ring = rings.get(id) ?? 0;
      rings.set(id, ring + 1);
      const x = r.x * cam.z + cam.x;
      const y = r.y * cam.z + cam.y;
      out.outlines.push({ participant: p, frameId: id, x, y, w: r.w * cam.z, h: r.h * cam.z, ring });
      if (chipOn === null) {
        chipOn = id;
        const slot = slots.get(id) ?? 0;
        slots.set(id, slot + 1);
        out.chips.push({ participant: p, frameId: id, x: x + r.w * cam.z, y, slot });
      }
    }
    let cursorShown = false;
    if (p.cursor) {
      const sx = p.cursor.x * cam.z + cam.x;
      const sy = p.cursor.y * cam.z + cam.y;
      if (sx >= 0 && sy >= 0 && sx <= viewport.w && sy <= viewport.h) {
        cursorShown = true;
        out.cursors.push({ participant: p, x: sx, y: sy, chip: chipOn === null || p.status === "resting" });
      }
    }
    if (chipOn !== null || cursorShown) continue;
    /* Nothing of theirs is in view. Point at what they work on, or at their cursor. */
    let tx: number;
    let ty: number;
    if (own.length) {
      const u = unionRects(own);
      tx = (u.x + u.w / 2) * cam.z + cam.x;
      ty = (u.y + u.h / 2) * cam.z + cam.y;
    } else if (p.cursor) {
      tx = p.cursor.x * cam.z + cam.x;
      ty = p.cursor.y * cam.z + cam.y;
    } else continue;
    out.edges.push({ participant: p, ...edgePoint(tx, ty, viewport) });
  }
  return out;
}

/** Where a line from the middle of the viewport toward a point off screen meets the edge, inset a little. Pure. */
export function edgePoint(tx: number, ty: number, viewport: { w: number; h: number }): { x: number; y: number; angle: number } {
  const cx = viewport.w / 2;
  const cy = viewport.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  const angle = Math.atan2(dy, dx);
  const hw = Math.max(1, cx - EDGE_INSET);
  const hh = Math.max(1, cy - EDGE_INSET);
  const k = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  const s = Number.isFinite(k) ? Math.min(1, k) : 0;
  return { x: clamp(cx + dx * s, EDGE_INSET, viewport.w - EDGE_INSET), y: clamp(cy + dy * s, EDGE_INSET, viewport.h - EDGE_INSET), angle };
}

/* ------------------------------------------------------------------ drawing */

/** The colours the presence layer needs from the far canvas's colours: chip fill and chip text. */
export type PresenceColors = { surface: string; label: string };

const FONT = "600 14px system-ui, -apple-system, 'Segoe UI', sans-serif";
const CHIP_H = 24;
const BADGE = 10;
const OUTLINE_GAP = 5;
const RING_STEP = 4;

/**
 * Draws presence on one canvas over the viewport, in screen pixels. Made by the engine the first time a presence
 * list is not empty, and removed again when it is empty, so a canvas with no presence has no element and no cost.
 */
export class PresenceLayer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private resolved = new Map<string, string>();
  private w = 0;
  private h = 0;
  private dpr = 1;
  /** Drawings made, for tests and stats. */
  draws = 0;

  constructor(doc: Document) {
    this.canvas = doc.createElement("canvas");
    this.canvas.className = "ic-presence";
    this.canvas.setAttribute("aria-hidden", "true");
    this.ctx = this.canvas.getContext("2d");
  }

  resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  /** Forgets the colours read from CSS, so the next drawing reads them again. After a theme change. */
  forgetColors() {
    this.resolved.clear();
  }

  /** A colour the canvas can use. A custom property, or anything with `var(`, is read through the element's computed style. */
  color(value: string): string {
    let c = this.resolved.get(value);
    if (c !== undefined) return c;
    c = value;
    const css = value.startsWith("--") ? `var(${value})` : value;
    if (css.includes("var(") && typeof getComputedStyle === "function") {
      this.canvas.style.color = css;
      c = getComputedStyle(this.canvas).color || value;
      this.canvas.style.color = "";
    }
    this.resolved.set(value, c);
    return c;
  }

  /** How resting participants are drawn. Set by the engine from its `restingStyle` option. */
  resting: RestingStyle = "dashed";

  draw(layout: PresenceLayout, colors: PresenceColors) {
    const { ctx, dpr } = this;
    const rs = RESTING_STYLES[this.resting];
    this.draws++;
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.font = FONT;
    ctx.textBaseline = "middle";

    for (const o of layout.outlines) {
      const quiet = o.participant.status === "resting";
      const gap = OUTLINE_GAP + o.ring * RING_STEP;
      ctx.globalAlpha = quiet ? rs.alpha : 1;
      ctx.strokeStyle = this.color(o.participant.color);
      ctx.lineWidth = quiet && rs.dash.length ? 1.5 : 2;
      ctx.setLineDash(quiet ? rs.dash : []);
      ctx.strokeRect(o.x - gap, o.y - gap, o.w + gap * 2, o.h + gap * 2);
    }
    ctx.setLineDash([]);

    for (const c of layout.cursors) this.cursor(c.participant, c.x, c.y, colors, c.chip);

    /* Chips sit above the top right corner of their frame, right aligned, the second one to the left of the first. */
    const offsets = new Map<string, number>();
    for (const c of layout.chips) {
      const text = chipText(c.participant);
      const width = this.chipWidth(text);
      const used = offsets.get(c.frameId) ?? 0;
      offsets.set(c.frameId, used + width + 6);
      const gap = OUTLINE_GAP;
      this.chip(c.participant, text, Math.max(2, c.x + gap - used - width), Math.max(2, c.y - gap - CHIP_H - 4), colors);
    }

    /* Edge chips that would cover each other are moved along their edge until they do not. */
    const placed: Rect[] = [];
    for (const e of layout.edges) {
      const text = chipText(e.participant);
      const width = this.chipWidth(text) + 14;
      /* The chip stays inside the viewport. A small arrow on the chip points the way. */
      const maxX = Math.max(4, this.w - width - 4);
      const maxY = Math.max(4, this.h - CHIP_H - 4);
      let x = clamp(e.x - width / 2, 4, maxX);
      let y = clamp(e.y - CHIP_H / 2, 4, maxY);
      const sideways = e.y <= EDGE_INSET + 1 || e.y >= this.h - EDGE_INSET - 1;
      for (let tries = 0; tries < 12 && placed.some((r) => intersects(r, { x: x - 3, y: y - 3, w: width + 6, h: CHIP_H + 6 })); tries++) {
        const k = (tries >> 1) + 1;
        const sign = tries % 2 ? -1 : 1;
        if (sideways) x = clamp(e.x - width / 2 + sign * k * (width / 2 + 8), 4, maxX);
        else y = clamp(e.y - CHIP_H / 2 + sign * k * (CHIP_H + 6), 4, maxY);
      }
      placed.push({ x, y, w: width, h: CHIP_H });
      this.chip(e.participant, text, x, y, colors, e.angle);
    }
    ctx.globalAlpha = 1;
  }

  private chipWidth(text: string): number {
    return Math.ceil(this.ctx!.measureText(text).width) + BADGE + 22;
  }

  private chip(p: Participant, text: string, x: number, y: number, colors: PresenceColors, arrow?: number) {
    const ctx = this.ctx!;
    const quiet = p.status === "resting";
    const rs = RESTING_STYLES[this.resting];
    const colour = this.color(p.color);
    const w = this.chipWidth(text) + (arrow === undefined ? 0 : 14);
    ctx.globalAlpha = quiet ? rs.chipAlpha : 1;
    ctx.fillStyle = colors.surface;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.setLineDash(quiet ? rs.chipDash : []);
    roundRect(ctx, x, y, w, CHIP_H, 6);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    badge(ctx, p.kind, x + 8 + BADGE / 2, y + CHIP_H / 2, colour);
    ctx.fillStyle = colors.label;
    ctx.fillText(text, x + 14 + BADGE, y + CHIP_H / 2 + 1);
    if (arrow !== undefined) {
      /* A small triangle at the end of the chip, turned toward the participant. */
      const ax = x + w - 10;
      const ay = y + CHIP_H / 2;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(arrow);
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(5, 0);
      ctx.lineTo(-3, -4.5);
      ctx.lineTo(-3, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  private cursor(p: Participant, x: number, y: number, colors: PresenceColors, label: boolean) {
    const ctx = this.ctx!;
    ctx.globalAlpha = p.status === "resting" ? RESTING_STYLES[this.resting].alpha : 1;
    /* An arrow pointer, filled with the participant's colour, with a rim in the chip colour so it reads on any screen. */
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + 17);
    ctx.lineTo(x + 4.5, y + 13);
    ctx.lineTo(x + 8, y + 20);
    ctx.lineTo(x + 11, y + 18.5);
    ctx.lineTo(x + 7.5, y + 11.5);
    ctx.lineTo(x + 13, y + 11.5);
    ctx.closePath();
    ctx.fillStyle = this.color(p.color);
    ctx.strokeStyle = colors.surface;
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (label) this.chip(p, chipText(p), x + 14, y + 16, colors);
  }
}

/** The text of a participant's chip: the label, and the status when resting, so it is not told by opacity alone. */
export function chipText(p: Participant): string {
  return p.status === "resting" ? `${p.label}, resting` : p.label;
}

/** A circle for a human, a diamond for an agent. */
function badge(ctx: CanvasRenderingContext2D, kind: Participant["kind"], cx: number, cy: number, colour: string) {
  const r = BADGE / 2;
  ctx.fillStyle = colour;
  ctx.beginPath();
  if (kind === "agent") {
    ctx.moveTo(cx, cy - r - 1);
    ctx.lineTo(cx + r + 1, cy);
    ctx.lineTo(cx, cy + r + 1);
    ctx.lineTo(cx - r - 1, cy);
    ctx.closePath();
  } else ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* -------------------------------------------------------------- announcing */

/** Options for {@link presenceMessages}. */
export type PresenceMessageOptions = {
  /** The name of a frame, for "X is working on Y". Defaults to the id. */
  frameName?: (id: string) => string | undefined;
};

/** One thing to announce about one participant. `topic` lets a newer note about the same thing replace an older one. */
export type PresenceNote = { id: string; topic: "join" | "leave" | "work" | "status"; text: string };

/**
 * The notes a screen reader hears for a change: joins, leaves, "X is working on Y" and resting. Cursor moves are
 * never announced. Pure.
 */
export function presenceNotes(change: PresenceChange, options: PresenceMessageOptions = {}): PresenceNote[] {
  const name = (id: string) => options.frameName?.(id) ?? id;
  const out: PresenceNote[] = [];
  const work = (p: Participant) => {
    if (p.frameIds?.length) out.push({ id: p.id, topic: "work", text: `${p.label} is working on ${listNames(p.frameIds.map(name))}.` });
  };
  for (const p of change.joined) {
    out.push({ id: p.id, topic: "join", text: p.kind === "agent" ? `${p.label}, an agent, joined.` : `${p.label} joined.` });
    work(p);
  }
  for (const p of change.left) out.push({ id: p.id, topic: "leave", text: `${p.label} left.` });
  for (const p of change.moved) work(p);
  for (const p of change.status) out.push({ id: p.id, topic: "status", text: p.status === "resting" ? `${p.label} is resting.` : `${p.label} is back.` });
  return out;
}

/** The sentences of {@link presenceNotes}, as plain strings. Pure. */
export function presenceMessages(change: PresenceChange, options: PresenceMessageOptions = {}): string[] {
  return presenceNotes(change, options).map((n) => n.text);
}

function listNames(names: string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}
