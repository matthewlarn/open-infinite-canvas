// src/refresh.ts
var RefreshGate = class {
  stale = /* @__PURE__ */ new Set();
  held = /* @__PURE__ */ new Map();
  /** How many frames are still waiting for a new picture. */
  get size() {
    return this.stale.size;
  }
  /** True if the frame is waiting for a new picture. */
  has(i) {
    return this.stale.has(i);
  }
  /** Frames waiting for a new picture. */
  waiting() {
    return this.stale.values();
  }
  /** Every given frame now waits for a new picture. Held values from an earlier round are returned, to be closed. */
  markAll(indices) {
    const dropped = this.clear();
    for (const i of indices) this.stale.add(i);
    return dropped;
  }
  /** Forgets everything. Returns the values that were held. */
  clear() {
    const dropped = [...this.held.values()];
    this.held.clear();
    this.stale.clear();
    return dropped;
  }
  /** A new picture is ready. Returns what to show now, as pairs of frame and value. */
  arrive(i, value, inView) {
    this.stale.delete(i);
    if (inView.has(i)) this.held.set(i, value);
    const out = inView.has(i) ? [] : [[i, value]];
    return out.concat(this.release(inView));
  }
  /** The frame will not get a new picture, for example because making it failed. Returns what to show now. */
  give(i, inView) {
    this.stale.delete(i);
    return this.release(inView);
  }
  /** Shows everything held once no frame in view is still waiting. Call it when the view changes too. */
  release(inView) {
    for (const i of this.stale) if (inView.has(i)) return [];
    const out = [...this.held];
    this.held.clear();
    return out;
  }
};

// src/camera.ts
var MIN_ZOOM = 0.02;
var MAX_ZOOM = 64;
var clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function zoomAt(cam, z, cx, cy, minZ = MIN_ZOOM, maxZ = MAX_ZOOM) {
  const next = clamp(z, minZ, maxZ);
  const k = next / cam.z;
  return { x: cx - (cx - cam.x) * k, y: cy - (cy - cam.y) * k, z: next };
}
function fitRect(rect, vw, vh, pad = 64, minZ = MIN_ZOOM, maxZ = MAX_ZOOM) {
  const z = clamp(Math.min((vw - pad * 2) / rect.w, (vh - pad * 2) / rect.h), minZ, maxZ);
  return { z, x: (vw - rect.w * z) / 2 - rect.x * z, y: (vh - rect.h * z) / 2 - rect.y * z };
}
function viewRect(cam, vw, vh, marginPx = 0) {
  const m = marginPx / cam.z;
  return { x: -cam.x / cam.z - m, y: -cam.y / cam.z - m, w: vw / cam.z + m * 2, h: vh / cam.z + m * 2 };
}
var screenToWorld = (cam, sx, sy) => ({ x: (sx - cam.x) / cam.z, y: (sy - cam.y) / cam.z });
var worldToScreen = (cam, wx, wy) => ({ x: wx * cam.z + cam.x, y: wy * cam.z + cam.y });
var intersects = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
function unionRects(rects) {
  if (!rects.length) return { x: 0, y: 0, w: 1, h: 1 };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    if (r.x < x0) x0 = r.x;
    if (r.y < y0) y0 = r.y;
    if (r.x + r.w > x1) x1 = r.x + r.w;
    if (r.y + r.h > y1) y1 = r.y + r.h;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function lerpCamera(a, b, t, vw, vh) {
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * t);
  const ax = (vw / 2 - a.x) / a.z;
  const ay = (vh / 2 - a.y) / a.z;
  const bx = (vw / 2 - b.x) / b.z;
  const by = (vh / 2 - b.y) / b.z;
  const cx = ax + (bx - ax) * t;
  const cy = ay + (by - ay) * t;
  return { z, x: vw / 2 - cx * z, y: vh / 2 - cy * z };
}

// src/far-renderer.ts
var LABEL_MIN_WIDTH = 96;
var FarRenderer = class {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
  }
  canvas;
  ctx;
  dpr = 1;
  vw = 0;
  vh = 0;
  /** Extra CSS pixels drawn on every side of the viewport. */
  overscan = 0;
  colors = { canvas: "#f2f2f0", surface: "#ffffff", border: "#c9c9c4", label: "#4a4a45", accent: "#1f1f1c", skeleton: "#e4e4df" };
  /** Frames drawn as pictures or placeholders in the last draw. Read by the benchmark. */
  lastDrawn = { pictures: 0, placeholders: 0, labels: 0 };
  resize(vw, vh, dpr, overscan) {
    this.vw = vw;
    this.vh = vh;
    this.dpr = dpr;
    this.overscan = overscan;
    const cw = vw + overscan * 2;
    const ch = vh + overscan * 2;
    const bw = Math.max(1, Math.round(cw * dpr));
    const bh = Math.max(1, Math.round(ch * dpr));
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
    const s = this.canvas.style;
    s.left = `${-overscan}px`;
    s.top = `${-overscan}px`;
    s.width = `${cw}px`;
    s.height = `${ch}px`;
  }
  /** @param quality How pictures are smoothed when they are scaled. `off` draws hard pixels. */
  draw(cam, frames, visible, count, selected, quality) {
    const { ctx, dpr } = this;
    const z = cam.z;
    const o = this.overscan;
    ctx.setTransform(dpr, 0, 0, dpr, o * dpr, o * dpr);
    ctx.fillStyle = this.colors.canvas;
    ctx.fillRect(-o, -o, this.vw + o * 2, this.vh + o * 2);
    ctx.imageSmoothingEnabled = quality !== "off";
    ctx.imageSmoothingQuality = quality === "high" ? "high" : "low";
    const need = z * dpr;
    let pictures = 0;
    let placeholders = 0;
    let labels = 0;
    const snap = (v) => Math.round(v * dpr) / dpr;
    for (let n = 0; n < count; n++) {
      const f = frames[visible[n]];
      const sx = snap(f.x * z + cam.x);
      const sy = snap(f.y * z + cam.y);
      const sw = Math.max(1 / dpr, snap(f.w * z));
      const sh = Math.max(1 / dpr, snap(f.h * z));
      {
        let pic = f.tiny;
        if (f.thumb && (!pic || need > pic.scale * 1.1)) pic = f.thumb;
        if (f.preview && (!pic || need > pic.scale * 1.1)) pic = f.preview;
        if (pic) {
          ctx.drawImage(pic.bitmap, sx, sy, sw, sh);
          pictures++;
        } else {
          this.placeholder(sx, sy, sw, sh);
          placeholders++;
        }
      }
      ctx.strokeStyle = this.colors.border;
      ctx.lineWidth = 1 / dpr;
      ctx.strokeRect(sx - 0.5 / dpr, sy - 0.5 / dpr, sw + 1 / dpr, sh + 1 / dpr);
      if (visible[n] === selected) {
        ctx.strokeStyle = this.colors.accent;
        ctx.lineWidth = 2;
        ctx.strokeRect(sx - 2, sy - 2, sw + 4, sh + 4);
      }
    }
    ctx.font = "500 14px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = this.colors.label;
    for (let n = 0; n < count; n++) {
      const f = frames[visible[n]];
      const sw = f.w * z;
      if (sw < LABEL_MIN_WIDTH) continue;
      const sx = snap(f.x * z + cam.x);
      const sy = snap(f.y * z + cam.y);
      if (sy < 4 - o) continue;
      ctx.fillText(fitText(ctx, f.name, sw), sx, sy - 8);
      labels++;
    }
    this.lastDrawn = { pictures, placeholders, labels };
  }
  placeholder(sx, sy, sw, sh) {
    const { ctx } = this;
    ctx.fillStyle = this.colors.placeholder ?? this.colors.skeleton;
    ctx.fillRect(sx, sy, sw, sh);
    if (sw < 28) return;
    ctx.fillStyle = this.colors.surface;
    ctx.globalAlpha = 0.7;
    const pad = sw * 0.08;
    ctx.fillRect(sx + pad, sy + pad, sw - pad * 2, Math.max(2, sh * 0.06));
    const line = Math.max(1, sh * 0.022);
    for (let i = 0; i < 5; i++) ctx.fillRect(sx + pad, sy + pad + sh * (0.14 + i * 0.07), (sw - pad * 2) * (i % 2 ? 0.62 : 0.86), line);
    ctx.globalAlpha = 1;
  }
};
function fitText(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(text.slice(0, end) + "\u2026").width > width) end--;
  return text.slice(0, end).trimEnd() + "\u2026";
}

// src/types.ts
var DEFAULT_LOD = {
  liveInScale: 0.45,
  liveOutScale: 0.35,
  maxLive: 24,
  maxParked: 24,
  marginPx: 240,
  tinyScale: 0.125,
  thumbScale: 0.25,
  previewScale: 0.5,
  maxThumbs: 400,
  maxPreviews: 64,
  settleMs: 140,
  mountsStill: 2,
  mountsMoving: 1,
  lateFrameMs: 24,
  evictionsPerFrame: 2,
  stagingMax: 8,
  stagingPerFrame: 4,
  stagingGroup: 4,
  captureConcurrency: 2,
  fileLoadsMax: 6
};
var DEFAULT_KEYS = {
  fit: ["1"],
  zoomToSelection: ["2"],
  zoom100: ["0"],
  zoomIn: ["+", "="],
  zoomOut: ["-"]
};
var DEFAULT_INPUT = {
  wheel: "pan",
  zoomSpeed: 0.01,
  inertia: true,
  friction: 0.06,
  panButton: "middle",
  spaceDrag: true,
  keyStep: 64,
  keys: DEFAULT_KEYS,
  tool: "auto",
  frameDrag: false,
  frameStep: 10
};

// src/lod.ts
function mountBudget(moving, lastFrameMs, cfg = DEFAULT_LOD) {
  if (!moving) return cfg.mountsStill;
  return lastFrameMs > cfg.lateFrameMs ? 0 : cfg.mountsMoving;
}
function pickLive(frames, input, cfg, out = []) {
  const { cam, vw, vh, visible, visibleCount, selected } = input;
  const z = cam.z;
  out.length = 0;
  if (z < cfg.liveOutScale) return out;
  const cx = vw / 2;
  const cy = vh / 2;
  for (let n = 0; n < visibleCount; n++) {
    const i = visible[n];
    const f = frames[i];
    const isLive = f.tier === "live";
    if (z < (isLive ? cfg.liveOutScale : cfg.liveInScale)) continue;
    let d = Math.hypot((f.x + f.w / 2) * z + cam.x - cx, (f.y + f.h / 2) * z + cam.y - cy);
    if (isLive) d -= 200;
    if (i === selected) d = -1e9;
    f.prio = d;
    out.push(i);
  }
  out.sort((a, b) => frames[a].prio - frames[b].prio);
  if (out.length > cfg.maxLive) out.length = cfg.maxLive;
  return out;
}
var LodScheduler = class {
  /**
   * @param cfg Read on every pass, so changing a field in place takes effect on the next one. Budgets left out
   *   come from {@link DEFAULT_LOD}.
   */
  constructor(cfg, frames, hooks = {}) {
    this.cfg = cfg;
    this.frames = frames;
    this.hooks = hooks;
  }
  cfg;
  frames;
  hooks;
  /** Indexes of the live frames. */
  live = /* @__PURE__ */ new Set();
  /** Indexes of the parked frames, oldest first. */
  parked = [];
  /** Running totals since the scheduler was made. */
  counters = { promotions: 0, demotions: 0, evictions: 0 };
  want = [];
  wantSet = /* @__PURE__ */ new Set();
  /** Forgets every live and parked frame. Call it after the frame list is replaced. */
  reset() {
    this.live.clear();
    this.parked.length = 0;
  }
  /** One pass. Demotes live frames that are no longer wanted, promotes within the mount budget, evicts past the parked budget. */
  update(input) {
    const { cfg, frames, want, wantSet } = this;
    pickLive(frames, input, cfg, want);
    wantSet.clear();
    for (const i of want) wantSet.add(i);
    let changed = false;
    for (const i of [...this.live]) {
      if (!wantSet.has(i)) {
        this.demote(i);
        changed = true;
      }
    }
    let budget = mountBudget(input.moving, input.lastFrameMs, { ...DEFAULT_LOD, ...cfg });
    let pending = false;
    for (const i of want) {
      if (frames[i].tier === "live") continue;
      if (budget <= 0) {
        pending = true;
        break;
      }
      this.promote(i, input.now);
      budget--;
      changed = true;
    }
    let evict = cfg.evictionsPerFrame ?? DEFAULT_LOD.evictionsPerFrame;
    while (this.parked.length > cfg.maxParked && evict-- > 0) {
      this.evict(this.parked.shift());
      changed = true;
    }
    if (this.parked.length > cfg.maxParked) pending = true;
    return { changed, pending };
  }
  promote(i, now) {
    const f = this.frames[i];
    const from = f.tier;
    if (from === "parked") this.parked.splice(this.parked.indexOf(i), 1);
    f.tier = "live";
    f.lastLiveAt = now;
    this.live.add(i);
    this.counters.promotions++;
    this.hooks.onPromote?.(i, from);
  }
  demote(i) {
    const f = this.frames[i];
    this.live.delete(i);
    f.tier = "parked";
    this.parked.push(i);
    this.counters.demotions++;
    this.hooks.onDemote?.(i);
  }
  evict(i) {
    this.frames[i].tier = this.hooks.onEvict?.(i) ?? "placeholder";
    this.counters.evictions++;
  }
};

// src/pictures/types.ts
var PLAIN_MEMORY = { willReadFrequently: true };
function toPicture(source, pw, ph, scale, sx, sy, sw, sh) {
  const off = new OffscreenCanvas(pw, ph);
  const ctx = off.getContext("2d", PLAIN_MEMORY);
  if (sx === void 0) ctx.drawImage(source, 0, 0, pw, ph);
  else ctx.drawImage(source, sx, sy, sw, sh, 0, 0, pw, ph);
  return { bitmap: off.transferToImageBitmap(), w: pw, h: ph, scale, bytes: pw * ph * 4 };
}
var pictureSize = (w, h, scale) => ({ pw: Math.max(1, Math.round(w * scale)), ph: Math.max(1, Math.round(h * scale)) });

