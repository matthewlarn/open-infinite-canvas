import type { CanvasEngine, Direction, Participant } from "open-infinite-canvas";
import type { Settings } from "./settings";

/**
 * Simulated people and agents for the demo. Each one works through the tool library's screens the way a volunteer
 * or an agent would: the cursor travels to a neighbouring screen, pauses there to read, drifts a little, and moves
 * on. One of them is always resting, and who that is changes now and then. Nothing here is part of the library. A
 * real host gets presence from its own server and passes it to `engine.setPresence` or the `presence` prop. The
 * engine glides each cursor to where it is told.
 */

/** The volunteers of the Harbor Street Tool Library. */
const PEOPLE = ["Rosa Delgado", "Kenji Mori", "Amara Okafor", "Tomás Ruiz", "Priya Nair"];
/** The agents, by callsign. */
const AGENTS = ["Scout", "Ledger", "Sweep", "Relay", "Bramble"];
/** Colours as custom properties, defined for both themes in `demo.css`, so the canvas reads them from the theme. */
const COLOURS = ["--presence-1", "--presence-2", "--presence-3", "--presence-4", "--presence-5"];
const DIRECTIONS: Direction[] = ["left", "right", "up", "down"];
/** How often the simulation looks at who should do something next, in milliseconds. */
const TICK_MS = 200;

type Options = Pick<Settings["presence"], "count" | "mix" | "every" | "cursors">;
type Who = Pick<Participant, "id" | "label" | "kind" | "color">;

/** A small seeded random number generator, so a run wanders the same way each time. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Who the simulation shows. In `mixed` a person comes first, then two agents, and so on, so three is one person and two agents. */
export function cast(count: number, mix: Options["mix"]): Who[] {
  const out: Who[] = [];
  let people = 0;
  let agents = 0;
  for (let k = 0; k < Math.max(0, Math.min(5, count)); k++) {
    const agent = mix === "agents" || (mix === "mixed" && k % 3 !== 0);
    const label = agent ? AGENTS[agents++] : PEOPLE[people++];
    out.push({ id: `${agent ? "agent" : "person"}-${label.toLowerCase().split(" ")[0]}`, label, kind: agent ? "agent" : "human", color: COLOURS[k] });
  }
  return out;
}

/** Runs the simulation and calls `publish` with every new list. Returns a function that stops it. */
export function simulatePresence(engine: CanvasEngine, settings: Options, publish: (list: Participant[]) => void): () => void {
  const who = cast(settings.count, settings.mix);
  if (!who.length || !engine.frames.length) {
    publish([]);
    return () => {};
  }
  const rand = random(7);
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
  const every = Math.max(1, settings.every) * 1000;

  /* Everyone starts on a screen near the middle of the view, a few screens apart, so they are seen at once. */
  const { w, h } = engine.getViewport();
  const centre = engine.screenToWorld(w / 2, h / 2);
  const dist = (f: { x: number; y: number; w: number; h: number }) => Math.hypot(f.x + f.w / 2 - centre.x, f.y + f.h / 2 - centre.y);
  const near = [...engine.frames].sort((a, b) => dist(a) - dist(b));
  const start = performance.now();
  const state = who.map((_, k) => {
    const f = near[Math.min(near.length - 1, k * 3)];
    return {
      at: f.id,
      second: null as string | null,
      /** Where in the screen the cursor is, as fractions of its width and height. */
      fx: between(0.25, 0.75),
      fy: between(0.2, 0.6),
      /** When this participant next does something, and when they next move to another screen. */
      wake: start + between(300, 1200),
      travel: start + every * (0.5 + k * 0.3),
    };
  });
  /* One participant is always resting, from two participants up. Who it is changes every few moves. */
  let idle = who.length > 1 ? who.length - 1 : -1;
  let nextIdleSwap = start + every * 3;

  const list = (): Participant[] =>
    who.map((p, k) => {
      const s = state[k];
      const f = engine.get(s.at);
      return {
        ...p,
        frameIds: s.second ? [s.at, s.second] : [s.at],
        status: k === idle ? "resting" : "active",
        cursor: settings.cursors && f ? { x: f.x + f.w * s.fx, y: f.y + f.h * s.fy } : undefined,
      };
    });

  const tick = () => {
    const now = performance.now();
    let changed = false;
    if (idle >= 0 && now >= nextIdleSwap) {
      idle = (idle + 1) % who.length;
      nextIdleSwap = now + every * 3;
      changed = true;
    }
    state.forEach((s, k) => {
      /* A resting participant stays where they are. */
      if (k === idle || now < s.wake) return;
      if (now >= s.travel) {
        changed = true;
        /* Off to a neighbouring screen, to a new spot on it. Now and then a second screen is taken on as well. */
        const next = engine.neighbour(s.at, DIRECTIONS[Math.floor(rand() * 4)]) ?? engine.neighbour(s.at, DIRECTIONS[Math.floor(rand() * 4)]);
        if (next) s.at = next.id;
        const extra = rand() < 0.25 ? engine.neighbour(s.at, DIRECTIONS[Math.floor(rand() * 4)]) : null;
        s.second = extra && extra.id !== s.at ? extra.id : null;
        s.fx = between(0.2, 0.8);
        s.fy = between(0.15, 0.7);
        s.travel = now + every * between(0.8, 1.3);
        s.wake = now + between(900, 1400);
      } else if (rand() < 0.45) {
        /* A pause to read. */
        s.wake = now + between(1200, 2600);
      } else {
        changed = true;
        /* A small drift inside the same screen, as if following a line of text. */
        s.fx = Math.min(0.9, Math.max(0.1, s.fx + between(-0.08, 0.08)));
        s.fy = Math.min(0.9, Math.max(0.1, s.fy + between(-0.05, 0.07)));
        s.wake = now + between(450, 900);
      }
    });
    if (changed) publish(list());
  };

  publish(list());
  const timer = window.setInterval(tick, TICK_MS);
  return () => window.clearInterval(timer);
}
