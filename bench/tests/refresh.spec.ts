/* Making every picture again (a theme change) must never show a blank where a picture was already shown. */
import { expect, test } from "@playwright/test";
import { idle } from "./helpers";

test("invalidatePictures keeps the old pictures on show: no placeholder is drawn, and the new ones arrive", async ({ page }) => {
  await page.goto("/?v=engine&n=120&hud=0");
  await page.waitForFunction(() => window.__bench?.ready);
  await page.waitForFunction(() => window.__bench!.stats().warm, null, { timeout: 60_000 });
  await idle(page);
  const result = await page.evaluate(async () => {
    const engine = window.__engine as unknown as { far: { draw: (...a: unknown[]) => void; lastDrawn: { placeholders: number } }; invalidatePictures(): void; stats(): { captures: number; placeholders: number } };
    let placeholderDraws = 0;
    let draws = 0;
    const draw = engine.far.draw.bind(engine.far);
    engine.far.draw = (...a: unknown[]) => {
      draw(...a);
      draws++;
      placeholderDraws += engine.far.lastDrawn.placeholders;
    };
    const before = engine.stats().captures;
    engine.invalidatePictures();
    const start = performance.now();
    while (performance.now() - start < 15_000 && (!window.__bench!.stats().warm || engine.stats().captures - before < 120)) await new Promise((r) => setTimeout(r, 100));
    return { placeholderDraws, draws, remade: engine.stats().captures - before, placeholders: engine.stats().placeholders };
  });
  expect(result.placeholderDraws, "a screen that had a picture was drawn as a blank placeholder").toBe(0);
  expect(result.draws).toBeGreaterThan(0);
  expect(result.remade, "every picture was made again").toBeGreaterThanOrEqual(120);
});
