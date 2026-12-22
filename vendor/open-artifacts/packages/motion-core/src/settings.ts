import { DEFAULT_VIDEO_FLAGS as defaults } from './flags.ts';

export const EXPORT_SETTINGS = {
  scenes: defaults.sceneExport,
  captions:true,
  diskFromS:60,
  maxMb: 48,
  maxMbRange: [16, 1024],
  roomyMaxMb: 48,
  floorKbps: 0,
  firstPacketS: 12,
  firstPacketSRange: [0, 60],
  onBreak: 'next',
  lastTry: 'software',
  rangeLabel: 'stream',
  withoutH264: 'none',
  againOnReturn: 2,
  againOnReturnRange: [0, 3],
  cantSaveAfter: 0,
  askInView: true,
  askAgain: true,
  clippedTextWaitMs: 512,
  clippedTextWaitMsMax: 2000,
  stallsInView: 2,
  /** An encoder quiet this long after its first packet has stopped (0: never). */
  stoppedS: 30,
  redoShort: true,
  keepSoftware: true,
  /** A supersampled frame this many seconds slow sends the next frames to 1× for a while (0: never). */
  slowFrameS: 45,
  /** On a phone's WebKit, frames wait while the page is hidden and a moment after it shows again. */
  holdHidden: true,
  pressWaitS: 10,
  pressWaitSRange: [2, 60],
  pressBusyMs: 400,
  pressBusyMsRange: [0, 2000],
  pressShows: true,
  rasterNextAhead: 20,
  rasterNextAheadRange: [1, 120],
  rasterKeepMax: 2400,
  rasterKeepMaxRange: [120, 12000],
  rasterKeepMaxMb: 640,
  rasterKeepMaxMbRange: [160, 1024],
} as const;

export const SEND_SETTINGS = {
  askOverS: 40,
  chooseMinS: 20,
  chooseMaxS: 60,
  moreMaxS: 0,
  fasterOverS: 90,
  hdMaxS: 0,
} as const;

export const TWEAKS_SETTINGS = { elsewhere: true } as const;

export const VOICE_SETTINGS = {
  duckDb: -12,
  duckDbRange: [-30, 0],
  loudness: -16,
  loudnessRange: [-30, -10],
  maxLines: 100,
  maxLineSeconds: 30,
  maxSpeechSeconds: 36_000,
  maxLineChars: 300,
  maxTakeKib: 256,
  maxWavKib: 1536,
  maxClipKib: 65536,
  maxClipSeconds: 600,
} as const;

export const SCENE_SETTINGS = {
  shortestPct: 50,
  shortestPctRange: [50, 100],
  longestPct: 300,
  longestPctRange: [100, 300],
  flashCheck: true,
  flashWaitMs: 10_000,
  flashWaitMsRange: [1000, 60_000],
  /** 0, or 1000 to 10 000. */
  flashPatienceMs: 3000,
  flashPatienceMsRange: [1000, 10_000],
  flashUncheckedPct: 50,
  flashAhead: 4,
  flashAheadRange: [1, 8],
  /** A scene can be hidden from the film as played, and shown again. */
  hide: defaults.hideScenes,
  /**
   * Trimming a drawn scene by hand: `on` gives its Start and End in the side panel and trims to the playhead; `edges`
   * also puts two ends on its timeline bar in place of the length grip; `off` neither.
   */
  trim: (defaults.trimScenes ? 'on' : 'off') as SceneTrimSetting,
  /** A drawn scene can be split at the playhead, and its parts joined again. */
  split: defaults.splitScenes,
  /** How far (px) a dragged scene edge is drawn to a speed of 0.5×, 1× or 2×; 0: not at all, 1 and 2 count as 3. */
  stickPx: 8,
  stickPxRange: [0, 16],
} as const;

/** A dragged scene edge's pull toward a speed, as a setting gives it: whole pixels within range, never a pull too small to feel. */
export function sceneStickPx(value: unknown): number {
  const [low, high] = SCENE_SETTINGS.stickPxRange;
  const px = typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : SCENE_SETTINGS.stickPx;
  return px > 0 && px < 3 ? 3 : px;
}

export type SceneTrimSetting = 'on' | 'edges' | 'off';

export const SHAPE_SETTINGS = { label: defaults.ratios, afterExport: defaults.ratios ? 'both' : 'off' } as const;

