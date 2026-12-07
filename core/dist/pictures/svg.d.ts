import { type PictureProvider } from "./types.js";
/** All CSS a document has loaded, as one string. Cached until the number of sheets or rules changes, or `invalidateCss` is called. */
export declare function pageCss(doc?: Document): string;
/** Forgets the cached CSS. Call it after changing a rule in place, which the cache cannot see. */
export declare function invalidateCss(doc?: Document): void;
/**
 * Pictures made by copying the screen and the page's CSS into an SVG image, which the browser then draws.
 *
 * This is the fallback that needs nothing from the browser beyond SVG `foreignObject`. Fidelity is good, not
 * exact. It cannot see cross-origin images, canvas pixels, video frames, web fonts that are not inlined, or
 * the inside of a cross-origin iframe. A same-origin iframe screen is copied from its own document.
 *
 * Several screens are drawn in one image, because the page's stylesheet is embedded in every image and that is
 * most of the cost.
 */
export declare function svgProvider(): PictureProvider;
//# sourceMappingURL=svg.d.ts.map