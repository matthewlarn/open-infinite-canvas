/*
 * Presence and follow, against the demo. The engine is given presence directly where a test needs exact frames and
 * colours, and through the demo's Presence group where it tests the panel, the live region and the keyboard.
 */
import { expect, test, type Page } from "@playwright/test";
import { PORTS } from "../playwright.config";

type P = { id: string; label: string; kind: "human" | "agent"; color: string; frameIds?: string[]; cursor?: { x: number; y: number }; status?: string };
type Engine = {
  frames: { id: string; x: number; y: number; w: number; h: number; name: string }[];
  getCamera(): { x: number; y: number; z: number };
  setCamera(cam: { x: number; y: number; z: number }): void;
  getViewport(): { w: number; h: number; dpr: number };
  frameRect(id: string): { x: number; y: number; w: number; h: number } | null;
  frameAt(x: number, y: number): { id: string } | null;
  screenToWorld(x: number, y: number): { x: number; y: number };
  setPresence(list: P[]): void;
  getPresence(): P[];
  getCursorPositions(): Record<string, { x: number; y: number }>;
  isCursorGliding(): boolean;
  getOptions(): Record<string, unknown>;
  follow(id: string | null): boolean;
  getFollowing(): string | null;
  onFollowChange(cb: (id: string | null, reason: string) => void): () => void;
  reconfigure(patch: unknown): void;
  stats(): Record<string, number> & { following: string | null };
};

const demo = `http://127.0.0.1:${PORTS.demo}/`;
/** Runs `fn` in the page with the engine. It is sent as source, so it must not close over anything. */
const run = <T, A = undefined>(page: Page, fn: (e: Engine, arg: A) => T, arg?: A) => page.evaluate(`(${fn.toString()})(window.__demo.engine(), ${JSON.stringify(arg ?? null)})`) as Promise<T>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The demo with its simulated presence off, so a test starts from a canvas with no presence at all. */
const OFF = `#settings=${encodeURIComponent(JSON.stringify({ presence: { count: 0 } }))}`;

async function open(page: Page, query = `?n=100${OFF}`) {
  await page.goto(`${demo}${query}`);
  await page.waitForFunction(() => !!(window as unknown as { __demo?: { engine(): Engine | null } }).__demo?.engine());
  await page.waitForFunction(() => (window as unknown as { __demo: { engine(): Engine } }).__demo.engine().stats().revealed);
}

/** A frame near the middle of the view and one far outside it, at a zoom where frames are a good size. */
async function stage(page: Page) {
  return run(page, (e) => {
    e.reconfigure({ reducedMotion: false });
    e.setCamera({ x: 40, y: 80, z: 0.35 });
    const { w, h } = e.getViewport();
    const inView = e.frames.filter((f) => {
      const r = e.frameRect(f.id)!;
      return r.x > 80 && r.y > 80 && r.x + r.w < w - 80 && r.y + r.h < h - 80;
    });
    const far = e.frames.reduce((a, b) => (b.x + b.y > a.x + a.y ? b : a));
    return { near: inView[0].id, near2: inView[1].id, far: far.id };
  });
}

/** Pixels of the presence canvas in a screen rectangle that are close to an RGB colour. */
function countColour(page: Page, rect: { x: number; y: number; w: number; h: number }, rgb: [number, number, number]) {
  return page.locator(".ic-presence").evaluate(
    (c: HTMLCanvasElement, [r, colour]) => {
      const dpr = c.width / c.clientWidth;
      const x = Math.max(0, Math.floor(r.x * dpr));
      const y = Math.max(0, Math.floor(r.y * dpr));
      const w = Math.max(1, Math.min(c.width - x, Math.ceil(r.w * dpr)));
      const h = Math.max(1, Math.min(c.height - y, Math.ceil(r.h * dpr)));
      const d = c.getContext("2d")!.getImageData(x, y, w, h).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.abs(d[i] - colour[0]) < 40 && Math.abs(d[i + 1] - colour[1]) < 40 && Math.abs(d[i + 2] - colour[2]) < 40) n++;
      return n;
    },
    [rect, rgb] as const,
  );
}

