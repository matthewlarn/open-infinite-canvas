import type { KeyAction, KeyMap } from "./types.js";

/** The parts of a keyboard event that a key is matched on. */
export type KeyLike = Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

type Chord = { key: string; alt: boolean; ctrl: boolean; meta: boolean; shift: boolean };

const cache = new Map<string, Chord>();
const CHORD = /^((?:(?:alt|ctrl|control|meta|cmd|shift)\+)*)(.+)$/i;

/** Reads a key such as `1`, `+`, `Shift+1` or `Alt+ArrowLeft`. Modifiers come first, joined with plus signs. */
function parse(spec: string): Chord {
  let chord = cache.get(spec);
  if (chord) return chord;
  const m = CHORD.exec(spec.trim());
  const mods = (m?.[1] ?? "").toLowerCase();
  chord = { key: m?.[2] ?? spec, alt: mods.includes("alt+"), ctrl: /ctrl\+|control\+/.test(mods), meta: /meta\+|cmd\+/.test(mods), shift: mods.includes("shift+") };
  cache.set(spec, chord);
  return chord;
}

/**
 * True if the event is the key `spec` names.
 *
 * Alt, Ctrl and Meta must match exactly. A digit or a letter is matched by what it types, or by its place on the
 * keyboard, so `Shift+1` works where Shift turns 1 into another character. Shift must match exactly for those and for
 * named keys such as `ArrowLeft`. A key written without Shift that is punctuation typed as itself, like `+`, ignores
 * Shift, because on most layouts the shifted key is the one that types it.
 */
export function matchKey(e: KeyLike, spec: string): boolean {
  const c = parse(spec);
  if (c.alt !== e.altKey || c.ctrl !== e.ctrlKey || c.meta !== e.metaKey) return false;
  const k = c.key;
  const single = k.length === 1;
  const letter = /^[a-z]$/i.test(k);
  const typed = e.key === k || (letter && e.key.toLowerCase() === k.toLowerCase());
  const placed = !typed && (e.code === k || (/^\d$/.test(k) && e.code === `Digit${k}`) || (letter && e.code === `Key${k.toUpperCase()}`));
  if (!typed && !placed) return false;
  return c.shift === e.shiftKey || (typed && single && !letter && !c.shift);
}

/** The action whose keys include this event, or null. */
export function keyAction(keys: KeyMap, e: KeyLike): KeyAction | null {
  for (const action of Object.keys(keys) as KeyAction[]) {
    for (const spec of keys[action]) if (matchKey(e, spec)) return action;
  }
  return null;
}
