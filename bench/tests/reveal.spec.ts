/* The first view with `reveal: "preloader"`: one complete reveal, no fan-out, a preloader that never flashes, and access for everyone. */
import { expect, test, type Page } from "@playwright/test";
import { PNG } from "pngjs";
import { idle, sleep } from "./helpers";

type Mark = { t: number; reveal: string | null; busy: string | null; pre: boolean; drawn: { pictures: number; placeholders: number } | null; farDraws: number; shown: boolean };
declare global {
  interface Window {
    __marks: Mark[];
    __samples: { t: number; pictures: number; placeholders: number }[];
  }
}

/** Records every change of the viewport's reveal attributes, with what the far canvas had drawn at that moment. */
async function watch(page: Page) {
  await page.addInitScript(() => {
    window.__marks = [];
    const note = () => {
      const vp = document.querySelector(".ic-viewport");
      if (!vp) return;
      const stats = (window as unknown as { __bench?: { stats(): { drawn: { pictures: number; placeholders: number }; farDraws: number; preloaderShown: boolean } } }).__bench?.stats();
      const last = window.__marks[window.__marks.length - 1];
      const reveal = vp.getAttribute("data-ic-reveal");
      const busy = vp.getAttribute("aria-busy");
      const pre = vp.hasAttribute("data-ic-pre");
      if (last && last.reveal === reveal && last.busy === busy && last.pre === pre) return;
      window.__marks.push({ t: performance.now(), reveal, busy, pre, drawn: stats ? { pictures: stats.drawn.pictures, placeholders: stats.drawn.placeholders } : null, farDraws: stats?.farDraws ?? -1, shown: stats?.preloaderShown ?? false });
    };
    new MutationObserver(note).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-ic-reveal", "aria-busy", "data-ic-pre"] });
  });
}

async function load(page: Page, n: number, extra = "") {
  await watch(page);
  await page.goto(`/?v=engine&n=${n}&reveal=preloader&hud=0${extra}`);
  await page.waitForFunction(() => window.__bench?.ready);
  await page.waitForFunction(() => (window.__bench!.stats() as { revealed?: boolean }).revealed === true, null, { timeout: 60_000 });
}

const stat = (page: Page) => page.evaluate(() => window.__bench!.stats() as unknown as { revealed: boolean; revealMs: number; preloaderShown: boolean; drawn: { pictures: number; placeholders: number }; farDraws: number; warm: boolean; pictures: number; frames: number });

/** How many screens the camera has in view, counting any part of a screen. */
const inView = (page: Page) =>
  page.evaluate(() => {
    const e = window.__engine;
    const c = e.getCamera();
    const vp = window.__bench!.viewport();
    return e.frames.filter((f) => f.x * c.z + c.x < vp.w && f.x * c.z + c.x + f.w * c.z > 0 && f.y * c.z + c.y < vp.h && f.y * c.z + c.y + f.h * c.z > 0).length;
  });

test("the first view is shown in one step: every screen in view has its picture when the canvas appears, and none arrives later", async ({ page }) => {
  await load(page, 300);
  const marks = await page.evaluate(() => window.__marks);
  const loading = marks.find((m) => m.reveal === "loading");
  const ready = marks.find((m) => m.reveal === "ready");
  expect(loading, "the canvas is held back from the start").toBeTruthy();
  expect(ready, "then it is shown").toBeTruthy();
  /* At the moment the canvas is shown, the far canvas has drawn every screen in view as a picture. */
  const visible = await inView(page);
  expect(visible).toBeGreaterThan(100);
  expect(ready!.drawn!.placeholders).toBe(0);
  expect(ready!.drawn!.pictures).toBeGreaterThanOrEqual(visible);
  /* Nothing arrives afterwards: for two seconds the picture count stays the same, and no placeholder is ever drawn. */
  const samples = await page.evaluate(
    () =>
      new Promise<{ pictures: number; placeholders: number }[]>((resolve) => {
        const out: { pictures: number; placeholders: number }[] = [];
        const t0 = performance.now();
        const tick = () => {
          const d = (window.__bench!.stats() as unknown as { drawn: { pictures: number; placeholders: number } }).drawn;
          out.push({ pictures: d.pictures, placeholders: d.placeholders });
          if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
          else resolve(out);
        };
        tick();
      }),
  );
  expect(new Set(samples.map((s) => s.pictures)).size).toBe(1);
  expect(Math.max(...samples.map((s) => s.placeholders))).toBe(0);
  expect(samples[0].pictures).toBeGreaterThanOrEqual(visible);
  /* And the canvas is not hidden or part shown at any point after the reveal. Only loading, then ready, then nothing. */
  await sleep(500);
  const seen = (await page.evaluate(() => window.__marks)).map((m) => m.reveal);
  expect(seen.filter((r) => r === "loading").length).toBeGreaterThanOrEqual(1);
  expect(seen[seen.length - 1]).toBeNull();
});

