/**
 * Keeps the screen from going blank, or changing a piece at a time, while the pictures of many frames are made
 * again (a theme change, a new provider).
 *
 * The old pictures stay on show. A new picture for a frame that is in view is held back until every frame in view
 * has its new one, then all of them are shown in one go, so the view changes once. A new picture for a frame that
 * is out of view is shown at once, nobody can see it change. The gate holds no bitmaps of its own beyond the held
 * values, and gives them back from {@link RefreshGate.clear} so the owner can close them.
 */
export class RefreshGate<T> {
  private stale = new Set<number>();
  private held = new Map<number, T>();

  /** How many frames are still waiting for a new picture. */
  get size(): number {
    return this.stale.size;
  }

  /** True if the frame is waiting for a new picture. */
  has(i: number): boolean {
    return this.stale.has(i);
  }

  /** Frames waiting for a new picture. */
  waiting(): IterableIterator<number> {
    return this.stale.values();
  }

  /** Every given frame now waits for a new picture. Held values from an earlier round are returned, to be closed. */
  markAll(indices: Iterable<number>): T[] {
    const dropped = this.clear();
    for (const i of indices) this.stale.add(i);
    return dropped;
  }

  /** Forgets everything. Returns the values that were held. */
  clear(): T[] {
    const dropped = [...this.held.values()];
    this.held.clear();
    this.stale.clear();
    return dropped;
  }

  /** A new picture is ready. Returns what to show now, as pairs of frame and value. */
  arrive(i: number, value: T, inView: ReadonlySet<number>): [number, T][] {
    this.stale.delete(i);
    if (inView.has(i)) this.held.set(i, value);
    const out: [number, T][] = inView.has(i) ? [] : [[i, value]];
    return out.concat(this.release(inView));
  }

  /** The frame will not get a new picture, for example because making it failed. Returns what to show now. */
  give(i: number, inView: ReadonlySet<number>): [number, T][] {
    this.stale.delete(i);
    return this.release(inView);
  }

  /** Shows everything held once no frame in view is still waiting. Call it when the view changes too. */
  release(inView: ReadonlySet<number>): [number, T][] {
    for (const i of this.stale) if (inView.has(i)) return [];
    const out = [...this.held];
    this.held.clear();
    return out;
  }
}
