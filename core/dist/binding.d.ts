import { CanvasEngine, type EngineOptions, type FrameMovePhase } from "./engine.js";
import type { FrameSpec } from "./types.js";
/** What counts as a control that can take focus inside a screen. */
export declare const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex=\"-1\"])";
/** The elements a view layer hands to {@link connectCanvas}. All four sit inside the viewport. */
export type CanvasParts = {
    /** The element that clips the canvas and receives gestures. Class `ic-viewport`. */
    viewport: HTMLElement;
    /** The element screens are mounted into. Class `ic-world`. */
    world: HTMLElement;
    /**
     * An empty ordered list. It is filled with one entry per frame for keyboards and screen readers. Class
     * `ic-list`. Put it before `world` in the document, so Tab reaches it before the controls of live screens.
     */
    list: HTMLElement;
    /** An empty polite live region. Selection is announced through it. Class `ic-sr`. */
    status: HTMLElement;
};
/** Options for {@link connectCanvas}. */
export type ConnectOptions = {
    /** The accessible name of the whole canvas. */
    label: string;
    /** Called when the selected frame changes, by pointer or by keyboard. */
    onSelect?: (id: string | null) => void;
    /**
     * Called as a frame moves, by a drag on its name or by Alt and an arrow key (with `input.frameDrag` on), or by
     * `engine.moveFrame`. `move` comes with every step of a drag, `end` when it is dropped or after a key press, and
     * `cancel` when Escape put the frame back. Save positions on `end`.
     */
    onFrameMove?: (id: string, pos: {
        x: number;
        y: number;
    }, phase: FrameMovePhase) => void;
};
/** What {@link connectCanvas} returns. */
export type CanvasConnection = {
    /** Rebuilds the keyboard list for a new set of frames. Call it after `engine.setFrames`. */
    setFrames(frames: readonly FrameSpec[]): void;
    /** Removes every listener and empties the list. */
    destroy(): void;
};
/**
 * Wires an engine to its elements: pointer, wheel and key input, the keyboard list of every screen, focus
 * travel in and out of live screens, announcements, and the note that a screen was used.
 *
 * A view layer calls this once after `engine.mount`. It is everything about the canvas that is not rendering
 * screens, so every view layer behaves the same for a keyboard and a screen reader.
 *
 * What it sets up:
 *
 * - One tab stop in the list. Arrow keys move to the nearest screen in that direction. Home and End go to the
 *   first and last.
 * - Focus on an entry selects that screen, rings it, pans it into view and announces its name and position.
 * - Enter or Space opens the screen and moves focus to its first control once it is live.
 * - Escape inside a live screen returns focus to that screen's entry.
 * - With `input.frameDrag` on, Alt and an arrow key move the focused screen, and the list is put back in reading
 *   order once a screen has moved.
 */
export declare function connectCanvas(engine: CanvasEngine, parts: CanvasParts, options: ConnectOptions): CanvasConnection;
/** Options for {@link mountCanvas}. */
export type MountOptions = EngineOptions & {
    frames: readonly FrameSpec[];
    /** The accessible name of the whole canvas. */
    label: string;
    /**
     * Fills the host element of a screen that is being mounted. May return a function that cleans up when the
     * screen is unmounted. Not called for a frame with `src`, which is given an iframe.
     */
    renderFrame: (frame: FrameSpec, host: HTMLElement) => void | (() => void);
    /** Called when the selected frame changes. */
    onSelect?: (id: string | null) => void;
    /** Called as a frame moves. See {@link ConnectOptions.onFrameMove}. */
    onFrameMove?: ConnectOptions["onFrameMove"];
};
/** What {@link mountCanvas} returns. */
export type MountedCanvas = {
    engine: CanvasEngine;
    /** The viewport element that was added to the container. */
    element: HTMLElement;
    /**
     * Gives the canvas new frames. If only some positions changed, those frames move in place and nothing else is
     * touched. Anything else replaces every frame.
     */
    setFrames(frames: readonly FrameSpec[]): void;
    /** Unmounts every screen, removes the viewport and destroys the engine. */
    destroy(): void;
};
/**
 * A complete canvas in plain DOM, with no framework.
 *
 * It builds the viewport inside `container`, mounts and unmounts screens as the engine asks, and wires up
 * input and the keyboard list. Import `open-infinite-canvas/styles.css` once, and give the container a size.
 *
 * A parked screen is hidden with `display: none`. Its DOM and state are kept, but nothing pauses its timers.
 * The React binding pauses effects as well.
 *
 * @example
 * const canvas = mountCanvas(document.getElementById("stage"), {
 *   label: "Every screen",
 *   frames,
 *   renderFrame(frame, host) {
 *     host.innerHTML = `<h1>${frame.name}</h1>`;
 *   },
 * });
 */
export declare function mountCanvas(container: HTMLElement, options: MountOptions): MountedCanvas;
//# sourceMappingURL=binding.d.ts.map