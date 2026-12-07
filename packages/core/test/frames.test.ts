import { afterEach, describe, expect, it, vi } from "vitest";
import { moveFrameByKey } from "../src/input";
import { GridIndex } from "../src/spatial";
import { mountedEngine, spec } from "./fakes";

afterEach(() => vi.unstubAllGlobals());

describe("GridIndex.remove and insert", () => {
  it("moves a rectangle between cells without rebuilding the others", () => {
    const rects = [
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 5000, y: 5000, w: 100, h: 100 },
    ];
    const index = new GridIndex(1000);
    index.load(rects);
    index.remove(0);
    rects[0].x = 9000;
    rects[0].y = 9000;
    index.insert(0);
    expect(index.hit(50, 50)).toBe(-1);
    expect(index.hit(9050, 9050)).toBe(0);
    expect(index.hit(5050, 5050)).toBe(1);
    const out: number[] = [];
    expect(index.query({ x: 8900, y: 8900, w: 400, h: 400 }, out)).toBe(1);
    expect(out[0]).toBe(0);
  });

  it("handles a rectangle that spans several cells", () => {
    const rects = [{ x: 900, y: 900, w: 300, h: 300 }];
    const index = new GridIndex(1000);
    index.load(rects);
    index.remove(0);
    rects[0].x = -5000;
    index.insert(0);
    expect(index.query({ x: 800, y: 800, w: 500, h: 500 }, [])).toBe(0);
    expect(index.query({ x: -5100, y: 900, w: 500, h: 100 }, [])).toBe(1);
  });
});

describe("moveFrame", () => {
  it("moves one frame, and hit testing follows", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0), spec("b", 1000, 0)]);
    engine.setCamera({ x: 0, y: 0, z: 1 });
    expect(engine.frameAt(100, 100)?.id).toBe("a");
    expect(engine.moveFrame("a", { x: 3000, y: 2000 })).toBe(true);
    expect(engine.frameAt(100, 100)).toBeNull();
    expect(engine.frameAt(3100, 2100)?.id).toBe("a");
    expect(engine.get("b")).toMatchObject({ x: 1000, y: 0 });
    expect(engine.getBounds()).toEqual({ x: 1000, y: 0, w: 2400, h: 2300 });
  });

  it("keeps the pictures, the tier and the live element, and places the element", () => {
    const { engine } = mountedEngine({ origin: "fixed" }, [spec("a", 10, 20)]);
    const f = engine.get("a")!;
    const el = { style: {} as Record<string, string> } as unknown as HTMLElement;
    const tiny = { bitmap: { close: vi.fn() }, w: 1, h: 1, scale: 0.1, bytes: 4 };
    Object.assign(f, { tiny, tier: "live", captured: true });
    engine.attach("a", el);
    engine.moveFrame("a", { x: 500, y: 600 });
    expect(f.tiny).toBe(tiny);
    expect(tiny.bitmap.close).not.toHaveBeenCalled();
    expect(f.tier).toBe("live");
    expect(f.el).toBe(el);
    expect(el.style).toMatchObject({ left: "500px", top: "600px" });
    expect(engine.stats().frames).toBe(1);
  });

  it("refuses an unknown frame and a position that is not a number", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0)]);
    expect(engine.moveFrame("nope", { x: 1, y: 1 })).toBe(false);
    expect(engine.moveFrame("a", { x: Number.NaN, y: 1 })).toBe(false);
    expect(engine.get("a")).toMatchObject({ x: 0, y: 0 });
  });

  it("tells listeners about changed moves, and about every end and cancel", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0)]);
    const heard: string[] = [];
    const off = engine.onFrameMove((id, pos, phase) => heard.push(`${id} ${pos.x},${pos.y} ${phase}`));
    engine.moveFrame("a", { x: 5, y: 6 }, "move");
    engine.moveFrame("a", { x: 5, y: 6 }, "move");
    engine.moveFrame("a", { x: 5, y: 6 }, "end");
    engine.moveFrame("a", { x: 0, y: 0 }, "cancel");
    expect(heard).toEqual(["a 5,6 move", "a 5,6 end", "a 0,0 cancel"]);
    off();
    engine.moveFrame("a", { x: 9, y: 9 });
    expect(heard).toHaveLength(3);
  });

  it("draws the far canvas again on the next frame", () => {
    const { engine, tick } = mountedEngine({}, [spec("a", 0, 0)]);
    tick();
    engine.resetTickStats();
    engine.moveFrame("a", { x: 50, y: 50 });
    tick();
    expect(engine.stats().farDraws).toBe(1);
  });
});