/** Versions of a film: how many it may have, the first counted (2 to 32), and how many copies "Ask the agent for variations" makes (1 to 3). */
export const VERSION_SETTINGS = { most: 8, variations: 3 } as const;

/**
 * How the scene cards show a scene: `beside`, a small picture next to its name and length (the picture goes over the name,
 * then away, as the cards get narrow); `thumbs`, a filmstrip of pictures over the name, with a ruler.
 */
export type SceneCardLook = 'beside' | 'thumbs';

export interface TimelineSettings {
  /** Rows under the scene cards (entrances, and whatever else registers one), on one shared zoom and scroll. */
  rows: boolean;
  /** Scenes can be moved: dragged, or with Alt+Shift+arrow keys. */
  move: boolean;
  cards: SceneCardLook;
  /** The cards are a filmstrip of the scene's frames, with a ruler above them and a handle to make them taller. */
  strip: boolean;
  /** How wide each still in the filmstrip is, in pixels: a card shows as many as fit across it. */
  stripPx: number;
  stripPxRange: readonly [number, number];
  descriptions: boolean;
  keep: boolean;
}

export const TIMELINE_SETTINGS: TimelineSettings = {
  rows: defaults.timelineRows,
  move: defaults.moveScenes,
  cards: 'beside',
  strip: defaults.timelineRows,
  stripPx: 160,
  stripPxRange: [80, 360],
  descriptions: true,
  keep: true,
};

export interface ToolbarSettings {
  /**
   * Give editing tools their own bar. With small scene cards it goes below the timeline and playback stays on top.
   * With a filmstrip the tools and playback both sit above the timeline.
   */
  floating: boolean;
}

export const TOOLBAR_SETTINGS: ToolbarSettings = { floating: true };

export const SNAPSHOT_SETTINGS = { fx: 'read' } as const;

export const TEXT_SETTINGS = {
  styles: defaults.layers,
  /** A person can write titles on a scene (`modules/hand-titles.json`). */
  titles: defaults.titles,
  /** How many typefaces a person may pick for single lines of words; 0: lines offer no Font. */
  faces: defaults.layers ? 8 : 0,
} as const;

/** Theme, Colors: a row for each color `base.css` names, `most` of them at most. */
export const COLORS_SETTINGS = { rows: defaults.colorRows, most: 16, mostRange: [4, 64] } as const;

export const FONT_SETTINGS = {
  fetch: defaults.fetchFonts ? 'all' : 'off',
  held: 'saved',
  heldNote: true,
  sheetMs: 2000,
  sheetMsRange: [500, 10_000],
  fileMs: 2500,
  lateMs: 15_000,
  lateMsRange: [0, 30_000],
  rows: defaults.fontSlots ? 'slots' : 'off',
  seenBp: 10,
  offer: null,
} as const;

export const TIME_LEFT_SETTINGS = {
  making: { sceneS: 14, finishS: 40, firstFromS: 60, firstToS: 180 },
  finalizing: { sceneS: 14, finishS: 25, usualFromMin: 2, usualToMin: 5 },
  lateTimes: 3,
  lateTimesRange: [2, 10],
  lateS: 45,
  lateSRange: [10, 600],
} as const;

export const WORKING_SETTINGS = {
  cursor: defaults.workingCursor,
  afterIdle: true,
  unsaidAfterS: 90,
  unsaidAfterSRange: [0, 3600],
} as const;

export const GIF_SETTINGS = {
  maxMb: 50,
  heavyMb: 10,
  estimateExtraS: 2,
  standard: { shortSide: 360, delayCs: 8 },
  small: { shortSide: 270, delayCs: 10 },
} as const;

export const CODE_SETTINGS = { folder: defaults.sourceExport ? 'editors' : 'off', phones: defaults.sourceExport, maxMb: 64, fonts: 'licensed' } as const;

export const MISC_SETTINGS = {
  smoothRestart: defaults.smoothRestart,
  phoneEditing: defaults.phoneEditing,
  phoneBar: 'banded',
  agentEditsPresence: true,
} as const;

/** A number kept in its range; a value that is not a finite number gives the fallback. */
export function clampSetting(value: unknown, range: readonly [number, number], fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(range[1], Math.max(range[0], value)) : fallback;
}