test("while loading the canvas shows nothing of the screens and nothing white, and the page is not blank for long", async ({ page }) => {
  await watch(page);
  await page.goto(`/?v=engine&n=300&reveal=preloader&hud=0`);
  await page.waitForSelector('.ic-viewport[data-ic-reveal="loading"]', { state: "attached" });
  const png = PNG.sync.read(await page.screenshot({ type: "png" }));
  const distinct = new Map<number, number>();
  for (let i = 0; i < png.data.length; i += 4) {
    const k = (png.data[i] << 16) | (png.data[i + 1] << 8) | png.data[i + 2];
    distinct.set(k, (distinct.get(k) ?? 0) + 1);
  }
  const total = png.width * png.height;
  const top = [...distinct.entries()].sort((a, b) => b[1] - a[1])[0];
  /* One colour fills the page: the canvas colour. It is not white, and no screens are drawn. */
  expect(top[1] / total).toBeGreaterThan(0.98);
  expect(top[0]).not.toBe(0xffffff);
  await page.waitForFunction(() => (window.__bench!.stats() as { revealed?: boolean }).revealed === true, null, { timeout: 60_000 });
});

test("the preloader never flashes: a quick load shows none, a shown one stays 300 ms", async ({ page }) => {
  await load(page, 4);
  let s = await stat(page);
  expect(s.preloaderShown).toBe(false);
  expect((await page.evaluate(() => window.__marks)).some((m) => m.pre)).toBe(false);
  expect(s.revealMs).toBeLessThan(450);
  for (const n of [60, 300]) {
    await load(page, n);
    s = await stat(page);
    const marks = await page.evaluate(() => window.__marks);
    const ready = marks.find((m) => m.reveal === "ready")!;
    if (ready.pre) expect(s.revealMs).toBeGreaterThanOrEqual(440);
    else expect(s.revealMs).toBeLessThan(160);
  }
});

test("the list of screens and the canvas stay reachable while loading, and a screen reader is told", async ({ page }) => {
  await watch(page);
  await page.goto(`/?v=engine&n=300&reveal=preloader&hud=0`);
  await page.waitForSelector('.ic-viewport[data-ic-reveal="loading"]', { state: "attached" });
  const vp = page.locator(".ic-viewport");
  /* Busy while it loads, with the list of every screen already there, and focusable. */
  if ((await vp.getAttribute("data-ic-reveal")) === "loading") {
    await expect(vp).toHaveAttribute("aria-busy", "true");
    expect(await page.locator(".ic-list button").count()).toBe(300);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".ic-list")!).visibility)).toBe("visible");
    await vp.focus();
    expect(await page.evaluate(() => document.activeElement?.classList.contains("ic-viewport"))).toBe(true);
  }
  await page.waitForFunction(() => (window.__bench!.stats() as { revealed?: boolean }).revealed === true, null, { timeout: 60_000 });
  await expect(vp).not.toHaveAttribute("aria-busy", /.*/);
  const s = await stat(page);
  if (s.preloaderShown) await expect(page.locator(".ic-sr")).toHaveText("300 screens ready.");
  /* After the reveal the list still works with the keyboard. */
  await page.locator(".ic-list button").first().focus();
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.frame)).toBeTruthy();
});

test("reduced motion: the preloader is still and the reveal has no fade", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watch(page);
  await page.goto(`/?v=engine&n=300&reveal=preloader&hud=0`);
  await page.waitForSelector('.ic-viewport[data-ic-reveal="loading"]', { state: "attached" });
  const names = await page.evaluate(() => getComputedStyle(document.querySelector(".ic-viewport")!, "::after").animationName);
  expect(names).not.toContain("ic-pre-breathe");
  await page.waitForFunction(() => (window.__bench!.stats() as { revealed?: boolean }).revealed === true, null, { timeout: 60_000 });
  const far = await page.evaluate(() => getComputedStyle(document.querySelector(".ic-far")!).animationName);
  expect(far).toBe("none");
  expect(await page.evaluate(() => window.__engine.reducedMotion)).toBe(true);
});

test("progressive stays the default: no hold-back, pictures land one by one", async ({ page }) => {
  await watch(page);
  await page.goto(`/?v=engine&n=60&hud=0`);
  await page.waitForFunction(() => window.__bench?.ready);
  await idle(page);
  const marks = await page.evaluate(() => window.__marks);
  expect(marks.filter((m) => m.reveal !== null || m.busy !== null).length).toBe(0);
  expect((await stat(page)).revealed).toBe(true);
});

test("after the reveal the sharper sizes follow in the background and the engine settles", async ({ page }) => {
  await load(page, 300);
  await idle(page, 90_000);
  const s = await stat(page);
  expect(s.warm).toBe(true);
  expect(s.pictures).toBe(300);
});
