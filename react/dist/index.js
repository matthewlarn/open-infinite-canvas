// src/InfiniteCanvas.tsx
import * as React from "react";
import { createContext, memo, startTransition, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { connectCanvas, createCanvas, holdUntilLoaded } from "open-infinite-canvas";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
var EngineContext = createContext(null);
var FrameCtx = createContext(null);
function useInfiniteCanvas() {
  const engine = useContext(EngineContext);
  if (!engine) throw new Error("useInfiniteCanvas must be called inside <InfiniteCanvas>.");
  return engine;
}
function useFrame() {
  return useContext(FrameCtx);
}
var ACTIVITY_KEY = "Activity";
var NativeActivity = React[ACTIVITY_KEY];
var hasActivity = typeof NativeActivity !== "undefined";
var Activity = NativeActivity ?? (({ children }) => /* @__PURE__ */ jsx(Fragment, { children }));
function InfiniteCanvas({ frames, renderFrame, options, label, onReady, onSelect, onFrameMove, className, style, children }) {
  const viewport = useRef(null);
  const world = useRef(null);
  const far = useRef(null);
  const list = useRef(null);
  const status = useRef(null);
  const connection = useRef(null);
  const [engine, setEngine] = useState(null);
  const [structure, setStructure] = useState(null);
  const byId = useMemo(() => new Map(frames.map((f) => [f.id, f])), [frames]);
  const callbacks = useRef({ onReady, onSelect, onFrameMove });
  callbacks.current = { onReady, onSelect, onFrameMove };
  const applying = useRef(false);
  const first = useRef({ options, label, frames });
  first.current.frames = frames;
  useLayoutEffect(() => {
    const made = createCanvas(first.current.options);
    made.mount(viewport.current, world.current, far.current);
    const connected = connectCanvas(made, { viewport: viewport.current, world: world.current, list: list.current, status: status.current }, { label: first.current.label, onSelect: (id) => callbacks.current.onSelect?.(id), onFrameMove: (id, pos, phase) => applying.current ? void 0 : callbacks.current.onFrameMove?.(id, pos, phase) });
    const unsubscribe = made.subscribe(() => startTransition(() => setStructure(made.getStructure())));
    made.setFrames(first.current.frames);
    connected.setFrames(first.current.frames);
    made.fit(void 0, { animate: false });
    connection.current = connected;
    setEngine(made);
    setStructure(made.getStructure());
    callbacks.current.onReady?.(made);
    return () => {
      unsubscribe();
      connected.destroy();
      made.destroy();
      connection.current = null;
      setEngine(null);
      setStructure(null);
    };
  }, []);
  const loaded = useRef(null);
  useLayoutEffect(() => {
    if (!engine) return;
    if (loaded.current === null || loaded.current === frames) {
      loaded.current = frames;
      return;
    }
    loaded.current = frames;
    applying.current = true;
    try {
      if (engine.updateFrames(frames)) return;
    } finally {
      applying.current = false;
    }
    engine.setFrames(frames);
    connection.current?.setFrames(frames);
    engine.fit(void 0, { animate: false });
    callbacks.current.onReady?.(engine);
  }, [engine, frames]);
  return /* @__PURE__ */ jsxs("div", { ref: viewport, className: className ? `ic-viewport ${className}` : "ic-viewport", style, tabIndex: 0, role: "group", "aria-roledescription": "canvas", "aria-label": label, children: [
    /* @__PURE__ */ jsx("canvas", { ref: far, className: "ic-far", "aria-hidden": "true" }),
    /* @__PURE__ */ jsx("ol", { ref: list, className: "ic-list" }),
    /* @__PURE__ */ jsx("div", { ref: world, className: "ic-world", children: engine && structure ? structure.mounted.map((m) => {
      const frame = byId.get(m.id);
      return frame ? /* @__PURE__ */ jsx(FrameHost, { frame, mode: m.mode, engine, render: renderFrame }, m.id) : null;
    }) : null }),
    /* @__PURE__ */ jsx("div", { ref: status, className: "ic-sr", role: "status", "aria-live": "polite" }),
    engine ? /* @__PURE__ */ jsx(EngineContext.Provider, { value: engine, children }) : null
  ] });
}
var holdPicture = (iframe) => {
  if (iframe) holdUntilLoaded(iframe);
};
var FrameHost = memo(function FrameHost2({ frame, mode, engine, render }) {
  const host = useRef(null);
  useLayoutEffect(() => {
    engine.attach(frame.id, host.current);
    return () => engine.attach(frame.id, null);
  }, [engine, frame.id]);
  useLayoutEffect(() => {
    if (host.current) host.current.inert = mode !== "live";
    if (mode === "live") engine.shown(frame.id);
  }, [mode, engine, frame.id]);
  const content = useMemo(() => frame.src ? /* @__PURE__ */ jsx("iframe", { ref: holdPicture, className: "ic-iframe", src: frame.src, title: frame.name }) : render(frame), [render, frame]);
  const context = useMemo(() => ({ frame, mode }), [frame, mode]);
  return /* @__PURE__ */ jsx("div", { ref: host, className: "ic-frame", "data-ic-frame": frame.id, "data-mode": mode, style: { width: frame.w, height: frame.h }, children: /* @__PURE__ */ jsx(EngineContext.Provider, { value: engine, children: /* @__PURE__ */ jsx(FrameCtx.Provider, { value: context, children: /* @__PURE__ */ jsx(Activity, { mode: mode === "parked" ? "hidden" : "visible", children: content }) }) }) });
});
export {
  InfiniteCanvas,
  hasActivity,
  useFrame,
  useInfiniteCanvas
};
//# sourceMappingURL=index.js.map