// src/pictures/html-in-canvas.ts
function htmlInCanvasSupport() {
  if (typeof CanvasRenderingContext2D === "undefined") return null;
  const proto = CanvasRenderingContext2D.prototype;
  if (typeof proto.drawElementImage === "function") return "drawElementImage";
  if (typeof proto.drawElement === "function") return "drawElement";
  return null;
}
var nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
function syncFormState(from, to) {
  const a = from.querySelectorAll("input, textarea, select");
  const b = to.querySelectorAll("input, textarea, select");
  for (let i = 0; i < a.length && i < b.length; i++) {
    const src = a[i];
    const dst = b[i];
    if (src.tagName === "SELECT") dst.selectedIndex = src.selectedIndex;
    else if (src.type === "checkbox" || src.type === "radio") dst.checked = src.checked;
    else dst.value = src.value;
  }
}
function htmlInCanvasProvider() {
  return {
    name: "html-in-canvas",
    async capture(request, scale) {
      const kind = htmlInCanvasSupport();
      if (!kind) throw new Error("This browser has no HTML in Canvas drawing call.");
      const { el, w, h } = request;
      if (!el) throw new Error("The HTML in Canvas provider needs the screen to be mounted.");
      if (el.querySelector(":scope > iframe")) throw new Error("An iframe screen cannot be copied into a canvas.");
      const t0 = performance.now();
      const doc = el.ownerDocument;
      const canvas = doc.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.setAttribute("layoutsubtree", "");
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px;z-index:-2147483647;pointer-events:none;contain:strict`;
      const copy = el.cloneNode(true);
      syncFormState(el, copy);
      copy.removeAttribute("inert");
      copy.removeAttribute("data-mode");
      copy.inert = true;
      for (let i = 0; i < copy.children.length; i++) copy.children[i].style?.removeProperty("display");
      copy.style.cssText = `position:static;left:auto;top:auto;width:${w}px;height:${h}px;transform:none;content-visibility:visible;display:block;contain:none;translate:none`;
      canvas.appendChild(copy);
      doc.body.appendChild(canvas);
      try {
        await nextFrame();
        await nextFrame();
        const t1 = performance.now();
        const ctx = canvas.getContext("2d");
        ctx[kind](copy, 0, 0);
        const { pw, ph } = pictureSize(w, h, scale);
        const bitmap = await createImageBitmap(canvas, { resizeWidth: pw, resizeHeight: ph, resizeQuality: "high" });
        const picture = toPicture(bitmap, pw, ph, scale);
        bitmap.close();
        const t2 = performance.now();
        return { picture, timings: { serializeMs: t1 - t0, decodeMs: 0, drawMs: t2 - t1, totalMs: t2 - t0, svgBytes: 0 } };
      } finally {
        canvas.remove();
      }
    }
  };
}

// src/pictures/svg.ts
var cssCache = /* @__PURE__ */ new WeakMap();
function pageCss(doc = document) {
  const sheets = doc.styleSheets;
  let rules = 0;
  for (let i = 0; i < sheets.length; i++) {
    try {
      rules += sheets[i].cssRules.length;
    } catch {
    }
  }
  const cached = cssCache.get(doc);
  if (cached && cached.sheets === sheets.length && cached.rules === rules) return cached.text;
  const parts = [];
  for (let i = 0; i < sheets.length; i++) {
    try {
      const list = sheets[i].cssRules;
      for (let j = 0; j < list.length; j++) parts.push(list[j].cssText);
    } catch {
    }
  }
  parts.push("*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}");
  parts.push("*{scrollbar-width:none!important}");
  const text = parts.join("\n").replaceAll("]]>", "]] >");
  cssCache.set(doc, { text, sheets: sheets.length, rules });
  return text;
}
function invalidateCss(doc = document) {
  cssCache.delete(doc);
}
function syncFormState2(from, to) {
  const a = from.querySelectorAll("input, textarea, select");
  if (!a.length) return;
  const b = to.querySelectorAll("input, textarea, select");
  for (let i = 0; i < a.length && i < b.length; i++) {
    const src = a[i];
    const dst = b[i];
    const tag = src.tagName;
    if (tag === "INPUT") {
      const s = src;
      if (s.type === "checkbox" || s.type === "radio") {
        if (s.checked) dst.setAttribute("checked", "");
        else dst.removeAttribute("checked");
      } else {
        dst.setAttribute("value", s.value);
      }
    } else if (tag === "TEXTAREA") {
      dst.textContent = src.value;
    } else if (tag === "SELECT") {
      const s = src;
      const d = dst;
      for (let j = 0; j < d.options.length; j++) {
        if (j === s.selectedIndex) d.options[j].setAttribute("selected", "");
        else d.options[j].removeAttribute("selected");
      }
    }
  }
}
var escapeAttr = (v) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
function rootAttrs(doc) {
  let out = "";
  for (const a of Array.from(doc.documentElement.attributes)) {
    if (a.name === "class" || a.name.startsWith("data-")) out += ` ${a.name}="${escapeAttr(a.value)}"`;
  }
  return out;
}
var FRAME_STYLE = (w, h) => `position:static;left:auto;top:auto;width:${w}px;height:${h}px;transform:none;content-visibility:visible;display:block;contain:none;translate:none`;
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function sourceOf(el) {
  const frame = el.querySelector(":scope > iframe");
  if (!frame) return { root: el, doc: el.ownerDocument, iframe: false };
  const read = () => {
    try {
      return frame.contentDocument;
    } catch {
      return null;
    }
  };
  let doc = read();
  if (!doc) throw new Error("The iframe is on another origin, so its picture cannot be taken. Give the frame a `picture` instead.");
  if (doc.readyState !== "complete" || doc.location.href === "about:blank") {
    await Promise.race([new Promise((r) => frame.addEventListener("load", () => r(), { once: true })), sleep(8e3)]);
    doc = read();
    if (!doc || !doc.body) throw new Error("The iframe did not load, so its picture cannot be taken.");
  }
  await sleep(80);
  return { root: doc.body, doc, iframe: true };
}
function cloneAsXhtml(source, w, h, serializer) {
  const clone = source.root.cloneNode(true);
  syncFormState2(source.root, clone);
  if (source.iframe) {
    clone.querySelectorAll("script").forEach((s) => s.remove());
    const html = serializer.serializeToString(clone).replace(/^<body/, "<div").replace(/<\/body>$/, "</div>");
    return `<div style="width:${w}px;height:${h}px;overflow:hidden">${html}</div>`;
  }
  clone.removeAttribute("inert");
  for (let i = 0; i < clone.children.length; i++) clone.children[i].style?.removeProperty("display");
  clone.style.cssText = FRAME_STYLE(w, h);
  return serializer.serializeToString(clone);
}
async function decode(svg) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  try {
    await img.decode();
  } finally {
    URL.revokeObjectURL(url);
  }
  return img;
}
async function captureOne(request, scale) {
  if (!request.el) throw new Error("The SVG provider needs the screen to be mounted.");
  const t0 = performance.now();
  const { w, h } = request;
  const source = await sourceOf(request.el);
  const attrs = rootAttrs(source.doc);
  const { pw, ph } = pictureSize(w, h, scale);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${source.iframe ? w : pw}" height="${source.iframe ? h : ph}" viewBox="0 0 ${w} ${h}"${attrs}><foreignObject x="0" y="0" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml"${attrs} style="width:${w}px;height:${h}px;overflow:hidden"><style><![CDATA[${pageCss(source.doc)}]]></style>${cloneAsXhtml(source, w, h, new XMLSerializer())}</div></foreignObject></svg>`;
  const t1 = performance.now();
  const img = await decode(svg);
  const t2 = performance.now();
  const picture = toPicture(img, pw, ph, scale);
  const t3 = performance.now();
  return { picture, timings: { serializeMs: t1 - t0, decodeMs: t2 - t1, drawMs: t3 - t2, totalMs: t3 - t0, svgBytes: svg.length } };
}
async function captureBatch(requests, scale) {
  const t0 = performance.now();
  const doc = requests[0].el.ownerDocument;
  const attrs = rootAttrs(doc);
  const serializer = new XMLSerializer();
  const gap = 8;
  let x = 0;
  let height = 0;
  const parts = [];
  const offsets = [];
  for (const it of requests) {
    offsets.push(x);
    parts.push(
      `<foreignObject x="${x}" y="0" width="${it.w}" height="${it.h}"><div xmlns="http://www.w3.org/1999/xhtml"${attrs} style="width:${it.w}px;height:${it.h}px;overflow:hidden">${cloneAsXhtml({ root: it.el, iframe: false }, it.w, it.h, serializer)}</div></foreignObject>`
    );
    x += it.w + gap;
    if (it.h > height) height = it.h;
  }
  const width = x - gap;
  const stripW = Math.max(1, Math.round(width * scale));
  const stripH = Math.max(1, Math.round(height * scale));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${stripW}" height="${stripH}" viewBox="0 0 ${width} ${height}"${attrs}><style><![CDATA[${pageCss(doc)}]]></style>${parts.join("")}</svg>`;
  const t1 = performance.now();
  const img = await decode(svg);
  const t2 = performance.now();
  const strip = toPicture(img, stripW, stripH, scale);
  const pictures = requests.map((it, i) => {
    const { pw, ph } = pictureSize(it.w, it.h, scale);
    return toPicture(strip.bitmap, pw, ph, scale, Math.round(offsets[i] * scale), 0, pw, ph);
  });
  strip.bitmap.close();
  const t3 = performance.now();
  return { pictures, timings: { serializeMs: t1 - t0, decodeMs: t2 - t1, drawMs: t3 - t2, totalMs: t3 - t0, svgBytes: svg.length } };
}
var isIframeHost = (el) => !!el?.querySelector(":scope > iframe");
function svgProvider() {
  return {
    name: "svg",
    capture: captureOne,
    async captureMany(requests, scale) {
      const t0 = performance.now();
      const plain = requests.filter((r) => !isIframeHost(r.el));
      const out = /* @__PURE__ */ new Map();
      let timings = { serializeMs: 0, decodeMs: 0, drawMs: 0, totalMs: 0, svgBytes: 0 };
      try {
        if (plain.length) {
          const batch = await captureBatch(plain, scale);
          timings = batch.timings;
          plain.forEach((r, i) => out.set(r, batch.pictures[i]));
        }
        for (const r of requests) if (!out.has(r)) out.set(r, (await captureOne(r, scale)).picture);
      } catch (e) {
        for (const p of out.values()) p.bitmap.close();
        throw e;
      }
      return { pictures: requests.map((r) => out.get(r)), timings: { ...timings, totalMs: performance.now() - t0 } };
    }
  };
}

// src/pictures/auto.ts
function autoProvider(options = {}) {
  const svg = svgProvider();
  const hic = htmlInCanvasProvider();
  let useHic = (options.preferHtmlInCanvas ?? true) && htmlInCanvasSupport() !== null;
  return {
    get name() {
      return useHic ? hic.name : svg.name;
    },
    async capture(request, scale) {
      if (useHic && !request.el?.querySelector(":scope > iframe")) {
        try {
          return await hic.capture(request, scale);
        } catch {
          useHic = false;
        }
      }
      return svg.capture(request, scale);
    },
    async captureMany(requests, scale) {
      if (useHic) {
        const t0 = performance.now();
        const pictures = [];
        for (const r of requests) pictures.push((await this.capture(r, scale)).picture);
        return { pictures, timings: { serializeMs: 0, decodeMs: 0, drawMs: 0, totalMs: performance.now() - t0, svgBytes: 0 } };
      }
      return svg.captureMany(requests, scale);
    }
  };
}

// src/pictures/screenshot.ts
async function loadScreenshot(url, w, h, scale) {
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  await img.decode();
  const { pw, ph } = pictureSize(w, h, scale);
  return toPicture(img, pw, ph, scale);
}
function screenshotProvider(options) {
  return {
    name: "screenshot",
    needsElement: false,
    async capture(request, scale) {
      const t0 = performance.now();
      const url = options.url(request.frame);
      if (!url) throw new Error(`No screenshot for frame "${request.frame.id}".`);
      const picture = await loadScreenshot(url, request.w, request.h, scale);
      return { picture, timings: { serializeMs: 0, decodeMs: 0, drawMs: 0, totalMs: performance.now() - t0, svgBytes: 0 } };
    }
  };
}

// src/layout.ts
function neighbourIndex(rects, from, dir) {
  const origin = rects[from];
  if (!origin) return -1;
  const fx = origin.x + origin.w / 2;
  const fy = origin.y + origin.h / 2;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < rects.length; i++) {
    if (i === from) continue;
    const f = rects[i];
    const dx = f.x + f.w / 2 - fx;
    const dy = f.y + f.h / 2 - fy;
    const along = dir === "left" ? -dx : dir === "right" ? dx : dir === "up" ? -dy : dy;
    const across = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
    if (along <= 0) continue;
    const score = along + across * 3;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}
function readingOrder(frames) {
  const sorted = [...frames].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const f of sorted) {
    const row = rows[rows.length - 1];
    if (row && f.y < row[0].y + row[0].h / 2) row.push(f);
    else rows.push([f]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x).map((f) => f.id));
}
function layoutRows(specs, options = {}) {
  const gapX = options.gapX ?? 80;
  const gapY = options.gapY ?? 140;
  let area = 0;
  let widest = 0;
  for (const s of specs) {
    area += (s.w + gapX) * (s.h + gapY);
    if (s.w > widest) widest = s.w;
  }
  const maxRowWidth = Math.max(widest, options.maxRowWidth ?? Math.sqrt(area * 1.6));
  const out = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let group;
  specs.forEach((s, i) => {
    const wraps = x > 0 && (x + s.w > maxRowWidth || i > 0 && s.group !== group);
    if (wraps) {
      x = 0;
      y += rowHeight + gapY;
      rowHeight = 0;
    }
    out.push({ ...s, x, y });
    x += s.w + gapX;
    if (s.h > rowHeight) rowHeight = s.h;
    group = s.group;
  });
  return out;
}

// src/spatial.ts
var GridIndex = class {
  /** @param cell The side of one grid cell in world pixels. A few screens wide works well. */
  constructor(cell = 2048) {
    this.cell = cell;
  }
  cell;
  cells = /* @__PURE__ */ new Map();
  rects = [];
  stamp = new Uint32Array(0);
  tick = 0;
  key(cx, cy) {
    return cx + 32768 << 16 | cy + 32768 & 65535;
  }
  /** Replaces the contents. The index keeps the array and reads rectangles from it by position. */
  load(rects) {
    this.cells.clear();
    this.rects = rects;
    this.stamp = new Uint32Array(rects.length);
    for (let i = 0; i < rects.length; i++) this.add(i, rects[i]);
  }
  add(i, r) {
    const c = this.cell;
    const x0 = Math.floor(r.x / c);
    const x1 = Math.floor((r.x + r.w) / c);
    const y0 = Math.floor(r.y / c);
    const y1 = Math.floor((r.y + r.h) / c);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = this.key(cx, cy);
        const list = this.cells.get(k);
        if (list) list.push(i);
        else this.cells.set(k, [i]);
      }
    }
  }
  /**
   * Takes frame `i` out of the cells its rectangle covers now. Call it before the rectangle changes, then call
   * {@link GridIndex.insert} once it has. Only the cells the frame touches are visited.
   */
  remove(i) {
    const r = this.rects[i];
    const c = this.cell;
    for (let cx = Math.floor(r.x / c); cx <= Math.floor((r.x + r.w) / c); cx++) {
      for (let cy = Math.floor(r.y / c); cy <= Math.floor((r.y + r.h) / c); cy++) {
        const k = this.key(cx, cy);
        const list = this.cells.get(k);
        if (!list) continue;
        const at = list.indexOf(i);
        if (at >= 0) list.splice(at, 1);
        if (!list.length) this.cells.delete(k);
      }
    }
  }
  /** Puts frame `i` into the cells its rectangle covers now. */
  insert(i) {
    this.add(i, this.rects[i]);
  }
  /** Indexes of every frame that touches `q`, written into `out`. Returns the count. */
  query(q, out) {
    const c = this.cell;
    const x0 = Math.floor(q.x / c);
    const x1 = Math.floor((q.x + q.w) / c);
    const y0 = Math.floor(q.y / c);
    const y1 = Math.floor((q.y + q.h) / c);
    const t = ++this.tick;
    let n = 0;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > this.cells.size * 2) {
      for (const list of this.cells.values()) n = this.collect(list, q, t, out, n);
      return n;
    }
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const list = this.cells.get(this.key(cx, cy));
        if (list) n = this.collect(list, q, t, out, n);
      }
    }
    return n;
  }
  collect(list, q, t, out, n) {
    for (let j = 0; j < list.length; j++) {
      const i = list[j];
      if (this.stamp[i] === t) continue;
      this.stamp[i] = t;
      const r = this.rects[i];
      if (r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y) out[n++] = i;
    }
    return n;
  }
  /** The side of one cell in world pixels. */
  get cellSize() {
    return this.cell;
  }
  /** Every cell that holds at least one rectangle, as a world rectangle. For debugging overlays. */
  cellRects() {
    const out = [];
    const c = this.cell;
    for (const k of this.cells.keys()) {
      const cx = (k >>> 16) - 32768;
      const cy = (k & 65535) - 32768;
      out.push({ x: cx * c, y: cy * c, w: c, h: c });
    }
    return out;
  }
  /** The topmost frame under a world point, or -1. Later frames sit above earlier ones. */
  hit(wx, wy) {
    const list = this.cells.get(this.key(Math.floor(wx / this.cell), Math.floor(wy / this.cell)));
    if (!list) return -1;
    let best = -1;
    for (const i of list) {
      const r = this.rects[i];
      if (wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h && i > best) best = i;
    }
    return best;
  }
};

