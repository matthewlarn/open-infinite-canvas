/*
 * Moving frames, camera access for overlays, key remapping and the tools. Real pointer and key input against the demo.
 */
import { expect, test, type Page } from "@playwright/test";
import { PORTS } from "../playwright.config";

type Engine = {
  frames: { id: string; x: number; y: number; w: number; h: number; tier: string }[];
  get(id: string): { id: string; x: number; y: number; tier: string; tiny: unknown } | null;
  getCamera(): { x: number; y: number; z: number };
  setCamera(cam: { x: number; y: number; z: number }): void;
  frameAt(x: number, y: number): { id: string } | null;
  frameRect(id: string): { x: number; y: number; w: number; h: number } | null;
  getSelected(): { id: string } | null;
  select(id: string | null): void;
  reconfigure(patch: unknown): void;
  setTool(tool: string): void;
  moveFrame(id: string, pos: { x: number; y: number }): boolean;
  onFrameMove(cb: (id: string, pos: { x: number; y: number }, phase: string) => void): () => void;
  onCamera(cb: (cam: unknown) => void): () => void;
  stats(): Record<string, number>;
};
type Demo = { engine(): Engine };

const demo = `http://127.0.0.1:${PORTS.demo}/`;
/** Runs `fn` in the page with the engine. It is sent as source, so it must not close over anything. */
const run = <T, A = undefined>(page: Page, fn: (e: Engine, arg: A) => T, arg?: A) => page.evaluate(`(${fn.toString()})(window.__demo.engine(), ${JSON.stringify(arg ?? null)})`) as Promise<T>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let page: Page;
/** Where the viewport is in the page. */
let origin: { x: number; y: number };

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${demo}?n=100`);
  await page.waitForFunction(() => !!(window as unknown as { __demo?: Demo }).__demo?.engine());
  await page.waitForFunction(() => (window as unknown as { __demo: Demo }).__demo.engine()!.stats().revealed);
  origin = await page.locator(".ic-viewport").evaluate((v) => {
    const r = v.getBoundingClientRect();
    return { x: r.x, y: r.y };
  });
  /* A zoom at which pictures are drawn and names are wide enough to show. */
  await run(page, (e) => e.setCamera({ x: 100, y: 120, z: 0.3 }));
  await sleep(400);
});

test.afterAll(async () => {
  await page.close();
});

/** Back to the camera the checks start from. Waits out a glide first, or it would carry on from the new place. */
const resetCamera = async () => {
  await sleep(1200);
  await run(page, (e) => e.setCamera({ x: 100, y: 120, z: 0.3 }));
  await sleep(300);
};

/** The screen point of the left end of a frame's name, in the page. */
const labelPoint = async (id: string) => {
  const r = await run(page, (e, fid) => e.frameRect(fid as string), id);
  return { x: origin.x + r!.x + 24, y: origin.y + r!.y - 12 };
};

const firstVisible = () => run(page, (e) => e.frames.find((f) => e.frameRect(f.id)!.x > 200 && e.frameRect(f.id)!.y > 150 && e.frameRect(f.id)!.x < 700)!.id);

test("camera access: onCamera follows every change and frameRect matches the page", async () => {
  await run(page, (e) => {
    const w = window as unknown as { __cams: unknown[]; __off?: () => void };
    w.__cams = [];
    w.__off = e.onCamera((c) => w.__cams.push(c));
  });
  await page.mouse.move(origin.x + 700, origin.y + 400);
  for (let i = 0; i < 10; i++) {
    await page.mouse.wheel(20, 10);
    await sleep(16);
  }
  await sleep(300);
  const heard = await page.evaluate(() => (window as unknown as { __cams: unknown[] }).__cams.length);
  expect(heard).toBeGreaterThanOrEqual(5);
  await page.evaluate(() => (window as unknown as { __off: () => void }).__off());
  /* A live screen is real DOM. Its box in the page is where the engine says it is. */
  await run(page, (e) => e.setCamera({ x: 300, y: 80, z: 0.8 }));
  await page.waitForFunction(() => document.querySelector('.ic-frame[data-mode="live"]'));
  await sleep(300);
  const check = await page.evaluate(() => {
    const e = (window as unknown as { __demo: Demo }).__demo.engine()!;
    const el = document.querySelector<HTMLElement>('.ic-frame[data-mode="live"]')!;
    const v = document.querySelector(".ic-viewport")!.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const r = e.frameRect(el.dataset.icFrame!)!;
    return { dx: b.x - v.x - r.x, dy: b.y - v.y - r.y, dw: b.width - r.w, dh: b.height - r.h };
  });
  expect(Math.abs(check.dx)).toBeLessThan(1);
  expect(Math.abs(check.dy)).toBeLessThan(1);
  expect(Math.abs(check.dw)).toBeLessThan(1);
  expect(Math.abs(check.dh)).toBeLessThan(1);
  await run(page, (e) => e.setCamera({ x: 100, y: 120, z: 0.3 }));
  await sleep(400);
});

test("a drag on a name pans, and moves nothing, until frameDrag is on", async () => {
  const id = await firstVisible();
  const before = await run(page, (e, fid) => ({ cam: e.getCamera(), f: e.get(fid as string) }), id);
  const p = await labelPoint(id);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 60, p.y + 40, { steps: 6 });
  await page.mouse.up();
  const after = await run(page, (e, fid) => ({ cam: e.getCamera(), f: e.get(fid as string) }), id);
  expect(after.f!.x).toBe(before.f!.x);
  expect(after.cam.x).not.toBe(before.cam.x);
  await resetCamera();
});

test("frameDrag: a drag on a name moves that frame, with a threshold, and keeps its picture", async () => {
  await run(page, (e) => e.reconfigure({ input: { frameDrag: true, inertia: true } }));
  const id = await firstVisible();
  const start = await run(page, (e, fid) => ({ cam: e.getCamera(), f: { ...e.get(fid as string)! }, n: e.frames.length, others: e.frames.filter((f) => f.id !== fid).map((f) => f.x + f.y).reduce((a, b) => a + b, 0), hasPicture: !!e.get(fid as string)!.tiny }), id);
  await run(page, (e) => {
    const w = window as unknown as { __moves: unknown[] };
    w.__moves = [];
    e.onFrameMove((fid, pos, phase) => w.__moves.push({ fid, pos, phase }));
  });
  const p = await labelPoint(id);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  /* Inside the threshold nothing moves. */
  await page.mouse.move(p.x + 1, p.y + 1);
  expect(await page.evaluate(() => (window as unknown as { __moves: unknown[] }).__moves.length)).toBe(0);
  await page.mouse.move(p.x + 150, p.y + 90, { steps: 10 });
  await page.mouse.up();
  await sleep(500);
  const end = await run(page, (e, fid) => ({ cam: e.getCamera(), f: { ...e.get(fid as string)! }, n: e.frames.length, others: e.frames.filter((f) => f.id !== fid).map((f) => f.x + f.y).reduce((a, b) => a + b, 0), hasPicture: !!e.get(fid as string)!.tiny, moves: (window as unknown as { __moves: { phase: string; pos: { x: number; y: number } }[] }).__moves }), id);
  /* 150 and 90 screen pixels at a zoom of 0.3. The frame stays under the pointer. */
  /* Within a screen pixel, which is 3.3 world pixels at this zoom. */
  expect(Math.abs(end.f.x - (start.f.x + 150 / 0.3))).toBeLessThan(3.4);
  expect(Math.abs(end.f.y - (start.f.y + 90 / 0.3))).toBeLessThan(3.4);
  expect(end.cam).toEqual(start.cam);
  expect(end.others).toBe(start.others);
  expect(end.hasPicture).toBe(start.hasPicture);
  expect(end.moves.length).toBeGreaterThan(3);
  expect(end.moves.slice(0, -1).every((m) => m.phase === "move")).toBe(true);
  expect(end.moves.at(-1)).toMatchObject({ phase: "end", pos: { x: end.f.x, y: end.f.y } });
  /* Hit testing follows. The new place is a frame, though a neighbour with a higher index may lie on top. The old place is not this frame. */
  const hit = await run(page, (e, a) => [e.frameAt(a!.nx, a!.ny)?.id ?? null, e.frameAt(a!.ox, a!.oy)?.id ?? null], { nx: (end.f.x + 100) * 0.3 + end.cam.x, ny: (end.f.y + 100) * 0.3 + end.cam.y, ox: (start.f.x + 100) * 0.3 + start.cam.x, oy: (start.f.y + 100) * 0.3 + start.cam.y });
  expect(hit[0]).not.toBeNull();
  expect(hit[1]).not.toBe(id);
  await run(page, (e, a) => e.moveFrame(a!.id, { x: a!.x, y: a!.y }), { id, x: start.f.x, y: start.f.y });
});

test("frameDrag: Escape puts the frame back and says cancel", async () => {
  const id = await firstVisible();
  const start = await run(page, (e, fid) => ({ ...e.get(fid as string)! }), id);
  await run(page, (e) => {
    const w = window as unknown as { __moves: unknown[] };
    w.__moves = [];
    e.onFrameMove((fid, pos, phase) => w.__moves.push({ fid, pos, phase }));
  });
  const p = await labelPoint(id);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 100, p.y + 100, { steps: 8 });
  await page.keyboard.press("Escape");
  await page.mouse.move(p.x + 200, p.y + 200, { steps: 4 });
  await page.mouse.up();
  const after = await run(page, (e, fid) => ({ f: { ...e.get(fid as string)! }, moves: (window as unknown as { __moves: { phase: string }[] }).__moves }), id);
  expect(after.f.x).toBe(start.x);
  expect(after.f.y).toBe(start.y);
  expect(after.moves.at(-1)).toMatchObject({ phase: "cancel" });
  expect(after.moves.filter((m) => m.phase === "end")).toHaveLength(0);
});

test("frameDrag: dragging empty canvas still pans, with a glide", async () => {
  /* Find a point that is on no frame. */
  const spot = await run(page, (e) => {
    for (let y = 40; y < 800; y += 20) for (let x = 5; x < 1400; x += 20) if (!e.frameAt(x, y)) return { x, y };
    return null;
  });
  expect(spot).not.toBeNull();
  const before = await run(page, (e) => ({ cam: e.getCamera(), sum: e.frames.reduce((a, f) => a + f.x + f.y, 0) }));
  await page.mouse.move(origin.x + spot!.x, origin.y + spot!.y);
  await page.mouse.down();
  await page.mouse.move(origin.x + spot!.x + 200, origin.y + spot!.y + 100, { steps: 5 });
  await page.mouse.up();
  await sleep(600);
  const after = await run(page, (e) => ({ cam: e.getCamera(), sum: e.frames.reduce((a, f) => a + f.x + f.y, 0) }));
  expect(after.sum).toBe(before.sum);
  expect(after.cam.x).toBeGreaterThan(before.cam.x + 150);
  await resetCamera();
});

test("frameDrag: a drag that follows a flick stops the glide first", async () => {
  const id = await firstVisible();
  const p = await labelPoint(id);
  /* Flick the canvas from empty space, then grab a name before the glide is over. */
  const spot = await run(page, (e) => {
    for (let y = 40; y < 800; y += 20) for (let x = 5; x < 1400; x += 20) if (!e.frameAt(x, y)) return { x, y };
    return null;
  });
  await page.mouse.move(origin.x + spot!.x, origin.y + spot!.y);
  await page.mouse.down();
  await page.mouse.move(origin.x + spot!.x + 80, origin.y + spot!.y, { steps: 4 });
  await page.mouse.up();
  const q = await labelPoint(id);
  expect(q.x).toBeGreaterThanOrEqual(p.x);
  await page.mouse.move(q.x, q.y);
  await page.mouse.down();
  const cam0 = await run(page, (e) => e.getCamera());
  await sleep(150);
  const cam1 = await run(page, (e) => e.getCamera());
  /* The camera snaps to whole device pixels once it settles, so allow a pixel. */
  expect(Math.abs(cam1.x - cam0.x)).toBeLessThan(1.01);
  await page.mouse.up();
  await resetCamera();
});

test("frameDrag: Alt and an arrow key move the selected frame, and the keyboard list follows", async () => {
  const id = await firstVisible();
  await run(page, (e, fid) => e.select(fid as string), id);
  await page.locator(".ic-viewport").focus();
  const before = await run(page, (e, fid) => ({ ...e.get(fid as string)! }), id);
  await page.keyboard.press("Alt+ArrowRight");
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Shift+Alt+ArrowRight");
  const after = await run(page, (e, fid) => ({ ...e.get(fid as string)! }), id);
  expect(after.x).toBe(before.x + 10 + 100);
  expect(after.y).toBe(before.y + 10);
  /* Moving it far away puts it last in the list, and the list keeps one entry for every frame. */
  await run(page, (e, fid) => e.moveFrame(fid as string, { x: 1e6, y: 1e6 }), id);
  const list = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".ic-list button")].map((b) => b.dataset.frame));
  expect(list.at(-1)).toBe(id);
  expect(new Set(list).size).toBe(100);
  expect(await page.locator(".ic-list button").last().getAttribute("aria-posinset")).toBe("100");
  await run(page, (e, fid) => e.moveFrame(fid as string, { x: 0, y: 0 }), id);
  await resetCamera();
});

test("tools: select leaves a frame body alone, hand pans over it, Space is a hand while held", async () => {
  const id = await firstVisible();
  const r = await run(page, (e, fid) => e.frameRect(fid as string), id);
  const body = { x: origin.x + r!.x + r!.w / 2, y: origin.y + r!.y + r!.h / 2 };
  const drag = async () => {
    await resetCamera();
    const c0 = await run(page, (e) => e.getCamera());
    await page.mouse.move(body.x, body.y);
    await page.mouse.down();
    await page.mouse.move(body.x + 40, body.y + 30, { steps: 5 });
    await page.mouse.up();
    await sleep(400);
    const c1 = await run(page, (e) => e.getCamera());
    return c1.x !== c0.x;
  };
  expect(await drag()).toBe(true);
  await run(page, (e) => e.setTool("select"));
  expect(await page.locator(".ic-viewport").getAttribute("data-ic-tool")).toBe("select");
  expect(await drag()).toBe(false);
  /* A click still selects. */
  await page.mouse.click(body.x, body.y);
  expect(await run(page, (e) => e.getSelected()?.id ?? null)).toBe(id);
  await run(page, (e) => e.setTool("hand"));
  expect(await page.locator(".ic-viewport").getAttribute("data-ic-hand")).toBe("");
  expect(await drag()).toBe(true);
  await run(page, (e) => e.setTool("select"));
  expect(await page.locator(".ic-viewport").getAttribute("data-ic-hand")).toBeNull();
  await page.keyboard.down("Space");
  expect(await page.locator(".ic-viewport").getAttribute("data-ic-hand")).toBe("");
  expect(await drag()).toBe(true);
  await page.keyboard.up("Space");
  expect(await page.locator(".ic-viewport").getAttribute("data-ic-hand")).toBeNull();
  await run(page, (e) => e.setTool("auto"));
});

test("hand: live screens, and the iframes in them, stop taking the pointer", async () => {
  await run(page, (e) => e.setCamera({ x: 300, y: 80, z: 0.8 }));
  await page.waitForFunction(() => document.querySelector('.ic-frame[data-mode="live"]'));
  const pe = () => page.evaluate(() => getComputedStyle(document.querySelector('.ic-frame[data-mode="live"]')!).pointerEvents);
  expect(await pe()).not.toBe("none");
  await run(page, (e) => e.setTool("hand"));
  expect(await pe()).toBe("none");
  await run(page, (e) => e.setTool("auto"));
  expect(await pe()).not.toBe("none");
});

test("keys: a remapped set replaces the defaults for its action only", async () => {
  await run(page, (e) => e.reconfigure({ input: { keys: { fit: ["Shift+1"], zoom100: ["Shift+0"], zoomToSelection: ["Shift+2"] } } }));
  await page.locator(".ic-viewport").focus();
  await run(page, (e) => e.setCamera({ x: 0, y: 0, z: 1 }));
  /* The old key does nothing. */
  await page.keyboard.press("1");
  await sleep(500);
  expect((await run(page, (e) => e.getCamera())).z).toBe(1);
  await page.keyboard.press("Shift+1");
  await sleep(700);
  const fit = (await run(page, (e) => e.getCamera())).z;
  expect(fit).toBeLessThan(0.2);
  /* Zoom in is still plus, and Shift+0 is 100 percent. */
  await page.keyboard.press("+");
  await sleep(300);
  expect((await run(page, (e) => e.getCamera())).z).toBeGreaterThan(fit);
  await page.keyboard.press("Shift+0");
  await sleep(300);
  expect((await run(page, (e) => e.getCamera())).z).toBeCloseTo(1, 5);
  const id = await run(page, (e) => e.frames[5].id);
  await run(page, (e, fid) => e.select(fid as string), id);
  await page.keyboard.press("Shift+2");
  await sleep(700);
  expect((await run(page, (e) => e.getCamera())).z).toBeLessThanOrEqual(1);
  await run(page, (e) => e.reconfigure({ input: { keys: { fit: ["1"], zoom100: ["0"], zoomToSelection: ["2"] } } }));
});

test("double click on a screen zooms to it from fit-all", async () => {
  await page.locator(".ic-viewport").focus();
  await page.keyboard.press("1");
  await sleep(900);
  const fit = (await run(page, (e) => e.getCamera())).z;
  const pt = await run(page, (e) => {
    const c = e.getCamera();
    const f = e.frames.reduce((best, f) => (Math.hypot((f.x + f.w / 2) * c.z + c.x - 720, (f.y + f.h / 2) * c.z + c.y - 450) < Math.hypot((best.x + best.w / 2) * c.z + c.x - 720, (best.y + best.h / 2) * c.z + c.y - 450) ? f : best));
    return { x: (f.x + f.w / 2) * c.z + c.x, y: (f.y + f.h / 2) * c.z + c.y };
  });
  await page.mouse.dblclick(origin.x + pt.x, origin.y + pt.y);
  await sleep(1200);
  expect((await run(page, (e) => e.getCamera())).z).toBeGreaterThan(fit * 5);
});

test("hand: a drag that starts inside a live iframe pans the canvas, and without the hand it does not", async ({ browser }) => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await p.goto(`${demo}?n=60&isolated=4`);
    await p.waitForFunction(() => !!(window as unknown as { __demo?: Demo }).__demo?.engine()?.stats().revealed);
    const id = await run(p, (e) => e.frames.find((f) => (f as unknown as { src?: string }).src)!.id);
    await run(p, (e, fid) => {
      e.select(fid as string);
      (e as unknown as { fitFrame(id: string, o: { animate: boolean }): void }).fitFrame(fid as string, { animate: false });
    }, id);
    const frame = p.locator(`.ic-frame[data-ic-frame="${id}"][data-mode="live"] iframe`);
    await frame.waitFor();
    await sleep(1500);
    const box = (await frame.boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const drag = async () => {
      await sleep(900);
      const c0 = await run(p, (e) => e.getCamera());
      await p.mouse.move(at.x, at.y);
      await p.mouse.down();
      await p.mouse.move(at.x + 60, at.y + 40, { steps: 5 });
      await p.mouse.up();
      await sleep(300);
      return (await run(p, (e) => e.getCamera())).x !== c0.x;
    };
    expect(await drag()).toBe(false);
    await run(p, (e) => e.setTool("hand"));
    expect(await drag()).toBe(true);
  } finally {
    await p.close();
  }
});

test("pictures: an iframe screen that cannot be pictured is a neutral placeholder, and a supplied picture replaces it", async ({ browser }) => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  type Pic = { get(id: string): { tiny: unknown; captured: boolean; failed: boolean } | null; stats(): { drawn: { placeholders: number } }; setFramePicture(id: string, s: string | null): boolean; invalidatePictures(): void };
  const eng = <T,>(fn: (e: Pic) => T) => p.evaluate(`(${fn.toString()})(window.__canvas.engine)`) as Promise<T>;
  try {
    await p.goto(`http://127.0.0.1:${PORTS.demo}/vanilla.html`);
    await p.waitForFunction(() => "__canvas" in window);
    /* A page on another origin cannot be copied, so the screen has no picture to take. */
    const other = `http://127.0.0.1:${PORTS.bench}/`;
    await p.evaluate(`window.__canvas.setFrames([{ id: "far", name: "Another origin", x: 0, y: 0, w: 393, h: 852, src: ${JSON.stringify(other)} }, { id: "near", name: "Same page", x: 500, y: 0, w: 393, h: 852 }])`);
    await p.waitForFunction(() => (window as unknown as { __canvas: { engine: Pic } }).__canvas.engine.get("far")!.failed, null, { timeout: 30_000 });
    const before = await eng((e) => ({ tiny: !!e.get("far")!.tiny, captured: e.get("far")!.captured, placeholders: e.stats().drawn.placeholders }));
    expect(before.tiny).toBe(false);
    expect(before.captured).toBe(true);
    expect(before.placeholders).toBeGreaterThanOrEqual(1);
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    await p.evaluate(`window.__canvas.engine.setFramePicture("far", ${JSON.stringify(png)})`);
    await p.waitForFunction(() => !!(window as unknown as { __canvas: { engine: Pic } }).__canvas.engine.get("far")!.tiny, null, { timeout: 15_000 });
    /* It survives every picture being thrown out of date. */
    await eng((e) => e.invalidatePictures());
    await sleep(1500);
    expect(await eng((e) => !!e.get("far")!.tiny)).toBe(true);
  } finally {
    await p.close();
  }
});
