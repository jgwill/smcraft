/**
 * @miadi/stateloom-react
 *
 * Reusable React binding for the smcraft real-time design bridge. Exposes the
 * framework-agnostic `createBridgeSession` core (unit-testable, no React) and
 * the `useSmcraftBridge` hook that wraps it via `useSyncExternalStore`.
 */
export { createBridgeSession } from "./session.js";
export type {
  BridgeSession,
  BridgeSessionOptions,
  SessionSnapshot,
} from "./session.js";

export { useSmcraftBridge } from "./useSmcraftBridge.js";
export type {
  UseSmcraftBridge,
  UseSmcraftBridgeOptions,
} from "./useSmcraftBridge.js";

// The stage (Spec 83): a canvas shown things by an agent, and the person's
// context and marks sent back.
export { createStageSession } from "./stage.js";
export type { StageSession, StageSessionOptions, StageSnapshot, StageShown, StageVoice } from "./stage.js";
export { useStage } from "./useStage.js";
export { useMarkedReplies } from "./useMarkedReplies.js";
export type { UseStage, UseStageOptions } from "./useStage.js";
export { browserVoice, browserDictation, joinHeard } from "./speech.js";
// Talking with a companion from the canvas (Spec 84): the phone page's recorder and
// conversation, for any page that reaches a phone-capture service.
export {
  createTakeRecorder,
  createCompanionThread,
  companionUrl,
  replyTour,
  findMarkedReply,
  takeContext,
  takeTold,
  recordingType,
  wavRecorder,
  readThreadItems,
  threadKey,
} from "./companion.js";
export type {
  CompanionItem,
  CompanionMark,
  CompanionPresence,
  CompanionStart,
  CompanionReply,
  CompanionReplyStep,
  CompanionTake,
  CompanionThread,
  CompanionThreadOptions,
  RecorderLike,
  RecorderSnapshot,
  RecorderState,
  TakeRecorder,
  TakeRecorderOptions,
  ThreadSnapshot,
} from "./companion.js";
export type { BrowserVoiceOptions, Dictation } from "./speech.js";

export { autoLayout, AUTO_LAYOUT_DEFAULTS } from "./autoLayout.js";
export type { AutoLayoutOptions, LayoutBox } from "./autoLayout.js";

// Edge routing and label settling. Pure geometry from the protocol, re-exported
// here because the designer canvas reaches for its drawing helpers at this
// address and should not have to know which package underneath a curve was
// bent, or a chip's spot computed, in.
export {
  routeEdges,
  edgeCurve,
  selfLoopCurve,
  facingSides,
  portAt,
  placeLabels,
  chipSize,
  glyphAt,
  textWidth,
  guardText,
  eventGlyph,
  ALL_GLYPHS,
  PORT_PITCH,
  SELF_LOOP_BULGE,
  LABEL_FONT_SIZE,
  GUARD_FONT_SIZE,
  GUARD_MAX_CHARS,
  GLYPH_SIZE,
  GLYPH_INSET,
  GLYPH_COLUMN,
} from "@miadi/stateloom-protocol";
export type {
  EdgeCurve,
  EdgeEnds,
  EdgeSide,
  Glyph,
  PendingLabel,
  PlacedLabel,
  PlaceLabelsOptions,
} from "@miadi/stateloom-protocol";

// Viewport math. It moved down into `@miadi/stateloom-protocol` alongside
// `autoLayout` once a second React package — the reusable canvas — needed the
// same arithmetic without dragging the socket client in behind it. Re-exported
// from here unchanged: the web designer's imports never had to move.
export {
  IDENTITY_VIEWPORT,
  VIEWPORT_LIMITS,
  clampScale,
  fitToBoxes,
  normalizeViewport,
  panBy,
  sameViewport,
  screenDeltaToWorld,
  screenToWorld,
  viewportTransform,
  worldToScreen,
  zoomAt,
  zoomTo,
} from "@miadi/stateloom-protocol";
export type { Box, FitOptions, Point, ScaleLimits, Viewport } from "@miadi/stateloom-protocol";