test("with no presence nothing is drawn or allocated, and clearing presence removes the layer", async ({ page }) => {
  await open(page);
  await stage(page);
  await sleep(300);
  expect(await page.locator(".ic-presence").count()).toBe(0);
  let s = await run(page, (e) => e.stats());
  expect(s.presence).toBe(0);
  expect(s.presenceDraws).toBe(0);
  /* Pan and zoom: still nothing. */
  await run(page, (e) => e.setCamera({ x: -300, y: 20, z: 0.5 }));
  await sleep(300);
  s = await run(page, (e) => e.stats());
  expect(s.presenceDraws).toBe(0);
  expect(await page.locator(".ic-presence").count()).toBe(0);

  const { near } = await stage(page);
  await run(page, (e, id) => e.setPresence([{ id: "rosa", label: "Rosa Delgado", kind: "human", color: "#ff00ff", frameIds: [id] }]), near);
  await expect(page.locator(".ic-presence")).toHaveCount(1);
  await run(page, (e) => e.setPresence([]));
  await expect(page.locator(".ic-presence")).toHaveCount(0);
  s = await run(page, (e) => e.stats());
  expect(s.presence).toBe(0);
});

test("presence draws outlines, label chips with badges, cursors and edge indicators in screen pixels", async ({ page }) => {
  await open(page);
  const { near, far } = await stage(page);
  await run(
    page,
    (e, [a, b]) =>
      e.setPresence([
        { id: "rosa", label: "Rosa Delgado", kind: "human", color: "#ff00ff", frameIds: [a] },
        { id: "scout", label: "Scout", kind: "agent", color: "--presence-1", frameIds: [b] },
      ]),
    [near, far],
  );
  await sleep(300);
  const layer = page.locator(".ic-presence");
  await expect(layer).toHaveCount(1);
  /* Over the screens, never under the pointer, and the size of the viewport. */
  const box = await layer.evaluate((c) => ({ events: getComputedStyle(c).pointerEvents, afterWorld: c.previousElementSibling?.classList.contains("ic-world"), w: c.clientWidth, vw: c.parentElement!.clientWidth, hidden: c.getAttribute("aria-hidden") }));
  expect(box).toEqual({ events: "none", afterWorld: true, w: box.vw, vw: box.vw, hidden: "true" });

  const r = (await run(page, (e, id) => e.frameRect(id), near))!;
  /* The outline sits 5 pixels outside the frame. Its left edge, its top edge. */
  expect(await countColour(page, { x: r.x - 7, y: r.y + 10, w: 4, h: r.h - 20 }, [255, 0, 255])).toBeGreaterThan(20);
  expect(await countColour(page, { x: r.x + 10, y: r.y - 7, w: r.w - 20, h: 4 }, [255, 0, 255])).toBeGreaterThan(20);
  /* Nothing in the middle of the frame: the screen stays readable. */
  expect(await countColour(page, { x: r.x + 20, y: r.y + 20, w: r.w - 40, h: r.h - 40 }, [255, 0, 255])).toBe(0);
  /* The chip sits above the top right corner, with a magenta border and badge. */
  expect(await countColour(page, { x: r.x + r.w - 160, y: r.y - 40, w: 170, h: 32 }, [255, 0, 255])).toBeGreaterThan(30);

  /* Scout's frame is out of view, so a chip is pinned to the edge in Scout's colour, read from the theme token. */
  const token = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--presence-1").trim());
  expect(token).toBe("#1f5fbf");
  const vp = await run(page, (e) => e.getViewport());
  const edge = await countColour(page, { x: vp.w - 260, y: vp.h - 80, w: 260, h: 80 }, [0x1f, 0x5f, 0xbf]);
  expect(edge).toBeGreaterThan(20);

  /* A cursor in view is drawn where it is. */
  const at = await run(page, (e, id) => {
    const f = e.frames.find((x) => x.id === id)!;
    const cursor = { x: f.x + f.w / 2, y: f.y + f.h / 2 };
    e.setPresence([{ id: "mo", label: "Mo", kind: "agent", color: "#00c8c8", cursor }]);
    const r = e.frameRect(id)!;
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }, near);
  await sleep(200);
  expect(await countColour(page, { x: at.x, y: at.y, w: 10, h: 16 }, [0, 200, 200])).toBeGreaterThan(10);

  /* Following the camera: a pan moves the outline with the frame, in the same frame as the screens. */
  await run(page, (e, id) => e.setPresence([{ id: "rosa", label: "Rosa Delgado", kind: "human", color: "#ff00ff", frameIds: [id] }]), near);
  await run(page, (e) => {
    const c = e.getCamera();
    e.setCamera({ ...c, x: c.x + 120 });
  });
  await sleep(200);
  const moved = (await run(page, (e, id) => e.frameRect(id), near))!;
  expect(await countColour(page, { x: moved.x - 7, y: moved.y + 10, w: 4, h: moved.h - 20 }, [255, 0, 255])).toBeGreaterThan(20);
  await run(page, (e) => e.setPresence([]));
});