// src/engine.ts
var FAR_ZOOM_SLACK = 1.12;
var LABEL_BAND = 26;
var ZOOM_GLIDE_MS = 70;
var ZOOM_GLIDE_DONE = 1e-3;
var REVEAL_SHOW_AFTER_MS = 150;
var REVEAL_MIN_SHOWN_MS = 300;
var REVEAL_TIMEOUT_MS = 12e3;
var REVEAL_GROUP = 20;
var REVEAL_CONCURRENCY = 2;
var REVEAL_STAGING = 60;
var REVEAL_FADE_MS = 200;
var LOD_COUNTS = ["maxLive", "maxParked", "maxThumbs", "maxPreviews", "mountsStill", "mountsMoving", "evictionsPerFrame", "stagingMax", "stagingPerFrame", "stagingGroup", "captureConcurrency", "fileLoadsMax"];
var LOD_AT_LEAST_ONE = /* @__PURE__ */ new Set(["stagingMax", "stagingGroup", "captureConcurrency", "fileLoadsMax"]);
var CanvasEngine = class {
  /** The level of detail settings in force. Change them with {@link CanvasEngine.reconfigure}. */
  cfg;
  /** The input settings in force. Read by the input handlers on every event. Change them with {@link CanvasEngine.reconfigure}. */
  input;
  /** Every frame, in the order they were given. */
  frames = [];
  byId = /* @__PURE__ */ new Map();
  index = new GridIndex();
  far = null;
  viewport = null;
  world = null;
  provider;
  opts;
  lod;
  reduced = false;
  motionQuery = null;
  onMotionChange = () => {
    this.reduced = !!this.motionQuery?.matches;
  };
  colors;
  onPictureError;
  cam = { x: 0, y: 0, z: 1 };
  vw = 1;
  vh = 1;
  dpr = 1;
  originX = 0;
  originY = 0;
  visible = [];
  visibleCount = 0;
  staging = /* @__PURE__ */ new Set();
  thumbs = /* @__PURE__ */ new Set();
  previews = /* @__PURE__ */ new Set();
  selected = -1;
  raf = 0;
  moving = false;
  settleTimer = 0;
  tween = 0;
  /** Where a scroll zoom is heading, and the screen point it keeps still. Null when no zoom is gliding. */
  zoomGoal = null;
  lastFrameAt = 0;
  lastFrameMs = 0;
  /** The camera the far canvas was last drawn for, and whether what it shows has changed since. */
  farCam = null;
  farDirty = true;
  farDraws = 0;
  frameCount = 0;
  structure = { version: 0, mounted: [] };
  listeners = /* @__PURE__ */ new Set();
  settleListeners = /* @__PURE__ */ new Set();
  cameraListeners = /* @__PURE__ */ new Set();
  /** The camera the camera listeners last heard. */
  heardCam = null;
  moveListeners = /* @__PURE__ */ new Set();
  toolListeners = /* @__PURE__ */ new Set();
  scratch = [];
  capturesInFlight = 0;
  staticInFlight = 0;
  /** Frames whose pictures are being made again. They keep their old pictures until the new ones are ready. */
  refresh = new RefreshGate();
  /** Counts the times every picture was thrown out of date. A picture made for an earlier round is not kept. */
  round = 0;
  warmOrder = [];
  warmCursor = 0;
  warmStart = 0;
  warmDone = null;
  /** `loading`: the canvas is held back and the first view is made. `holding`: made, kept back until the preloader has been seen long enough. `off`: shown. */
  revealPhase = "off";
  revealMs = null;
  revealStart = 0;
  preloaderShown = false;
  revealTimer = 0;
  holdTimer = 0;
  showTimer = 0;
  fadeTimer = 0;
  revealListeners = /* @__PURE__ */ new Set();
  /** Screens to bring to the sharper sizes once the first view is shown, nearest the view first. */
  upgrades = null;
  upgradeCursor = 0;
  resizeObserver = null;
  destroyed = false;
  captureMs = [];
  captureParts = { serialize: 0, decode: 0, draw: 0, svg: 0 };
  tickMs = { sum: 0, n: 0, max: 0 };
  constructor(options = {}) {
    this.cfg = normaliseLod({ ...DEFAULT_LOD, ...options.lod });
    this.input = normaliseInput({ ...DEFAULT_INPUT, ...options.input, keys: mergeKeys(DEFAULT_KEYS, options.input?.keys) });
    this.provider = options.provider ?? autoProvider();
    this.colors = options.colors;
    this.onPictureError = options.onPictureError;
    this.opts = {
      willChange: options.willChange ?? "gesture",
      warmup: options.warmup ?? true,
      origin: options.origin ?? "floating",
      minZoom: options.minZoom ?? MIN_ZOOM,
      maxZoom: options.maxZoom ?? MAX_ZOOM,
      maxPixelRatio: Math.max(0, options.maxPixelRatio ?? 0),
      farLayer: options.farLayer ?? true,
      pictureSmoothing: options.pictureSmoothing ?? "auto",
      farZoomSlack: Math.max(1.01, options.farZoomSlack ?? FAR_ZOOM_SLACK),
      contentVisibility: options.contentVisibility ?? true,
      reveal: options.reveal ?? "progressive"
    };
    this.followSystemMotion(options.reducedMotion);
    this.lod = new LodScheduler(this.cfg, this.frames, {
      onPromote: (i, from) => {
        if (from === "staging") this.staging.delete(i);
        this.frames[i].liveShown = false;
      },
      onDemote: (i) => {
        this.frames[i].liveShown = false;
      },
      onEvict: (i) => {
        const f = this.frames[i];
        if (f.el && (f.dirty || !f.captured) && !f.capturing) void this.capture(i);
        return f.tiny || f.capturing ? "picture" : "placeholder";
      }
    });
  }
  /** True when the camera jumps instead of gliding. */
  get reducedMotion() {
    return this.reduced;
  }
  /** A fixed value, or undefined and null to follow the system setting from now on. */
  followSystemMotion(value) {
    this.motionQuery?.removeEventListener?.("change", this.onMotionChange);
    this.motionQuery = null;
    if (typeof value === "boolean") {
      this.reduced = value;
      return;
    }
    this.reduced = false;
    if (typeof matchMedia === "function") {
      this.motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
      this.reduced = this.motionQuery.matches;
      this.motionQuery.addEventListener?.("change", this.onMotionChange);
    }
  }
  /**
   * Changes settings while the canvas runs. Only the fields given change. Each takes effect on the next engine
   * frame, and nothing is mounted again that does not have to be.
   *
   * - A new picture size or a new provider drops every picture, and they are taken again in the background.
   * - Smaller picture budgets trim the caches at once.
   * - New zoom limits pull the camera inside them.
   *
   * Out of range values are pulled into range: counts are whole numbers, `liveOutScale` is never above
   * `liveInScale`, and the three picture sizes stay in order.
   *
   * @example
   * engine.reconfigure({ lod: { maxLive: 8 }, input: { wheel: "zoom" }, reducedMotion: null });
   */
  reconfigure(patch) {
    let repaint = false;
    if (patch.lod) {
      const before = { ...this.cfg };
      Object.assign(this.cfg, normaliseLod({ ...this.cfg, ...definedNumbers(patch.lod) }));
      const changed = (k) => before[k] !== this.cfg[k];
      if (changed("tinyScale") || changed("thumbScale") || changed("previewScale")) this.invalidatePictures();
      if (changed("marginPx")) this.measure();
      if (changed("maxThumbs") || changed("maxPreviews")) this.trimPictures();
      repaint = true;
    }
    if (patch.input) {
      const tool = this.input.tool;
      Object.assign(this.input, normaliseInput({ ...this.input, ...stripUndefined(patch.input), keys: mergeKeys(this.input.keys, patch.input.keys) }));
      if (this.input.tool !== tool) this.toolChanged();
    }
    if (patch.minZoom !== void 0 || patch.maxZoom !== void 0) {
      const lo = Math.max(1e-4, patch.minZoom ?? this.opts.minZoom);
      const hi = Math.max(lo, patch.maxZoom ?? this.opts.maxZoom);
      this.opts.minZoom = lo;
      this.opts.maxZoom = hi;
      if (this.cam.z < lo || this.cam.z > hi) {
        this.stopTween();
        this.moveTo(zoomAt(this.cam, this.cam.z, this.vw / 2, this.vh / 2, lo, hi));
      }
    }
    if (patch.willChange !== void 0) {
      this.opts.willChange = patch.willChange;
      if (this.world) this.world.style.willChange = patch.willChange === "always" || patch.willChange === "gesture" && this.moving ? "transform" : "auto";
    }
    if (patch.warmup !== void 0 && patch.warmup !== this.opts.warmup) {
      this.opts.warmup = patch.warmup;
      if (patch.warmup) {
        this.warmDone = null;
        this.warmStart = performance.now();
        this.buildWarmOrder();
      }
      repaint = true;
    }
    if (patch.origin !== void 0 && patch.origin !== this.opts.origin) {
      this.opts.origin = patch.origin;
      this.originX = 0;
      this.originY = 0;
      for (const f of this.frames) if (f.el) this.place(f);
      this.rebase();
      repaint = true;
    }
    if (patch.reducedMotion !== void 0) {
      this.followSystemMotion(patch.reducedMotion);
      if (this.reduced) this.stopTween();
    }
    if (patch.provider && patch.provider !== this.provider) {
      this.provider = patch.provider;
      this.invalidatePictures();
    }
    if (patch.maxPixelRatio !== void 0) {
      this.opts.maxPixelRatio = Math.max(0, patch.maxPixelRatio);
      this.measure();
      repaint = true;
    }
    if (patch.farLayer !== void 0) {
      this.opts.farLayer = patch.farLayer;
      if (this.far) this.far.canvas.style.visibility = patch.farLayer ? "" : "hidden";
      repaint = true;
    }
    if (patch.pictureSmoothing !== void 0) {
      this.opts.pictureSmoothing = patch.pictureSmoothing;
      repaint = true;
    }
    if (patch.reveal !== void 0) this.opts.reveal = patch.reveal;
    if (patch.farZoomSlack !== void 0) this.opts.farZoomSlack = Math.max(1.01, patch.farZoomSlack);
    if (patch.contentVisibility !== void 0) {
      this.opts.contentVisibility = patch.contentVisibility;
      this.viewport?.toggleAttribute("data-ic-no-cv", !patch.contentVisibility);
    }
    if (repaint) this.repaint();
  }
  /** Every setting the engine is running with, as plain data. */
  getOptions() {
    return {
      lod: { ...this.cfg },
      input: { ...this.input, keys: cloneKeys(this.input.keys) },
      provider: this.provider.name,
      minZoom: this.opts.minZoom,
      maxZoom: this.opts.maxZoom,
      willChange: this.opts.willChange,
      warmup: this.opts.warmup,
      origin: this.opts.origin,
      reducedMotion: this.reduced,
      followsSystemMotion: this.motionQuery !== null,
      maxPixelRatio: this.opts.maxPixelRatio,
      farLayer: this.opts.farLayer,
      pictureSmoothing: this.opts.pictureSmoothing,
      farZoomSlack: this.opts.farZoomSlack,
      contentVisibility: this.opts.contentVisibility,
      reveal: this.opts.reveal
    };
  }
  /** The cells of the spatial index that hold at least one frame, in world pixels. For debugging overlays. */
  debugCells() {
    return this.index.cellRects();
  }
  /* ------------------------------------------------------------------ setup */
  /**
   * Connects the engine to the page.
   *
   * @param viewport The element that clips the canvas and receives every gesture.
   * @param world An empty element inside the viewport. The view layer mounts screens into it and the engine transforms it.
   * @param canvas A canvas inside the viewport, before `world`. The engine draws pictures on it.
   */
  mount(viewport, world, canvas) {
    this.viewport = viewport;
    this.world = world;
    this.far = new FarRenderer(canvas);
    if (this.colors) this.far.colors = { ...this.far.colors, ...this.colors };
    if (!this.opts.farLayer) canvas.style.visibility = "hidden";
    viewport.toggleAttribute("data-ic-no-cv", !this.opts.contentVisibility);
    viewport.dataset.icTool = this.input.tool;
    this.measure();
    this.resizeObserver = new ResizeObserver(() => {
      this.measure();
      this.invalidate();
    });
    this.resizeObserver.observe(viewport);
    if (this.opts.willChange === "always") world.style.willChange = "transform";
    this.invalidate();
  }
  /** Stops every timer and frees every picture. The engine cannot be used afterwards. */
  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.tween);
    clearTimeout(this.settleTimer);
    this.resizeObserver?.disconnect();
    this.motionQuery?.removeEventListener?.("change", this.onMotionChange);
    clearTimeout(this.revealTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.showTimer);
    clearTimeout(this.fadeTimer);
    this.revealListeners.clear();
    this.listeners.clear();
    this.settleListeners.clear();
    this.cameraListeners.clear();
    this.moveListeners.clear();
    this.toolListeners.clear();
    for (const f of this.frames) {
      f.tiny?.bitmap.close();
      f.thumb?.bitmap.close();
      f.preview?.bitmap.close();
      if (f.objectUrl) URL.revokeObjectURL(f.objectUrl);
    }
  }
  measure() {
    if (!this.viewport || !this.far) return;
    this.vw = Math.max(1, this.viewport.clientWidth);
    this.vh = Math.max(1, this.viewport.clientHeight);
    const dpr = window.devicePixelRatio || 1;
    this.dpr = this.opts.maxPixelRatio > 0 ? Math.min(dpr, this.opts.maxPixelRatio) : dpr;
    this.far.resize(this.vw, this.vh, this.dpr, this.cfg.marginPx);
    this.farDirty = true;
  }
  /** Changes the colours the far canvas draws with, for example after a theme change. */
  setColors(colors) {
    this.colors = { ...this.colors, ...colors };
    if (this.far) this.far.colors = { ...this.far.colors, ...colors };
    this.repaint();
  }
  /** What the far canvas shows has changed. Draw it again on the next frame. */
  repaint() {
    this.farDirty = true;
    this.invalidate();
  }
  /** Replaces every frame. Tiers and pictures start again. */
  setFrames(specs) {
    for (const f of this.frames) if (f.objectUrl) URL.revokeObjectURL(f.objectUrl);
    for (const f of this.frames) {
      f.tiny?.bitmap.close();
      f.thumb?.bitmap.close();
      f.preview?.bitmap.close();
    }
    for (const sizes of this.refresh.clear()) closeSizes(sizes);
    this.selected = -1;
    this.frames.length = 0;
    this.byId.clear();
    specs.forEach((s, index) => {
      const f = {
        ...s,
        index,
        tier: "placeholder",
        el: null,
        tiny: null,
        thumb: null,
        preview: null,
        liveShown: false,
        lastLiveAt: 0,
        dirty: false,
        capturing: false,
        captured: false,
        touched: false,
        staticFailed: false,
        supplied: null,
        objectUrl: null,
        failed: false,
        prio: 0,
        want: 0
      };
      this.frames.push(f);
      this.byId.set(s.id, f);
    });
    this.index.load(this.frames);
    this.lod.reset();
    this.staging.clear();
    this.thumbs.clear();
    this.previews.clear();
    this.warmOrder.length = 0;
    this.warmCursor = 0;
    this.warmDone = null;
    this.warmStart = performance.now();
    this.upgrades = null;
    this.beginReveal();
    this.publish();
    this.repaint();
  }
  /**
   * Every picture is out of date, for example after a theme change. They are made again in the background, the
   * ones in view first. The old pictures stay on show until then, so nothing goes blank. The new ones for the
   * frames in view appear together.
   */
  invalidatePictures() {
    this.round++;
    for (const sizes of this.refresh.markAll(this.frames.filter((f) => f.tiny).map((f) => f.index))) closeSizes(sizes);
    for (const f of this.frames) {
      f.captured = false;
      f.dirty = false;
      f.failed = false;
    }
    this.warmOrder.length = 0;
    this.warmCursor = 0;
    this.warmDone = null;
    this.warmStart = performance.now();
    this.upgrades = null;
    this.repaint();
  }
  /** The frames in view, for the refresh gate. */
  inView() {
    return new Set(Array.from({ length: this.visibleCount }, (_, n) => this.visible[n]));
  }
  /** Shows the new pictures the refresh gate has let go. */
  show(list) {
    for (const [i, sizes] of list) this.keep(i, sizes, true);
    if (list.length) this.farDirty = true;
  }
  /** The nearest frame in view that waits for a new picture and is not mounted, or -1. */
  nextStale() {
    let best = Infinity;
    let next = -1;
    for (let n = 0; n < this.visibleCount; n++) {
      const f = this.frames[this.visible[n]];
      if (!this.refresh.has(f.index) || f.el || f.capturing || f.failed || f.tier !== "picture") continue;
      const d = Math.hypot((f.x + f.w / 2) * this.cam.z + this.cam.x - this.vw / 2, (f.y + f.h / 2) * this.cam.z + this.cam.y - this.vh / 2);
      if (d < best) {
        best = d;
        next = f.index;
      }
    }
    return next;
  }
  /* ----------------------------------------------------------------- reveal */
  /** Calls back as the first view goes through `loading`, `shown` (the preloader is on screen) and `ready`. */
  onReveal(cb) {
    this.revealListeners.add(cb);
    return () => this.revealListeners.delete(cb);
  }
  emitReveal(phase) {
    for (const cb of this.revealListeners) cb(phase);
  }
  /** Holds the canvas back until the first view is complete. Does nothing when `reveal` is progressive. */
  beginReveal() {
    clearTimeout(this.revealTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.showTimer);
    clearTimeout(this.fadeTimer);
    this.revealMs = null;
    this.preloaderShown = false;
    this.revealStart = performance.now();
    const on = this.opts.reveal === "preloader" && this.opts.warmup && this.opts.farLayer && this.frames.length > 0;
    this.revealPhase = on ? "loading" : "off";
    const v = this.viewport;
    if (!v) return;
    if (on) {
      v.dataset.icReveal = "loading";
      v.toggleAttribute("data-ic-still", this.reduced);
      v.setAttribute("aria-busy", "true");
      this.revealTimer = window.setTimeout(() => this.endReveal(), REVEAL_TIMEOUT_MS);
      this.showTimer = window.setTimeout(() => {
        if (this.revealPhase === "off") return;
        this.preloaderShown = true;
        this.emitReveal("shown");
      }, REVEAL_SHOW_AFTER_MS);
      this.emitReveal("loading");
    } else {
      delete v.dataset.icReveal;
      v.removeAttribute("aria-busy");
      if (this.opts.reveal === "preloader") this.revealMs = 0;
    }
  }
  /** Every screen in view has its picture. Shows the canvas now, or once the preloader has been on show long enough. */
  finishLoading(now) {
    const waited = now - this.revealStart;
    const hold = waited > REVEAL_SHOW_AFTER_MS ? REVEAL_SHOW_AFTER_MS + REVEAL_MIN_SHOWN_MS - waited : 0;
    if (hold > 0) {
      this.revealPhase = "holding";
      this.holdTimer = window.setTimeout(() => this.endReveal(), hold);
    } else this.endReveal();
  }
  /** Shows the canvas. One step: the far canvas is drawn with every picture first, then everything fades in together. */
  endReveal() {
    if (this.revealPhase === "off") return;
    clearTimeout(this.revealTimer);
    clearTimeout(this.holdTimer);
    clearTimeout(this.showTimer);
    this.revealPhase = "off";
    this.revealMs = performance.now() - this.revealStart;
    const v = this.viewport;
    if (this.far && this.opts.farLayer && this.farDirty) this.drawFar();
    if (v) {
      v.toggleAttribute("data-ic-pre", performance.now() - this.revealStart > REVEAL_SHOW_AFTER_MS);
      v.dataset.icReveal = "ready";
      v.removeAttribute("aria-busy");
      this.fadeTimer = window.setTimeout(() => {
        if (this.revealPhase === "off" && v.dataset.icReveal === "ready") {
          delete v.dataset.icReveal;
          v.removeAttribute("data-ic-pre");
        }
      }, REVEAL_FADE_MS + 60);
    }
    this.emitReveal("ready");
    this.invalidate();
  }
  /** True once every screen in view has its picture, or is live and painted. */
  firstViewComplete() {
    for (let n = 0; n < this.visibleCount; n++) {
      const f = this.frames[this.visible[n]];
      if (!f.captured && !(f.tier === "live" && f.liveShown)) return false;
    }
    return true;
  }
  /** The smallest picture size the first view draws, so nothing sharper than that is made before the reveal. */
  firstViewScale() {
    const { tinyScale, thumbScale, previewScale } = this.cfg;
    const need = this.cam.z * this.dpr / 1.1;
    return need <= tinyScale ? tinyScale : need <= thumbScale ? thumbScale : previewScale;
  }
  /* ----------------------------------------------------------------- camera */
  /** A copy of the current camera. */
  getCamera() {
    return { ...this.cam };
  }
  /** The viewport size in CSS pixels, and the device pixel ratio. */
  getViewport() {
    return { w: this.vw, h: this.vh, dpr: this.dpr };
  }
  /** The smallest rectangle that holds every frame. */
  getBounds() {
    return unionRects(this.frames);
  }
  /** Moves the camera at once, with no animation. */
  setCamera(cam) {
    this.stopTween();
    this.moveTo(cam);
  }
  moveTo(cam) {
    const z = clamp(cam.z, this.opts.minZoom, this.opts.maxZoom);
    if (z === this.cam.z && cam.x === this.cam.x && cam.y === this.cam.y) return;
    this.cam = { x: cam.x, y: cam.y, z };
    this.startMoving();
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.settle(), this.cfg.settleMs);
    this.invalidate();
  }
  startMoving() {
    if (this.moving) return;
    this.moving = true;
    if (this.world && this.opts.willChange === "gesture") this.world.style.willChange = "transform";
  }
  /** Pans by a distance in screen pixels. */
  panBy(dx, dy) {
    this.stopTween();
    this.moveTo({ x: this.cam.x + dx, y: this.cam.y + dy, z: this.cam.z });
  }
  /** Zooms to `z`, keeping the world point under the screen point (`sx`, `sy`) where it is. */
  zoomAtPoint(z, sx, sy) {
    this.stopTween();
    this.moveTo(zoomAt(this.cam, z, sx, sy, this.opts.minZoom, this.opts.maxZoom));
  }
  /**
   * Zooms toward `z` over a few frames, keeping the world point under the screen point (`sx`, `sy`) where it is.
   * Calls that arrive while a glide is running move its goal, so a stream of scroll steps becomes one smooth zoom
   * that comes to rest a moment after the last step. Zooms at once for anyone who asked for reduced motion.
   */
  zoomGlide(z, sx, sy) {
    if (this.reduced) {
      this.zoomAtPoint(z, sx, sy);
      return;
    }
    this.stopTween();
    this.zoomGoal = { z: clamp(z, this.opts.minZoom, this.opts.maxZoom), sx, sy };
    this.startMoving();
    clearTimeout(this.settleTimer);
    this.invalidate();
  }
  /** The zoom a glide is heading for, or the current zoom if none is running. */
  getZoomGoal() {
    return this.zoomGoal?.z ?? this.cam.z;
  }
  /** One frame of a glide. The camera has settled once it arrives, so the sharp drawing does not wait. */
  stepZoomGlide() {
    const g = this.zoomGoal;
    if (!g) return;
    const left = Math.log(g.z / this.cam.z);
    const done = Math.abs(left) < ZOOM_GLIDE_DONE;
    const next = done ? g.z : this.cam.z * Math.exp(left * (1 - Math.exp(-Math.min(50, this.lastFrameMs) / ZOOM_GLIDE_MS)));
    if (done) this.zoomGoal = null;
    this.moveTo(zoomAt(this.cam, next, g.sx, g.sy, this.opts.minZoom, this.opts.maxZoom));
    if (done) {
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => this.settle(), 0);
    }
  }
  /**
   * Calls back with the camera once for every engine frame in which it changed, right after the world layer has
   * been moved to it, so an overlay drawn from it sits exactly where the screens are. It is not called on a
   * frame where nothing moved, and it needs no polling. Returns a function that stops the calls.
   *
   * @example
   * const off = engine.onCamera(() => pin.style.transform = `translate(${engine.worldToScreen(x, y).x}px, ...)`);
   */
  onCamera(cb) {
    this.cameraListeners.add(cb);
    return () => this.cameraListeners.delete(cb);
  }
  /** The screen point a world point is drawn at. Screen points are in CSS pixels from the viewport's top left corner. */
  worldToScreen(wx, wy) {
    return worldToScreen(this.cam, wx, wy);
  }
  /** The world point under a screen point. Screen points are in CSS pixels from the viewport's top left corner. */
  screenToWorld(sx, sy) {
    return screenToWorld(this.cam, sx, sy);
  }
  /** Where a frame is on screen, in CSS pixels from the viewport's top left corner, or null if there is no such frame. It may lie outside the viewport. */
  frameRect(id) {
    const f = this.byId.get(id);
    if (!f) return null;
    const { cam } = this;
    return { x: f.x * cam.z + cam.x, y: f.y * cam.z + cam.y, w: f.w * cam.z, h: f.h * cam.z };
  }
  /** Fits a world rectangle in the viewport. With no rectangle, fits every frame and never zooms past 100%. */
  fit(rect, options = {}) {
    const r = rect ?? this.getBounds();
    const target = fitRect(r, this.vw, this.vh, options.padding ?? 64, this.opts.minZoom, options.maxZoom ?? (rect ? this.opts.maxZoom : 1));
    this.animateTo(target, options.animate ?? true);
  }
  /** Fits one frame in the viewport, at 100% at most. The frame comes alive once the camera arrives. */
  fitFrame(id, options = {}) {
    const f = this.byId.get(id);
    if (f) this.fit(f, { padding: 48, maxZoom: 1, animate: options.animate });
  }
  /** Glides to a camera over about a quarter of a second. Jumps if `animate` is false or reduced motion is on. */
  animateTo(target, animate = true) {
    this.stopTween();
    if (!animate || this.reduced) {
      this.moveTo(target);
      return;
    }
    const from = { ...this.cam };
    const start = performance.now();
    const duration = 260;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const e = 1 - Math.pow(1 - t, 3);
      this.moveTo(lerpCamera(from, target, e, this.vw, this.vh));
      this.tween = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.tween = requestAnimationFrame(step);
  }
  stopTween() {
    this.zoomGoal = null;
    if (this.tween) cancelAnimationFrame(this.tween);
    this.tween = 0;
  }
  /** Calls back each time the camera has been still for `settleMs`. Returns a function that stops the calls. */
  onSettle(cb) {
    this.settleListeners.add(cb);
    return () => this.settleListeners.delete(cb);
  }
  settle() {
    if (this.destroyed) return;
    this.moving = false;
    const snap = (v) => Math.round(v * this.dpr) / this.dpr;
    this.cam = { x: snap(this.cam.x), y: snap(this.cam.y), z: this.cam.z };
    if (this.world && this.opts.willChange === "gesture") this.world.style.willChange = "auto";
    this.rebase();
    this.trimPictures();
    this.buildWarmOrder();
    this.show(this.refresh.release(this.inView()));
    this.repaint();
    for (const cb of this.settleListeners) cb({ ...this.cam });
  }
  /**
   * Moves the DOM origin next to the view. A frame's `left` is then a small number however far out in the world
   * it is, so the browser's 1/64 pixel layout grid and 32 bit transforms never show.
   */
  rebase() {
    if (this.opts.origin !== "floating") return;
    const tx = this.cam.x + this.originX * this.cam.z;
    const ty = this.cam.y + this.originY * this.cam.z;
    if (Math.abs(tx) < 5e4 && Math.abs(ty) < 5e4) return;
    this.originX = Math.round((this.vw / 2 - this.cam.x) / this.cam.z);
    this.originY = Math.round((this.vh / 2 - this.cam.y) / this.cam.z);
    for (const f of this.frames) if (f.el) this.place(f);
  }
  place(f) {
    if (!f.el) return;
    f.el.style.left = `${f.x - this.originX}px`;
    f.el.style.top = `${f.y - this.originY}px`;
  }
  /* ------------------------------------------------------------- frame loop */
  /** Asks for one more engine frame. Safe to call at any time. */
  invalidate() {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame((ts) => this.frame(ts));
  }
  frame(ts) {
    this.raf = 0;
    if (!this.far || !this.world) return;
    const t0 = performance.now();
    this.lastFrameMs = this.lastFrameAt ? ts - this.lastFrameAt : 16.7;
    this.lastFrameAt = ts;
    this.stepZoomGlide();
    const { cam } = this;
    const tx = cam.x + this.originX * cam.z;
    const ty = cam.y + this.originY * cam.z;
    this.world.style.transform = `translate(${tx}px, ${ty}px) scale(${cam.z})`;
    if (this.cameraListeners.size) this.emitCamera();
    this.visibleCount = this.index.query(viewRect(cam, this.vw, this.vh, this.cfg.marginPx), this.visible);
    const more = this.updateLod(t0);
    const loading = this.revealPhase === "loading";
    const idle = (!this.moving || loading) && this.pumpIdle(t0);
    this.frameCount++;
    const drawn = this.farCam;
    const o = this.cfg.marginPx;
    const k = drawn ? cam.z / drawn.z : 1;
    let fx = 0;
    let fy = 0;
    const slack = this.opts.farZoomSlack;
    let redraw = this.farDirty || !drawn || k > slack || k < 1 / slack;
    if (drawn && !redraw) {
      fx = cam.x - k * drawn.x;
      fy = cam.y - k * drawn.y;
      if (fx - k * o > 0 || fy - k * o > 0 || fx + k * (this.vw + o) < this.vw || fy + k * (this.vh + o) < this.vh) redraw = true;
    }
    if (!this.opts.farLayer) {
      this.farCam = null;
    } else if (loading) ; else if (redraw) {
      this.drawFar();
    } else {
      this.far.canvas.style.transform = `translate(${fx + o * (1 - k)}px, ${fy + o * (1 - k)}px) scale(${k})`;
    }
    if (loading && this.firstViewComplete()) this.finishLoading(t0);
    const dt = performance.now() - t0;
    this.tickMs.sum += dt;
    this.tickMs.n++;
    if (dt > this.tickMs.max) this.tickMs.max = dt;
    if (more || idle || loading || this.zoomGoal) this.invalidate();
    else this.lastFrameAt = 0;
  }
  /** Tells the camera listeners about the camera, if it is not the one they last heard. */
  emitCamera() {
    const { cam, heardCam } = this;
    if (heardCam && heardCam.x === cam.x && heardCam.y === cam.y && heardCam.z === cam.z) return;
    this.heardCam = { ...cam };
    for (const cb of this.cameraListeners) cb({ ...cam });
  }
  /** Draws the far canvas for the current camera. */
  drawFar() {
    if (!this.far) return;
    const smoothing = this.opts.pictureSmoothing;
    this.far.draw(this.cam, this.frames, this.visible, this.visibleCount, this.selected, smoothing === "auto" ? this.moving ? "low" : "high" : smoothing);
    this.far.canvas.style.transform = "none";
    this.farCam = { ...this.cam };
    this.farDirty = false;
    this.farDraws++;
  }
  /* ------------------------------------------------------- level of detail */
  /** Runs the scheduler for this frame. Returns true if work is left. */
  updateLod(now) {
    const { changed, pending } = this.lod.update({
      cam: this.cam,
      vw: this.vw,
      vh: this.vh,
      visible: this.visible,
      visibleCount: this.visibleCount,
      selected: this.selected,
      moving: this.moving,
      lastFrameMs: this.lastFrameMs,
      now
    });
    if (changed) this.publish();
    return pending;
  }
  /* ------------------------------------------------------- background work */
  /** One small unit of background work. Only runs while the camera is still. Returns true if more is waiting. */
  pumpIdle(_now) {
    const { frames } = this;
    let more = false;
    let changed = false;
    const ready = [];
    for (const i of [...this.staging]) {
      const f = frames[i];
      if (f.capturing) continue;
      if (f.captured && !f.dirty) {
        this.staging.delete(i);
        f.tier = "picture";
        changed = true;
      } else if (f.el) ready.push(i);
    }
    const loading = this.revealPhase === "loading";
    const concurrency = loading ? REVEAL_CONCURRENCY : this.cfg.captureConcurrency;
    const stagingMax = loading ? REVEAL_STAGING : this.cfg.stagingMax;
    const stagingPerFrame = loading ? REVEAL_STAGING : this.cfg.stagingPerFrame;
    const stagingGroup = loading ? REVEAL_GROUP : this.cfg.stagingGroup;
    const scaleOf = (i) => frames[i].want || this.cfg.previewScale;
    if (this.capturesInFlight < concurrency) {
      for (const i of this.lod.live) {
        const f = frames[i];
        if (f.el && f.liveShown && !f.capturing && !f.captured) {
          void this.capture(i);
          more = true;
          break;
        }
      }
      for (const i of this.lod.parked) {
        const f = frames[i];
        if (f.el && !f.capturing && (!f.captured || f.dirty)) {
          void this.capture(i);
          more = true;
          break;
        }
      }
    }
    let staged = 0;
    let loads = 0;
    let exhausted = false;
    while (this.staging.size < stagingMax && staged < stagingPerFrame) {
      const next = this.nextToStage();
      if (next < 0) {
        exhausted = true;
        break;
      }
      if (this.mountless(frames[next])) {
        if (this.staticInFlight >= this.cfg.fileLoadsMax || ++loads > stagingPerFrame) {
          this.warmCursor = Math.max(0, this.warmCursor - 1);
          more = true;
          break;
        }
        void this.capture(next);
        continue;
      }
      frames[next].tier = "staging";
      frames[next].dirty = true;
      this.staging.add(next);
      staged++;
      changed = true;
    }
    if (ready.length && this.capturesInFlight < Math.max(1, concurrency - (loading ? 0 : 1)) && (ready.length >= stagingGroup || (loading ? exhausted && ![...this.staging].some((i) => !frames[i].el && !frames[i].capturing) : staged === 0))) {
      const scale = scaleOf(ready[0]);
      void this.captureGroup(ready.filter((i) => scaleOf(i) === scale).slice(0, loading ? REVEAL_GROUP : this.cfg.stagingMax), scale);
    }
    if (this.warmDone === null && this.opts.warmup && this.frames.length && this.frames.every((f) => f.captured) && this.upgradesDone()) {
      this.warmDone = performance.now() - this.warmStart;
    }
    if (changed) this.publish();
    return more || this.staging.size > 0 || this.capturesInFlight > 0;
  }
  /** The next frame to mount for a picture, or -1. */
  nextToStage() {
    const { frames, cfg } = this;
    if (this.revealPhase === "loading") return this.nextForFirstView();
    const stale = this.nextStale();
    if (stale >= 0) {
      const f = frames[stale];
      f.want = f.preview?.scale ?? f.thumb?.scale ?? f.tiny?.scale ?? 0;
      return stale;
    }
    const need = this.cam.z * this.dpr;
    const needPreview = need > cfg.thumbScale * 1.1 && this.cam.z < cfg.liveInScale + 0.2 && this.visibleCount <= cfg.maxPreviews;
    const needThumb = !needPreview && need > cfg.tinyScale * 1.1 && this.visibleCount <= cfg.maxThumbs;
    if (needPreview || needThumb) {
      let best = Infinity;
      let next = -1;
      for (let n = 0; n < this.visibleCount; n++) {
        const i = this.visible[n];
        const f = frames[i];
        if ((needPreview ? f.preview : f.thumb) || f.el || f.capturing || f.failed || f.tier !== "picture") continue;
        const d = Math.hypot((f.x + f.w / 2) * this.cam.z + this.cam.x - this.vw / 2, (f.y + f.h / 2) * this.cam.z + this.cam.y - this.vh / 2);
        if (d < best) {
          best = d;
          next = i;
        }
      }
      if (next >= 0) return next;
    }
    if (!this.opts.warmup || this.warmDone !== null) return -1;
    if (this.warmCursor >= this.warmOrder.length) this.buildWarmOrder();
    while (this.warmCursor < this.warmOrder.length) {
      const i = this.warmOrder[this.warmCursor++];
      const f = frames[i];
      if (!f.captured && !f.el && !f.capturing && (f.tier === "placeholder" || f.tier === "picture")) return i;
    }
    return this.nextUpgrade();
  }
  /** While the first view is made: the nearest screen in view that has no picture, or -1. */
  nextForFirstView() {
    const { frames, cam } = this;
    let best = Infinity;
    let next = -1;
    for (let n = 0; n < this.visibleCount; n++) {
      const f = frames[this.visible[n]];
      if (f.captured || f.el || f.capturing || f.tier !== "placeholder" && !this.refresh.has(f.index)) continue;
      const d = Math.hypot((f.x + f.w / 2) * cam.z + cam.x - this.vw / 2, (f.y + f.h / 2) * cam.z + cam.y - this.vh / 2);
      if (d < best) {
        best = d;
        next = f.index;
      }
    }
    if (next >= 0) frames[next].want = this.firstViewScale();
    return next;
  }
  /**
   * After the first view is shown: the screens nearest the view are brought to the sizes the caches hold, so the
   * first zoom finds them ready. The sharp size for the nearest `maxPreviews`, the middle one for the next up to `maxThumbs`.
   */
  nextUpgrade() {
    const { frames, cfg } = this;
    if (this.revealPhase !== "off") return -1;
    if (!this.upgrades) {
      const cx = (this.vw / 2 - this.cam.x) / this.cam.z;
      const cy = (this.vh / 2 - this.cam.y) / this.cam.z;
      const order = frames.filter((f) => f.captured && !f.failed);
      for (const f of order) f.prio = Math.hypot(f.x + f.w / 2 - cx, f.y + f.h / 2 - cy);
      order.sort((a, b) => a.prio - b.prio);
      this.upgrades = [];
      order.forEach((f, rank) => {
        if (rank < cfg.maxPreviews) this.upgrades.push({ i: f.index, scale: cfg.previewScale });
        else if (rank < cfg.maxThumbs) this.upgrades.push({ i: f.index, scale: cfg.thumbScale });
      });
      this.upgradeCursor = 0;
    }
    while (this.upgradeCursor < this.upgrades.length) {
      const { i, scale } = this.upgrades[this.upgradeCursor++];
      const f = frames[i];
      const has = scale >= cfg.previewScale ? !!f.preview : !!(f.thumb || f.preview);
      if (has || f.el || f.capturing || f.tier !== "picture") continue;
      f.want = scale;
      return i;
    }
    return -1;
  }
  upgradesDone() {
    return this.revealPhase === "off" && this.upgrades !== null && this.upgradeCursor >= this.upgrades.length;
  }
  /** Pictures of several mounted frames at once. Falls back to one at a time if the provider cannot. */
  async captureGroup(indices, scale = this.cfg.previewScale) {
    const list = indices.filter((i) => this.frames[i].el && !this.frames[i].capturing);
    if (!list.length) return;
    if (list.length === 1 || !this.provider.captureMany) {
      for (const i of list) void this.capture(i, scale);
      return;
    }
    for (const i of list) {
      this.frames[i].capturing = true;
      this.frames[i].dirty = false;
    }
    this.capturesInFlight++;
    const frames = this.frames;
    const targets = list.map((i) => frames[i]);
    const round = this.round;
    try {
      const items = list.map((i) => ({ frame: this.frames[i], el: this.frames[i].el, w: this.frames[i].w, h: this.frames[i].h }));
      const { pictures, timings } = await this.provider.captureMany(items, scale);
      if (this.destroyed || list.some((i, k) => frames[i] !== targets[k])) {
        pictures.forEach((p) => p.bitmap.close());
        return;
      }
      pictures.forEach((picture, k) => this.store(list[k], picture, round));
      const n = list.length;
      for (let k = 0; k < n; k++) this.recordCapture({ serializeMs: timings.serializeMs / n, decodeMs: timings.decodeMs / n, drawMs: timings.drawMs / n, totalMs: timings.totalMs / n, svgBytes: timings.svgBytes / n });
    } catch (error) {
      if (!this.destroyed && list.every((i, k) => frames[i] === targets[k])) for (const i of list) this.fail(i, error);
    } finally {
      for (const f of targets) f.capturing = false;
      this.capturesInFlight--;
      this.invalidate();
    }
  }
  /** Keeps a new picture of a frame, in all three sizes. `round` is the round the picture was started in. */
  store(i, picture, round = this.round) {
    const f = this.frames[i];
    if (round !== this.round) {
      picture.bitmap.close();
      return;
    }
    const { tinyScale, thumbScale, previewScale } = this.cfg;
    const atPreview = picture.scale >= previewScale * 0.99;
    const atThumb = atPreview || picture.scale >= thumbScale * 0.99;
    const thumb = atPreview ? downscale(picture, thumbScale / previewScale, thumbScale) : atThumb ? picture : null;
    const tiny = thumb ? downscale(thumb, tinyScale / thumbScale, tinyScale) : picture;
    const sizes = { tiny, thumb, preview: atPreview ? picture : null };
    f.want = 0;
    f.captured = true;
    f.failed = false;
    if (f.tier === "placeholder") f.tier = "picture";
    if (this.refresh.has(i)) this.show(this.refresh.arrive(i, sizes, this.inView()));
    else this.keep(i, sizes, false);
    this.farDirty = true;
    if (this.previews.size > this.cfg.maxPreviews * 1.25 || this.thumbs.size > this.cfg.maxThumbs * 1.25) this.trimPictures();
  }
  /** Puts the sizes on the frame. `all` replaces every size, so none of the old look is left behind. */
  keep(i, sizes, all) {
    const f = this.frames[i];
    f.tiny?.bitmap.close();
    f.tiny = sizes.tiny;
    if (sizes.thumb || all) {
      f.thumb?.bitmap.close();
      f.thumb = sizes.thumb;
      if (sizes.thumb) this.thumbs.add(i);
      else this.thumbs.delete(i);
    }
    if (sizes.preview || all) {
      f.preview?.bitmap.close();
      f.preview = sizes.preview;
      if (sizes.preview) this.previews.add(i);
      else this.previews.delete(i);
    }
  }
  buildWarmOrder() {
    if (!this.opts.warmup) return;
    const cx = (this.vw / 2 - this.cam.x) / this.cam.z;
    const cy = (this.vh / 2 - this.cam.y) / this.cam.z;
    const todo = [];
    for (const f of this.frames) {
      if (f.captured) continue;
      f.prio = Math.hypot(f.x + f.w / 2 - cx, f.y + f.h / 2 - cy);
      todo.push(f.index);
    }
    todo.sort((a, b) => this.frames[a].prio - this.frames[b].prio);
    this.warmOrder = todo;
    this.warmCursor = 0;
  }
  /** The address of the picture a frame is given, not made: the host's, or the frame's own. */
  fileOf(f) {
    return f.supplied ?? f.picture;
  }
  /** True if this frame's picture can be made without mounting the screen. */
  mountless(f) {
    if (this.fileOf(f) && (!f.touched || f.supplied) && !f.staticFailed) return true;
    return this.provider.needsElement === false;
  }
  /**
   * Gives a frame a picture that the host made, for example a snapshot of a screen that runs in an iframe on another
   * origin, which the engine cannot picture itself. Such a screen is drawn as a neutral placeholder until it has one.
   * The new picture replaces the old one once it has loaded, so nothing flashes. It beats the frame's own `picture`,
   * survives `invalidatePictures`, and is not overwritten by a picture of the screen.
   *
   * @param source An image address (a `data:` or `blob:` address works), a `Blob`, or null to remove the supplied picture.
   * @returns False if there is no such frame.
   *
   * @example
   * engine.setFramePicture("dashboard", await snapshotOf("dashboard"));
   */
  setFramePicture(id, source) {
    const f = this.byId.get(id);
    if (!f) return false;
    if (f.objectUrl) URL.revokeObjectURL(f.objectUrl);
    f.objectUrl = source instanceof Blob ? URL.createObjectURL(source) : null;
    f.supplied = f.objectUrl ?? (typeof source === "string" ? source : null);
    f.staticFailed = false;
    f.touched = false;
    f.failed = false;
    f.captured = false;
    f.thumb?.bitmap.close();
    f.preview?.bitmap.close();
    f.thumb = f.preview = null;
    this.thumbs.delete(f.index);
    this.previews.delete(f.index);
    this.warmDone = null;
    this.warmStart = performance.now();
    this.upgrades = null;
    this.buildWarmOrder();
    this.repaint();
    return true;
  }
  async capture(i, scale = this.frames[i].want || this.cfg.previewScale) {
    const f = this.frames[i];
    const fromFile = this.mountless(f);
    if (f.capturing || !fromFile && !f.el) return;
    f.capturing = true;
    f.dirty = false;
    this.capturesInFlight++;
    if (fromFile) this.staticInFlight++;
    const round = this.round;
    const useOwnFile = fromFile && !!this.fileOf(f) && (!f.touched || !!f.supplied) && !f.staticFailed;
    try {
      let picture;
      if (useOwnFile) {
        const t0 = performance.now();
        picture = await loadScreenshot(this.fileOf(f), f.w, f.h, scale);
        this.recordCapture({ serializeMs: 0, decodeMs: 0, drawMs: 0, totalMs: performance.now() - t0, svgBytes: 0 });
      } else {
        const result = await this.provider.capture({ frame: f, el: fromFile ? null : f.el, w: f.w, h: f.h }, scale);
        picture = result.picture;
        this.recordCapture(result.timings);
      }
      if (this.destroyed || this.frames[i] !== f) {
        picture.bitmap.close();
        return;
      }
      this.store(i, picture, round);
    } catch (error) {
      if (this.destroyed || this.frames[i] !== f) return;
      if (useOwnFile && !f.supplied && this.provider.needsElement !== false) {
        f.staticFailed = true;
        this.onPictureError?.(f, error);
      } else this.fail(i, error);
    } finally {
      f.capturing = false;
      this.capturesInFlight--;
      if (fromFile) this.staticInFlight--;
      this.invalidate();
    }
  }
  /** A picture could not be made. The frame keeps its placeholder, or its last picture, and is not tried again until it is used. */
  fail(i, error) {
    const f = this.frames[i];
    f.captured = true;
    f.failed = true;
    this.show(this.refresh.give(i, this.inView()));
    this.onPictureError?.(f, error);
  }
  recordCapture(t) {
    this.captureMs.push(t.totalMs);
    this.captureParts.serialize += t.serializeMs;
    this.captureParts.decode += t.decodeMs;
    this.captureParts.draw += t.drawMs;
    this.captureParts.svg += t.svgBytes;
  }
  /** Keeps the two larger picture sizes inside their budgets. Frames in view keep theirs. The farthest go first. */
  trimPictures() {
    const cx = (this.vw / 2 - this.cam.x) / this.cam.z;
    const cy = (this.vh / 2 - this.cam.y) / this.cam.z;
    const inView = /* @__PURE__ */ new Set();
    for (let n = 0; n < this.visibleCount; n++) inView.add(this.visible[n]);
    const need = this.cam.z * this.dpr;
    const trim = (set, max, inUse, drop) => {
      if (set.size <= max) return;
      const order = inUse ? [...set].filter((i) => !inView.has(i)) : [...set];
      for (const i of order) {
        const f = this.frames[i];
        f.prio = Math.hypot(f.x + f.w / 2 - cx, f.y + f.h / 2 - cy);
      }
      order.sort((a, b) => this.frames[b].prio - this.frames[a].prio);
      for (const i of order) {
        if (set.size <= max) break;
        drop(this.frames[i]);
        set.delete(i);
      }
    };
    trim(this.previews, this.cfg.maxPreviews, need > this.cfg.thumbScale * 1.1, (f) => {
      f.preview?.bitmap.close();
      f.preview = null;
    });
    trim(this.thumbs, this.cfg.maxThumbs, need > this.cfg.tinyScale * 1.1, (f) => {
      f.thumb?.bitmap.close();
      f.thumb = null;
    });
    this.farDirty = true;
  }
  /* --------------------------------------------------------- view contract */
  /** Calls back whenever the set of mounted frames changes. Returns a function that stops the calls. */
  subscribe = (cb) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
  /** Which frames the view layer must keep mounted right now, and in which mode. */
  getStructure = () => this.structure;
  publish() {
    const mounted = [];
    for (const i of this.lod.live) mounted.push({ id: this.frames[i].id, index: i, mode: "live" });
    for (const i of this.lod.parked) mounted.push({ id: this.frames[i].id, index: i, mode: "parked" });
    for (const i of this.staging) mounted.push({ id: this.frames[i].id, index: i, mode: "staging" });
    mounted.sort((a, b) => a.index - b.index);
    this.structure = { version: this.structure.version + 1, mounted };
    for (const cb of this.listeners) cb();
  }
  /** The view layer reports the host element of a mounted frame, or null when it unmounts. */
  attach(id, el) {
    const f = this.byId.get(id);
    if (!f) return;
    f.el = el;
    if (el) this.place(f);
    this.invalidate();
  }
  /** The view layer reports that a live frame's DOM is committed. One frame later it has painted and covers its picture. */
  shown(id) {
    const f = this.byId.get(id);
    if (!f) return;
    requestAnimationFrame(() => {
      if (f.tier !== "live") return;
      f.liveShown = true;
      this.invalidate();
    });
  }
  /** A screen was used. Its picture is taken again when it stops being live. */
  touch(id) {
    const f = this.byId.get(id);
    if (!f) return;
    f.dirty = true;
    f.touched = true;
    f.failed = false;
  }
  /* ----------------------------------------------------------- moving frames */
  /**
   * Puts a frame at a new world position. Only that frame changes. Its pictures are kept, a live screen stays mounted
   * with its state, and nothing is rebuilt. The grid index, the far canvas and the screen's place in the page follow at
   * once, and the keyboard list is put in reading order again when the move ends.
   *
   * `phase` says what the move is for. A gesture sends `move` for each step and then `end`, or `cancel` if it was
   * called off, in which case the frame is already back where it started. `end` is the default, for a one off move.
   * Listeners hear every changed move, and every `end` and `cancel`, whether or not the position changed. See {@link CanvasEngine.onFrameMove}.
   *
   * @returns False if there is no such frame, or the position is not a number.
   *
   * @example
   * engine.moveFrame("cart", { x: 1200, y: 0 });
   */
  moveFrame(id, pos, phase = "end") {
    const f = this.byId.get(id);
    if (!f || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return false;
    const changed = f.x !== pos.x || f.y !== pos.y;
    if (changed) {
      this.index.remove(f.index);
      f.x = pos.x;
      f.y = pos.y;
      this.index.insert(f.index);
      this.place(f);
      this.repaint();
    }
    if (changed || phase !== "move") for (const cb of this.moveListeners) cb(id, { x: f.x, y: f.y }, phase);
    return true;
  }
  /**
   * Calls back when a frame moves, by a drag, by the keyboard or by `moveFrame`, with its id, its new world position
   * and the phase. A host that saves positions saves on `end`. Returns a function that stops the calls.
   */
  onFrameMove(cb) {
    this.moveListeners.add(cb);
    return () => this.moveListeners.delete(cb);
  }
  /**
   * Applies a new list of frames in place if it is the same as the current one except that some frames have a new
   * `x` or `y`. Those frames are moved with {@link CanvasEngine.moveFrame} and nothing else is touched, so a host
   * that keeps positions in its own state can pass the new list without a flash.
   *
   * @returns True if the frames were moved. False if the list differs in any other way, and then nothing was
   * done and the host should call {@link CanvasEngine.setFrames}.
   */
  updateFrames(specs) {
    const same = this.frames.length > 0 && specs.length === this.frames.length && specs.every((s, i) => {
      const f = this.frames[i];
      return s.id === f.id && s.w === f.w && s.h === f.h && s.name === f.name && s.group === f.group && s.src === f.src && s.picture === f.picture;
    });
    if (!same) return false;
    for (const s of specs) if (s.x !== this.byId.get(s.id).x || s.y !== this.byId.get(s.id).y) this.moveFrame(s.id, s);
    return true;
  }
  /**
   * The frame whose name label is under a screen point, or null. The label is the name drawn above a frame, and
   * it can be hit wherever it is drawn: not when the frame is too narrow on screen to show a name, and not over
   * another frame. This is what a drag starts from when `input.frameDrag` is on.
   */
  labelAt(sx, sy) {
    const { cam } = this;
    const wx = (sx - cam.x) / cam.z;
    const wy = (sy - cam.y) / cam.z;
    if (this.index.hit(wx, wy) >= 0) return null;
    const n = this.index.query({ x: wx, y: wy, w: 0, h: LABEL_BAND / cam.z }, this.scratch);
    let best = null;
    for (let k = 0; k < n; k++) {
      const f = this.frames[this.scratch[k]];
      if (f.y <= wy || f.x > wx || f.x + f.w < wx || f.w * cam.z < LABEL_MIN_WIDTH) continue;
      if (!best || f.index > best.index) best = f;
    }
    return best;
  }
  /* ------------------------------------------------------------------- tool */
  /**
   * Sets what a plain drag does. `select` leaves screens to the host and pans only from empty canvas, `hand`
   * pans from everywhere, and `auto`, the default, is today's behaviour. Holding Space is a hand while it is held.
   * While the hand is active the viewport carries `data-ic-hand`, and live screens and their iframes stop taking
   * the pointer, so a drag over them pans.
   */
  setTool(tool) {
    this.reconfigure({ input: { tool } });
  }
  /** The tool in force. */
  getTool() {
    return this.input.tool;
  }
  /** Calls back when the tool changes. Returns a function that stops the calls. */
  onTool(cb) {
    this.toolListeners.add(cb);
    return () => this.toolListeners.delete(cb);
  }
  toolChanged() {
    if (this.viewport) this.viewport.dataset.icTool = this.input.tool;
    for (const cb of this.toolListeners) cb(this.input.tool);
  }
  /* -------------------------------------------------------------- queries */
  /** The topmost frame under a screen point, or null. */
  frameAt(sx, sy) {
    const i = this.index.hit((sx - this.cam.x) / this.cam.z, (sy - this.cam.y) / this.cam.z);
    return i >= 0 ? this.frames[i] : null;
  }
  /** A frame by id, or null. */
  get(id) {
    return this.byId.get(id) ?? null;
  }
  /** Selects a frame, or nothing. The selected frame gets a ring and always wins a live slot. */
  select(id) {
    this.selected = id ? this.byId.get(id)?.index ?? -1 : -1;
    this.repaint();
  }
  /** The selected frame, or null. */
  getSelected() {
    return this.selected >= 0 ? this.frames[this.selected] : null;
  }
  /** Brings a frame fully into view if it is not already, without changing the zoom. */
  reveal(id) {
    const f = this.byId.get(id);
    if (!f) return;
    const { cam } = this;
    const pad = 48;
    const x0 = f.x * cam.z + cam.x;
    const y0 = f.y * cam.z + cam.y;
    const x1 = x0 + f.w * cam.z;
    const y1 = y0 + f.h * cam.z;
    let dx = 0;
    let dy = 0;
    if (x1 - x0 > this.vw - pad * 2) dx = this.vw / 2 - (x0 + x1) / 2;
    else if (x0 < pad) dx = pad - x0;
    else if (x1 > this.vw - pad) dx = this.vw - pad - x1;
    if (y1 - y0 > this.vh - pad * 2) dy = pad - y0;
    else if (y0 < pad) dy = pad - y0;
    else if (y1 > this.vh - pad) dy = this.vh - pad - y1;
    if (dx || dy) this.animateTo({ x: cam.x + dx, y: cam.y + dy, z: cam.z });
  }
  /** The nearest frame from `id` in a direction, for arrow key navigation. */
  neighbour(id, dir) {
    const from = this.byId.get(id);
    if (!from) return null;
    const i = neighbourIndex(this.frames, from.index, dir);
    return i >= 0 ? this.frames[i] : null;
  }
  /** True once every frame has had its first picture taken. */
  isWarm() {
    return this.warmDone !== null;
  }
  /** A snapshot of the engine's counters. */
  stats() {
    let pictures = 0;
    let thumbs = 0;
    let previews = 0;
    let placeholders = 0;
    let bytes = 0;
    let owed = 0;
    const warming = this.opts.warmup && this.warmDone === null;
    for (const f of this.frames) {
      if (warming && !f.captured && !f.capturing && !f.el) owed++;
      if (f.tiny) {
        pictures++;
        bytes += f.tiny.bytes;
      } else placeholders++;
      if (f.thumb) {
        thumbs++;
        bytes += f.thumb.bytes;
      }
      if (f.preview) {
        previews++;
        bytes += f.preview.bytes;
      }
    }
    const ms = [...this.captureMs].sort((a, b) => a - b);
    const n = ms.length || 1;
    return {
      frames: this.frames.length,
      live: this.lod.live.size,
      parked: this.lod.parked.length,
      staging: this.staging.size,
      pictures,
      thumbs,
      previews,
      placeholders,
      pictureBytes: bytes,
      captures: ms.length,
      captureMsAvg: ms.reduce((a, b) => a + b, 0) / n,
      captureMsP95: ms.length ? ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.95))] : 0,
      serializeMsAvg: this.captureParts.serialize / n,
      decodeMsAvg: this.captureParts.decode / n,
      drawMsAvg: this.captureParts.draw / n,
      svgBytesAvg: this.captureParts.svg / n,
      ...this.lod.counters,
      warm: this.warmDone !== null,
      warmMs: this.warmDone,
      revealed: this.revealPhase === "off",
      revealMs: this.revealMs,
      preloaderShown: this.preloaderShown,
      busy: this.raf !== 0 || this.moving || this.capturesInFlight > 0 || this.staging.size > 0 || [...this.lod.live].some((i) => !this.frames[i].liveShown),
      moving: this.moving,
      zoom: this.cam.z,
      drawn: this.far?.lastDrawn ?? { pictures: 0, placeholders: 0, labels: 0 },
      tickMsAvg: this.tickMs.n ? this.tickMs.sum / this.tickMs.n : 0,
      tickMsMax: this.tickMs.max,
      engineFrames: this.frameCount,
      farDraws: this.farDraws,
      capturesInFlight: this.capturesInFlight,
      pictureQueue: this.staging.size + owed
    };
  }
  /** Starts the frame counters again, so a measurement covers only what follows. */
  resetTickStats() {
    this.tickMs = { sum: 0, n: 0, max: 0 };
    this.frameCount = 0;
    this.farDraws = 0;
  }
};
function closeSizes(sizes) {
  sizes.tiny.bitmap.close();
  sizes.thumb?.bitmap.close();
  sizes.preview?.bitmap.close();
}
function normaliseLod(cfg) {
  for (const k of LOD_COUNTS) cfg[k] = Math.max(LOD_AT_LEAST_ONE.has(k) ? 1 : 0, Math.round(cfg[k]));
  cfg.liveInScale = Math.max(1e-3, cfg.liveInScale);
  cfg.liveOutScale = Math.max(0, Math.min(cfg.liveOutScale, cfg.liveInScale));
  cfg.marginPx = Math.max(0, cfg.marginPx);
  cfg.settleMs = Math.max(0, cfg.settleMs);
  cfg.lateFrameMs = Math.max(0, cfg.lateFrameMs);
  cfg.tinyScale = Math.min(1, Math.max(0.01, cfg.tinyScale));
  cfg.thumbScale = Math.min(1, Math.max(cfg.tinyScale, cfg.thumbScale));
  cfg.previewScale = Math.min(1, Math.max(cfg.thumbScale, cfg.previewScale));
  return cfg;
}
function normaliseInput(cfg) {
  cfg.zoomSpeed = Math.max(1e-4, cfg.zoomSpeed);
  cfg.friction = Math.min(0.95, Math.max(5e-3, cfg.friction));
  cfg.keyStep = Math.max(1, cfg.keyStep);
  cfg.frameStep = Math.max(1, cfg.frameStep);
  if (cfg.tool !== "select" && cfg.tool !== "hand") cfg.tool = "auto";
  return cfg;
}
function mergeKeys(base, patch) {
  const out = cloneKeys(base);
  if (patch) {
    for (const action of Object.keys(out)) if (Array.isArray(patch[action])) out[action] = [...patch[action]];
  }
  return out;
}
function cloneKeys(keys) {
  return { fit: [...keys.fit], zoomToSelection: [...keys.zoomToSelection], zoom100: [...keys.zoom100], zoomIn: [...keys.zoomIn], zoomOut: [...keys.zoomOut] };
}
function definedNumbers(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch)) if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  return out;
}
function stripUndefined(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch)) if (v !== void 0) out[k] = v;
  return out;
}
function downscale(p, ratio, scale) {
  const w = Math.max(1, Math.round(p.w * ratio));
  const h = Math.max(1, Math.round(p.h * ratio));
  const off = new OffscreenCanvas(w, h);
  const ctx = off.getContext("2d", PLAIN_MEMORY);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(p.bitmap, 0, 0, w, h);
  return { bitmap: off.transferToImageBitmap(), w, h, scale, bytes: w * h * 4 };
}
function createCanvas(options = {}) {
  return new CanvasEngine(options);
}

