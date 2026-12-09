import { RefreshGate } from "./refresh.js";
import { MAX_ZOOM, MIN_ZOOM, clamp, fitRect, lerpCamera, screenToWorld, unionRects, viewRect, worldToScreen, zoomAt } from "./camera.js";
import { FarRenderer, LABEL_MIN_WIDTH, type FarColors, type FarFrame } from "./far-renderer.js";
import { LodScheduler } from "./lod.js";
import { autoProvider } from "./pictures/auto.js";
import { loadScreenshot } from "./pictures/screenshot.js";
import { PLAIN_MEMORY, type CaptureTimings, type Picture, type PictureProvider } from "./pictures/types.js";
import { neighbourIndex, type Direction } from "./layout.js";
import { PresenceLayer, diffPresence, glideAt, type CursorGlide, type RestingStyle, followCamera, framesToCamera, layoutPresence, normalisePresence, pointCamera, type FollowReason, type Participant, type PresenceChange } from "./presence.js";
import { GridIndex } from "./spatial.js";
import { DEFAULT_INPUT, DEFAULT_KEYS, DEFAULT_LOD, type Camera, type FrameSpec, type InputConfig, type InputPatch, type KeyAction, type KeyMap, type LodConfig, type Rect, type Tier, type Tool } from "./types.js";

/** The default for `farZoomSlack`: the far canvas is drawn again once the zoom has changed by this factor. */
const FAR_ZOOM_SLACK = 1.12;

/** The height in screen pixels, above a frame, that counts as its name label. */
const LABEL_BAND = 26;

/** How long, in milliseconds, a scroll zoom takes to cover most of the way to where the scrolling asked for. */
const ZOOM_GLIDE_MS = 70;
/** A glide ends once the zoom is within this much (in log space, about a tenth of a percent) of its goal. */
const ZOOM_GLIDE_DONE = 0.001;

/** The preloader shows only if the first view takes longer than this, in milliseconds. A quick load shows nothing in between. */
const REVEAL_SHOW_AFTER_MS = 150;
/** Once the preloader is on show it stays at least this long, so it never flashes. */
const REVEAL_MIN_SHOWN_MS = 300;
/** The longest the canvas is held back for the first view, in milliseconds. A fail-safe, not an expected wait. */
const REVEAL_TIMEOUT_MS = 12000;
/** How the first view is made: screens pictured together, pictures in progress, screens mounted at once. */
const REVEAL_GROUP = 20;
const REVEAL_CONCURRENCY = 2;
const REVEAL_STAGING = 60;
/** How long the reveal's own fade lasts, in milliseconds. The attribute that drives it stays that long. */
const REVEAL_FADE_MS = 200;

/** How long following takes to glide to a participant's frames, in milliseconds. */
const FOLLOW_MS = 420;
/** Screen pixels kept round a followed participant's frames. */
const FOLLOW_PADDING = 64;

/** Fields of {@link LodConfig} that count something. They are rounded to whole numbers. */
const LOD_COUNTS = ["maxLive", "maxParked", "maxThumbs", "maxPreviews", "mountsStill", "mountsMoving", "evictionsPerFrame", "stagingMax", "stagingPerFrame", "stagingGroup", "captureConcurrency", "fileLoadsMax"] as const;
/** Counts that stop all picture work at zero, so they never go below one. */
const LOD_AT_LEAST_ONE = new Set<string>(["stagingMax", "stagingGroup", "captureConcurrency", "fileLoadsMax"]);

/** A frame as the engine holds it: the spec, plus its tier and its pictures. Read it, do not write to it. */
export type EngineFrame = FarFrame &
  FrameSpec & {
  index: number;
  tier: Tier;
  /** The host element, while the frame is mounted. */
  el: HTMLElement | null;
  /** When the frame last became live. Oldest parked frames are evicted first. */
  lastLiveAt: number;
  /** True when the picture no longer shows what the screen looks like. */
  dirty: boolean;
  capturing: boolean;
  /** True once a picture has been taken at least once. */
  captured: boolean;
  /** True once somebody has used the screen. Its build-time screenshot, if it has one, is then out of date. */
  touched: boolean;
  /** True if the frame's build-time screenshot could not be loaded. */
  staticFailed: boolean;
  /** The picture a host supplied with `setFramePicture`, which beats the frame's own `picture`. An address. */
  supplied: string | null;
  /** An address made from a supplied Blob, to be revoked when it is replaced. */
  objectUrl: string | null;
  /** True if the last attempt at a picture failed. */
  failed: boolean;
  prio: number;
  /** The picture scale this frame is mounted for, or 0 for the full one. Set by the engine, cleared once taken. */
  want: number;
};

/** Where a frame move is. `move` while a gesture runs, `end` when it is done, `cancel` when it was called off and the frame is back where it started. */
export type FrameMovePhase = "move" | "end" | "cancel";

/** The three sizes of one frame's picture, as {@link CanvasEngine.store} makes them. */
type Sizes = { tiny: Picture; thumb: Picture | null; preview: Picture | null };

/** One frame the view layer must keep mounted, and how. */
export type MountedFrame = { id: string; index: number; mode: "live" | "parked" | "staging" };

/** What the view layer must render. A new object each time it changes, so it can be compared by identity. */
export type Structure = { version: number; mounted: MountedFrame[] };

/** Options for {@link createCanvas}. Every one is optional. */
export type EngineOptions = {
  /** Budgets and thresholds. Anything left out comes from {@link DEFAULT_LOD}: 24 live, 24 parked. */
  lod?: Partial<LodConfig>;
  /** How pictures are made. Defaults to {@link autoProvider}: HTML in Canvas where the browser has it, SVG elsewhere. */
  provider?: PictureProvider;
  /** Colours for the far canvas. Can be changed later with `setColors`. */
  colors?: Partial<FarColors>;
  /** Called when a picture could not be made. The frame stays a placeholder. */
  onPictureError?: (frame: FrameSpec, error: unknown) => void;
  /**
   * When the live layer carries `will-change: transform`.
   * `gesture`: only while the camera moves, so the browser redraws sharp once it stops.
   */
  willChange?: "gesture" | "always" | "never";
  /** Take a picture of every frame in the background, nearest first. Defaults to true. */
  warmup?: boolean;
  /** `floating` (the default) keeps DOM coordinates small by moving the origin near the view. */
  origin?: "fixed" | "floating";
  /**
   * True to jump instead of gliding: no camera tween and no glide after a drag.
   * Left out, the engine follows the `prefers-reduced-motion` setting and keeps following it if it changes.
   */
  reducedMotion?: boolean;
  /** Smallest zoom. Defaults to 0.02, which is 2%. */
  minZoom?: number;
  /** Largest zoom. Defaults to 64, which is 6,400%. */
  maxZoom?: number;
  /** How pointer, wheel and keys move the camera. Anything left out comes from {@link DEFAULT_INPUT}. */
  input?: InputPatch;
  /** Highest device pixel ratio the far canvas is drawn at. A lower cap saves memory and drawing time on dense screens. 0, the default, means no cap. */
  maxPixelRatio?: number;
  /** False to hide the far canvas and stop drawing it. Only live screens are then seen. For measuring what it costs. Defaults to true. */
  farLayer?: boolean;
  /** How pictures are smoothed when the far canvas scales them. `auto`, the default, is low while moving and high once settled. */
  pictureSmoothing?: "auto" | "high" | "low" | "off";
  /** The far canvas is drawn again once the zoom has changed by this factor since its last drawing. Defaults to 1.12. */
  farZoomSlack?: number;
  /**
   * True, the default, hides a staging frame with `content-visibility: hidden`, so it is never laid out or
   * painted. False hides it with `visibility: hidden`, so it is laid out like any other. For measuring the saving.
   */
  contentVisibility?: boolean;
  /**
   * How the first view appears. `preloader` holds the canvas back behind a short, calm loader while the engine
   * makes the first view's pictures (the smallest size the view needs, the screens in view before the rest, in
   * big groups), then shows every screen in view with its real picture in one step. The loader appears only if
   * that takes more than 150 ms and then stays at least 300 ms. `progressive`, the default, shows each picture
   * as it lands. Needs `warmup` and `farLayer`, and applies when frames are set.
   */
  reveal?: "preloader" | "progressive";
  /**
   * How long a presence cursor takes to glide to a new position, in milliseconds, easing out. Defaults to 300. 0, or
   * reduced motion, makes it jump. The engine asks for animation frames only while a cursor is gliding.
   */
  cursorGlideMs?: number;
  /**
   * How a resting participant is drawn. `dashed`, the default, draws a dashed line at lower opacity. `faded` a solid
   * one at lower opacity. `none` draws them like everyone else. Every style says "resting" on the chip, and a
   * resting participant's cursor stops where it is.
   */
  restingStyle?: RestingStyle;
};

/**
 * What {@link CanvasEngine.reconfigure} takes. The same as {@link EngineOptions}, except that `reducedMotion`
 * can be null to go back to following the system setting.
 */
export type EngineReconfigure = Omit<EngineOptions, "reducedMotion" | "colors" | "onPictureError"> & { reducedMotion?: boolean | null };

/** Every setting the engine is running with. What {@link CanvasEngine.getOptions} returns. */
export type EngineSettings = {
  lod: LodConfig;
  input: InputConfig;
  /** The name of the picture provider. The default provider reports the one it is using right now. */
  provider: string;
  minZoom: number;
  maxZoom: number;
  willChange: "gesture" | "always" | "never";
  warmup: boolean;
  origin: "fixed" | "floating";
  /** True when the camera jumps instead of gliding. */
  reducedMotion: boolean;
  /** True when `reducedMotion` follows the system setting. */
  followsSystemMotion: boolean;
  maxPixelRatio: number;
  farLayer: boolean;
  pictureSmoothing: "auto" | "high" | "low" | "off";
  farZoomSlack: number;
  contentVisibility: boolean;
  reveal: "preloader" | "progressive";
  cursorGlideMs: number;
  restingStyle: RestingStyle;
};

/** Counters for tuning budgets and for benchmarks. Not needed to use the canvas. */
export type EngineStats = {
  frames: number;
  live: number;
  parked: number;
  staging: number;
  pictures: number;
  thumbs: number;
  previews: number;
  placeholders: number;
  pictureBytes: number;
  captures: number;
  captureMsAvg: number;
  captureMsP95: number;
  serializeMsAvg: number;
  decodeMsAvg: number;
  drawMsAvg: number;
  svgBytesAvg: number;
  promotions: number;
  demotions: number;
  evictions: number;
  warm: boolean;
  warmMs: number | null;
  /** True once the first view has been shown. Always true with `reveal: "progressive"`. */
  revealed: boolean;
  /** Milliseconds from the frames being set to the reveal, or null before it. */
  revealMs: number | null;
  /** True if the preloader was on show at any point of the last first view. */
  preloaderShown: boolean;
  /** True while a frame is scheduled, a picture is being taken, or a live screen has not painted yet. */
  busy: boolean;
  moving: boolean;
  zoom: number;
  drawn: { pictures: number; placeholders: number; labels: number };
  tickMsAvg: number;
  tickMsMax: number;
  /** Engine frames since the counters were last reset, and how many of them drew the far canvas again. */
  engineFrames: number;
  farDraws: number;
  /** Pictures being made right now. */
  capturesInFlight: number;
  /** Frames waiting for a picture: staging frames, and frames the background pass has still to reach. */
  pictureQueue: number;
  /** Participants in the presence list. */
  presence: number;
  /** Times the presence layer was drawn since the counters were last reset. Zero while there is no presence. */
  presenceDraws: number;
  /** The participant the camera follows, or null. */
  following: string | null;
};