test("follow glides to the participant's frames, keeps up when they move, and stops when the user pans", async ({ page }) => {
  await open(page);
  const { near, far } = await stage(page);
  await page.evaluate(() => {
    const w = window as unknown as { __follow: string[]; __demo: { engine(): Engine } };
    w.__follow = [];
    w.__demo.engine().onFollowChange((id, reason) => w.__follow.push(`${id}:${reason}`));
  });
  await run(page, (e, id) => e.setPresence([{ id: "scout", label: "Scout", kind: "agent", color: "#ff00ff", frameIds: [id] }]), far);
  const before = await run(page, (e) => e.getCamera());
  expect(await run(page, (e) => e.follow("scout"))).toBe(true);
  /* It glides: a moment later the camera has moved but not arrived. */
  await sleep(60);
  const during = await run(page, (e) => e.getCamera());
  expect(during).not.toEqual(before);
  await sleep(700);
  const inView = (id: string) =>
    run(page, (e, f) => {
      const r = e.frameRect(f)!;
      const v = e.getViewport();
      return r.x >= 0 && r.y >= 0 && r.x + r.w <= v.w && r.y + r.h <= v.h;
    }, id);
  expect(await inView(far)).toBe(true);
  expect(await run(page, (e) => e.stats().following)).toBe("scout");

  /* Scout moves to a frame out of view. The camera follows. */
  await run(page, (e, id) => e.setPresence([{ id: "scout", label: "Scout", kind: "agent", color: "#ff00ff", frameIds: [id] }]), near);
  await sleep(800);
  expect(await inView(near)).toBe(true);

  /* A drag on empty canvas stops it at once. No glide after the drag, so the camera is still once it ends. */
  await run(page, (e) => e.reconfigure({ input: { inertia: false } }));
  const vp = await page.locator(".ic-viewport").boundingBox();
  const empty = await run(page, (e) => {
    const v = e.getViewport();
    for (let y = 20; y < v.h; y += 20) for (let x = 20; x < v.w; x += 20) if (!e.frameAt(x, y)) return { x, y };
    return { x: 5, y: 5 };
  });
  await page.mouse.move(vp!.x + empty.x, vp!.y + empty.y);
  await page.mouse.down();
  await page.mouse.move(vp!.x + empty.x + 40, vp!.y + empty.y + 10, { steps: 4 });
  await page.mouse.up();
  expect(await run(page, (e) => e.getFollowing())).toBeNull();
  expect(await page.evaluate(() => (window as unknown as { __follow: string[] }).__follow)).toEqual(["scout:follow", "null:user"]);

  /* Nothing pulls the camera back after that. */
  await sleep(300);
  const after = await run(page, (e) => e.getCamera());
  await run(page, (e, id) => e.setPresence([{ id: "scout", label: "Scout", kind: "agent", color: "#ff00ff", frameIds: [id] }]), far);
  await sleep(600);
  /* Settling may snap the camera to whole device pixels, nothing more. */
  const still = await run(page, (e) => e.getCamera());
  expect(Math.abs(still.x - after.x)).toBeLessThan(1);
  expect(Math.abs(still.y - after.y)).toBeLessThan(1);
  expect(still.z).toBe(after.z);
  await run(page, (e) => e.setPresence([]));
});