// src/keys.ts
var cache = /* @__PURE__ */ new Map();
var CHORD = /^((?:(?:alt|ctrl|control|meta|cmd|shift)\+)*)(.+)$/i;
function parse(spec) {
  let chord = cache.get(spec);
  if (chord) return chord;
  const m = CHORD.exec(spec.trim());
  const mods = (m?.[1] ?? "").toLowerCase();
  chord = { key: m?.[2] ?? spec, alt: mods.includes("alt+"), ctrl: /ctrl\+|control\+/.test(mods), meta: /meta\+|cmd\+/.test(mods), shift: mods.includes("shift+") };
  cache.set(spec, chord);
  return chord;
}
function matchKey(e, spec) {
  const c = parse(spec);
  if (c.alt !== e.altKey || c.ctrl !== e.ctrlKey || c.meta !== e.metaKey) return false;
  const k = c.key;
  const single = k.length === 1;
  const letter = /^[a-z]$/i.test(k);
  const typed = e.key === k || letter && e.key.toLowerCase() === k.toLowerCase();
  const placed = !typed && (e.code === k || /^\d$/.test(k) && e.code === `Digit${k}` || letter && e.code === `Key${k.toUpperCase()}`);
  if (!typed && !placed) return false;
  return c.shift === e.shiftKey || typed && single && !letter && !c.shift;
}
function keyAction(keys, e) {
  for (const action of Object.keys(keys)) {
    for (const spec of keys[action]) if (matchKey(e, spec)) return action;
  }
  return null;
}

