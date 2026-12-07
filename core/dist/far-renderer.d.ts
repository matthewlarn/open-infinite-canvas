import type { Camera } from "./types.js";
import type { Picture } from "./pictures/types.js";
/** What the far layer needs to know about a frame. The engine owns these objects and mutates them in place. */
export type FarFrame = {
    x: number;
    y: number;
    w: number;
    h: number;
    name: string;
    /** Three sizes of the same picture. `tiny` is always kept once taken. The other two are a bounded cache. */
    tiny: Picture | null;
    thumb: Picture | null;
    preview: Picture | null;
    /** True once the live DOM for this frame has been painted. */
    liveShown: boolean;
};
/** The colours the far canvas draws with. A canvas cannot read CSS, so they are passed in. */
export type FarColors = {
    /** The background of the canvas. */
    canvas: string;
    /** The fill of a screen that is drawn live or as a picture. Also the colour of the bars in a placeholder. */
    surface: string;
    /** The hairline round every frame. */
    border: string;
    /** Frame names. */
    label: string;
    /** The selection ring. */
    accent: string;
    /** The fill of a placeholder, the flat box drawn for a screen that has no picture yet. Defaults to `skeleton`. */
    skeleton: string;
    /** Overrides the fill of a placeholder, if it should differ from `skeleton`. */
    placeholder?: string;
};
/** The narrowest a frame can be on screen and still show its name. Hit testing of names uses the same width. */
export declare const LABEL_MIN_WIDTH = 96;
/**
 * Draws every visible frame that is not live as a bitmap on one canvas a little larger than the viewport.
 *
 * The cost of a frame is one `drawImage`, whatever the screen it pictures contains. Memory is fixed by the
 * viewport, not by the world. Nothing here creates a compositor layer per frame.
 *
 * The canvas is drawn with a margin all round (the overscan). Between drawings the engine moves and scales the
 * canvas element itself, which the compositor does without the main thread. It is only drawn again when that
 * would uncover an edge, stretch the picture too far, or show something that has changed.
 */
export declare class FarRenderer {
    canvas: HTMLCanvasElement;
    private ctx;
    private dpr;
    private vw;
    private vh;
    /** Extra CSS pixels drawn on every side of the viewport. */
    private overscan;
    colors: FarColors;
    /** Frames drawn as pictures or placeholders in the last draw. Read by the benchmark. */
    lastDrawn: {
        pictures: number;
        placeholders: number;
        labels: number;
    };
    constructor(canvas: HTMLCanvasElement);
    resize(vw: number, vh: number, dpr: number, overscan: number): void;
    /** @param quality How pictures are smoothed when they are scaled. `off` draws hard pixels. */
    draw(cam: Camera, frames: FarFrame[], visible: number[], count: number, selected: number, quality: "high" | "low" | "off"): void;
    private placeholder;
}
//# sourceMappingURL=far-renderer.d.ts.map