test("follow stops on a scroll and on a key, and with reduced motion it jumps", async ({ page }) => {
  await open(page);
  const { far, near } = await stage(page);
  await run(page, (e, ids) => e.setPresence([{ id: "scout", label: "Scout", kind: "agent", color: "#ff00ff", frameIds: [ids[0]] }, { id: "rosa", label: "Rosa Delgado", kind: "human", color: "#00c8c8", frameIds: [ids[1]] }]), [far, near]);

  /* Reduced motion: the camera is in place the moment follow returns. */
  const jumped = await run(page, (e) => {
    e.reconfigure({ reducedMotion: true });
    e.follow("scout");
    const r = e.frameRect(e.getPresence()[0].frameIds![0])!;
    const v = e.getViewport();
    return r.x >= 0 && r.y >= 0 && r.x + r.w <= v.w && r.y + r.h <= v.h;
  });
  expect(jumped).toBe(true);

  /* A zoom with Ctrl and the wheel stops it. */
  await page.locator(".ic-viewport").hover();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 120);
  await page.keyboard.up("Control");
  await expect.poll(() => run(page, (e) => e.getFollowing())).toBeNull();

  /* An arrow key on the focused canvas stops it. */
  await run(page, (e) => e.follow("rosa"));
  await page.locator(".ic-viewport").focus();
  await page.keyboard.press("ArrowLeft");
  expect(await run(page, (e) => e.getFollowing())).toBeNull();

  /* The host moving the camera stops it too. */
  await run(page, (e) => e.follow("rosa"));
  await run(page, (e) => e.setCamera({ x: 0, y: 0, z: 0.2 }));
  expect(await run(page, (e) => e.getFollowing())).toBeNull();
  await run(page, (e) => e.setPresence([]));
});