// src/iframe.ts
var IFRAME_HOLD_MS = 4e3;
function holdUntilLoaded(iframe) {
  const host = iframe.parentElement;
  if (!host) return () => {
  };
  host.setAttribute("data-ic-wait", "");
  let raf = 0;
  const release = () => {
    clearTimeout(timer);
    iframe.removeEventListener("load", onLoad);
    cancelAnimationFrame(raf);
    host.removeAttribute("data-ic-wait");
  };
  const onLoad = () => {
    raf = requestAnimationFrame(() => raf = requestAnimationFrame(release));
  };
  const timer = window.setTimeout(release, IFRAME_HOLD_MS);
  iframe.addEventListener("load", onLoad);
  return release;
}

// src/input.ts
var ARROW_STEP = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function moveFrameByKey(engine, e, id) {
  const step = ARROW_STEP[e.key];
  const f = id ? engine.get(id) : null;
  if (!step || !f || !engine.input.frameDrag || !e.altKey || e.ctrlKey || e.metaKey) return false;
  const size = engine.input.frameStep * (e.shiftKey ? 10 : 1);
  engine.moveFrame(f.id, { x: f.x + step[0] * size, y: f.y + step[1] * size }, "end");
  engine.reveal(f.id);
  e.preventDefault();
  return true;
}
function canScroll(target, stop, dx, dy) {
  const sideways = Math.abs(dx) > Math.abs(dy);
  for (let node = target; node && node !== stop; node = node.parentElement) {
    if (!(node instanceof HTMLElement)) continue;
    if (sideways ? node.scrollWidth <= node.clientWidth + 1 : node.scrollHeight <= node.clientHeight + 1) continue;
    const cs = getComputedStyle(node);
    if (!/(auto|scroll)/.test(sideways ? cs.overflowX : cs.overflowY)) continue;
    if (sideways) {
      if (dx < 0 ? node.scrollLeft > 0 : node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true;
    } else if (dy < 0 ? node.scrollTop > 0 : node.scrollTop + node.clientHeight < node.scrollHeight - 1) return true;
  }
  return false;
}
function attachInput(engine, viewport, options) {
  const rect = () => viewport.getBoundingClientRect();
  let space = false;
  const syncHand = () => viewport.toggleAttribute("data-ic-hand", engine.input.tool === "hand" || space && engine.input.spaceDrag);
  const offTool = engine.onTool(syncHand);
  syncHand();
  const onWheel = (e) => {
    const target = e.target;
    const pinch2 = e.ctrlKey || e.metaKey;
    if (!pinch2 && target && options.isInteractive(target) && canScroll(target, viewport, e.deltaX, e.deltaY)) return;
    const zooming = pinch2 || engine.input.wheel === "zoom" && !e.shiftKey;
    e.preventDefault();
    const r = rect();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
    let dx = e.deltaX * unit;
    let dy = e.deltaY * unit;
    if (zooming) {
      const step = Math.max(-50, Math.min(50, dy));
      engine.zoomGlide(engine.getZoomGoal() * Math.exp(-step * engine.input.zoomSpeed), e.clientX - r.left, e.clientY - r.top);
      return;
    }
    if (e.shiftKey && dx === 0) [dx, dy] = [dy, 0];
    engine.panBy(-dx, -dy);
  };
  let gestureZ = 1;
  const onGestureStart = (e) => {
    e.preventDefault();
    gestureZ = engine.getCamera().z;
  };
  const onGestureChange = (e) => {
    e.preventDefault();
    const g = e;
    const r = rect();
    engine.zoomAtPoint(gestureZ * g.scale, g.clientX - r.left, g.clientY - r.top);
  };
  const pointers = /* @__PURE__ */ new Map();
  let drag = null;
  let pinch = null;
  let glide = 0;
  const stopGlide = () => {
    if (glide) cancelAnimationFrame(glide);
    glide = 0;
  };
  const onPointerDown = (e) => {
    stopGlide();
    const target = e.target;
    const { panButton, spaceDrag, tool } = engine.input;
    const panWith = panButton === "middle" ? 1 : panButton === "right" ? 2 : -1;
    const hand = tool === "hand" || space && spaceDrag;
    const forced = hand || e.button === panWith;
    if (e.button !== 0 && !forced) return;
    if (!forced && options.isInteractive(target)) return;
    const r = rect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    const hit = space || e.button === panWith ? null : engine.frameAt(sx, sy);
    if (!forced && tool === "select" && hit) {
      selectPress = { id: e.pointerId, x: e.clientX, y: e.clientY, frame: hit.id };
      return;
    }
    e.preventDefault();
    viewport.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: engine.getCamera().z };
      cancelFrameDrag();
      drag = null;
      return;
    }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, onFrame: hit?.id ?? null, samples: [] };
    const label = !forced && engine.input.frameDrag ? engine.labelAt(sx, sy) : null;
    if (label) {
      const w = engine.screenToWorld(sx, sy);
      drag.onFrame = label.id;
      drag.frame = { id: label.id, origin: { x: label.x, y: label.y }, grab: { x: w.x - label.x, y: w.y - label.y } };
    }
  };
  let selectPress = null;
  const cancelFrameDrag = () => {
    const f = drag?.frame;
    if (!f || !drag) return;
    if (drag.moved) engine.moveFrame(f.id, f.origin, "cancel");
    drag = null;
  };
  const onPointerMove = (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (pinch && pointers.size === 2) {
      p.x = e.clientX;
      p.y = e.clientY;
      const [a, b] = [...pointers.values()];
      const r = rect();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      engine.zoomAtPoint(pinch.z * d / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (drag.frame) {
      if (!drag.moved) options.onSelect?.(drag.frame.id);
      drag.moved = true;
      const r = rect();
      const w = engine.screenToWorld(e.clientX - r.left, e.clientY - r.top);
      engine.moveFrame(drag.frame.id, { x: w.x - drag.frame.grab.x, y: w.y - drag.frame.grab.y }, "move");
      return;
    }
    drag.moved = true;
    drag.x = e.clientX;
    drag.y = e.clientY;
    p.x = e.clientX;
    p.y = e.clientY;
    drag.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (drag.samples.length > 6) drag.samples.shift();
    engine.panBy(dx, dy);
  };
  const onPointerUp = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    const press = selectPress;
    if (press && press.id === e.pointerId) {
      selectPress = null;
      if (e.type === "pointerup" && Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) < 3) options.onSelect?.(press.frame);
      return;
    }
    const d = drag;
    if (!d || d.id !== e.pointerId) return;
    if (d.frame && d.moved && e.type === "pointercancel") {
      cancelFrameDrag();
      return;
    }
    drag = null;
    if (!d.moved) {
      options.onSelect?.(d.onFrame);
      return;
    }
    if (d.frame) {
      const f = engine.get(d.frame.id);
      if (f) engine.moveFrame(f.id, { x: f.x, y: f.y }, "end");
      return;
    }
    if (engine.reducedMotion || !engine.input.inertia || d.samples.length < 2) return;
    const first = d.samples[0];
    const last = d.samples[d.samples.length - 1];
    const dt = last.t - first.t;
    if (dt <= 0 || e.timeStamp - last.t > 60) return;
    let vx = (last.x - first.x) / dt;
    let vy = (last.y - first.y) / dt;
    if (Math.hypot(vx, vy) < 0.3) return;
    let prev = performance.now();
    const step = (now) => {
      const elapsed = Math.min(40, now - prev);
      prev = now;
      engine.panBy(vx * elapsed, vy * elapsed);
      const decay = Math.pow(1 - engine.input.friction, elapsed / 16.7);
      vx *= decay;
      vy *= decay;
      glide = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    glide = requestAnimationFrame(step);
  };
  const onDoubleClick = (e) => {
    if (options.isInteractive(e.target)) return;
    const r = rect();
    const hit = engine.frameAt(e.clientX - r.left, e.clientY - r.top);
    if (hit) options.onOpen?.(hit.id);
  };
  const typing = (t) => {
    const el = t;
    return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  };
  const onKeyDown = (e) => {
    if (e.code === "Space" && engine.input.spaceDrag && !typing(e.target) && !options.isInteractive(e.target)) {
      space = true;
      syncHand();
    }
    if (e.key === "Escape" && drag?.frame) {
      cancelFrameDrag();
      e.preventDefault();
      return;
    }
    if (e.target !== viewport) return;
    if (moveFrameByKey(engine, e, engine.getSelected()?.id ?? null)) return;
    const cam = engine.getCamera();
    const { w, h } = engine.getViewport();
    const action = keyAction(engine.input.keys, e);
    if (action) {
      switch (action) {
        case "zoomIn":
          engine.zoomAtPoint(cam.z * 1.25, w / 2, h / 2);
          break;
        case "zoomOut":
          engine.zoomAtPoint(cam.z / 1.25, w / 2, h / 2);
          break;
        case "zoom100":
          engine.zoomAtPoint(1, w / 2, h / 2);
          break;
        case "fit":
          engine.fit();
          break;
        case "zoomToSelection": {
          const s = engine.getSelected();
          if (s) engine.fitFrame(s.id);
          break;
        }
      }
      e.preventDefault();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const step = engine.input.keyStep * (e.shiftKey ? 4 : 1);
    switch (e.key) {
      case "ArrowLeft":
        engine.panBy(step, 0);
        break;
      case "ArrowRight":
        engine.panBy(-step, 0);
        break;
      case "ArrowUp":
        engine.panBy(0, step);
        break;
      case "ArrowDown":
        engine.panBy(0, -step);
        break;
      default:
        return;
    }
    e.preventDefault();
  };
  const onContextMenu = (e) => {
    if (engine.input.panButton === "right") e.preventDefault();
  };
  const onKeyUp = (e) => {
    if (e.code === "Space") {
      space = false;
      syncHand();
    }
  };
  const onBlur = () => {
    space = false;
    syncHand();
  };
  const onScroll = () => {
    const dx = viewport.scrollLeft;
    const dy = viewport.scrollTop;
    if (!dx && !dy) return;
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    engine.panBy(-dx, -dy);
  };
  viewport.addEventListener("scroll", onScroll);
  viewport.addEventListener("wheel", onWheel, { passive: false });
  viewport.addEventListener("gesturestart", onGestureStart);
  viewport.addEventListener("gesturechange", onGestureChange);
  viewport.addEventListener("pointerdown", onPointerDown);
  viewport.addEventListener("pointermove", onPointerMove);
  viewport.addEventListener("pointerup", onPointerUp);
  viewport.addEventListener("pointercancel", onPointerUp);
  viewport.addEventListener("dblclick", onDoubleClick);
  viewport.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  return () => {
    stopGlide();
    offTool();
    viewport.removeAttribute("data-ic-hand");
    viewport.removeEventListener("scroll", onScroll);
    viewport.removeEventListener("wheel", onWheel);
    viewport.removeEventListener("gesturestart", onGestureStart);
    viewport.removeEventListener("gesturechange", onGestureChange);
    viewport.removeEventListener("pointerdown", onPointerDown);
    viewport.removeEventListener("pointermove", onPointerMove);
    viewport.removeEventListener("pointerup", onPointerUp);
    viewport.removeEventListener("pointercancel", onPointerUp);
    viewport.removeEventListener("dblclick", onDoubleClick);
    viewport.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
  };
}

// src/binding.ts
var FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';
var ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
function connectCanvas(engine, parts, options) {
  const { viewport, world, list, status } = parts;
  const doc = viewport.ownerDocument;
  let order = [];
  let names = /* @__PURE__ */ new Map();
  let buttons = /* @__PURE__ */ new Map();
  let tabStop = null;
  let opening = 0;
  const setTabStop = (id) => {
    const next = id ?? order[0] ?? null;
    if (next === tabStop) return;
    if (tabStop) buttons.get(tabStop)?.setAttribute("tabindex", "-1");
    tabStop = next;
    if (next) buttons.get(next)?.setAttribute("tabindex", "0");
  };
  const select = (id) => {
    engine.select(id);
    setTabStop(id);
    options.onSelect?.(id);
  };
  const reorder = (id, phase) => {
    if (phase === "move") return;
    const next = readingOrder(engine.frames);
    if (next.length === order.length && next.every((x, i) => x === order[i])) return;
    order = next;
    const focused = doc.activeElement;
    for (const [i, key] of order.entries()) {
      const button = buttons.get(key);
      if (!button) continue;
      button.setAttribute("aria-posinset", String(i + 1));
      list.appendChild(button.parentElement);
    }
    if (focused && list.contains(focused)) {
      restoring = true;
      focused.focus({ preventScroll: true });
      restoring = false;
    }
    const f = engine.get(id);
    if (f && phase === "end") status.textContent = `${names.get(id) ?? "Screen"} moved. Screen ${order.indexOf(id) + 1} of ${order.length}.`;
  };
  const offMove = engine.onFrameMove((id, pos, phase) => {
    reorder(id, phase);
    options.onFrameMove?.(id, pos, phase);
  });
  const detachInput = attachInput(engine, viewport, {
    isInteractive: (t) => !!t.closest('.ic-frame[data-mode="live"], [data-ic-chrome]'),
    onSelect: select,
    onOpen: (id) => engine.fitFrame(id)
  });
  const idOf = (target) => target?.closest?.("[data-frame]")?.dataset.frame ?? null;
  const focusItem = (id) => {
    if (id) buttons.get(id)?.focus();
  };
  const hostOf = (id) => world.querySelector(`.ic-frame[data-ic-frame="${CSS.escape(id)}"][data-mode="live"]`);
  let restoring = false;
  const onFocusIn = (e) => {
    const id = idOf(e.target);
    if (!id || restoring) return;
    select(id);
    engine.reveal(id);
    status.textContent = `${names.get(id) ?? "Screen"}. Screen ${order.indexOf(id) + 1} of ${order.length}.`;
  };
  const onListKey = (e) => {
    const id = idOf(e.target);
    if (!id) return;
    const dir = ARROWS[e.key];
    if (moveFrameByKey(engine, e, id)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (dir) {
      focusItem(engine.neighbour(id, dir)?.id);
    } else if (e.key === "Home") {
      focusItem(order[0]);
    } else if (e.key === "End") {
      focusItem(order[order.length - 1]);
    } else if (e.key === "Enter" || e.key === " ") {
      engine.fitFrame(id);
      status.textContent = `Opening ${names.get(id) ?? "screen"}. Press Escape to return to the list of screens.`;
      let tries = 0;
      cancelAnimationFrame(opening);
      const enter = () => {
        const first = hostOf(id)?.querySelector(FOCUSABLE);
        if (first) first.focus({ preventScroll: true });
        else if (tries++ < 120) opening = requestAnimationFrame(enter);
      };
      opening = requestAnimationFrame(enter);
    } else return;
    e.preventDefault();
  };
  const onWorldKey = (e) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    const id = e.target.closest(".ic-frame")?.dataset.icFrame;
    if (id) {
      e.stopPropagation();
      focusItem(id);
    }
  };
  const onTouch = (e) => {
    const id = e.target?.closest?.(".ic-frame")?.dataset.icFrame;
    if (id) engine.touch(id);
  };
  list.addEventListener("focusin", onFocusIn);
  list.addEventListener("keydown", onListKey);
  world.addEventListener("keydown", onWorldKey);
  world.addEventListener("pointerdown", onTouch, true);
  world.addEventListener("keydown", onTouch, true);
  world.addEventListener("input", onTouch, true);
  let announced = false;
  const offReveal = engine.onReveal((phase) => {
    if (phase === "shown") {
      announced = true;
      status.textContent = `Loading ${order.length} screens.`;
    } else if (phase === "ready" && announced) {
      announced = false;
      status.textContent = `${order.length} screens ready.`;
    } else if (phase === "loading") announced = false;
  });
  return {
    setFrames(frames) {
      order = readingOrder(frames);
      names = new Map(frames.map((f) => [f.id, f.name]));
      buttons = /* @__PURE__ */ new Map();
      tabStop = null;
      list.setAttribute("aria-label", `${options.label}: ${frames.length} screens`);
      const fragment = doc.createDocumentFragment();
      order.forEach((id, i) => {
        const li = doc.createElement("li");
        const button = doc.createElement("button");
        button.type = "button";
        button.dataset.frame = id;
        button.tabIndex = -1;
        button.setAttribute("aria-posinset", String(i + 1));
        button.setAttribute("aria-setsize", String(order.length));
        button.textContent = names.get(id);
        li.appendChild(button);
        fragment.appendChild(li);
        buttons.set(id, button);
      });
      list.replaceChildren(fragment);
      setTabStop(null);
    },
    destroy() {
      offMove();
      offReveal();
      cancelAnimationFrame(opening);
      detachInput();
      list.removeEventListener("focusin", onFocusIn);
      list.removeEventListener("keydown", onListKey);
      world.removeEventListener("keydown", onWorldKey);
      world.removeEventListener("pointerdown", onTouch, true);
      world.removeEventListener("keydown", onTouch, true);
      world.removeEventListener("input", onTouch, true);
      list.replaceChildren();
    }
  };
}
function mountCanvas(container, options) {
  const doc = container.ownerDocument;
  const make = (tag, className) => {
    const el = doc.createElement(tag);
    el.className = className;
    return el;
  };
  const viewport = make("div", "ic-viewport");
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "group");
  viewport.setAttribute("aria-roledescription", "canvas");
  viewport.setAttribute("aria-label", options.label);
  const far = make("canvas", "ic-far");
  far.setAttribute("aria-hidden", "true");
  const world = make("div", "ic-world");
  const list = make("ol", "ic-list");
  const status = make("div", "ic-sr");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  viewport.append(far, list, world, status);
  container.appendChild(viewport);
  const engine = new CanvasEngine(options);
  engine.mount(viewport, world, far);
  const connection = connectCanvas(engine, { viewport, world, list, status }, { label: options.label, onSelect: options.onSelect, onFrameMove: options.onFrameMove });
  let byId = /* @__PURE__ */ new Map();
  const hosts = /* @__PURE__ */ new Map();
  const unmount = (id) => {
    const host = hosts.get(id);
    if (!host) return;
    hosts.delete(id);
    engine.attach(id, null);
    try {
      host.cleanup?.();
    } finally {
      host.el.remove();
    }
  };
  const render = () => {
    const wanted = new Map(engine.getStructure().mounted.map((m) => [m.id, m]));
    for (const id of [...hosts.keys()]) if (!wanted.has(id)) unmount(id);
    for (const m of wanted.values()) {
      const frame = byId.get(m.id);
      if (!frame) continue;
      let host = hosts.get(m.id);
      if (!host) {
        const el = make("div", "ic-frame");
        el.dataset.icFrame = frame.id;
        el.dataset.mode = m.mode;
        el.style.width = `${frame.w}px`;
        el.style.height = `${frame.h}px`;
        el.inert = m.mode !== "live";
        world.appendChild(el);
        let cleanup = void 0;
        if (frame.src) {
          const iframe = doc.createElement("iframe");
          iframe.className = "ic-iframe";
          iframe.title = frame.name;
          iframe.src = frame.src;
          el.appendChild(iframe);
          holdUntilLoaded(iframe);
        } else cleanup = options.renderFrame(frame, el);
        host = { el, mode: m.mode, cleanup };
        hosts.set(m.id, host);
        engine.attach(frame.id, el);
        if (m.mode === "live") engine.shown(frame.id);
      } else if (host.mode !== m.mode) {
        host.mode = m.mode;
        host.el.dataset.mode = m.mode;
        host.el.inert = m.mode !== "live";
        if (m.mode === "live") engine.shown(frame.id);
      }
    }
  };
  const unsubscribe = engine.subscribe(render);
  const setFrames = (frames) => {
    if (engine.updateFrames(frames)) {
      byId = new Map(frames.map((f) => [f.id, f]));
      return;
    }
    for (const id of [...hosts.keys()]) unmount(id);
    byId = new Map(frames.map((f) => [f.id, f]));
    engine.setFrames(frames);
    connection.setFrames(frames);
    engine.fit(void 0, { animate: false });
  };
  setFrames(options.frames);
  return {
    engine,
    element: viewport,
    setFrames,
    destroy() {
      unsubscribe();
      for (const id of [...hosts.keys()]) unmount(id);
      connection.destroy();
      engine.destroy();
      viewport.remove();
    }
  };
}

export { CanvasEngine, DEFAULT_INPUT, DEFAULT_KEYS, DEFAULT_LOD, FOCUSABLE, GridIndex, IFRAME_HOLD_MS, LodScheduler, MAX_ZOOM, MIN_ZOOM, attachInput, autoProvider, clamp, connectCanvas, createCanvas, fitRect, holdUntilLoaded, htmlInCanvasProvider, htmlInCanvasSupport, intersects, invalidateCss, keyAction, layoutRows, lerpCamera, loadScreenshot, matchKey, mountBudget, mountCanvas, moveFrameByKey, neighbourIndex, pageCss, pickLive, readingOrder, screenToWorld, screenshotProvider, svgProvider, unionRects, viewRect, worldToScreen, zoomAt };
//# sourceMappingURL=index.js.map
//# sourceMappingURL=index.js.map