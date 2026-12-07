import { type FarColors, type FarFrame } from "./far-renderer.js";
import { type PictureProvider } from "./pictures/types.js";
import { type Direction } from "./layout.js";
import { type Camera, type FrameSpec, type InputConfig, type InputPatch, type LodConfig, type Rect, type Tier, type Tool } from "./types.js";
/** A frame as the engine holds it: the spec, plus its tier and its pictures. Read it, do not write to it. */
export type EngineFrame = FarFrame & FrameSpec & {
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
/** One frame the view layer must keep mounted, and how. */
export type MountedFrame = {
    id: string;
    index: number;
    mode: "live" | "parked" | "staging";
};
/** What the view layer must render. A new object each time it changes, so it can be compared by identity. */
export type Structure = {
    version: number;
    mounted: MountedFrame[];
};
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
};
/**
 * What {@link CanvasEngine.reconfigure} takes. The same as {@link EngineOptions}, except that `reducedMotion`
 * can be null to go back to following the system setting.
 */
export type EngineReconfigure = Omit<EngineOptions, "reducedMotion" | "colors" | "onPictureError"> & {
    reducedMotion?: boolean | null;
};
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
    drawn: {
        pictures: number;
        placeholders: number;
        labels: number;
    };
    tickMsAvg: number;
    tickMsMax: number;
    /** Engine frames since the counters were last reset, and how many of them drew the far canvas again. */
    engineFrames: number;
    farDraws: number;
    /** Pictures being made right now. */
    capturesInFlight: number;
    /** Frames waiting for a picture: staging frames, and frames the background pass has still to reach. */
    pictureQueue: number;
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
export declare class CanvasEngine {
    /** The level of detail settings in force. Change them with {@link CanvasEngine.reconfigure}. */
    readonly cfg: LodConfig;
    /** The input settings in force. Read by the input handlers on every event. Change them with {@link CanvasEngine.reconfigure}. */
    readonly input: InputConfig;
    /** Every frame, in the order they were given. */
    readonly frames: EngineFrame[];
    private byId;
    private index;
    private far;
    private viewport;
    private world;
    private provider;
    private opts;
    private lod;
    private reduced;
    private motionQuery;
    private onMotionChange;
    private colors;
    private onPictureError;
    private cam;
    private vw;
    private vh;
    private dpr;
    private originX;
    private originY;
    private visible;
    private visibleCount;
    private staging;
    private thumbs;
    private previews;
    private selected;
    private raf;
    private moving;
    private settleTimer;
    private tween;
    /** Where a scroll zoom is heading, and the screen point it keeps still. Null when no zoom is gliding. */
    private zoomGoal;
    private lastFrameAt;
    private lastFrameMs;
    /** The camera the far canvas was last drawn for, and whether what it shows has changed since. */
    private farCam;
    private farDirty;
    private farDraws;
    private frameCount;
    private structure;
    private listeners;
    private settleListeners;
    private cameraListeners;
    /** The camera the camera listeners last heard. */
    private heardCam;
    private moveListeners;
    private toolListeners;
    private scratch;
    private capturesInFlight;
    private staticInFlight;
    /** Frames whose pictures are being made again. They keep their old pictures until the new ones are ready. */
    private refresh;
    /** Counts the times every picture was thrown out of date. A picture made for an earlier round is not kept. */
    private round;
    private warmOrder;
    private warmCursor;
    private warmStart;
    private warmDone;
    /** `loading`: the canvas is held back and the first view is made. `holding`: made, kept back until the preloader has been seen long enough. `off`: shown. */
    private revealPhase;
    private revealMs;
    private revealStart;
    private preloaderShown;
    private revealTimer;
    private holdTimer;
    private showTimer;
    private fadeTimer;
    private revealListeners;
    /** Screens to bring to the sharper sizes once the first view is shown, nearest the view first. */
    private upgrades;
    private upgradeCursor;
    private resizeObserver;
    private destroyed;
    private captureMs;
    private captureParts;
    private tickMs;
    constructor(options?: EngineOptions);
    /** True when the camera jumps instead of gliding. */
    get reducedMotion(): boolean;
    /** A fixed value, or undefined and null to follow the system setting from now on. */
    private followSystemMotion;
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
    reconfigure(patch: EngineReconfigure): void;
    /** Every setting the engine is running with, as plain data. */
    getOptions(): EngineSettings;
    /** The cells of the spatial index that hold at least one frame, in world pixels. For debugging overlays. */
    debugCells(): Rect[];
    /**
     * Connects the engine to the page.
     *
     * @param viewport The element that clips the canvas and receives every gesture.
     * @param world An empty element inside the viewport. The view layer mounts screens into it and the engine transforms it.
     * @param canvas A canvas inside the viewport, before `world`. The engine draws pictures on it.
     */
    mount(viewport: HTMLElement, world: HTMLElement, canvas: HTMLCanvasElement): void;
    /** Stops every timer and frees every picture. The engine cannot be used afterwards. */
    destroy(): void;
    private measure;
    /** Changes the colours the far canvas draws with, for example after a theme change. */
    setColors(colors: Partial<FarColors>): void;
    /** What the far canvas shows has changed. Draw it again on the next frame. */
    private repaint;
    /** Replaces every frame. Tiers and pictures start again. */
    setFrames(specs: readonly FrameSpec[]): void;
    /**
     * Every picture is out of date, for example after a theme change. They are made again in the background, the
     * ones in view first. The old pictures stay on show until then, so nothing goes blank. The new ones for the
     * frames in view appear together.
     */
    invalidatePictures(): void;
    /** The frames in view, for the refresh gate. */
    private inView;
    /** Shows the new pictures the refresh gate has let go. */
    private show;
    /** The nearest frame in view that waits for a new picture and is not mounted, or -1. */
    private nextStale;
    /** Calls back as the first view goes through `loading`, `shown` (the preloader is on screen) and `ready`. */
    onReveal(cb: (phase: "loading" | "shown" | "ready") => void): () => boolean;
    private emitReveal;
    /** Holds the canvas back until the first view is complete. Does nothing when `reveal` is progressive. */
    private beginReveal;
    /** Every screen in view has its picture. Shows the canvas now, or once the preloader has been on show long enough. */
    private finishLoading;
    /** Shows the canvas. One step: the far canvas is drawn with every picture first, then everything fades in together. */
    private endReveal;
    /** True once every screen in view has its picture, or is live and painted. */
    private firstViewComplete;
    /** The smallest picture size the first view draws, so nothing sharper than that is made before the reveal. */
    private firstViewScale;
    /** A copy of the current camera. */
    getCamera(): Camera;
    /** The viewport size in CSS pixels, and the device pixel ratio. */
    getViewport(): {
        w: number;
        h: number;
        dpr: number;
    };
    /** The smallest rectangle that holds every frame. */
    getBounds(): Rect;
    /** Moves the camera at once, with no animation. */
    setCamera(cam: Camera): void;
    private moveTo;
    private startMoving;
    /** Pans by a distance in screen pixels. */
    panBy(dx: number, dy: number): void;
    /** Zooms to `z`, keeping the world point under the screen point (`sx`, `sy`) where it is. */
    zoomAtPoint(z: number, sx: number, sy: number): void;
    /**
     * Zooms toward `z` over a few frames, keeping the world point under the screen point (`sx`, `sy`) where it is.
     * Calls that arrive while a glide is running move its goal, so a stream of scroll steps becomes one smooth zoom
     * that comes to rest a moment after the last step. Zooms at once for anyone who asked for reduced motion.
     */
    zoomGlide(z: number, sx: number, sy: number): void;
    /** The zoom a glide is heading for, or the current zoom if none is running. */
    getZoomGoal(): number;
    /** One frame of a glide. The camera has settled once it arrives, so the sharp drawing does not wait. */
    private stepZoomGlide;
    /**
     * Calls back with the camera once for every engine frame in which it changed, right after the world layer has
     * been moved to it, so an overlay drawn from it sits exactly where the screens are. It is not called on a
     * frame where nothing moved, and it needs no polling. Returns a function that stops the calls.
     *
     * @example
     * const off = engine.onCamera(() => pin.style.transform = `translate(${engine.worldToScreen(x, y).x}px, ...)`);
     */
    onCamera(cb: (cam: Camera) => void): () => boolean;
    /** The screen point a world point is drawn at. Screen points are in CSS pixels from the viewport's top left corner. */
    worldToScreen(wx: number, wy: number): {
        x: number;
        y: number;
    };
    /** The world point under a screen point. Screen points are in CSS pixels from the viewport's top left corner. */
    screenToWorld(sx: number, sy: number): {
        x: number;
        y: number;
    };
    /** Where a frame is on screen, in CSS pixels from the viewport's top left corner, or null if there is no such frame. It may lie outside the viewport. */
    frameRect(id: string): Rect | null;
    /** Fits a world rectangle in the viewport. With no rectangle, fits every frame and never zooms past 100%. */
    fit(rect?: Rect, options?: {
        padding?: number;
        animate?: boolean;
        maxZoom?: number;
    }): void;
    /** Fits one frame in the viewport, at 100% at most. The frame comes alive once the camera arrives. */
    fitFrame(id: string, options?: {
        animate?: boolean;
    }): void;
    /** Glides to a camera over about a quarter of a second. Jumps if `animate` is false or reduced motion is on. */
    animateTo(target: Camera, animate?: boolean): void;
    private stopTween;
    /** Calls back each time the camera has been still for `settleMs`. Returns a function that stops the calls. */
    onSettle(cb: (cam: Camera) => void): () => boolean;
    private settle;
    /**
     * Moves the DOM origin next to the view. A frame's `left` is then a small number however far out in the world
     * it is, so the browser's 1/64 pixel layout grid and 32 bit transforms never show.
     */
    private rebase;
    private place;
    /** Asks for one more engine frame. Safe to call at any time. */
    invalidate(): void;
    private frame;
    /** Tells the camera listeners about the camera, if it is not the one they last heard. */
    private emitCamera;
    /** Draws the far canvas for the current camera. */
    private drawFar;
    /** Runs the scheduler for this frame. Returns true if work is left. */
    private updateLod;
    /** One small unit of background work. Only runs while the camera is still. Returns true if more is waiting. */
    private pumpIdle;
    /** The next frame to mount for a picture, or -1. */
    private nextToStage;
    /** While the first view is made: the nearest screen in view that has no picture, or -1. */
    private nextForFirstView;
    /**
     * After the first view is shown: the screens nearest the view are brought to the sizes the caches hold, so the
     * first zoom finds them ready. The sharp size for the nearest `maxPreviews`, the middle one for the next up to `maxThumbs`.
     */
    private nextUpgrade;
    private upgradesDone;
    /** Pictures of several mounted frames at once. Falls back to one at a time if the provider cannot. */
    private captureGroup;
    /** Keeps a new picture of a frame, in all three sizes. `round` is the round the picture was started in. */
    private store;
    /** Puts the sizes on the frame. `all` replaces every size, so none of the old look is left behind. */
    private keep;
    private buildWarmOrder;
    /** The address of the picture a frame is given, not made: the host's, or the frame's own. */
    private fileOf;
    /** True if this frame's picture can be made without mounting the screen. */
    private mountless;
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
    setFramePicture(id: string, source: string | Blob | null): boolean;
    private capture;
    /** A picture could not be made. The frame keeps its placeholder, or its last picture, and is not tried again until it is used. */
    private fail;
    private recordCapture;
    /** Keeps the two larger picture sizes inside their budgets. Frames in view keep theirs. The farthest go first. */
    private trimPictures;
    /** Calls back whenever the set of mounted frames changes. Returns a function that stops the calls. */
    subscribe: (cb: () => void) => () => void;
    /** Which frames the view layer must keep mounted right now, and in which mode. */
    getStructure: () => Structure;
    private publish;
    /** The view layer reports the host element of a mounted frame, or null when it unmounts. */
    attach(id: string, el: HTMLElement | null): void;
    /** The view layer reports that a live frame's DOM is committed. One frame later it has painted and covers its picture. */
    shown(id: string): void;
    /** A screen was used. Its picture is taken again when it stops being live. */
    touch(id: string): void;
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
    moveFrame(id: string, pos: {
        x: number;
        y: number;
    }, phase?: FrameMovePhase): boolean;
    /**
     * Calls back when a frame moves, by a drag, by the keyboard or by `moveFrame`, with its id, its new world position
     * and the phase. A host that saves positions saves on `end`. Returns a function that stops the calls.
     */
    onFrameMove(cb: (id: string, pos: {
        x: number;
        y: number;
    }, phase: FrameMovePhase) => void): () => boolean;
    /**
     * Applies a new list of frames in place if it is the same as the current one except that some frames have a new
     * `x` or `y`. Those frames are moved with {@link CanvasEngine.moveFrame} and nothing else is touched, so a host
     * that keeps positions in its own state can pass the new list without a flash.
     *
     * @returns True if the frames were moved. False if the list differs in any other way, and then nothing was
     * done and the host should call {@link CanvasEngine.setFrames}.
     */
    updateFrames(specs: readonly FrameSpec[]): boolean;
    /**
     * The frame whose name label is under a screen point, or null. The label is the name drawn above a frame, and
     * it can be hit wherever it is drawn: not when the frame is too narrow on screen to show a name, and not over
     * another frame. This is what a drag starts from when `input.frameDrag` is on.
     */
    labelAt(sx: number, sy: number): EngineFrame | null;
    /**
     * Sets what a plain drag does. `select` leaves screens to the host and pans only from empty canvas, `hand`
     * pans from everywhere, and `auto`, the default, is today's behaviour. Holding Space is a hand while it is held.
     * While the hand is active the viewport carries `data-ic-hand`, and live screens and their iframes stop taking
     * the pointer, so a drag over them pans.
     */
    setTool(tool: Tool): void;
    /** The tool in force. */
    getTool(): Tool;
    /** Calls back when the tool changes. Returns a function that stops the calls. */
    onTool(cb: (tool: Tool) => void): () => boolean;
    private toolChanged;
    /** The topmost frame under a screen point, or null. */
    frameAt(sx: number, sy: number): EngineFrame | null;
    /** A frame by id, or null. */
    get(id: string): EngineFrame | null;
    /** Selects a frame, or nothing. The selected frame gets a ring and always wins a live slot. */
    select(id: string | null): void;
    /** The selected frame, or null. */
    getSelected(): EngineFrame | null;
    /** Brings a frame fully into view if it is not already, without changing the zoom. */
    reveal(id: string): void;
    /** The nearest frame from `id` in a direction, for arrow key navigation. */
    neighbour(id: string, dir: Direction): EngineFrame | null;
    /** True once every frame has had its first picture taken. */
    isWarm(): boolean;
    /** A snapshot of the engine's counters. */
    stats(): EngineStats;
    /** Starts the frame counters again, so a measurement covers only what follows. */
    resetTickStats(): void;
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
export declare function createCanvas(options?: EngineOptions): CanvasEngine;
//# sourceMappingURL=engine.d.ts.map