test("the demo's Presence group simulates people and agents, follows from the panel, and announces politely", async ({ page }) => {
  await open(page, `?n=100&panel=open${OFF}`);
  const panel = page.getByRole("complementary", { name: "Canvas controls" });
  const group = page.locator("details.section", { has: page.locator(".section-title", { hasText: /^Presence$/ }) });
  await group.locator("summary").click();
  await expect(page.locator(".ic-presence")).toHaveCount(0);

  await panel.getByLabel("People and agents").fill("3");
  await expect.poll(() => run(page, (e) => e.getPresence().map((p) => `${p.label}:${p.kind}`))).toEqual(["Rosa Delgado:human", "Scout:agent", "Ledger:agent"]);
  await expect(page.locator(".ic-presence")).toHaveCount(1);

  /* The live region is polite, and says who joined, with the kind in words. */
  const live = page.locator("[data-ic-presence-live]");
  await expect(live).toHaveAttribute("aria-live", "polite");
  await expect(live).toHaveAttribute("role", "status");
  await expect(live).toContainText("Rosa Delgado joined.");
  await expect(live).toContainText("Scout, an agent, joined.");

  /* Follow from the selector. The camera keeps Scout's screens in view. */
  const select = panel.getByLabel("Follow");
  await expect(select.locator("option")).toHaveText(["Nobody", "Rosa Delgado", "Scout, agent", "Ledger, agent"]);
  await select.selectOption({ label: "Scout, agent" });
  await expect.poll(() => run(page, (e) => e.getFollowing())).toBe("agent-scout");
  await expect(panel.getByTestId("follow-note")).toHaveText("Following Scout.");

  /* P on the focused canvas comes back to the follow control. */
  await page.locator(".ic-viewport").focus();
  await page.keyboard.press("p");
  await expect(select).toBeFocused();

  /* A pan by hand stops following, and the selector and the note say so. */
  await page.locator(".ic-viewport").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => run(page, (e) => e.getFollowing())).toBeNull();
  await expect(select).toHaveValue("");
  await expect(panel.getByTestId("follow-note")).toHaveText("Stopped following because you moved the camera.");

  /* One of them is always resting, and the resting style is a panel control. */
  expect(await run(page, (e) => e.getPresence().filter((p) => p.status === "resting").length)).toBe(1);
  await panel.getByLabel("Resting style").selectOption("faded");
  await expect.poll(() => run(page, (e) => e.getOptions().restingStyle)).toBe("faded");
  await panel.getByLabel("Resting style").selectOption("dashed");
  await expect.poll(() => run(page, (e) => e.getOptions().restingStyle)).toBe("dashed");

  /* The debug view shows the list as data. */
  await panel.getByLabel("Show presence as data").check();
  await expect(panel.getByLabel("Presence as data", { exact: true })).toContainText('"label": "Scout"');

  /* Back to off: the layer goes, and the engine has no presence. */
  await panel.getByLabel("People and agents").fill("0");
  await expect(page.locator(".ic-presence")).toHaveCount(0);
  expect(await run(page, (e) => e.stats().presence)).toBe(0);
  await expect(live).toContainText("left.", { timeout: 5000 });
});

/** For each row of a one pixel column of the presence canvas, the highest alpha in a 3 pixel band round it. */
function columnAlpha(page: Page, x: number, y0: number, y1: number) {
  return page.locator(".ic-presence").evaluate(
    (c: HTMLCanvasElement, [cx, a, b]) => {
      const dpr = c.width / c.clientWidth;
      const left = Math.round((cx - 1) * dpr);
      const top = Math.round(a * dpr);
      const rows = Math.round((b - a) * dpr);
      const d = c.getContext("2d")!.getImageData(left, top, Math.max(1, Math.round(3 * dpr)), rows).data;
      const w = Math.max(1, Math.round(3 * dpr));
      const out: number[] = [];
      for (let r = 0; r < rows; r++) {
        let m = 0;
        for (let k = 0; k < w; k++) m = Math.max(m, d[(r * w + k) * 4 + 3]);
        out.push(m);
      }
      return out;
    },
    [x, y0, y1] as const,
  );
}

test("the demo starts with three participants whose cursors wander, and one of them resting", async ({ page }) => {
  await open(page, "?n=100");
  const list = await run(page, (e) => e.getPresence().map((p) => `${p.kind}:${p.status}`));
  expect(list.filter((k) => k.startsWith("human")).length).toBe(1);
  expect(list.filter((k) => k.startsWith("agent")).length).toBe(2);
  expect(list.filter((k) => k.endsWith("resting")).length).toBeGreaterThanOrEqual(1);
  await expect(page.locator(".ic-presence")).toHaveCount(1);

  /* The cursors move: positions sampled over a few seconds change, and they are seen mid glide. */
  const first = await run(page, (e) => e.getCursorPositions());
  let glided = false;
  for (let i = 0; i < 60 && !glided; i++) {
    glided = await run(page, (e) => e.isCursorGliding());
    await sleep(50);
  }
  expect(glided).toBe(true);
  await sleep(3000);
  const later = await run(page, (e) => e.getCursorPositions());
  const moved = Object.keys(first).filter((id) => later[id] && (later[id].x !== first[id].x || later[id].y !== first[id].y));
  expect(moved.length).toBeGreaterThanOrEqual(1);
  /* Still at least one resting, whoever it is now. */
  expect(await run(page, (e) => e.getPresence().filter((p) => p.status === "resting").length)).toBeGreaterThanOrEqual(1);
});

