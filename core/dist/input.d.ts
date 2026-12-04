import type { CanvasEngine } from "./engine.js";
/** Options for {@link attachInput}. */
export type InputOptions = {
    /** Elements that keep their own pointer and wheel behaviour, for example a live frame. */
    isInteractive: (target: Element) => boolean;
    /** A click on a frame, or on empty canvas (null). */
    onSelect?: (id: string | null) => void;
    /** A double click on a frame. */
    onOpen?: (id: string) => void;
};
/**
 * Pointer, wheel, pinch and keyboard handling for one viewport.
 *
 *   Scroll or two-finger drag    pan (or zoom, with `input.wheel` set to `zoom`)
 *   Pinch, or Ctrl/Cmd + scroll  zoom toward the pointer
 *   Drag empty canvas            pan, with a short glide on release
 *   Middle button, or Space      pan from anywhere (the button and Space are settings)
 *   Arrow keys                   pan (Shift for larger steps)
 *   + and -                      zoom about the centre
 *   0                            100%
 *   1                            fit everything
 *   2                            fit the selected frame
 *
 * Ctrl/Cmd + plus and minus are left alone. They belong to the browser's own zoom, which some people depend on.
 *
 * The settings are read from `engine.input` on every event, so `engine.reconfigure({ input })` takes effect at once.
 *
 * @returns A function that removes every listener.
 */
export declare function attachInput(engine: CanvasEngine, viewport: HTMLElement, options: InputOptions): () => void;
//# sourceMappingURL=input.d.ts.map