describe("updateFrames", () => {
  it("moves the frames that changed and says it did", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0), spec("b", 1000, 0)]);
    const heard: string[] = [];
    engine.onFrameMove((id) => heard.push(id));
    const a = engine.get("a");
    expect(engine.updateFrames([spec("a", 700, 0), spec("b", 1000, 0)])).toBe(true);
    expect(engine.get("a")).toBe(a);
    expect(engine.get("a")).toMatchObject({ x: 700 });
    expect(heard).toEqual(["a"]);
  });

  it("does nothing, and says so, when anything but a position changed", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0), spec("b", 1000, 0)]);
    expect(engine.updateFrames([spec("a", 700, 0), spec("b", 1000, 0, { name: "Other" })])).toBe(false);
    expect(engine.updateFrames([spec("a", 0, 0)])).toBe(false);
    expect(engine.updateFrames([spec("a", 0, 0), spec("c", 1000, 0)])).toBe(false);
    expect(engine.updateFrames([spec("a", 0, 0, { w: 10 }), spec("b", 1000, 0)])).toBe(false);
    expect(engine.get("a")).toMatchObject({ x: 0 });
  });
});

describe("labelAt", () => {
  it("finds the frame whose name is under the point", () => {
    const { engine } = mountedEngine({}, [spec("a", 100, 100)]);
    engine.setCamera({ x: 0, y: 0, z: 1 });
    expect(engine.labelAt(150, 90)?.id).toBe("a");
    expect(engine.labelAt(150, 120)).toBeNull();
    expect(engine.labelAt(150, 60)).toBeNull();
    expect(engine.labelAt(50, 90)).toBeNull();
    expect(engine.labelAt(550, 90)).toBeNull();
  });

  it("follows the camera", () => {
    const { engine } = mountedEngine({}, [spec("a", 100, 100)]);
    engine.setCamera({ x: 200, y: 50, z: 2 });
    expect(engine.labelAt(500, 240)?.id).toBe("a");
    expect(engine.labelAt(500, 200)).toBeNull();
  });

  it("finds nothing where the name is not drawn: a frame too narrow on screen, or the point over another frame", () => {
    const { engine } = mountedEngine({}, [spec("a", 100, 100), spec("narrow", 1000, 100, { w: 80 }), spec("below", 100, 395)]);
    engine.setCamera({ x: 0, y: 0, z: 1 });
    expect(engine.labelAt(1020, 90)).toBeNull();
    /* The band above "below" lies over the bottom of "a". The body wins. */
    expect(engine.labelAt(150, 385)).toBeNull();
    engine.setCamera({ x: 0, y: 0, z: 0.2 });
    expect(engine.labelAt(30, 14)).toBeNull();
  });
});

describe("moveFrameByKey", () => {
  const press = (key: string, mods: Partial<KeyboardEvent> = {}) => ({ key, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), ...mods }) as unknown as KeyboardEvent;

  it("does nothing unless frameDrag is on", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0)]);
    const e = press("ArrowRight");
    expect(moveFrameByKey(engine, e, "a")).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(engine.get("a")).toMatchObject({ x: 0 });
  });

  it("moves the frame by frameStep, ten times that with Shift", () => {
    const { engine } = mountedEngine({ input: { frameDrag: true, frameStep: 4 } }, [spec("a", 0, 0)]);
    const e = press("ArrowRight");
    expect(moveFrameByKey(engine, e, "a")).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    moveFrameByKey(engine, press("ArrowDown", { shiftKey: true }), "a");
    moveFrameByKey(engine, press("ArrowLeft"), "a");
    moveFrameByKey(engine, press("ArrowUp"), "a");
    expect(engine.get("a")).toMatchObject({ x: 0, y: 36 });
  });

  it("leaves a plain arrow, other keys and a missing frame alone", () => {
    const { engine } = mountedEngine({ input: { frameDrag: true } }, [spec("a", 0, 0)]);
    expect(moveFrameByKey(engine, press("ArrowRight", { altKey: false }), "a")).toBe(false);
    expect(moveFrameByKey(engine, press("ArrowRight", { ctrlKey: true }), "a")).toBe(false);
    expect(moveFrameByKey(engine, press("a"), "a")).toBe(false);
    expect(moveFrameByKey(engine, press("ArrowRight"), null)).toBe(false);
    expect(engine.get("a")).toMatchObject({ x: 0 });
  });
});

