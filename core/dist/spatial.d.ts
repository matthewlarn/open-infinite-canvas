import type { Rect } from "./types.js";
/**
 * A uniform grid over world space. Each cell lists the frames that touch it.
 *
 * A grid beats a tree here. Frames move rarely, a query is a handful of cell lookups, and an update is two set
 * operations. Atlassian reached the same choice for its whiteboard and rejected quad trees for the rebuild cost.
 */
export declare class GridIndex {
    private cell;
    private cells;
    private rects;
    private stamp;
    private tick;
    /** @param cell The side of one grid cell in world pixels. A few screens wide works well. */
    constructor(cell?: number);
    private key;
    /** Replaces the contents. The index keeps the array and reads rectangles from it by position. */
    load(rects: readonly Rect[]): void;
    private add;
    /**
     * Takes frame `i` out of the cells its rectangle covers now. Call it before the rectangle changes, then call
     * {@link GridIndex.insert} once it has. Only the cells the frame touches are visited.
     */
    remove(i: number): void;
    /** Puts frame `i` into the cells its rectangle covers now. */
    insert(i: number): void;
    /** Indexes of every frame that touches `q`, written into `out`. Returns the count. */
    query(q: Rect, out: number[]): number;
    private collect;
    /** The side of one cell in world pixels. */
    get cellSize(): number;
    /** Every cell that holds at least one rectangle, as a world rectangle. For debugging overlays. */
    cellRects(): Rect[];
    /** The topmost frame under a world point, or -1. Later frames sit above earlier ones. */
    hit(wx: number, wy: number): number;
}
//# sourceMappingURL=spatial.d.ts.map