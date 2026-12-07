import type { KeyAction, KeyMap } from "./types.js";
/** The parts of a keyboard event that a key is matched on. */
export type KeyLike = Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;
/**
 * True if the event is the key `spec` names.
 *
 * Alt, Ctrl and Meta must match exactly. A digit or a letter is matched by what it types, or by its place on the
 * keyboard, so `Shift+1` works where Shift turns 1 into another character. Shift must match exactly for those and for
 * named keys such as `ArrowLeft`. A key written without Shift that is punctuation typed as itself, like `+`, ignores
 * Shift, because on most layouts the shifted key is the one that types it.
 */
export declare function matchKey(e: KeyLike, spec: string): boolean;
/** The action whose keys include this event, or null. */
export declare function keyAction(keys: KeyMap, e: KeyLike): KeyAction | null;
//# sourceMappingURL=keys.d.ts.map