/**
 * The engine. No framework. It owns the camera, decides how alive every frame is, and draws the far layer.
 *
 * A view layer asks `getStructure()` which frames to mount, and tells the engine the element of each one with
 * `attach`. The engine never renders a screen itself. `@open-infinite-canvas/react` is one view layer and
 * {@link mountCanvas} is another, in plain DOM.
 *
 * Make one with {@link createCanvas}.
 */
export class CanvasEngine {
  /** The level of detail settings in force. Change them with {@link CanvasEngine.reconfigure}. */
  readonly cfg: LodConfig;
  /** The input settings in force. Read by the input handlers on every event. Change them with {@link CanvasEngine.reconfigure}. */
  readonly input: InputConfig;
  /** Every frame, in the order they were given. */
  readonly frames: EngineFrame[] = [];
  private byId = new Map<string, EngineFrame>();
  private index = new GridIndex();
  private far: FarRenderer | null = null;
  private viewport: HTMLElement | null = null;
  private world: HTMLElement | null = null;
  private provider: PictureProvider;
  private opts: Required<Pick<EngineOptions, "willChange" | "warmup" | "origin" | "minZoom" | "maxZoom" | "maxPixelRatio" | "farLayer" | "pictureSmoothing" | "farZoomSlack" | "contentVisibility" | "reveal" | "cursorGlideMs" | "restingStyle">>;
  private lod: LodScheduler<EngineFrame>;
  private reduced = false;
  private motionQuery: MediaQueryList | null = null;
  private onMotionChange = () => {
    this.reduced = !!this.motionQuery?.matches;
  };
  private colors: Partial<FarColors> | undefined;
  private onPictureError: EngineOptions["onPictureError"];

  private cam: Camera = { x: 0, y: 0, z: 1 };
  private vw = 1;
  private vh = 1;
  private dpr = 1;
  private originX = 0;
  private originY = 0;

  private visible: number[] = [];
  private visibleCount = 0;
  private staging = new Set<number>();
  private thumbs = new Set<number>();
  private previews = new Set<number>();
  private selected = -1;

  private raf = 0;
  private moving = false;
  private settleTimer = 0;
  private tween = 0;
  /** Where a scroll zoom is heading, and the screen point it keeps still. Null when no zoom is gliding. */
  private zoomGoal: { z: number; sx: number; sy: number } | null = null;
  private lastFrameAt = 0;
  private lastFrameMs = 0;
  /** The camera the far canvas was last drawn for, and whether what it shows has changed since. */
  private farCam: Camera | null = null;
  private farDirty = true;
  private farDraws = 0;
  private frameCount = 0;
  private structure: Structure = { version: 0, mounted: [] };
  private listeners = new Set<() => void>();
  private settleListeners = new Set<(cam: Camera) => void>();
  private cameraListeners = new Set<(cam: Camera) => void>();
  /** The camera the camera listeners last heard. */
  private heardCam: Camera | null = null;
  private moveListeners = new Set<(id: string, pos: { x: number; y: number }, phase: FrameMovePhase) => void>();
  private toolListeners = new Set<(tool: Tool) => void>();
  private scratch: number[] = [];
  private capturesInFlight = 0;
  private staticInFlight = 0;
  /** Frames whose pictures are being made again. They keep their old pictures until the new ones are ready. */
  private refresh = new RefreshGate<Sizes>();
  /** Counts the times every picture was thrown out of date. A picture made for an earlier round is not kept. */
  private round = 0;
  private warmOrder: number[] = [];
  private warmCursor = 0;
  private warmStart = 0;
  private warmDone: number | null = null;
  /** `loading`: the canvas is held back and the first view is made. `holding`: made, kept back until the preloader has been seen long enough. `off`: shown. */
  private revealPhase: "off" | "loading" | "holding" = "off";
  private revealMs: number | null = null;
  private revealStart = 0;
  private preloaderShown = false;
  private revealTimer = 0;
  private holdTimer = 0;
  private showTimer = 0;
  private fadeTimer = 0;
  private revealListeners = new Set<(phase: "loading" | "shown" | "ready") => void>();
  /** Screens to bring to the sharper sizes once the first view is shown, nearest the view first. */
  private upgrades: { i: number; scale: number }[] | null = null;
  private upgradeCursor = 0;
  private resizeObserver: ResizeObserver | null = null;
  private destroyed = false;

  /** The presence list, as the host last set it, checked and copied. Empty by default. */
  private presence: Participant[] = [];
  /** Made the first time the list is not empty, and dropped when it is empty again. */
  private presenceLayer: PresenceLayer | null = null;
  private presenceDirty = false;
  /** The camera the presence layer was last drawn for. */
  private presenceCam: Camera | null = null;
  private presenceDraws = 0;
  private presenceListeners = new Set<(list: Participant[], change: PresenceChange) => void>();
  /** The participant the camera follows, or null. */
  private followId: string | null = null;
  private followRaf = 0;
  private followListeners = new Set<(id: string | null, reason: FollowReason) => void>();
  /** Where each participant's cursor is drawn, in world coordinates. It trails the host's cursor while it glides. */
  private cursorShown = new Map<string, { x: number; y: number }>();
  /** The cursors gliding right now. While it is not empty the engine asks for animation frames, and not otherwise. */
  private glides = new Map<string, CursorGlide>();

  private captureMs: number[] = [];
  private captureParts = { serialize: 0, decode: 0, draw: 0, svg: 0 };
  private tickMs = { sum: 0, n: 0, max: 0 };

  constructor(options: EngineOptions = {}) {
    this.cfg = normaliseLod({ ...DEFAULT_LOD, ...options.lod });
    this.input = normaliseInput({ ...DEFAULT_INPUT, ...options.input, keys: mergeKeys(DEFAULT_KEYS, options.input?.keys) });
    this.provider = options.provider ?? autoProvider();
    this.colors = options.colors;
    this.onPictureError = options.onPictureError;
    this.opts = {
      willChange: options.willChange ?? "gesture",
      warmup: options.warmup ?? true,
      origin: options.origin ?? "floating",
      minZoom: options.minZoom ?? MIN_ZOOM,
      maxZoom: options.maxZoom ?? MAX_ZOOM,
      maxPixelRatio: Math.max(0, options.maxPixelRatio ?? 0),
      farLayer: options.farLayer ?? true,
      pictureSmoothing: options.pictureSmoothing ?? "auto",
      farZoomSlack: Math.max(1.01, options.farZoomSlack ?? FAR_ZOOM_SLACK),
      contentVisibility: options.contentVisibility ?? true,
      reveal: options.reveal ?? "progressive",
      cursorGlideMs: Math.max(0, options.cursorGlideMs ?? 300),
      restingStyle: restingStyleOf(options.restingStyle),
    };
    this.followSystemMotion(options.reducedMotion);
    this.lod = new LodScheduler(this.cfg, this.frames, {
      onPromote: (i, from) => {
        if (from === "staging") this.staging.delete(i);
        this.frames[i].liveShown = false;
      },
      onDemote: (i) => {
        this.frames[i].liveShown = false;
      },
      onEvict: (i) => {
        const f = this.frames[i];
        /* The last chance to record what the screen looked like. The copy is made now, the drawing happens later. */
        if (f.el && (f.dirty || !f.captured) && !f.capturing) void this.capture(i);
        return f.tiny || f.capturing ? "picture" : "placeholder";
      },
    });
  }

  /** True when the camera jumps instead of gliding. */
  get reducedMotion(): boolean {
    return this.reduced;
  }

  /** A fixed value, or undefined and null to follow the system setting from now on. */
  private followSystemMotion(value: boolean | null | undefined) {
    this.motionQuery?.removeEventListener?.("change", this.onMotionChange);
    this.motionQuery = null;
    if (typeof value === "boolean") {
      this.reduced = value;
      return;
    }
    this.reduced = false;
    if (typeof matchMedia === "function") {
      this.motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
      this.reduced = this.motionQuery.matches;
      this.motionQuery.addEventListener?.("change", this.onMotionChange);
    }
  }

  /**
   * Changes settings while the canvas runs. Only the fields given change. Each takes effect on the next engine
   * frame, and nothing is mounted again that does not have to be.
   *
   * - A new picture size or a new provider drops every picture, and they are taken again in the background.
   * - Smaller picture budgets trim the caches at once.
   * - New zoom limits pull the camera inside them.
   *
   * Out of range values are pulled into range: counts are whole numbers, `liveOutScale` is never above
   * `liveInScale`, and the three picture sizes stay in order.
   *
   * @example
   * engine.reconfigure({ lod: { maxLive: 8 }, input: { wheel: "zoom" }, reducedMotion: null });
   */
  reconfigure(patch: EngineReconfigure) {
    let repaint = false;
    if (patch.lod) {
      const before = { ...this.cfg };
      Object.assign(this.cfg, normaliseLod({ ...this.cfg, ...definedNumbers(patch.lod) }));
      const changed = (k: keyof LodConfig) => before[k] !== this.cfg[k];
      if (changed("tinyScale") || changed("thumbScale") || changed("previewScale")) this.invalidatePictures();
      if (changed("marginPx")) this.measure();
      if (changed("maxThumbs") || changed("maxPreviews")) this.trimPictures();
      repaint = true;
    }
    if (patch.input) {
      const tool = this.input.tool;
      Object.assign(this.input, normaliseInput({ ...this.input, ...stripUndefined(patch.input), keys: mergeKeys(this.input.keys, patch.input.keys) }));
      if (this.input.tool !== tool) this.toolChanged();
    }
    if (patch.minZoom !== undefined || patch.maxZoom !== undefined) {
      const lo = Math.max(1e-4, patch.minZoom ?? this.opts.minZoom);
      const hi = Math.max(lo, patch.maxZoom ?? this.opts.maxZoom);
      this.opts.minZoom = lo;
      this.opts.maxZoom = hi;
      if (this.cam.z < lo || this.cam.z > hi) {
        this.stopTween();
        this.moveTo(zoomAt(this.cam, this.cam.z, this.vw / 2, this.vh / 2, lo, hi));
      }
    }
    if (patch.willChange !== undefined) {
      this.opts.willChange = patch.willChange;
      if (this.world) this.world.style.willChange = patch.willChange === "always" || (patch.willChange === "gesture" && this.moving) ? "transform" : "auto";
    }
    if (patch.warmup !== undefined && patch.warmup !== this.opts.warmup) {
      this.opts.warmup = patch.warmup;
      if (patch.warmup) {
        this.warmDone = null;
        this.warmStart = performance.now();
        this.buildWarmOrder();
      }
      repaint = true;
    }
    if (patch.origin !== undefined && patch.origin !== this.opts.origin) {
      this.opts.origin = patch.origin;
      this.originX = 0;
      this.originY = 0;
      for (const f of this.frames) if (f.el) this.place(f);
      this.rebase();
      repaint = true;
    }
    if (patch.reducedMotion !== undefined) {
      this.followSystemMotion(patch.reducedMotion);
      if (this.reduced) this.stopTween();
    }
    if (patch.provider && patch.provider !== this.provider) {
      this.provider = patch.provider;
      this.invalidatePictures();
    }
    if (patch.maxPixelRatio !== undefined) {
      this.opts.maxPixelRatio = Math.max(0, patch.maxPixelRatio);
      this.measure();
      repaint = true;
    }
    if (patch.farLayer !== undefined) {
      this.opts.farLayer = patch.farLayer;
      if (this.far) this.far.canvas.style.visibility = patch.farLayer ? "" : "hidden";
      repaint = true;
    }
    if (patch.pictureSmoothing !== undefined) {
      this.opts.pictureSmoothing = patch.pictureSmoothing;
      repaint = true;
    }
    /* Read the next time frames are set. A first view already under way carries on. */
    if (patch.reveal !== undefined) this.opts.reveal = patch.reveal;
    if (patch.cursorGlideMs !== undefined && Number.isFinite(patch.cursorGlideMs)) this.opts.cursorGlideMs = Math.max(0, patch.cursorGlideMs);
    if (patch.restingStyle !== undefined && restingStyleOf(patch.restingStyle) !== this.opts.restingStyle) {
      this.opts.restingStyle = restingStyleOf(patch.restingStyle);
      this.presenceDirty = true;
      this.invalidate();
    }
    if (patch.farZoomSlack !== undefined) this.opts.farZoomSlack = Math.max(1.01, patch.farZoomSlack);
    if (patch.contentVisibility !== undefined) {
      this.opts.contentVisibility = patch.contentVisibility;
      this.viewport?.toggleAttribute("data-ic-no-cv", !patch.contentVisibility);
    }
    if (repaint) this.repaint();
  }