test("a cursor glides to a new place over cursorGlideMs, and jumps with reduced motion", async ({ page }) => {
  await open(page);
  const { near } = await stage(page);
  const target = await run(page, (e, id) => {
    e.reconfigure({ cursorGlideMs: 600 });
    const f = e.frames.find((x) => x.id === id)!;
    e.setPresence([{ id: "mo", label: "Mo", kind: "agent", color: "#00c8c8", frameIds: [id], cursor: { x: f.x, y: f.y } }]);
    const to = { x: f.x + f.w, y: f.y + f.h };
    e.setPresence([{ id: "mo", label: "Mo", kind: "agent", color: "#00c8c8", frameIds: [id], cursor: to }]);
    return to;
  }, near);
  await sleep(150);
  const mid = await run(page, (e) => e.getCursorPositions().mo);
  expect(mid.x).toBeLessThan(target.x);
  expect(await run(page, (e) => e.isCursorGliding())).toBe(true);
  await sleep(700);
  expect(await run(page, (e) => e.getCursorPositions().mo)).toEqual(target);
  expect(await run(page, (e) => e.isCursorGliding())).toBe(false);
  /* Once it has arrived, the canvas draws nothing more. */
  const draws = await run(page, (e) => e.stats().presenceDraws);
  await sleep(400);
  expect(await run(page, (e) => e.stats().presenceDraws)).toBe(draws);

  const jumped = await run(page, (e) => {
    e.reconfigure({ reducedMotion: true });
    e.setPresence([{ id: "mo", label: "Mo", kind: "agent", color: "#00c8c8", cursor: { x: 10, y: 20 } }]);
    return { at: e.getCursorPositions().mo, gliding: e.isCursorGliding() };
  });
  expect(jumped).toEqual({ at: { x: 10, y: 20 }, gliding: false });
  await run(page, (e) => e.setPresence([]));
});

test("a resting participant is drawn dashed by default, and restingStyle switches it to faded or none", async ({ page }) => {
  await open(page);
  const { near } = await stage(page);
  await run(page, (e, id) => e.setPresence([{ id: "lin", label: "Lin", kind: "human", color: "#ff00ff", frameIds: [id], status: "resting" }]), near);
  await sleep(250);
  expect(await run(page, (e) => e.getOptions().restingStyle)).toBe("dashed");
  const r = (await run(page, (e, id) => e.frameRect(id), near))!;
  const column = () => columnAlpha(page, r.x - 5, r.y + 10, r.y + r.h - 10);
  const share = (a: number[], min: number) => a.filter((v) => v >= min).length / a.length;

  /* Dashed: gaps in the line, and what is drawn is quieter than full strength. */
  const dashed = await column();
  expect(share(dashed, 40)).toBeGreaterThan(0.4);
  expect(share(dashed, 40)).toBeLessThan(0.85);
  expect(Math.max(...dashed)).toBeLessThan(200);

  /* Faded: an unbroken line, still quieter. */
  await run(page, (e) => e.reconfigure({ restingStyle: "faded" }));
  await sleep(150);
  const faded = await column();
  expect(share(faded, 40)).toBeGreaterThan(0.95);
  expect(Math.max(...faded)).toBeLessThan(160);

  /* None: drawn like an active participant. */
  await run(page, (e) => e.reconfigure({ restingStyle: "none" }));
  await sleep(150);
  const none = await column();
  expect(share(none, 200)).toBeGreaterThan(0.95);

  await run(page, (e) => {
    e.reconfigure({ restingStyle: "dashed" });
    e.setPresence([]);
  });
});
