import type { Camera, Rect } from "./types.js";
/** The default smallest zoom: 2%. */
export declare const MIN_ZOOM = 0.02;
/** The default largest zoom: 6,400%. */
export declare const MAX_ZOOM = 64;
/** `v` held between `lo` and `hi`. */
export declare const clamp: (v: number, lo: number, hi: number) => number;
/** Zoom to `z`, keeping the world point under the screen point (cx, cy) where it is. */
export declare function zoomAt(cam: Camera, z: number, cx: number, cy: number, minZ?: number, maxZ?: number): Camera;
/** The camera that fits `rect` into a viewport of `vw` by `vh` with `pad` screen pixels around it. */
export declare function fitRect(rect: Rect, vw: number, vh: number, pad?: number, minZ?: number, maxZ?: number): Camera;
/** The part of the world a viewport of `vw` by `vh` shows, grown by `marginPx` screen pixels on every side. */
export declare function viewRect(cam: Camera, vw: number, vh: number, marginPx?: number): Rect;
/** The world point under a screen point. */
export declare const screenToWorld: (cam: Camera, sx: number, sy: number) => {
    x: number;
    y: number;
};
/** The screen point a world point is drawn at. */
export declare const worldToScreen: (cam: Camera, wx: number, wy: number) => {
    x: number;
    y: number;
};
/** True if two rectangles overlap. Touching edges do not count. */
export declare const intersects: (a: Rect, b: Rect) => boolean;
/** The smallest rectangle that holds every rectangle given. A 1 by 1 rectangle at the origin if there are none. */
export declare function unionRects(rects: readonly Rect[]): Rect;
/**
 * The camera a fraction `t` of the way from `a` to `b`. Zoom moves in log space so the motion feels even, and
 * the world point at the centre of the viewport moves in a straight line.
 */
export declare function lerpCamera(a: Camera, b: Camera, t: number, vw: number, vh: number): Camera;
//# sourceMappingURL=camera.d.ts.map