  /** Every setting the engine is running with, as plain data. */
  getOptions(): EngineSettings {
    return {
      lod: { ...this.cfg },
      input: { ...this.input, keys: cloneKeys(this.input.keys) },
      provider: this.provider.name,
      minZoom: this.opts.minZoom,
      maxZoom: this.opts.maxZoom,
      willChange: this.opts.willChange,
      warmup: this.opts.warmup,
      origin: this.opts.origin,
      reducedMotion: this.reduced,
      followsSystemMotion: this.motionQuery !== null,
      maxPixelRatio: this.opts.maxPixelRatio,
      farLayer: this.opts.farLayer,
      pictureSmoothing: this.opts.pictureSmoothing,
      farZoomSlack: this.opts.farZoomSlack,
      contentVisibility: this.opts.contentVisibility,
      reveal: this.opts.reveal,
      cursorGlideMs: this.opts.cursorGlideMs,
      restingStyle: this.opts.restingStyle,
    };
  }

  /** The cells of the spatial index that hold at least one frame, in world pixels. For debugging overlays. */
  debugCells(): Rect[] {
    return this.index.cellRects();
  }

  /* ------------------------------------------------------------------ setup */

  /**
   * Connects the engine to the page.
   *
   * @param viewport The element that clips the canvas and receives every gesture.
   * @param world An empty element inside the viewport. The view layer mounts screens into it and the engine transforms it.
   * @param canvas A canvas inside the viewport, before `world`. The engine draws pictures on it.
   */
  mount(viewport: HTMLElement, world: HTMLElement, canvas: HTMLCanvasElement) {
    this.viewport = viewport;
    this.world = world;
    this.far = new FarRenderer(canvas);
    if (this.colors) this.far.colors = { ...this.far.colors, ...this.colors };
    if (!this.opts.farLayer) canvas.style.visibility = "hidden";
    viewport.toggleAttribute("data-ic-no-cv", !this.opts.contentVisibility);
    viewport.dataset.icTool = this.input.tool;
    this.measure();
    this.resizeObserver = new ResizeObserver(() => {
      this.measure();
      this.invalidate();
    });
    this.resizeObserver.observe(viewport);
    if (this.opts.willChange === "always") world.style.willChange = "transform";
    if (this.presence.length) this.ensurePresenceLayer();
    this.invalidate();
  }

