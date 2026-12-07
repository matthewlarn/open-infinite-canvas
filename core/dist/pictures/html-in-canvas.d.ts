import { type PictureProvider } from "./types.js";
/**
 * Whether this browser has a drawing call from the HTML in Canvas proposal, and which one.
 *
 * `drawElementImage` is the name in the current proposal. `drawElement` is the name in the first flagged
 * builds of Chromium. Null means neither, which is every browser without the flag at the time of writing.
 */
export declare function htmlInCanvasSupport(): "drawElementImage" | "drawElement" | null;
/**
 * Pictures painted by the browser itself, through the HTML in Canvas proposal.
 *
 * The browser paints real elements into a canvas, so the picture matches the page: fonts, images and all.
 * The proposal only draws an element that is a child of the canvas. So this provider puts a copy of the screen
 * inside a hidden canvas, in the same document and under the same CSS, lets the browser lay it out, and draws
 * that. The screen itself is never moved.
 *
 * Experimental. The proposal is behind a flag in Chromium and absent elsewhere, and its names have changed
 * once already. `capture` rejects where the call is missing. Use {@link autoProvider} to fall back to SVG.
 *
 * In current builds the canvas is marked as tainted after the call, so the pixels cannot be read back or
 * saved. The engine only draws pictures, so that does not matter to it.
 */
export declare function htmlInCanvasProvider(): PictureProvider;
//# sourceMappingURL=html-in-canvas.d.ts.map