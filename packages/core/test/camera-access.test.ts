import { afterEach, describe, expect, it, vi } from "vitest";
import { mountedEngine, spec } from "./fakes";

afterEach(() => vi.unstubAllGlobals());

describe("camera access", () => {
  it("converts between the world and the viewport", () => {
    const { engine } = mountedEngine({}, [spec("a", 100, 50)]);
    engine.setCamera({ x: 40, y: -20, z: 2 });
    expect(engine.worldToScreen(100, 50)).toEqual({ x: 240, y: 80 });
    expect(engine.screenToWorld(240, 80)).toEqual({ x: 100, y: 50 });
    const round = engine.screenToWorld(engine.worldToScreen(7, 9).x, engine.worldToScreen(7, 9).y);
    expect(round.x).toBeCloseTo(7);
    expect(round.y).toBeCloseTo(9);
  });

  it("gives the screen rectangle of a frame, even when it is out of view", () => {
    const { engine } = mountedEngine({}, [spec("a", 100, 50), spec("far", 100000, 0)]);
    engine.setCamera({ x: 40, y: -20, z: 2 });
    expect(engine.frameRect("a")).toEqual({ x: 240, y: 80, w: 800, h: 600 });
    expect(engine.frameRect("far")!.x).toBe(200040);
    expect(engine.frameRect("nope")).toBeNull();
  });

  it("calls onCamera once per engine frame in which the camera changed, and not otherwise", () => {
    const { engine, tick } = mountedEngine({}, [spec("a", 0, 0)]);
    const heard: number[] = [];
    const off = engine.onCamera((cam) => heard.push(cam.x));
    tick();
    expect(heard).toEqual([]);
    engine.setCamera({ x: 10, y: 0, z: 1 });
    engine.setCamera({ x: 20, y: 0, z: 1 });
    tick();
    expect(heard).toEqual([20]);
    tick();
    expect(heard).toEqual([20]);
    engine.panBy(5, 0);
    tick();
    expect(heard).toEqual([20, 25]);
    off();
    engine.panBy(5, 0);
    tick();
    expect(heard).toEqual([20, 25]);
  });

  it("hears the camera in the same engine frame that moves the world layer", () => {
    const { engine, tick, world } = mountedEngine({ origin: "fixed" }, [spec("a", 0, 0)]);
    let transform = "";
    engine.onCamera(() => (transform = (world.style as unknown as { transform: string }).transform));
    engine.setCamera({ x: 30, y: 40, z: 1.5 });
    tick();
    expect(transform).toBe("translate(30px, 40px) scale(1.5)");
  });
});