  /** Stops every timer and frees every picture. The engine cannot be used afterwards. */
  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.tween);
    clearTimeout(this.settleTimer);
    this.resizeObserver?.disconnect();
    this.motionQuery?.removeEventListener?.("change", this.onMotionChange);
    clearTimeout(this.revealTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.showTimer);
    clearTimeout(this.fadeTimer);
    this.revealListeners.clear();
    this.listeners.clear();
    this.settleListeners.clear();
    this.cameraListeners.clear();
    this.moveListeners.clear();
    this.toolListeners.clear();
    this.presenceListeners.clear();
    this.followListeners.clear();
    cancelAnimationFrame(this.followRaf);
    this.glides.clear();
    this.cursorShown.clear();
    this.dropPresenceLayer();
    for (const f of this.frames) {
      f.tiny?.bitmap.close();
      f.thumb?.bitmap.close();
      f.preview?.bitmap.close();
      if (f.objectUrl) URL.revokeObjectURL(f.objectUrl);
    }
  }

  private measure() {
    if (!this.viewport || !this.far) return;
    this.vw = Math.max(1, this.viewport.clientWidth);
    this.vh = Math.max(1, this.viewport.clientHeight);
    const dpr = window.devicePixelRatio || 1;
    this.dpr = this.opts.maxPixelRatio > 0 ? Math.min(dpr, this.opts.maxPixelRatio) : dpr;
    this.far.resize(this.vw, this.vh, this.dpr, this.cfg.marginPx);
    this.farDirty = true;
    if (this.presenceLayer) {
      this.presenceLayer.resize(this.vw, this.vh, this.dpr);
      this.presenceDirty = true;
    }
  }

  /** Changes the colours the far canvas draws with, for example after a theme change. */
  setColors(colors: Partial<FarColors>) {
    this.colors = { ...this.colors, ...colors };
    if (this.far) this.far.colors = { ...this.far.colors, ...colors };
    if (this.presenceLayer) {
      this.presenceLayer.forgetColors();
      this.presenceDirty = true;
    }
    this.repaint();
  }

  /** What the far canvas shows has changed. Draw it again on the next frame. */
  private repaint() {
    this.farDirty = true;
    this.invalidate();
  }

  /** Replaces every frame. Tiers and pictures start again. */
  setFrames(specs: readonly FrameSpec[]) {
    for (const f of this.frames) if (f.objectUrl) URL.revokeObjectURL(f.objectUrl);
    for (const f of this.frames) {
      f.tiny?.bitmap.close();
      f.thumb?.bitmap.close();
      f.preview?.bitmap.close();
    }
    for (const sizes of this.refresh.clear()) closeSizes(sizes);
    this.selected = -1;
    this.frames.length = 0;
    this.byId.clear();
    specs.forEach((s, index) => {
      const f: EngineFrame = {
        ...s,
        index,
        tier: "placeholder",
        el: null,
        tiny: null,
        thumb: null,
        preview: null,
        liveShown: false,
        lastLiveAt: 0,
        dirty: false,
        capturing: false,
        captured: false,
        touched: false,
        staticFailed: false,
        supplied: null,
        objectUrl: null,
        failed: false,
        prio: 0,
        want: 0,
      };
      this.frames.push(f);
      this.byId.set(s.id, f);
    });
    this.index.load(this.frames);
    this.lod.reset();
    this.staging.clear();
    this.thumbs.clear();
    this.previews.clear();
    this.warmOrder.length = 0;
    this.warmCursor = 0;
    this.warmDone = null;
    this.warmStart = performance.now();
    this.upgrades = null;
    this.presenceDirty = true;
    this.beginReveal();
    this.publish();
    this.repaint();
  }

  /**
   * Every picture is out of date, for example after a theme change. They are made again in the background, the
   * ones in view first. The old pictures stay on show until then, so nothing goes blank. The new ones for the
   * frames in view appear together.
   */
  invalidatePictures() {
    this.round++;
    for (const sizes of this.refresh.markAll(this.frames.filter((f) => f.tiny).map((f) => f.index))) closeSizes(sizes);
    for (const f of this.frames) {
      f.captured = false;
      f.dirty = false;
      f.failed = false;
    }
    this.warmOrder.length = 0;
    this.warmCursor = 0;
    this.warmDone = null;
    this.warmStart = performance.now();
    this.upgrades = null;
    this.repaint();
  }

  /** The frames in view, for the refresh gate. */
  private inView(): Set<number> {
    return new Set(Array.from({ length: this.visibleCount }, (_, n) => this.visible[n]));
  }

  /** Shows the new pictures the refresh gate has let go. */
  private show(list: [number, Sizes][]) {
    for (const [i, sizes] of list) this.keep(i, sizes, true);
    if (list.length) this.farDirty = true;
  }

  /** The nearest frame in view that waits for a new picture and is not mounted, or -1. */
  private nextStale(): number {
    let best = Infinity;
    let next = -1;
    for (let n = 0; n < this.visibleCount; n++) {
      const f = this.frames[this.visible[n]];
      if (!this.refresh.has(f.index) || f.el || f.capturing || f.failed || f.tier !== "picture") continue;
      const d = Math.hypot((f.x + f.w / 2) * this.cam.z + this.cam.x - this.vw / 2, (f.y + f.h / 2) * this.cam.z + this.cam.y - this.vh / 2);
      if (d < best) {
        best = d;
        next = f.index;
      }
    }
    return next;
  }

  /* ----------------------------------------------------------------- reveal */

  /** Calls back as the first view goes through `loading`, `shown` (the preloader is on screen) and `ready`. */
  onReveal(cb: (phase: "loading" | "shown" | "ready") => void) {
    this.revealListeners.add(cb);
    return () => this.revealListeners.delete(cb);
  }

  private emitReveal(phase: "loading" | "shown" | "ready") {
    for (const cb of this.revealListeners) cb(phase);
  }

  /** Holds the canvas back until the first view is complete. Does nothing when `reveal` is progressive. */
  private beginReveal() {
    clearTimeout(this.revealTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.showTimer);
    clearTimeout(this.fadeTimer);
    this.revealMs = null;
    this.preloaderShown = false;
    this.revealStart = performance.now();
    const on = this.opts.reveal === "preloader" && this.opts.warmup && this.opts.farLayer && this.frames.length > 0;
    this.revealPhase = on ? "loading" : "off";
    const v = this.viewport;
    if (!v) return;
    if (on) {
      v.dataset.icReveal = "loading";
      v.toggleAttribute("data-ic-still", this.reduced);
      v.setAttribute("aria-busy", "true");
      /* A screen that never gets a picture must not hold the canvas back for ever. */
      this.revealTimer = window.setTimeout(() => this.endReveal(), REVEAL_TIMEOUT_MS);
      this.showTimer = window.setTimeout(() => {
        if (this.revealPhase === "off") return;
        this.preloaderShown = true;
        this.emitReveal("shown");
      }, REVEAL_SHOW_AFTER_MS);
      this.emitReveal("loading");
    } else {
      delete v.dataset.icReveal;
      v.removeAttribute("aria-busy");
      if (this.opts.reveal === "preloader") this.revealMs = 0;
    }
  }

  /** Every screen in view has its picture. Shows the canvas now, or once the preloader has been on show long enough. */
  private finishLoading(now: number) {
    const waited = now - this.revealStart;
    /* The preloader fades in once the load has run for REVEAL_SHOW_AFTER_MS. From then on it stays a minimum time. */
    const hold = waited > REVEAL_SHOW_AFTER_MS ? REVEAL_SHOW_AFTER_MS + REVEAL_MIN_SHOWN_MS - waited : 0;
    if (hold > 0) {
      this.revealPhase = "holding";
      this.holdTimer = window.setTimeout(() => this.endReveal(), hold);
    } else this.endReveal();
  }

  /** Shows the canvas. One step: the far canvas is drawn with every picture first, then everything fades in together. */
  private endReveal() {
    if (this.revealPhase === "off") return;
    clearTimeout(this.revealTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.showTimer);
    this.revealPhase = "off";
    this.revealMs = performance.now() - this.revealStart;
    const v = this.viewport;
    if (this.far && this.opts.farLayer && this.farDirty) this.drawFar();
    if (v) {
      /* The preloader was on show if the load ran past the time it waits before fading in. */
      v.toggleAttribute("data-ic-pre", performance.now() - this.revealStart > REVEAL_SHOW_AFTER_MS);
      v.dataset.icReveal = "ready";
      v.removeAttribute("aria-busy");
      this.fadeTimer = window.setTimeout(() => {
        if (this.revealPhase === "off" && v.dataset.icReveal === "ready") {
          delete v.dataset.icReveal;
          v.removeAttribute("data-ic-pre");
        }
      }, REVEAL_FADE_MS + 60);
    }
    this.emitReveal("ready");
    this.invalidate();
  }

  /** True once every screen in view has its picture, or is live and painted. */
  private firstViewComplete(): boolean {
    for (let n = 0; n < this.visibleCount; n++) {
      const f = this.frames[this.visible[n]];
      if (!f.captured && !(f.tier === "live" && f.liveShown)) return false;
    }
    return true;
  }

  /** The smallest picture size the first view draws, so nothing sharper than that is made before the reveal. */
  private firstViewScale(): number {
    const { tinyScale, thumbScale, previewScale } = this.cfg;
    const need = (this.cam.z * this.dpr) / 1.1;
    return need <= tinyScale ? tinyScale : need <= thumbScale ? thumbScale : previewScale;
  }

  /* ----------------------------------------------------------------- camera */

  /** A copy of the current camera. */
  getCamera(): Camera {
    return { ...this.cam };
  }
  /** The viewport size in CSS pixels, and the device pixel ratio. */
  getViewport() {
    return { w: this.vw, h: this.vh, dpr: this.dpr };
  }
  /** The smallest rectangle that holds every frame. */
  getBounds(): Rect {
    return unionRects(this.frames);
  }

  /** Moves the camera at once, with no animation. */
  setCamera(cam: Camera) {
    if (this.followId) this.stopFollow("camera");
    this.stopTween();
    this.moveTo(cam);
  }

  private moveTo(cam: Camera) {
    const z = clamp(cam.z, this.opts.minZoom, this.opts.maxZoom);
    if (z === this.cam.z && cam.x === this.cam.x && cam.y === this.cam.y) return;
    this.cam = { x: cam.x, y: cam.y, z };
    this.startMoving();
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.settle(), this.cfg.settleMs);
    this.invalidate();
  }

  private startMoving() {
    if (this.moving) return;
    this.moving = true;
    if (this.world && this.opts.willChange === "gesture") this.world.style.willChange = "transform";
  }

  /** Pans by a distance in screen pixels. */
  panBy(dx: number, dy: number) {
    if (this.followId) this.stopFollow("camera");
    this.stopTween();
    this.moveTo({ x: this.cam.x + dx, y: this.cam.y + dy, z: this.cam.z });
  }

  /** Zooms to `z`, keeping the world point under the screen point (`sx`, `sy`) where it is. */
  zoomAtPoint(z: number, sx: number, sy: number) {
    if (this.followId) this.stopFollow("camera");
    this.stopTween();
    this.moveTo(zoomAt(this.cam, z, sx, sy, this.opts.minZoom, this.opts.maxZoom));
  }

  /**
   * Zooms toward `z` over a few frames, keeping the world point under the screen point (`sx`, `sy`) where it is.
   * Calls that arrive while a glide is running move its goal, so a stream of scroll steps becomes one smooth zoom
   * that comes to rest a moment after the last step. Zooms at once for anyone who asked for reduced motion.
   */
  zoomGlide(z: number, sx: number, sy: number) {
    if (this.followId) this.stopFollow("camera");
    if (this.reduced) {
      this.zoomAtPoint(z, sx, sy);
      return;
    }
    this.stopTween();
    this.zoomGoal = { z: clamp(z, this.opts.minZoom, this.opts.maxZoom), sx, sy };
    this.startMoving();
    clearTimeout(this.settleTimer);
    this.invalidate();
  }

  /** The zoom a glide is heading for, or the current zoom if none is running. */
  getZoomGoal(): number {
    return this.zoomGoal?.z ?? this.cam.z;
  }

  /** One frame of a glide. The camera has settled once it arrives, so the sharp drawing does not wait. */
  private stepZoomGlide() {
    const g = this.zoomGoal;
    if (!g) return;
    const left = Math.log(g.z / this.cam.z);
    const done = Math.abs(left) < ZOOM_GLIDE_DONE;
    const next = done ? g.z : this.cam.z * Math.exp(left * (1 - Math.exp(-Math.min(50, this.lastFrameMs) / ZOOM_GLIDE_MS)));
    if (done) this.zoomGoal = null;
    this.moveTo(zoomAt(this.cam, next, g.sx, g.sy, this.opts.minZoom, this.opts.maxZoom));
    if (done) {
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => this.settle(), 0);
    }
  }

  /**
   * Calls back with the camera once for every engine frame in which it changed, right after the world layer has
   * been moved to it, so an overlay drawn from it sits exactly where the screens are. It is not called on a
   * frame where nothing moved, and it needs no polling. Returns a function that stops the calls.
   *
   * @example
   * const off = engine.onCamera(() => pin.style.transform = `translate(${engine.worldToScreen(x, y).x}px, ...)`);
   */
  onCamera(cb: (cam: Camera) => void) {
    this.cameraListeners.add(cb);
    return () => this.cameraListeners.delete(cb);
  }

  /** The screen point a world point is drawn at. Screen points are in CSS pixels from the viewport's top left corner. */
  worldToScreen(wx: number, wy: number) {
    return worldToScreen(this.cam, wx, wy);
  }

  /** The world point under a screen point. Screen points are in CSS pixels from the viewport's top left corner. */
  screenToWorld(sx: number, sy: number) {
    return screenToWorld(this.cam, sx, sy);
  }

  /** Where a frame is on screen, in CSS pixels from the viewport's top left corner, or null if there is no such frame. It may lie outside the viewport. */
  frameRect(id: string): Rect | null {
    const f = this.byId.get(id);
    if (!f) return null;
    const { cam } = this;
    return { x: f.x * cam.z + cam.x, y: f.y * cam.z + cam.y, w: f.w * cam.z, h: f.h * cam.z };
  }

  /** Fits a world rectangle in the viewport. With no rectangle, fits every frame and never zooms past 100%. */
  fit(rect?: Rect, options: { padding?: number; animate?: boolean; maxZoom?: number } = {}) {
    const r = rect ?? this.getBounds();
    const target = fitRect(r, this.vw, this.vh, options.padding ?? 64, this.opts.minZoom, options.maxZoom ?? (rect ? this.opts.maxZoom : 1));
    this.animateTo(target, options.animate ?? true);
  }

  /** Fits one frame in the viewport, at 100% at most. The frame comes alive once the camera arrives. */
  fitFrame(id: string, options: { animate?: boolean } = {}) {
    const f = this.byId.get(id);
    if (f) this.fit(f, { padding: 48, maxZoom: 1, animate: options.animate });
  }

  /** Glides to a camera over about a quarter of a second. Jumps if `animate` is false or reduced motion is on. */
  animateTo(target: Camera, animate = true) {
    if (this.followId) this.stopFollow("camera");
    this.stopTween();
    if (!animate || this.reduced) {
      this.moveTo(target);
      return;
    }
    const from = { ...this.cam };
    const start = performance.now();
    const duration = 260;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - t, 3);
      this.moveTo(lerpCamera(from, target, e, this.vw, this.vh));
      this.tween = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.tween = requestAnimationFrame(step);
  }

  private stopTween() {
    this.zoomGoal = null;
    if (this.tween) cancelAnimationFrame(this.tween);
    this.tween = 0;
  }

  /** Calls back each time the camera has been still for `settleMs`. Returns a function that stops the calls. */
  onSettle(cb: (cam: Camera) => void) {
    this.settleListeners.add(cb);
    return () => this.settleListeners.delete(cb);
  }

  private settle() {
    if (this.destroyed) return;
    this.moving = false;
    /* Whole device pixels, so text at 100% lands on the pixel grid. */
    const snap = (v: number) => Math.round(v * this.dpr) / this.dpr;
    this.cam = { x: snap(this.cam.x), y: snap(this.cam.y), z: this.cam.z };
    if (this.world && this.opts.willChange === "gesture") this.world.style.willChange = "auto";
    this.rebase();
    this.trimPictures();
    this.buildWarmOrder();
    this.show(this.refresh.release(this.inView()));
    /* Drawn again at the true scale and at high quality now that nothing is moving. */
    this.repaint();
    for (const cb of this.settleListeners) cb({ ...this.cam });
  }

  /**
   * Moves the DOM origin next to the view. A frame's `left` is then a small number however far out in the world
   * it is, so the browser's 1/64 pixel layout grid and 32 bit transforms never show.
   */
  private rebase() {
    if (this.opts.origin !== "floating") return;
    const tx = this.cam.x + this.originX * this.cam.z;
    const ty = this.cam.y + this.originY * this.cam.z;
    if (Math.abs(tx) < 50_000 && Math.abs(ty) < 50_000) return;
    this.originX = Math.round((this.vw / 2 - this.cam.x) / this.cam.z);
    this.originY = Math.round((this.vh / 2 - this.cam.y) / this.cam.z);
    for (const f of this.frames) if (f.el) this.place(f);
  }

  private place(f: EngineFrame) {
    if (!f.el) return;
    f.el.style.left = `${f.x - this.originX}px`;
    f.el.style.top = `${f.y - this.originY}px`;
  }

  /* ------------------------------------------------------------- frame loop */

  /** Asks for one more engine frame. Safe to call at any time. */
  invalidate() {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame((ts) => this.frame(ts));
  }

  private frame(ts: number) {
    this.raf = 0;
    if (!this.far || !this.world) return;
    const t0 = performance.now();
    this.lastFrameMs = this.lastFrameAt ? ts - this.lastFrameAt : 16.7;
    this.lastFrameAt = ts;
    this.stepZoomGlide();

    const { cam } = this;
    const tx = cam.x + this.originX * cam.z;
    const ty = cam.y + this.originY * cam.z;
    this.world.style.transform = `translate(${tx}px, ${ty}px) scale(${cam.z})`;
    if (this.cameraListeners.size) this.emitCamera();

    this.visibleCount = this.index.query(viewRect(cam, this.vw, this.vh, this.cfg.marginPx), this.visible);
    const more = this.updateLod(t0);
    const loading = this.revealPhase === "loading";
    /* The first view is made at once, without waiting for the camera to settle. */
    const idle = (!this.moving || loading) && this.pumpIdle(t0);
    this.frameCount++;

    /* The far canvas. Most frames only move it. It is drawn again when moving it would not be enough. */
    const drawn = this.farCam;
    const o = this.cfg.marginPx;
    const k = drawn ? cam.z / drawn.z : 1;
    let fx = 0;
    let fy = 0;
    const slack = this.opts.farZoomSlack;
    let redraw = this.farDirty || !drawn || k > slack || k < 1 / slack;
    if (drawn && !redraw) {
      /* Where the old drawing has to sit to match the new camera, and whether it still covers the viewport. */
      fx = cam.x - k * drawn.x;
      fy = cam.y - k * drawn.y;
      if (fx - k * o > 0 || fy - k * o > 0 || fx + k * (this.vw + o) < this.vw || fy + k * (this.vh + o) < this.vh) redraw = true;
    }
    if (!this.opts.farLayer) {
      /* Hidden. Nothing is drawn, and the next drawing after it is shown again starts fresh. */
      this.farCam = null;
    } else if (loading) {
      /* Held back. It is drawn once, with every picture, when the first view is shown. */
    } else if (redraw) {
      this.drawFar();
    } else {
      this.far.canvas.style.transform = `translate(${fx + o * (1 - k)}px, ${fy + o * (1 - k)}px) scale(${k})`;
    }

    if (this.glides.size) this.stepCursors();
    if (this.presenceLayer) this.drawPresence();

    if (loading && this.firstViewComplete()) this.finishLoading(t0);

    const dt = performance.now() - t0;
    this.tickMs.sum += dt;
    this.tickMs.n++;
    if (dt > this.tickMs.max) this.tickMs.max = dt;
    if (more || idle || loading || this.zoomGoal || this.glides.size) this.invalidate();
    else this.lastFrameAt = 0;
  }

  /** Tells the camera listeners about the camera, if it is not the one they last heard. */
  private emitCamera() {
    const { cam, heardCam } = this;
    if (heardCam && heardCam.x === cam.x && heardCam.y === cam.y && heardCam.z === cam.z) return;
    this.heardCam = { ...cam };
    for (const cb of this.cameraListeners) cb({ ...cam });
  }

  /** Draws the far canvas for the current camera. */
  private drawFar() {
    if (!this.far) return;
    const smoothing = this.opts.pictureSmoothing;
    this.far.draw(this.cam, this.frames, this.visible, this.visibleCount, this.selected, smoothing === "auto" ? (this.moving ? "low" : "high") : smoothing);
    this.far.canvas.style.transform = "none";
    this.farCam = { ...this.cam };
    this.farDirty = false;
    this.farDraws++;
  }

  /* ------------------------------------------------------- level of detail */

  /** Runs the scheduler for this frame. Returns true if work is left. */
  private updateLod(now: number): boolean {
    const { changed, pending } = this.lod.update({
      cam: this.cam,
      vw: this.vw,
      vh: this.vh,
      visible: this.visible,
      visibleCount: this.visibleCount,
      selected: this.selected,
      moving: this.moving,
      lastFrameMs: this.lastFrameMs,
      now,
    });
    if (changed) this.publish();
    return pending;
  }

  /* ------------------------------------------------------- background work */

  /** One small unit of background work. Only runs while the camera is still. Returns true if more is waiting. */
  private pumpIdle(_now: number): boolean {
    const { frames } = this;
    let more = false;

    /* Finished staging frames leave the DOM. The rest wait to have their picture taken. */
    let changed = false;
    const ready: number[] = [];
    for (const i of [...this.staging]) {
      const f = frames[i];
      if (f.capturing) continue;
      if (f.captured && !f.dirty) {
        this.staging.delete(i);
        f.tier = "picture";
        changed = true;
      } else if (f.el) ready.push(i);
    }

    const loading = this.revealPhase === "loading";
    const concurrency = loading ? REVEAL_CONCURRENCY : this.cfg.captureConcurrency;
    const stagingMax = loading ? REVEAL_STAGING : this.cfg.stagingMax;
    const stagingPerFrame = loading ? REVEAL_STAGING : this.cfg.stagingPerFrame;
    const stagingGroup = loading ? REVEAL_GROUP : this.cfg.stagingGroup;
    const scaleOf = (i: number) => frames[i].want || this.cfg.previewScale;

    if (this.capturesInFlight < concurrency) {
      /* A live frame with no picture yet gets one. A stale picture waits until the frame stops being live, so
         nothing is copied while somebody is typing in it. */
      for (const i of this.lod.live) {
        const f = frames[i];
        if (f.el && f.liveShown && !f.capturing && !f.captured) {
          void this.capture(i);
          more = true;
          break;
        }
      }
      for (const i of this.lod.parked) {
        const f = frames[i];
        if (f.el && !f.capturing && (!f.captured || f.dirty)) {
          void this.capture(i);
          more = true;
          break;
        }
      }
    }

    /* Mount a few more frames that are owed a picture: first the ones the current zoom needs a sharper size
       for, then every frame that has none at all, nearest the view first. */
    let staged = 0;
    let loads = 0;
    let exhausted = false;
    while (this.staging.size < stagingMax && staged < stagingPerFrame) {
      const next = this.nextToStage();
      if (next < 0) {
        exhausted = true;
        break;
      }
      if (this.mountless(frames[next])) {
        /* A picture that comes from a file needs no mounted screen. A few are loaded at a time. */
        if (this.staticInFlight >= this.cfg.fileLoadsMax || ++loads > stagingPerFrame) {
          this.warmCursor = Math.max(0, this.warmCursor - 1);
          more = true;
          break;
        }
        void this.capture(next);
        continue;
      }
      frames[next].tier = "staging";
      /* Marks the frame as owed a picture. Without it a frame that already has a small one would be unmounted
         again before the sharper one was taken, and staged again on the next frame, for ever. */
      frames[next].dirty = true;
      this.staging.add(next);
      staged++;
      changed = true;
    }

    /* Take the pictures in one go once a group is mounted, or once nothing more is on its way. */
    /* One group at a time, and only while a slot is left over for the live and parked frames above. */
    if (ready.length && this.capturesInFlight < Math.max(1, concurrency - (loading ? 0 : 1)) && (ready.length >= stagingGroup || (loading ? exhausted && ![...this.staging].some((i) => !frames[i].el && !frames[i].capturing) : staged === 0))) {
      /* A strip is one scale, so a group is the frames that want the same one. */
      const scale = scaleOf(ready[0]);
      void this.captureGroup(ready.filter((i) => scaleOf(i) === scale).slice(0, loading ? REVEAL_GROUP : this.cfg.stagingMax), scale);
    }

    if (this.warmDone === null && this.opts.warmup && this.frames.length && this.frames.every((f) => f.captured) && this.upgradesDone()) {
      this.warmDone = performance.now() - this.warmStart;
    }
    if (changed) this.publish();
    return more || this.staging.size > 0 || this.capturesInFlight > 0;
  }

  /** The next frame to mount for a picture, or -1. */
  private nextToStage(): number {
    const { frames, cfg } = this;
    if (this.revealPhase === "loading") return this.nextForFirstView();
    /* A picture that is out of date and in view is made again before anything else, at the largest size it has. */
    const stale = this.nextStale();
    if (stale >= 0) {
      const f = frames[stale];
      f.want = f.preview?.scale ?? f.thumb?.scale ?? f.tiny?.scale ?? 0;
      return stale;
    }
    /* A size is only fetched when every visible frame can keep it. Otherwise it would be dropped and retaken forever. */
    const need = this.cam.z * this.dpr;
    const needPreview = need > cfg.thumbScale * 1.1 && this.cam.z < cfg.liveInScale + 0.2 && this.visibleCount <= cfg.maxPreviews;
    const needThumb = !needPreview && need > cfg.tinyScale * 1.1 && this.visibleCount <= cfg.maxThumbs;
    if (needPreview || needThumb) {
      let best = Infinity;
      let next = -1;
      for (let n = 0; n < this.visibleCount; n++) {
        const i = this.visible[n];
        const f = frames[i];
        if ((needPreview ? f.preview : f.thumb) || f.el || f.capturing || f.failed || f.tier !== "picture") continue;
        const d = Math.hypot((f.x + f.w / 2) * this.cam.z + this.cam.x - this.vw / 2, (f.y + f.h / 2) * this.cam.z + this.cam.y - this.vh / 2);
        if (d < best) {
          best = d;
          next = i;
        }
      }
      if (next >= 0) return next;
    }
    if (!this.opts.warmup || this.warmDone !== null) return -1;
    if (this.warmCursor >= this.warmOrder.length) this.buildWarmOrder();
    while (this.warmCursor < this.warmOrder.length) {
      const i = this.warmOrder[this.warmCursor++];
      const f = frames[i];
      if (!f.captured && !f.el && !f.capturing && (f.tier === "placeholder" || f.tier === "picture")) return i;
    }
    return this.nextUpgrade();
  }

  /** While the first view is made: the nearest screen in view that has no picture, or -1. */
  private nextForFirstView(): number {
    const { frames, cam } = this;
    let best = Infinity;
    let next = -1;
    for (let n = 0; n < this.visibleCount; n++) {
      const f = frames[this.visible[n]];
      if (f.captured || f.el || f.capturing || (f.tier !== "placeholder" && !this.refresh.has(f.index))) continue;
      const d = Math.hypot((f.x + f.w / 2) * cam.z + cam.x - this.vw / 2, (f.y + f.h / 2) * cam.z + cam.y - this.vh / 2);
      if (d < best) {
        best = d;
        next = f.index;
      }
    }
    if (next >= 0) frames[next].want = this.firstViewScale();
    return next;
  }

  /**
   * After the first view is shown: the screens nearest the view are brought to the sizes the caches hold, so the
   * first zoom finds them ready. The sharp size for the nearest `maxPreviews`, the middle one for the next up to `maxThumbs`.
   */
  private nextUpgrade(): number {
    const { frames, cfg } = this;
    if (this.revealPhase !== "off") return -1;
    if (!this.upgrades) {
      const cx = (this.vw / 2 - this.cam.x) / this.cam.z;
      const cy = (this.vh / 2 - this.cam.y) / this.cam.z;
      const order = frames.filter((f) => f.captured && !f.failed);
      for (const f of order) f.prio = Math.hypot(f.x + f.w / 2 - cx, f.y + f.h / 2 - cy);
      order.sort((a, b) => a.prio - b.prio);
      this.upgrades = [];
      order.forEach((f, rank) => {
        if (rank < cfg.maxPreviews) this.upgrades!.push({ i: f.index, scale: cfg.previewScale });
        else if (rank < cfg.maxThumbs) this.upgrades!.push({ i: f.index, scale: cfg.thumbScale });
      });
      this.upgradeCursor = 0;
    }
    while (this.upgradeCursor < this.upgrades.length) {
      const { i, scale } = this.upgrades[this.upgradeCursor++];
      const f = frames[i];
      const has = scale >= cfg.previewScale ? !!f.preview : !!(f.thumb || f.preview);
      if (has || f.el || f.capturing || f.tier !== "picture") continue;
      f.want = scale;
      return i;
    }
    return -1;
  }

  private upgradesDone(): boolean {
    return this.revealPhase === "off" && this.upgrades !== null && this.upgradeCursor >= this.upgrades.length;
  }

  /** Pictures of several mounted frames at once. Falls back to one at a time if the provider cannot. */
  private async captureGroup(indices: number[], scale = this.cfg.previewScale) {
    const list = indices.filter((i) => this.frames[i].el && !this.frames[i].capturing);
    if (!list.length) return;
    if (list.length === 1 || !this.provider.captureMany) {
      for (const i of list) void this.capture(i, scale);
      return;
    }
    for (const i of list) {
      this.frames[i].capturing = true;
      this.frames[i].dirty = false;
    }
    this.capturesInFlight++;
    const frames = this.frames;
    const targets = list.map((i) => frames[i]);
    const round = this.round;
    try {
      const items = list.map((i) => ({ frame: this.frames[i], el: this.frames[i].el, w: this.frames[i].w, h: this.frames[i].h }));
      const { pictures, timings } = await this.provider.captureMany(items, scale);
      if (this.destroyed || list.some((i, k) => frames[i] !== targets[k])) {
        pictures.forEach((p) => p.bitmap.close());
        return;
      }
      pictures.forEach((picture, k) => this.store(list[k], picture, round));
      const n = list.length;
      for (let k = 0; k < n; k++) this.recordCapture({ serializeMs: timings.serializeMs / n, decodeMs: timings.decodeMs / n, drawMs: timings.drawMs / n, totalMs: timings.totalMs / n, svgBytes: timings.svgBytes / n });
    } catch (error) {
      if (!this.destroyed && list.every((i, k) => frames[i] === targets[k])) for (const i of list) this.fail(i, error);
    } finally {
      for (const f of targets) f.capturing = false;
      this.capturesInFlight--;
      this.invalidate();
    }
  }

  /** Keeps a new picture of a frame, in all three sizes. `round` is the round the picture was started in. */
  private store(i: number, picture: Picture, round = this.round) {
    const f = this.frames[i];
    /* Started before the pictures were last thrown out of date, so it shows the old look. The frame stays owed one. */
    if (round !== this.round) {
      picture.bitmap.close();
      return;
    }
    const { tinyScale, thumbScale, previewScale } = this.cfg;
    /* One drawing of the screen gives every size up to the one it was taken at. Each smaller one is the larger one halved. */
    const atPreview = picture.scale >= previewScale * 0.99;
    const atThumb = atPreview || picture.scale >= thumbScale * 0.99;
    const thumb = atPreview ? downscale(picture, thumbScale / previewScale, thumbScale) : atThumb ? picture : null;
    const tiny = thumb ? downscale(thumb, tinyScale / thumbScale, tinyScale) : picture;
    const sizes: Sizes = { tiny, thumb, preview: atPreview ? picture : null };
    f.want = 0;
    f.captured = true;
    f.failed = false;
    if (f.tier === "placeholder") f.tier = "picture";
    if (this.refresh.has(i)) this.show(this.refresh.arrive(i, sizes, this.inView()));
    else this.keep(i, sizes, false);
    this.farDirty = true;
    if (this.previews.size > this.cfg.maxPreviews * 1.25 || this.thumbs.size > this.cfg.maxThumbs * 1.25) this.trimPictures();
  }

  /** Puts the sizes on the frame. `all` replaces every size, so none of the old look is left behind. */
  private keep(i: number, sizes: Sizes, all: boolean) {
    const f = this.frames[i];
    f.tiny?.bitmap.close();
    f.tiny = sizes.tiny;
    if (sizes.thumb || all) {
      f.thumb?.bitmap.close();
      f.thumb = sizes.thumb;
      if (sizes.thumb) this.thumbs.add(i);
      else this.thumbs.delete(i);
    }
    if (sizes.preview || all) {
      f.preview?.bitmap.close();
      f.preview = sizes.preview;
      if (sizes.preview) this.previews.add(i);
      else this.previews.delete(i);
    }
  }

  private buildWarmOrder() {
    if (!this.opts.warmup) return;
    const cx = (this.vw / 2 - this.cam.x) / this.cam.z;
    const cy = (this.vh / 2 - this.cam.y) / this.cam.z;
    const todo: number[] = [];
    for (const f of this.frames) {
      if (f.captured) continue;
      f.prio = Math.hypot(f.x + f.w / 2 - cx, f.y + f.h / 2 - cy);
      todo.push(f.index);
    }
    todo.sort((a, b) => this.frames[a].prio - this.frames[b].prio);
    this.warmOrder = todo;
    this.warmCursor = 0;
  }

  /** The address of the picture a frame is given, not made: the host's, or the frame's own. */
  private fileOf(f: EngineFrame): string | undefined {
    return f.supplied ?? f.picture;
  }

  /** True if this frame's picture can be made without mounting the screen. */
  private mountless(f: EngineFrame): boolean {
    /* A picture from a file is used until somebody has used the screen. After that the screen itself is pictured.
       A picture the host supplied is always used, because the host chose it. */
    if (this.fileOf(f) && (!f.touched || f.supplied) && !f.staticFailed) return true;
    return this.provider.needsElement === false;
  }

  /**
   * Gives a frame a picture that the host made, for example a snapshot of a screen that runs in an iframe on another
   * origin, which the engine cannot picture itself. Such a screen is drawn as a neutral placeholder until it has one.
   * The new picture replaces the old one once it has loaded, so nothing flashes. It beats the frame's own `picture`,
   * survives `invalidatePictures`, and is not overwritten by a picture of the screen.
   *
   * @param source An image address (a `data:` or `blob:` address works), a `Blob`, or null to remove the supplied picture.
   * @returns False if there is no such frame.
   *
   * @example
   * engine.setFramePicture("dashboard", await snapshotOf("dashboard"));
   */
  setFramePicture(id: string, source: string | Blob | null): boolean {
    const f = this.byId.get(id);
    if (!f) return false;
    if (f.objectUrl) URL.revokeObjectURL(f.objectUrl);
    f.objectUrl = source instanceof Blob ? URL.createObjectURL(source) : null;
    f.supplied = f.objectUrl ?? (typeof source === "string" ? source : null);
    f.staticFailed = false;
    f.touched = false;
    f.failed = false;
    f.captured = false;
    /* The old tiny picture stays until the new one arrives. The larger sizes are dropped so none shows the old look. */
    f.thumb?.bitmap.close();
    f.preview?.bitmap.close();
    f.thumb = f.preview = null;
    this.thumbs.delete(f.index);
    this.previews.delete(f.index);
    this.warmDone = null;
    this.warmStart = performance.now();
    this.upgrades = null;
    this.buildWarmOrder();
    this.repaint();
    return true;
  }

  private async capture(i: number, scale = this.frames[i].want || this.cfg.previewScale) {
    const f = this.frames[i];
    const fromFile = this.mountless(f);
    if (f.capturing || (!fromFile && !f.el)) return;
    f.capturing = true;
    f.dirty = false;
    this.capturesInFlight++;
    if (fromFile) this.staticInFlight++;
    const round = this.round;
    const useOwnFile = fromFile && !!this.fileOf(f) && (!f.touched || !!f.supplied) && !f.staticFailed;
    try {
      let picture: Picture;
      if (useOwnFile) {
        const t0 = performance.now();
        picture = await loadScreenshot(this.fileOf(f)!, f.w, f.h, scale);
        this.recordCapture({ serializeMs: 0, decodeMs: 0, drawMs: 0, totalMs: performance.now() - t0, svgBytes: 0 });
      } else {
        const result = await this.provider.capture({ frame: f, el: fromFile ? null : f.el, w: f.w, h: f.h }, scale);
        picture = result.picture;
        this.recordCapture(result.timings);
      }
      /* The frame list may have been replaced while the picture was being made. */
      if (this.destroyed || this.frames[i] !== f) {
        picture.bitmap.close();
        return;
      }
      this.store(i, picture, round);
    } catch (error) {
      if (this.destroyed || this.frames[i] !== f) return;
      /* A missing file is not the end. The frame is pictured from the screen itself instead. */
      if (useOwnFile && !f.supplied && this.provider.needsElement !== false) {
        f.staticFailed = true;
        this.onPictureError?.(f, error);
      } else this.fail(i, error);
    } finally {
      f.capturing = false;
      this.capturesInFlight--;
      if (fromFile) this.staticInFlight--;
      this.invalidate();
    }
  }

  /** A picture could not be made. The frame keeps its placeholder, or its last picture, and is not tried again until it is used. */
  private fail(i: number, error: unknown) {
    const f = this.frames[i];
    f.captured = true;
    f.failed = true;
    this.show(this.refresh.give(i, this.inView()));
    this.onPictureError?.(f, error);
  }

  private recordCapture(t: CaptureTimings) {
    this.captureMs.push(t.totalMs);
    this.captureParts.serialize += t.serializeMs;
    this.captureParts.decode += t.decodeMs;
    this.captureParts.draw += t.drawMs;
    this.captureParts.svg += t.svgBytes;
  }

  /** Keeps the two larger picture sizes inside their budgets. Frames in view keep theirs. The farthest go first. */
  private trimPictures() {
    const cx = (this.vw / 2 - this.cam.x) / this.cam.z;
    const cy = (this.vh / 2 - this.cam.y) / this.cam.z;
    const inView = new Set<number>();
    for (let n = 0; n < this.visibleCount; n++) inView.add(this.visible[n]);
    /* A frame in view keeps a size only if the current zoom draws that size. Zoomed right out, nothing needs the sharp one. */
    const need = this.cam.z * this.dpr;
    const trim = (set: Set<number>, max: number, inUse: boolean, drop: (f: EngineFrame) => void) => {
      if (set.size <= max) return;
      const order = inUse ? [...set].filter((i) => !inView.has(i)) : [...set];
      for (const i of order) {
        const f = this.frames[i];
        f.prio = Math.hypot(f.x + f.w / 2 - cx, f.y + f.h / 2 - cy);
      }
      order.sort((a, b) => this.frames[b].prio - this.frames[a].prio);
      for (const i of order) {
        if (set.size <= max) break;
        drop(this.frames[i]);
        set.delete(i);
      }
    };
    trim(this.previews, this.cfg.maxPreviews, need > this.cfg.thumbScale * 1.1, (f) => {
      f.preview?.bitmap.close();
      f.preview = null;
    });
    trim(this.thumbs, this.cfg.maxThumbs, need > this.cfg.tinyScale * 1.1, (f) => {
      f.thumb?.bitmap.close();
      f.thumb = null;
    });
    this.farDirty = true;
  }

  /* --------------------------------------------------------- view contract */

  /** Calls back whenever the set of mounted frames changes. Returns a function that stops the calls. */
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  /** Which frames the view layer must keep mounted right now, and in which mode. */
  getStructure = (): Structure => this.structure;

  private publish() {
    const mounted: MountedFrame[] = [];
    for (const i of this.lod.live) mounted.push({ id: this.frames[i].id, index: i, mode: "live" });
    for (const i of this.lod.parked) mounted.push({ id: this.frames[i].id, index: i, mode: "parked" });
    for (const i of this.staging) mounted.push({ id: this.frames[i].id, index: i, mode: "staging" });
    mounted.sort((a, b) => a.index - b.index);
    this.structure = { version: this.structure.version + 1, mounted };
    for (const cb of this.listeners) cb();
  }

  /** The view layer reports the host element of a mounted frame, or null when it unmounts. */
  attach(id: string, el: HTMLElement | null) {
    const f = this.byId.get(id);
    if (!f) return;
    f.el = el;
    if (el) this.place(f);
    this.invalidate();
  }

  /** The view layer reports that a live frame's DOM is committed. One frame later it has painted and covers its picture. */
  shown(id: string) {
    const f = this.byId.get(id);
    if (!f) return;
    requestAnimationFrame(() => {
      if (f.tier !== "live") return;
      f.liveShown = true;
      this.invalidate();
    });
  }

  /** A screen was used. Its picture is taken again when it stops being live. */
  touch(id: string) {
    const f = this.byId.get(id);
    if (!f) return;
    f.dirty = true;
    f.touched = true;
    f.failed = false;
  }

  /* ----------------------------------------------------------- moving frames */

  /**
   * Puts a frame at a new world position. Only that frame changes. Its pictures are kept, a live screen stays mounted
   * with its state, and nothing is rebuilt. The grid index, the far canvas and the screen's place in the page follow at
   * once, and the keyboard list is put in reading order again when the move ends.
   *
   * `phase` says what the move is for. A gesture sends `move` for each step and then `end`, or `cancel` if it was
   * called off, in which case the frame is already back where it started. `end` is the default, for a one off move.
   * Listeners hear every changed move, and every `end` and `cancel`, whether or not the position changed. See {@link CanvasEngine.onFrameMove}.
   *
   * @returns False if there is no such frame, or the position is not a number.
   *
   * @example
   * engine.moveFrame("cart", { x: 1200, y: 0 });
   */
  moveFrame(id: string, pos: { x: number; y: number }, phase: FrameMovePhase = "end"): boolean {
    const f = this.byId.get(id);
    if (!f || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return false;
    const changed = f.x !== pos.x || f.y !== pos.y;
    if (changed) {
      this.index.remove(f.index);
      f.x = pos.x;
      f.y = pos.y;
      this.index.insert(f.index);
      this.place(f);
      this.presenceDirty = true;
      this.repaint();
    }
    if (changed || phase !== "move") for (const cb of this.moveListeners) cb(id, { x: f.x, y: f.y }, phase);
    return true;
  }

  /**
   * Calls back when a frame moves, by a drag, by the keyboard or by `moveFrame`, with its id, its new world position
   * and the phase. A host that saves positions saves on `end`. Returns a function that stops the calls.
   */
  onFrameMove(cb: (id: string, pos: { x: number; y: number }, phase: FrameMovePhase) => void) {
    this.moveListeners.add(cb);
    return () => this.moveListeners.delete(cb);
  }

  /**
   * Applies a new list of frames in place if it is the same as the current one except that some frames have a new
   * `x` or `y`. Those frames are moved with {@link CanvasEngine.moveFrame} and nothing else is touched, so a host
   * that keeps positions in its own state can pass the new list without a flash.
   *
   * @returns True if the frames were moved. False if the list differs in any other way, and then nothing was
   * done and the host should call {@link CanvasEngine.setFrames}.
   */
  updateFrames(specs: readonly FrameSpec[]): boolean {
    const same = this.frames.length > 0 && specs.length === this.frames.length && specs.every((s, i) => {
      const f = this.frames[i];
      return s.id === f.id && s.w === f.w && s.h === f.h && s.name === f.name && s.group === f.group && s.src === f.src && s.picture === f.picture;
    });
    if (!same) return false;
    for (const s of specs) if (s.x !== this.byId.get(s.id)!.x || s.y !== this.byId.get(s.id)!.y) this.moveFrame(s.id, s);
    return true;
  }

  /**
   * The frame whose name label is under a screen point, or null. The label is the name drawn above a frame, and
   * it can be hit wherever it is drawn: not when the frame is too narrow on screen to show a name, and not over
   * another frame. This is what a drag starts from when `input.frameDrag` is on.
   */
  labelAt(sx: number, sy: number): EngineFrame | null {
    const { cam } = this;
    const wx = (sx - cam.x) / cam.z;
    const wy = (sy - cam.y) / cam.z;
    if (this.index.hit(wx, wy) >= 0) return null;
    const n = this.index.query({ x: wx, y: wy, w: 0, h: LABEL_BAND / cam.z }, this.scratch);
    let best: EngineFrame | null = null;
    for (let k = 0; k < n; k++) {
      const f = this.frames[this.scratch[k]];
      if (f.y <= wy || f.x > wx || f.x + f.w < wx || f.w * cam.z < LABEL_MIN_WIDTH) continue;
      if (!best || f.index > best.index) best = f;
    }
    return best;
  }

  /* ------------------------------------------------------------------- tool */

  /**
   * Sets what a plain drag does. `select` leaves screens to the host and pans only from empty canvas, `hand`
   * pans from everywhere, and `auto`, the default, is today's behaviour. Holding Space is a hand while it is held.
   * While the hand is active the viewport carries `data-ic-hand`, and live screens and their iframes stop taking
   * the pointer, so a drag over them pans.
   */
  setTool(tool: Tool) {
    this.reconfigure({ input: { tool } });
  }

  /** The tool in force. */
  getTool(): Tool {
    return this.input.tool;
  }

  /** Calls back when the tool changes. Returns a function that stops the calls. */
  onTool(cb: (tool: Tool) => void) {
    this.toolListeners.add(cb);
    return () => this.toolListeners.delete(cb);
  }

  private toolChanged() {
    if (this.viewport) this.viewport.dataset.icTool = this.input.tool;
    for (const cb of this.toolListeners) cb(this.input.tool);
  }

  /* --------------------------------------------------------------- presence */

  /**
   * Shows who is working on the canvas: an outline round each frame a participant works on, a chip with their label
   * and a badge (a circle for a human, a diamond for an agent), an optional cursor, and a chip pinned to the edge of
   * the view for anyone whose work is out of view. Resting participants are drawn quieter and say so.
   *
   * It is drawn on one canvas over the viewport, in screen pixels, from the participants and the frames they name.
   * Its cost grows with the participants, not with the screens. An empty list removes the layer, so a canvas with no
   * presence draws nothing and keeps nothing. Pass the whole list each time. It is copied, never kept.
   *
   * This draws the presence the host supplies. It does not send or receive anything.
   *
   * @example
   * engine.setPresence([{ id: "u1", label: "Rosa", kind: "human", color: "--presence-1", frameIds: ["cart"] }]);
   */
  setPresence(participants: readonly Participant[] | null) {
    const next = normalisePresence(participants);
    const change = diffPresence(this.presence, next);
    if (!next.length && !this.presence.length) return;
    this.updateCursors(next);
    this.presence = next;
    if (next.length) this.ensurePresenceLayer();
    else this.dropPresenceLayer();
    this.presenceDirty = true;
    this.invalidate();
    if (this.followId) {
      if (!next.some((p) => p.id === this.followId)) this.stopFollow("left");
      else this.keepFollowing(false);
    }
    if (this.presenceListeners.size) {
      const list = this.getPresence();
      for (const cb of this.presenceListeners) cb(list, change);
    }
  }

  /**
   * Starts, moves or stops cursor glides for a new presence list. A changed cursor glides from where it is drawn now,
   * even from the middle of another glide. A new cursor appears in place. A resting participant's cursor stops where
   * it is drawn, and glides on from there once they are active again. Reduced motion, or a glide of 0 ms, jumps.
   */
  private updateCursors(next: Participant[]) {
    const now = performance.now();
    const ms = this.reduced ? 0 : this.opts.cursorGlideMs;
    const seen = new Set<string>();
    for (const p of next) {
      if (!p.cursor) continue;
      seen.add(p.id);
      const shown = this.cursorNow(p.id, now);
      if (!shown) {
        this.cursorShown.set(p.id, { ...p.cursor });
        continue;
      }
      if (p.status === "resting") {
        this.cursorShown.set(p.id, shown);
        this.glides.delete(p.id);
        continue;
      }
      const g = this.glides.get(p.id);
      const goal = g ? { x: g.toX, y: g.toY } : shown;
      if (goal.x === p.cursor.x && goal.y === p.cursor.y) continue;
      if (ms <= 0) {
        this.cursorShown.set(p.id, { ...p.cursor });
        this.glides.delete(p.id);
        continue;
      }
      this.cursorShown.set(p.id, shown);
      this.glides.set(p.id, { fromX: shown.x, fromY: shown.y, toX: p.cursor.x, toY: p.cursor.y, start: now, ms });
    }
    for (const id of [...this.cursorShown.keys()]) {
      if (seen.has(id)) continue;
      this.cursorShown.delete(id);
      this.glides.delete(id);
    }
  }

  /** Where a participant's cursor is drawn at `now`, in world coordinates, or undefined if it has none. */
  private cursorNow(id: string, now: number): { x: number; y: number } | undefined {
    const g = this.glides.get(id);
    if (!g) return this.cursorShown.get(id);
    const at = glideAt(g, now);
    return { x: at.x, y: at.y };
  }

  /** Where every cursor is drawn now, in world coordinates. For tests and overlays. */
  getCursorPositions(): Record<string, { x: number; y: number }> {
    const now = performance.now();
    const out: Record<string, { x: number; y: number }> = {};
    for (const id of this.cursorShown.keys()) out[id] = this.cursorNow(id, now)!;
    return out;
  }

  /** True while at least one presence cursor is gliding. Animation frames are asked for only then. */
  isCursorGliding(): boolean {
    return this.glides.size > 0;
  }

  /** The presence list in force, as copies. Empty when there is none. */
  getPresence(): Participant[] {
    return this.presence.map((p) => ({ ...p, frameIds: p.frameIds ? [...p.frameIds] : undefined, cursor: p.cursor ? { ...p.cursor } : undefined }));
  }

  /**
   * Calls back after every `setPresence` that changed something, with the new list and what changed: who joined, who
   * left, whose frames and whose status changed. Returns a function that stops the calls.
   */
  onPresenceChange(cb: (list: Participant[], change: PresenceChange) => void) {
    this.presenceListeners.add(cb);
    return () => this.presenceListeners.delete(cb);
  }

  /**
   * Follows a participant with the camera, or stops with null. The camera glides to fit their frames, or to their
   * cursor if they have no frames. After that it moves only when their work leaves the view, by a pan if it still
   * fits at the zoom in force and by zooming out if it does not. It never zooms past 100% to follow.
   *
   * Following stops the moment somebody pans or zooms by hand, when the host moves the camera with code, and when the
   * participant leaves. {@link CanvasEngine.onFollowChange} hears why. With reduced motion the camera jumps.
   *
   * @returns False if there is no participant with that id.
   */
  follow(id: string | null): boolean {
    if (id === null) {
      if (this.followId) this.stopFollow("unfollow");
      return true;
    }
    if (!this.presence.some((p) => p.id === id)) return false;
    if (this.followId !== id) {
      cancelAnimationFrame(this.followRaf);
      this.followRaf = 0;
      this.followId = id;
      for (const cb of this.followListeners) cb(id, "follow");
    }
    this.keepFollowing(true);
    return true;
  }

  /** The id of the participant the camera follows, or null. */
  getFollowing(): string | null {
    return this.followId;
  }

  /**
   * Calls back when following starts or stops, with the participant's id (null once it stopped) and the reason:
   * `follow`, `unfollow`, `user` (a pan or zoom by hand), `camera` (the host moved the camera) or `left`. Returns a
   * function that stops the calls.
   */
  onFollowChange(cb: (id: string | null, reason: FollowReason) => void) {
    this.followListeners.add(cb);
    return () => this.followListeners.delete(cb);
  }

  /**
   * Tells the engine that a person is about to move the camera by hand. The input handlers call it on every pan, zoom
   * and camera key, so following stops with the reason `user`. A host with its own camera gestures calls it too.
   */
  userCamera() {
    if (this.followId) this.stopFollow("user");
  }

  private stopFollow(reason: FollowReason) {
    cancelAnimationFrame(this.followRaf);
    this.followRaf = 0;
    if (!this.followId) return;
    this.followId = null;
    for (const cb of this.followListeners) cb(null, reason);
  }

  /** Moves the camera toward the followed participant. `start` fits their frames, otherwise only lost ones are brought back. */
  private keepFollowing(start: boolean) {
    const p = this.presence.find((x) => x.id === this.followId);
    if (!p) return;
    const rects: Rect[] = [];
    for (const id of p.frameIds ?? []) {
      const f = this.byId.get(id);
      if (f) rects.push(f);
    }
    const view = { w: this.vw, h: this.vh };
    const { minZoom, maxZoom } = this.opts;
    let target: Camera | null = null;
    if (rects.length) {
      target = start ? framesToCamera(p.frameIds!, view, FOLLOW_PADDING, { frames: (id) => this.byId.get(id), minZoom, maxZoom: Math.min(1, maxZoom) }) : followCamera(rects, this.cam, view, FOLLOW_PADDING, minZoom, Math.min(1, maxZoom));
    } else if (p.cursor) {
      target = pointCamera(p.cursor, this.cam, view, start ? Math.min(this.vw, this.vh) / 4 : 32);
    }
    if (target) this.followGlide(target);
  }

  /** Glides to a camera for following. Jumps with reduced motion. Not a camera change by the host, so it does not stop following. */
  private followGlide(target: Camera) {
    cancelAnimationFrame(this.followRaf);
    this.followRaf = 0;
    this.stopTween();
    if (this.reduced) {
      this.moveTo(target);
      return;
    }
    const from = { ...this.cam };
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / FOLLOW_MS);
      const e = 1 - Math.pow(1 - t, 3);
      this.moveTo(lerpCamera(from, target, e, this.vw, this.vh));
      this.followRaf = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.followRaf = requestAnimationFrame(step);
  }

  private ensurePresenceLayer() {
    if (this.presenceLayer || !this.viewport || !this.world) return;
    const doc = this.viewport.ownerDocument;
    if (!doc?.createElement) return;
    const layer = new PresenceLayer(doc);
    /* Above the live screens and below anything the host floats over the canvas. */
    this.world.after(layer.canvas);
    layer.resize(this.vw, this.vh, this.dpr);
    this.presenceLayer = layer;
    this.presenceCam = null;
  }

  /** Moves gliding cursors on. The presence layer is drawn again on every frame until they arrive. */
  private stepCursors() {
    const now = performance.now();
    for (const [id, g] of this.glides) {
      const at = glideAt(g, this.reduced ? Infinity : now);
      this.cursorShown.set(id, { x: at.x, y: at.y });
      if (at.done) this.glides.delete(id);
    }
    this.presenceDirty = true;
  }

  private dropPresenceLayer() {
    this.presenceLayer?.canvas.remove();
    this.presenceLayer = null;
    this.presenceCam = null;
  }

  /** Draws the presence layer if the camera or the presence changed since it was last drawn. */
  private drawPresence() {
    const layer = this.presenceLayer!;
    const { cam } = this;

    const last = this.presenceCam;
    if (!this.presenceDirty && last && last.x === cam.x && last.y === cam.y && last.z === cam.z) return;
    this.presenceDirty = false;
    this.presenceCam = { ...cam };
    const colors = this.far?.colors;
    layer.resting = this.opts.restingStyle;
    const shown = this.cursorShown.size
      ? this.presence.map((p) => {
          const c = p.cursor && this.cursorShown.get(p.id);
          return c && (c.x !== p.cursor!.x || c.y !== p.cursor!.y) ? { ...p, cursor: c } : p;
        })
      : this.presence;
    layer.draw(layoutPresence(shown, (id) => this.byId.get(id), cam, { w: this.vw, h: this.vh }), { surface: colors?.surface ?? "#ffffff", label: colors?.label ?? "#1f1f1c" });
    this.presenceDraws++;
  }

  /* -------------------------------------------------------------- queries */

  /** The topmost frame under a screen point, or null. */
  frameAt(sx: number, sy: number): EngineFrame | null {
    const i = this.index.hit((sx - this.cam.x) / this.cam.z, (sy - this.cam.y) / this.cam.z);
    return i >= 0 ? this.frames[i] : null;
  }

  /** A frame by id, or null. */
  get(id: string) {
    return this.byId.get(id) ?? null;
  }

  /** Selects a frame, or nothing. The selected frame gets a ring and always wins a live slot. */
  select(id: string | null) {
    this.selected = id ? (this.byId.get(id)?.index ?? -1) : -1;
    this.repaint();
  }

  /** The selected frame, or null. */
  getSelected() {
    return this.selected >= 0 ? this.frames[this.selected] : null;
  }

  /** Brings a frame fully into view if it is not already, without changing the zoom. */
  reveal(id: string) {
    const f = this.byId.get(id);
    if (!f) return;
    const { cam } = this;
    const pad = 48;
    const x0 = f.x * cam.z + cam.x;
    const y0 = f.y * cam.z + cam.y;
    const x1 = x0 + f.w * cam.z;
    const y1 = y0 + f.h * cam.z;
    let dx = 0;
    let dy = 0;
    if (x1 - x0 > this.vw - pad * 2) dx = this.vw / 2 - (x0 + x1) / 2;
    else if (x0 < pad) dx = pad - x0;
    else if (x1 > this.vw - pad) dx = this.vw - pad - x1;
    if (y1 - y0 > this.vh - pad * 2) dy = pad - y0;
    else if (y0 < pad) dy = pad - y0;
    else if (y1 > this.vh - pad) dy = this.vh - pad - y1;
    if (dx || dy) this.animateTo({ x: cam.x + dx, y: cam.y + dy, z: cam.z });
  }

  /** The nearest frame from `id` in a direction, for arrow key navigation. */
  neighbour(id: string, dir: Direction): EngineFrame | null {
    const from = this.byId.get(id);
    if (!from) return null;
    const i = neighbourIndex(this.frames, from.index, dir);
    return i >= 0 ? this.frames[i] : null;
  }

  /** True once every frame has had its first picture taken. */
  isWarm() {
    return this.warmDone !== null;
  }

  /** A snapshot of the engine's counters. */
  stats(): EngineStats {
    let pictures = 0;
    let thumbs = 0;
    let previews = 0;
    let placeholders = 0;
    let bytes = 0;
    let owed = 0;
    const warming = this.opts.warmup && this.warmDone === null;
    for (const f of this.frames) {
      if (warming && !f.captured && !f.capturing && !f.el) owed++;
      if (f.tiny) {
        pictures++;
        bytes += f.tiny.bytes;
      } else placeholders++;
      if (f.thumb) {
        thumbs++;
        bytes += f.thumb.bytes;
      }
      if (f.preview) {
        previews++;
        bytes += f.preview.bytes;
      }
    }
    const ms = [...this.captureMs].sort((a, b) => a - b);
    const n = ms.length || 1;
    return {
      frames: this.frames.length,
      live: this.lod.live.size,
      parked: this.lod.parked.length,
      staging: this.staging.size,
      pictures,
      thumbs,
      previews,
      placeholders,
      pictureBytes: bytes,
      captures: ms.length,
      captureMsAvg: ms.reduce((a, b) => a + b, 0) / n,
      captureMsP95: ms.length ? ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.95))] : 0,
      serializeMsAvg: this.captureParts.serialize / n,
      decodeMsAvg: this.captureParts.decode / n,
      drawMsAvg: this.captureParts.draw / n,
      svgBytesAvg: this.captureParts.svg / n,
      ...this.lod.counters,
      warm: this.warmDone !== null,
      warmMs: this.warmDone,
      revealed: this.revealPhase === "off",
      revealMs: this.revealMs,
      preloaderShown: this.preloaderShown,
      busy: this.raf !== 0 || this.moving || this.capturesInFlight > 0 || this.staging.size > 0 || [...this.lod.live].some((i) => !this.frames[i].liveShown),
      moving: this.moving,
      zoom: this.cam.z,
      drawn: this.far?.lastDrawn ?? { pictures: 0, placeholders: 0, labels: 0 },
      tickMsAvg: this.tickMs.n ? this.tickMs.sum / this.tickMs.n : 0,
      tickMsMax: this.tickMs.max,
      engineFrames: this.frameCount,
      farDraws: this.farDraws,
      capturesInFlight: this.capturesInFlight,
      pictureQueue: this.staging.size + owed,
      presence: this.presence.length,
      presenceDraws: this.presenceDraws,
      following: this.followId,
    };
  }

  /** Starts the frame counters again, so a measurement covers only what follows. */
  resetTickStats() {
    this.tickMs = { sum: 0, n: 0, max: 0 };
    this.frameCount = 0;
    this.farDraws = 0;
    this.presenceDraws = 0;
  }
}

