import type { FrameSpec, Rect } from "./types.js";
/** A direction for arrow key travel between frames. */
export type Direction = "left" | "right" | "up" | "down";
/**
 * The index of the nearest rectangle from `from` in a direction, or -1.
 *
 * Straight ahead beats nearer but off to the side: the score is the distance along the direction plus three
 * times the distance across it.
 */
export declare function neighbourIndex(rects: readonly Rect[], from: number, dir: Direction): number;
/**
 * Frame ids in reading order: rows from top to bottom, then left to right inside a row. The order a sighted
 * reader would take, and the order a screen reader is given.
 */
export declare function readingOrder(frames: readonly FrameSpec[]): string[];
/** Options for {@link layoutRows}. */
export type LayoutRowsOptions = {
    /** Space between frames in a row, in world pixels. Defaults to 80. */
    gapX?: number;
    /** Space between rows, in world pixels. Defaults to 140, which leaves room for names. */
    gapY?: number;
    /** A row wraps before it grows wider than this. Defaults to a width that makes the world roughly 16:10. */
    maxRowWidth?: number;
};
/**
 * Places frames in rows, left to right, wrapping at `maxRowWidth`. A new `group` starts a new row.
 *
 * A pure function. Positions are worked out from the sizes given and nothing is measured from the DOM.
 *
 * @returns New frame objects with `x` and `y` filled in, in the order given.
 */
export declare function layoutRows<T extends Omit<FrameSpec, "x" | "y">>(specs: readonly T[], options?: LayoutRowsOptions): (T & {
    x: number;
    y: number;
})[];
//# sourceMappingURL=layout.d.ts.map