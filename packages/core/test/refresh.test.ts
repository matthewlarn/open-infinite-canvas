import { describe, expect, it } from "vitest";
import { RefreshGate } from "../src/refresh";

const view = (...ids: number[]) => new Set(ids);

describe("RefreshGate", () => {
  it("holds a new picture for a frame in view until every frame in view has its own", () => {
    const gate = new RefreshGate<string>();
    gate.markAll([1, 2, 3]);
    const inView = view(1, 2);
    expect(gate.arrive(1, "new1", inView)).toEqual([]);
    expect(gate.size).toBe(2);
    /* Frame 3 is out of view, so it is shown at once. Frame 2 still waits. */
    expect(gate.arrive(3, "new3", inView)).toEqual([[3, "new3"]]);
    /* The last frame in view arrives. Everything held is shown together. */
    expect(gate.arrive(2, "new2", inView)).toEqual([[1, "new1"], [2, "new2"]]);
    expect(gate.size).toBe(0);
  });

  it("shows a frame out of view straight away, even while frames in view wait", () => {
    const gate = new RefreshGate<string>();
    gate.markAll([1, 2]);
    expect(gate.arrive(2, "far", view(1))).toEqual([[2, "far"]]);
    expect(gate.has(1)).toBe(true);
  });

  it("lets a failed frame go, so the rest are not held for ever", () => {
    const gate = new RefreshGate<string>();
    gate.markAll([1, 2]);
    gate.arrive(1, "a", view(1, 2));
    expect(gate.give(2, view(1, 2))).toEqual([[1, "a"]]);
  });

  it("releases what is held when the view moves off the frames that were waiting", () => {
    const gate = new RefreshGate<string>();
    gate.markAll([1, 2]);
    gate.arrive(1, "a", view(1, 2));
    expect(gate.release(view(1, 2))).toEqual([]);
    expect(gate.release(view(1, 5))).toEqual([[1, "a"]]);
  });

  it("hands back held values when a new round starts, so the caller can free them", () => {
    const gate = new RefreshGate<string>();
    gate.markAll([1, 2]);
    gate.arrive(1, "old round", view(1, 2));
    expect(gate.markAll([1, 2])).toEqual(["old round"]);
    expect(gate.size).toBe(2);
    expect(gate.release(view())).toEqual([]);
  });

  it("never drops a held picture: everything that arrives is shown once the round ends", () => {
    const gate = new RefreshGate<number>();
    const n = 50;
    gate.markAll(Array.from({ length: n }, (_, i) => i));
    const shown: number[] = [];
    const inView = new Set(Array.from({ length: 20 }, (_, i) => i));
    for (let i = n - 1; i >= 0; i--) shown.push(...gate.arrive(i, i, inView).map(([k]) => k));
    expect(shown.sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
  });
});