/** A known resting style, or the default. */
function restingStyleOf(v: unknown): RestingStyle {
  return v === "faded" || v === "none" ? v : "dashed";
}

/** Frees the bitmaps of a set of sizes. */
function closeSizes(sizes: Sizes) {
  sizes.tiny.bitmap.close();
  sizes.thumb?.bitmap.close();
  sizes.preview?.bitmap.close();
}

/** Rounds the counts and puts the scales in order. Returns the same object. */
function normaliseLod(cfg: LodConfig): LodConfig {
  for (const k of LOD_COUNTS) cfg[k] = Math.max(LOD_AT_LEAST_ONE.has(k) ? 1 : 0, Math.round(cfg[k]));
  cfg.liveInScale = Math.max(0.001, cfg.liveInScale);
  cfg.liveOutScale = Math.max(0, Math.min(cfg.liveOutScale, cfg.liveInScale));
  cfg.marginPx = Math.max(0, cfg.marginPx);
  cfg.settleMs = Math.max(0, cfg.settleMs);
  cfg.lateFrameMs = Math.max(0, cfg.lateFrameMs);
  cfg.tinyScale = Math.min(1, Math.max(0.01, cfg.tinyScale));
  cfg.thumbScale = Math.min(1, Math.max(cfg.tinyScale, cfg.thumbScale));
  cfg.previewScale = Math.min(1, Math.max(cfg.thumbScale, cfg.previewScale));
  return cfg;
}

