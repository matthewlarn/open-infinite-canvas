import { useCallback, useEffect, useRef } from "react";
import type { CanvasEngine, EngineOptions } from "open-infinite-canvas";
import { InfiniteCanvas } from "@open-infinite-canvas/react";
import { renderDemoFrame, type DemoFrame } from "open-infinite-canvas-demo/screens";
import { publishBench } from "./bench-hooks";

function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return { canvas: v("--ic-canvas"), surface: v("--surface"), border: v("--ic-border"), label: v("--ic-label"), accent: v("--ic-accent"), skeleton: v("--ic-skeleton") };
}

/** The engine under test, built from the packaged `open-infinite-canvas` and `@open-infinite-canvas/react`. */
export function EngineCanvas({ frames, options, theme }: { frames: DemoFrame[]; options: EngineOptions; theme: string }) {
  const engineRef = useRef<CanvasEngine | null>(null);

  const onReady = useCallback(
    (engine: CanvasEngine) => {
      engineRef.current = engine;
      engine.setColors(readColors());
      publishBench({
        variant: "engine",
        frames,
        viewport: () => engine.getViewport(),
        setCamera: (c) => engine.setCamera(c),
        getCamera: () => engine.getCamera(),
        stats: () => engine.stats() as unknown as Record<string, unknown>,
        idle: () => {
          const s = engine.stats();
          /* A gliding presence cursor keeps frames coming, and is not work the page is waiting on. */
          const busy = s.busy && !(engine.isCursorGliding() && !s.moving && !s.capturesInFlight && !s.staging);
          return !busy && (!options.warmup || s.warm);
        },
        resetStats: () => engine.resetTickStats(),
      });
      (window as unknown as { __engine: CanvasEngine }).__engine = engine;
      /* `?presence=N` puts N participants on the canvas, each on three frames spread over the world, so the cost of
         drawing presence can be measured. Left out, there is no presence at all. */
      const params = new URLSearchParams(window.location.search);
      const n = Number(params.get("presence") ?? 0);
      if (n > 0) {
        const colours = ["#1f6feb", "#b35900", "#1a7f37", "#8250df", "#cf222e"];
        /* `&cursors=1` gives each participant a cursor that moves to a new spot every half second, on screens near the
           middle of the world where the camera paths go, so the cursor glide is always running. */
        const animate = params.get("cursors") === "1";
        const b = engine.getBounds();
        const mid = { x: b.x + b.w / 2, y: b.y + b.h * 0.3 };
        const near = [...frames].sort((p, q) => Math.hypot(p.x - mid.x, p.y - mid.y) - Math.hypot(q.x - mid.x, q.y - mid.y));
        let seed = 1;
        const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        const list = () =>
          Array.from({ length: n }, (_, k) => {
            const own = animate ? [near[k * 2], near[k * 2 + 1]] : [0, 1, 2].map((j) => frames[(k * 37 + j * 211) % frames.length]);
            const f = own[0];
            return {
              id: `p${k}`,
              label: k % 2 ? `Agent ${k}` : `Person ${k}`,
              kind: k % 2 ? ("agent" as const) : ("human" as const),
              color: colours[k % colours.length],
              frameIds: own.map((x) => x.id),
              cursor: animate ? { x: f.x + f.w * rand(), y: f.y + f.h * rand() } : undefined,
            };
          });
        engine.setPresence(list());
        if (animate) window.setInterval(() => engine.setPresence(list()), 500);
      }
    },
    [frames, options.warmup],
  );

  /* A picture bakes in its colours, so a theme change makes every picture stale. */
  const firstTheme = useRef(theme);
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setColors(readColors());
    if (firstTheme.current !== theme) {
      firstTheme.current = theme;
      engine.invalidatePictures();
    }
  }, [theme]);

  return <InfiniteCanvas frames={frames} renderFrame={renderDemoFrame} options={options} label="Harbor Street Tool Library, every screen" onReady={onReady} />;
}