describe("tool", () => {
  it("defaults to auto, changes with setTool, and tells listeners", () => {
    const { engine, viewport } = mountedEngine({}, [spec("a", 0, 0)]);
    expect(engine.getTool()).toBe("auto");
    expect(viewport.dataset.icTool).toBe("auto");
    const heard: string[] = [];
    const off = engine.onTool((t) => heard.push(t));
    engine.setTool("hand");
    engine.setTool("hand");
    engine.reconfigure({ input: { tool: "select" } });
    expect(engine.getTool()).toBe("select");
    expect(viewport.dataset.icTool).toBe("select");
    expect(heard).toEqual(["hand", "select"]);
    off();
    engine.setTool("auto");
    expect(heard).toHaveLength(2);
  });

  it("takes the tool from the options, and falls back to auto for nonsense", () => {
    expect(mountedEngine({ input: { tool: "hand" } }).engine.getTool()).toBe("hand");
    expect(mountedEngine({ input: { tool: "lasso" as never } }).engine.getTool()).toBe("auto");
  });
});

describe("setFramePicture", () => {
  const closeable = () => ({ bitmap: { close: vi.fn() }, w: 1, h: 1, scale: 0.1, bytes: 4 });

  it("takes a picture, owes the frame a new one, and keeps the old small picture until it arrives", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0, { src: "a.html" })]);
    expect(engine.setFramePicture("nope", "x.png")).toBe(false);
    expect(engine.setFramePicture("a", "a.png")).toBe(true);
    const f = engine.get("a")!;
    expect(f.captured).toBe(false);
    const old = closeable();
    f.tiny = old as never;
    const thumb = closeable();
    f.thumb = thumb as never;
    engine.setFramePicture("a", "b.png");
    expect(f.tiny).toBe(old);
    expect(old.bitmap.close).not.toHaveBeenCalled();
    expect(f.thumb).toBeNull();
    expect(thumb.bitmap.close).toHaveBeenCalled();
    expect(f.supplied).toBe("b.png");
  });

  it("survives invalidatePictures, and null takes it away", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0, { src: "a.html" })]);
    engine.setFramePicture("a", "a.png");
    engine.invalidatePictures();
    expect(engine.get("a")!.supplied).toBe("a.png");
    engine.setFramePicture("a", null);
    expect(engine.get("a")!.supplied).toBeNull();
  });

  it("does not make updateFrames think the frames differ", () => {
    const { engine } = mountedEngine({}, [spec("a", 0, 0, { src: "a.html" })]);
    engine.setFramePicture("a", "a.png");
    expect(engine.updateFrames([spec("a", 90, 0, { src: "a.html" })])).toBe(true);
  });

  it("makes an address from a Blob and revokes it when replaced", () => {
    const revoked: string[] = [];
    vi.stubGlobal("URL", { createObjectURL: () => "blob:0", revokeObjectURL: (u: string) => revoked.push(u) });
    const { engine } = mountedEngine({}, [spec("a", 0, 0, { src: "a.html" })]);
    engine.setFramePicture("a", new Blob(["x"]));
    expect(engine.get("a")!.supplied).toBe("blob:0");
    engine.setFramePicture("a", "plain.png");
    expect(revoked).toEqual(["blob:0"]);
    expect(engine.get("a")!.objectUrl).toBeNull();
  });
});