/** Keeps the input numbers in a range that still works. Returns the same object. */
function normaliseInput(cfg: InputConfig): InputConfig {
  cfg.zoomSpeed = Math.max(0.0001, cfg.zoomSpeed);
  cfg.friction = Math.min(0.95, Math.max(0.005, cfg.friction));
  cfg.keyStep = Math.max(1, cfg.keyStep);
  cfg.frameStep = Math.max(1, cfg.frameStep);
  if (cfg.tool !== "select" && cfg.tool !== "hand") cfg.tool = "auto";
  return cfg;
}

/** `base` with the actions in `patch` replaced. Always a copy, so a caller's arrays are never shared with the engine. */
function mergeKeys(base: KeyMap, patch: Partial<KeyMap> | undefined): KeyMap {
  const out = cloneKeys(base);
  if (patch) for (const action of Object.keys(out) as KeyAction[]) if (Array.isArray(patch[action])) out[action] = [...patch[action]!];
  return out;
}

function cloneKeys(keys: KeyMap): KeyMap {
  return { fit: [...keys.fit], zoomToSelection: [...keys.zoomToSelection], zoom100: [...keys.zoom100], zoomIn: [...keys.zoomIn], zoomOut: [...keys.zoomOut], presence: [...keys.presence] };
}

/** The finite numbers of a partial config. A missing or broken field leaves the setting as it is. */
function definedNumbers<T extends object>(patch: Partial<T>): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(patch)) if (typeof v === "number" && Number.isFinite(v)) (out as Record<string, unknown>)[k] = v;
  return out;
}

function stripUndefined<T extends object>(patch: Partial<T>): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

function downscale(p: Picture, ratio: number, scale: number): Picture {
  const w = Math.max(1, Math.round(p.w * ratio));
  const h = Math.max(1, Math.round(p.h * ratio));
  const off = new OffscreenCanvas(w, h);
  const ctx = off.getContext("2d", PLAIN_MEMORY)!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(p.bitmap, 0, 0, w, h);
  return { bitmap: off.transferToImageBitmap(), w, h, scale, bytes: w * h * 4 };
}

/**
 * Makes an engine.
 *
 * @example
 * const canvas = createCanvas({ lod: { maxLive: 24, maxParked: 24 } });
 * canvas.mount(viewportEl, worldEl, farCanvasEl);
 * canvas.setFrames(frames);
 * canvas.subscribe(() => render(canvas.getStructure()));
 * canvas.fit();
 */
export function createCanvas(options: EngineOptions = {}): CanvasEngine {
  return new CanvasEngine(options);
}
