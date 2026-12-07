import type { PictureProvider } from "./types.js";
/**
 * The default provider. It uses HTML in Canvas where the browser has it and SVG everywhere else.
 *
 * If an HTML in Canvas picture fails once, every later picture is made with SVG. So a browser with a broken or
 * half-finished build of the proposal still gets pictures, and Safari and Firefox never try it at all.
 *
 * @param options.preferHtmlInCanvas Set to false to always use SVG. Defaults to true.
 */
export declare function autoProvider(options?: {
    preferHtmlInCanvas?: boolean;
}): PictureProvider;
//# sourceMappingURL=auto.d.ts.map