import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_KEYS } from "../src/types";
import { keyAction, matchKey, type KeyLike } from "../src/keys";
import { mountedEngine, spec } from "./fakes";

afterEach(() => vi.unstubAllGlobals());

const key = (k: string, code: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });

describe("matchKey", () => {
  it("matches a plain key by what it types", () => {
    expect(matchKey(key("1", "Digit1"), "1")).toBe(true);
    expect(matchKey(key("2", "Digit2"), "1")).toBe(false);
  });

  it("matches Shift and a digit by its place on the keyboard, where Shift types another character", () => {
    expect(matchKey(key("!", "Digit1", { shiftKey: true }), "Shift+1")).toBe(true);
  });

  it("does not let a plain digit fire on Shift and that digit, or the reverse", () => {
    expect(matchKey(key("!", "Digit1", { shiftKey: true }), "1")).toBe(false);
    expect(matchKey(key("1", "Digit1"), "Shift+1")).toBe(false);
  });

  it("needs Alt, Ctrl and Meta to match exactly", () => {
    expect(matchKey(key("+", "Equal", { ctrlKey: true, shiftKey: true }), "+")).toBe(false);
    expect(matchKey(key("-", "Minus", { metaKey: true }), "-")).toBe(false);
    expect(matchKey(key("ArrowLeft", "ArrowLeft", { altKey: true }), "Alt+ArrowLeft")).toBe(true);
    expect(matchKey(key("ArrowLeft", "ArrowLeft", { altKey: true }), "ArrowLeft")).toBe(false);
    expect(matchKey(key("k", "KeyK", { metaKey: true }), "Cmd+K")).toBe(true);
  });

  it("ignores Shift on punctuation that is typed as itself, as before", () => {
    expect(matchKey(key("+", "Equal", { shiftKey: true }), "+")).toBe(true);
    expect(matchKey(key("=", "Equal"), "=")).toBe(true);
  });

  it("reads a plus sign as a key", () => {
    expect(matchKey(key("+", "Equal", { shiftKey: true }), "Shift++")).toBe(true);
  });

  it("matches letters in either case, and by place", () => {
    expect(matchKey(key("v", "KeyV"), "V")).toBe(true);
    expect(matchKey(key("V", "KeyV", { shiftKey: true }), "Shift+v")).toBe(true);
    expect(matchKey(key("v", "KeyV", { shiftKey: true }), "v")).toBe(false);
    expect(matchKey(key("м", "KeyV"), "v")).toBe(true);
  });
});

describe("keyAction", () => {
  it("finds the action for the default keys", () => {
    expect(keyAction(DEFAULT_KEYS, key("1", "Digit1"))).toBe("fit");
    expect(keyAction(DEFAULT_KEYS, key("2", "Digit2"))).toBe("zoomToSelection");
    expect(keyAction(DEFAULT_KEYS, key("0", "Digit0"))).toBe("zoom100");
    expect(keyAction(DEFAULT_KEYS, key("=", "Equal"))).toBe("zoomIn");
    expect(keyAction(DEFAULT_KEYS, key("-", "Minus"))).toBe("zoomOut");
    expect(keyAction(DEFAULT_KEYS, key("!", "Digit1", { shiftKey: true }))).toBeNull();
  });
});

describe("input.keys", () => {
  it("keeps the default keys of every action that is not named", () => {
    const { engine } = mountedEngine({ input: { keys: { fit: ["Shift+1", "0"] } } });
    expect(engine.input.keys).toEqual({ ...DEFAULT_KEYS, fit: ["Shift+1", "0"] });
  });

  it("extends a default list when the host spreads it", () => {
    const { engine } = mountedEngine({ input: { keys: { fit: [...DEFAULT_KEYS.fit, "Shift+1"] } } });
    expect(engine.input.keys.fit).toEqual(["1", "Shift+1"]);
  });

  it("turns a shortcut off with an empty list", () => {
    const { engine } = mountedEngine({ input: { keys: { zoomIn: [] } } });
    expect(engine.input.keys.zoomIn).toEqual([]);
    expect(engine.input.keys.zoomOut).toEqual(["-"]);
  });

  it("changes while the canvas runs, and only for the actions given", () => {
    const { engine } = mountedEngine({ input: { keys: { fit: ["Shift+1"] } } }, [spec("a", 0, 0)]);
    engine.reconfigure({ input: { keys: { zoom100: ["Shift+0"] } } });
    expect(engine.input.keys).toEqual({ ...DEFAULT_KEYS, fit: ["Shift+1"], zoom100: ["Shift+0"] });
  });

  it("never shares its lists with the caller or with the defaults", () => {
    const mine = ["Shift+1"];
    const { engine } = mountedEngine({ input: { keys: { fit: mine } } });
    mine.push("x");
    engine.getOptions().input.keys.fit.push("y");
    expect(engine.input.keys.fit).toEqual(["Shift+1"]);
    expect(DEFAULT_KEYS.fit).toEqual(["1"]);
  });
});
