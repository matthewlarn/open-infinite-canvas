import type { CanvasEngine, Direction, Participant } from "open-infinite-canvas";
import type { Settings } from "./settings";

/**
 * Simulated people and agents for the demo. Each one wanders from screen to screen on a timer, the way a volunteer
 * or an agent would work through the tool library's screens. Nothing here is part of the library: a real host gets
 * presence from its own server and passes it to `engine.setPresence` or the `presence` prop.
 */

/** The volunteers of the Harbor Street Tool Library. */
const PEOPLE = ["Rosa Delgado", "Kenji Mori", "Amara Okafor", "Tomás Ruiz", "Priya Nair"];
/** The agents, by callsign. */
const AGENTS = ["Scout", "Ledger", "Sweep", "Relay", "Bramble"];
/** Colours as custom properties, defined for both themes in `app.css`, so the canvas reads them from the theme. */
const COLOURS = ["--presence-1", "--presence-2", "--presence-3", "--presence-4", "--presence-5"];
const DIRECTIONS: Direction[] = ["left", "right", "up", "down"];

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

/** Who the simulation shows for a count and a mix. People and agents take turns in `mixed`. */
export function cast(count: number, mix: Settings["presence"]["mix"]): Pick<Participant, "id" | "label" | "kind" | "color">[] {
  const out: Pick<Participant, "id" | "label" | "kind" | "color">[] = [];
  let people = 0;
  let agents = 0;
  for (let k = 0; k < Math.max(0, Math.min(5, count)); k++) {
    const agent = mix === "agents" || (mix === "mixed" && k % 2 === 1);
    const label = agent ? AGENTS[agents++] : PEOPLE[people++];
    out.push({ id: `${agent ? "agent" : "person"}-${label.toLowerCase().split(" ")[0]}`, label, kind: agent ? "agent" : "human", color: COLOURS[k] });
  }
  return out;
}

/** Runs the simulation and calls `publish` with every new list. Returns a function that stops it. */
export function simulatePresence(engine: CanvasEngine, settings: Settings["presence"], publish: (list: Participant[]) => void): () => void {
  const who = cast(settings.count, settings.mix);
  if (!who.length || !engine.frames.length) {
    publish([]);
    return () => {};
  }
  const rand = random(7);
  /* Everyone starts on a screen near the middle of the view, a few screens apart, so they are seen at once. */
  const { w, h } = engine.getViewport();
  const centre = engine.screenToWorld(w / 2, h / 2);
  const near = [...engine.frames].sort((a, b) => Math.hypot(a.x + a.w / 2 - centre.x, a.y + a.h / 2 - centre.y) - Math.hypot(b.x + b.w / 2 - centre.x, b.y + b.h / 2 - centre.y));
  const at = who.map((_, k) => near[Math.min(near.length - 1, k * 3)].id);
  const second: (string | null)[] = who.map(() => null);

  const list = (): Participant[] =>
    who.map((p, k) => {
      const f = engine.get(at[k]);
      const frameIds = second[k] ? [at[k], second[k]!] : [at[k]];
      const resting = settings.resting && k % 2 === 1;
      return {
        ...p,
        frameIds,
        status: resting ? "resting" : "active",
        cursor: settings.cursors && f && !resting ? { x: f.x + f.w * (0.2 + rand() * 0.6), y: f.y + f.h * (0.2 + rand() * 0.6) } : undefined,
        since: Date.now(),
      };
    });

  const step = () => {
    who.forEach((_, k) => {
      /* A resting participant stays put. The rest take one step to a neighbouring screen, and now and then take on a second. */
      if (settings.resting && k % 2 === 1) return;
      const next = engine.neighbour(at[k], DIRECTIONS[Math.floor(rand() * 4)]) ?? engine.neighbour(at[k], DIRECTIONS[Math.floor(rand() * 4)]);
      if (next) at[k] = next.id;
      const extra = rand() < 0.3 ? engine.neighbour(at[k], DIRECTIONS[Math.floor(rand() * 4)]) : null;
      second[k] = extra && extra.id !== at[k] ? extra.id : null;
    });
    publish(list());
  };

  publish(list());
  const timer = window.setInterval(step, Math.max(0.5, settings.every) * 1000);
  return () => window.clearInterval(timer);
}
