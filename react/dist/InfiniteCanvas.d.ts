import * as React from "react";
import { type CSSProperties, type ReactNode } from "react";
import { type CanvasEngine, type EngineOptions, type FrameSpec, type MountedFrame } from "open-infinite-canvas";
/** Props for {@link InfiniteCanvas}. */
export type InfiniteCanvasProps = {
    /** Every screen on the canvas. Keep the array's identity stable between renders, or every screen starts again. */
    frames: readonly FrameSpec[];
    /**
     * Draws one screen. Only called for frames the engine has decided to mount. Not called for a frame with
     * `src`, which is rendered as an iframe. Keep the function's identity stable.
     */
    renderFrame: (frame: FrameSpec) => ReactNode;
    /** The accessible name of the whole canvas. */
    label: string;
    /** Engine options, read once when the canvas mounts. Defaults are 24 live screens and 24 parked. */
    options?: EngineOptions;
    /** Called once the engine is mounted and has its frames. */
    onReady?: (engine: CanvasEngine) => void;
    /** Called when the selected frame changes, by pointer or by keyboard. */
    onSelect?: (id: string | null) => void;
    /** Added to the viewport element. */
    className?: string;
    /** Added to the viewport element. */
    style?: CSSProperties;
    /**
     * Floats over the canvas in screen pixels and is not moved by pan or zoom. Mark interactive parts with
     * `data-ic-chrome` so the canvas leaves their pointer events alone.
     */
    children?: ReactNode;
};
/** What {@link useFrame} returns. */
export type FrameContext = {
    frame: FrameSpec;
    /** `live` when the screen is visible and interactive, `parked` when hidden, `staging` while its picture is taken. */
    mode: MountedFrame["mode"];
};
/** The engine of the nearest {@link InfiniteCanvas}. For overlays and screens that move the camera. */
export declare function useInfiniteCanvas(): CanvasEngine;
/** Inside a screen: its frame and whether it is live, parked or staging. Null outside a screen. */
export declare function useFrame(): FrameContext | null;
/**
 * True when this React has `Activity` (19.2 and later). A parked screen then keeps its state and has its
 * effects turned off. Without it a parked screen keeps its state, is hidden with CSS, and its effects go on running.
 */
export declare const hasActivity: boolean;
/**
 * The React binding. It renders what the engine asks for and nothing more.
 *
 * Camera moves never pass through React. The only renders are when a frame changes tier, and those are marked
 * as transitions so React can spread the work over several frames.
 *
 * Import `open-infinite-canvas/styles.css` once, and give the canvas's parent a size.
 *
 * @example
 * <InfiniteCanvas label="Checkout redesign" frames={frames} renderFrame={(frame) => <Screen id={frame.id} />} />
 */
export declare function InfiniteCanvas({ frames, renderFrame, options, label, onReady, onSelect, className, style, children }: InfiniteCanvasProps): React.JSX.Element;
//# sourceMappingURL=InfiniteCanvas.d.ts.map