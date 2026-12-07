import { vi } from "vitest";
import { CanvasEngine, type EngineOptions } from "../src/engine";
import type { FrameSpec } from "../src/types";

/** A frame at a place, 400 by 300 unless told otherwise. */
export const spec = (id: string, x: number, y: number, extra: Partial<FrameSpec> = {}): FrameSpec => ({ id, x, y, w: 400, h: 300, name: id, ...extra });

/**
 * An engine that is mounted on stand-ins for the page, so its animation frame can be run by hand with `tick()`.
 * Call `vi.unstubAllGlobals()` afterwards.
 */
export function mountedEngine(options: EngineOptions = {}, frames: FrameSpec[] = []) {
  const queue: FrameRequestCallback[] = [];
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => queue.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const ctx = new Proxy({}, { get: (_, k) => (k === "measureText" ? () => ({ width: 0 }) : () => {}), set: () => true });
  const canvas = { width: 0, height: 0, style: {}, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const attrs = new Set<string>();
  const viewport = {
    clientWidth: 800,
    clientHeight: 600,
    dataset: {} as Record<string, string>,
    toggleAttribute: (name: string, on?: boolean) => (on ?? !attrs.has(name) ? attrs.add(name) : attrs.delete(name)),
    removeAttribute: (name: string) => attrs.delete(name),
    setAttribute: (name: string) => attrs.add(name),
  } as unknown as HTMLElement;
  const world = { style: {} } as unknown as HTMLElement;
  const engine = new CanvasEngine({ reducedMotion: false, warmup: false, ...options });
  engine.mount(viewport, world, canvas);
  engine.setFrames(frames);
  /** Runs the animation frame the engine asked for, if it asked for one. */
  const tick = () => {
    const cb = queue.shift();
    queue.length = 0;
    cb?.(performance.now());
  };
  tick();
  return { engine, tick, viewport, world, attrs };
}
