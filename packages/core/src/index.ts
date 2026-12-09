/**
 * open-infinite-canvas: an infinite canvas engine for hundreds of live screens.
 *
 * A few screens are awake as real DOM. The rest are pictures drawn on one canvas. The engine decides which is
 * which, inside fixed budgets, and keeps every frame reachable by keyboard and screen reader.
 *
 * @packageDocumentation
 */
export { CanvasEngine, createCanvas } from "./engine.js";
export type { EngineFrame, EngineOptions, EngineReconfigure, EngineSettings, EngineStats, FrameMovePhase, MountedFrame, Structure } from "./engine.js";
export { DEFAULT_INPUT, DEFAULT_KEYS, DEFAULT_LOD } from "./types.js";
export type { Camera, FrameSpec, InputConfig, InputPatch, KeyAction, KeyMap, LodConfig, Rect, Tier, Tool } from "./types.js";
export { keyAction, matchKey } from "./keys.js";
export type { KeyLike } from "./keys.js";

export { MAX_ZOOM, MIN_ZOOM, clamp, fitRect, intersects, lerpCamera, screenToWorld, unionRects, viewRect, worldToScreen, zoomAt } from "./camera.js";
export { GridIndex } from "./spatial.js";
export { LodScheduler, mountBudget, pickLive } from "./lod.js";
export type { LodFrame, LodHooks, LodInput, LodResult, MountBudgetConfig } from "./lod.js";
export { IFRAME_HOLD_MS, holdUntilLoaded } from "./iframe.js";
export { layoutRows, neighbourIndex, readingOrder } from "./layout.js";
export type { Direction, LayoutRowsOptions } from "./layout.js";

export { attachInput, moveFrameByKey } from "./input.js";
export type { InputOptions } from "./input.js";
export { FOCUSABLE, announcePresence, connectCanvas, mountCanvas } from "./binding.js";
export type { AnnouncePresenceOptions, CanvasConnection, CanvasParts, ConnectOptions, MountOptions, MountedCanvas } from "./binding.js";
export { EDGE_INSET, PresenceLayer, RESTING_STYLES, easeOut, glideAt, chipText, diffPresence, edgePoint, followCamera, framesToCamera, layoutPresence, normalisePresence, pointCamera, presenceMessages, presenceNotes, rectsInView } from "./presence.js";
export type { CursorGlide, RestingStyle, FollowReason, FrameLookup, FramesToCameraOptions, Participant, PresenceChange, PresenceChip, PresenceColors, PresenceCursor, PresenceEdge, PresenceFrame, PresenceLayout, PresenceMessageOptions, PresenceNote, PresenceOutline } from "./presence.js";
export type { FarColors } from "./far-renderer.js";

export { autoProvider } from "./pictures/auto.js";
export { htmlInCanvasProvider, htmlInCanvasSupport } from "./pictures/html-in-canvas.js";
export { loadScreenshot, screenshotProvider } from "./pictures/screenshot.js";
export type { ScreenshotProviderOptions } from "./pictures/screenshot.js";
export { invalidateCss, pageCss, svgProvider } from "./pictures/svg.js";
export type { CaptureTimings, Picture, PictureProvider, PictureRequest, PictureResult } from "./pictures/types.js";
