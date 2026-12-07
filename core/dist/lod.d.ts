import { type Camera, type LodConfig, type Rect, type Tier } from "./types.js";
/** What the scheduler needs to know about a frame. It mutates `tier`, `prio` and `lastLiveAt` in place. */
export type LodFrame = Rect & {
    tier: Tier;
    /** Scratch value used for sorting. */
    prio: number;
    /** When the frame last became live. */
    lastLiveAt: number;
};
/** One frame's worth of facts for the scheduler. */
export type LodInput = {
    cam: Camera;
    /** Viewport size in CSS pixels. */
    vw: number;
    vh: number;
    /** Indexes of the frames near the view, and how many of them are valid. */
    visible: ArrayLike<number>;
    visibleCount: number;
    /** Index of the selected frame, or -1. The selected frame always wins a live slot. */
    selected: number;
    /** True while the camera is moving. */
    moving: boolean;
    /** How long the previous animation frame took, in milliseconds. */
    lastFrameMs: number;
    /** A timestamp, in any unit that only grows. */
    now: number;
};
/** Side effects the owner of the scheduler wants to run when a frame changes tier. */
export type LodHooks = {
    /** A frame became live. `from` is the tier it left. */
    onPromote?(index: number, from: Tier): void;
    /** A live frame was parked. */
    onDemote?(index: number): void;
    /** A parked frame is being unmounted. Return the tier it falls to. The default is `placeholder`. */
    onEvict?(index: number): Tier;
};
export type LodResult = {
    /** True if any frame changed tier, so the view layer must render. */
    changed: boolean;
    /** True if work was left over for the next animation frame. */
    pending: boolean;
};
/** The budgets {@link mountBudget} reads. */
export type MountBudgetConfig = Pick<LodConfig, "mountsStill" | "mountsMoving" | "lateFrameMs">;
/**
 * How many screens may be mounted in this animation frame.
 *
 * Mounting a screen is the one expensive step. By default one per frame while the camera moves, none after a
 * late frame, two per frame when the camera is still. Pass `cfg` to change the numbers.
 */
export declare function mountBudget(moving: boolean, lastFrameMs: number, cfg?: MountBudgetConfig): number;
/**
 * The frames that should be live, nearest the centre of the view first, written into `out`.
 *
 * A frame qualifies when the zoom is at or above `liveInScale`, or at or above `liveOutScale` if it is live
 * already. The gap between the two stops a frame flickering between tiers. A live frame keeps its place unless
 * another is clearly nearer, and the selected frame always comes first. At most `maxLive` are returned.
 */
export declare function pickLive<F extends LodFrame>(frames: readonly F[], input: Pick<LodInput, "cam" | "vw" | "vh" | "visible" | "visibleCount" | "selected">, cfg: Pick<LodConfig, "liveInScale" | "liveOutScale" | "maxLive">, out?: number[]): number[];
/**
 * The level of detail scheduler. It decides which frames are live and which are parked, inside fixed budgets,
 * and moves only a few frames between tiers in any one animation frame.
 *
 * It has no DOM in it. The engine calls {@link LodScheduler.update} once per animation frame and renders
 * whatever changed.
 */
export declare class LodScheduler<F extends LodFrame = LodFrame> {
    private cfg;
    private frames;
    private hooks;
    /** Indexes of the live frames. */
    readonly live: Set<number>;
    /** Indexes of the parked frames, oldest first. */
    readonly parked: number[];
    /** Running totals since the scheduler was made. */
    readonly counters: {
        promotions: number;
        demotions: number;
        evictions: number;
    };
    private want;
    private wantSet;
    /**
     * @param cfg Read on every pass, so changing a field in place takes effect on the next one. Budgets left out
     *   come from {@link DEFAULT_LOD}.
     */
    constructor(cfg: Pick<LodConfig, "liveInScale" | "liveOutScale" | "maxLive" | "maxParked"> & Partial<MountBudgetConfig & Pick<LodConfig, "evictionsPerFrame">>, frames: readonly F[], hooks?: LodHooks);
    /** Forgets every live and parked frame. Call it after the frame list is replaced. */
    reset(): void;
    /** One pass. Demotes live frames that are no longer wanted, promotes within the mount budget, evicts past the parked budget. */
    update(input: LodInput): LodResult;
    private promote;
    private demote;
    private evict;
}
//# sourceMappingURL=lod.d.ts.map