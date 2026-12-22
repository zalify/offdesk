import type { ClipSoundUse, FilmSeconds, LaidRecord, PlaySeconds, RetouchedRecord, SceneFault, ScoreData, ScoreEvent, SharedFault } from '@openartifactsai/motion-core';
import type { AskedLook, LayersReport } from './layers.ts';

/** A layer by its place on the stage: the numbers and tag of its id. */
export interface LayerSolo {
  path: number[];
  tag: string;
  bare?: boolean;
}

export type * from './layers.ts';

/** Bumped when a message changes shape; the host refuses a stage that says another. */
export const STAGE_PROTOCOL_VERSION = 3;

/**
 * The one message the host posts to the frame's window, on the frame's load, carrying the port every later message
 * goes through. The frame takes the first one that comes from its parent and ignores the rest.
 */
export const STAGE_CONNECT = 'video-stage:connect';
export interface StageConnect {
  type: typeof STAGE_CONNECT;
  version: number;
}

export type StageModuleKind = 'js' | 'css' | 'html' | 'json' | 'text';
export interface StageModule {
  name: string;
  kind: StageModuleKind;
  text: string;
}

/** Pictures and fonts arrive as bytes and become data: URLs, which a snapshot can see; a clip arrives as its URL and streams. */
export interface StageAsset {
  name: string;
  mime: string;
  w: number;
  h: number;
  dur?: number;
  /** Detached media for a frame without the page's origin. */
  media?: Blob;
  preview?: { at: number; dur: number };
  bytes?: ArrayBuffer;
  url?: string;
  /** An italic font file drawn from an upright stand-in: its faces are declared upright. */
  upright?: boolean;
}

export type StackName = 'sans' | 'serif' | 'mono' | 'display';

/** A face from the page (shipped with the type, or fetched): woff2 as a data: URL. */
export interface StageFace {
  family: string;
  url: string;
  weight: string;
  style: string;
  range?: string;
  /** ascent and descent overrides, in percent. */
  box?: [number, number];
  /** One or two characters the face draws, to load a face whose unicode-range leaves out a space. */
  sample?: string;
}

export interface StageFaces {
  fonts: StageFace[];
  /** The family that heads each stack, from the film's scenes.json fonts or a person's choice. */
  slots: Partial<Record<StackName, string>>;
  /** The typefaces picked for single lines (`retouched.json` face), each by its id, with the family its files go by. */
  picks?: Record<string, string>;
}

export interface NarrationLimits {
  maxLines: number;
  maxLineSeconds: number;
}

export interface StageFilm {
  script: string;
  modules: StageModule[];
  assets: StageAsset[];
  /** All uses of these files play without their original sound. */
  silentMedia?: string[];
  /** Video references this viewer needs to reconnect. */
  unlinked?: string[];
  faces: StageFaces | null;
  /** null: this viewer gets no narration, so narration.js is not read. */
  narration: NarrationLimits | null;
  /** How long a snapshot waits for words clipped at its first draw (Firefox). */
  clippedTextWaitMs: number;
  mode: RenderMode;
  /** The player for animation files, sent only when the film's code names `kit.animFile`. */
  animPlayer?: string;
  /** The motifs' script, sent only when the film's code names `kit.motifs`. */
  motifs?: string;
}

/** rough: a scene that says it is rough draws as a grey sketch. final: every written scene draws as it is. */
export type RenderMode = 'rough' | 'final';

export interface Chapter<Time extends number> {
  t: Time;
  label: string;
}

/** A part of the film (a scene, or a stretch between chapters) on both clocks. */
export interface FilmPart {
  key: string | null;
  /** The person's name for it, or the film's. */
  label: string;
  /** The film's own name for it. */
  own: string;
  a0: FilmSeconds;
  nat: number;
  p0: PlaySeconds;
  dur: number;
  /** Trimmed by hand: `nat` is the stretch shown, from second `from` of its whole scene, which is `was` long. */
  trim?: { from: number; was: number };
  /** A piece of a scene split by hand: the scene `of`, where the piece starts in it, and the scene's length. */
  split?: { of: string; from: number; was: number };
}

export type SceneState = 'todo' | 'failed' | 'rough' | 'final';
export interface SceneReport {
  id: string;
  state: SceneState;
  /** Optional adjustments used in this scene's first draw. */
  effects?: string[];
  /** A failed scene: why, with `n` of a scene's file its place in the list (from 1). */
  why?: SceneFault;
  /** A failed scene: the shared module that failed first, before it. */
  first?: SharedFault;
}

/**
 * A scene that comes on over a picture of the scene before it, held at that scene's last moment (`"enter"` in
 * scenes.json). `at` is when it starts, in the film's own seconds; `held` says the picture was made: without one the
 * scene cuts in.
 */
export interface SceneEntrance {
  from: string;
  to: string;
  at: number;
  kind: 'fade' | 'push' | 'wipe' | 'iris';
  dur: number;
  held: boolean;
}

export interface PictureCaption {
  from: PlaySeconds;
  to: PlaySeconds;
  text: string;
  lang?: string;
}

export interface StageMeta {
  narrators?: import('@openartifactsai/motion-core').Narrators;
  /** Timed words in drawing order. Kept even when their display is turned off. */
  captionCues?: PictureCaption[];
  captionsOff?: boolean;
  width: number;
  height: number;
  fps: 24 | 30 | 60;
  duration: PlaySeconds;
  filmDuration: FilmSeconds;
  chapters: Chapter<PlaySeconds>[];
  /** null: not a film made of scenes. */
  scenes: SceneReport[] | null;
  /** The stage's computed background colour and image. */
  background: [string, string];
  parts: FilmPart[];
  /** The film's entrances, in order; missing or empty: every scene cuts in. */
  entrances?: SceneEntrance[];
  /** The speed the film plays at, when not 1. */
  speed?: number;
}

export interface PlayedScoreEvent extends Omit<ScoreEvent, 't'> {
  t: PlaySeconds;
}
/** The score as played: recorded on the film's clock, moved with a person's scene lengths. */
export interface PlayedScore extends Omit<ScoreData, 'events'> {
  events: PlayedScoreEvent[];
}

export interface PlayedNarrationLine {
  at: PlaySeconds;
  dur: number;
  text: string;
  audio: string;
  /** The second of the asset this line's cut starts at, when it plays a cut of it (a clip's own sound). */
  from?: number;
}
export interface NarrationReport {
  lines: PlayedNarrationLine[];
  duck: number | null;
  /** Where the agent's voice is turned off: everywhere, or under the person's own takes (spans as played). */
  hush?: 'all' | [number, number][];
}

/** One text node on the stage, in document order. A hidden node is told too, without a box. */
export interface StageText {
  text: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  /** The height of its first line, in film pixels. */
  line?: number;
  /** `<stretch>:<place>`: the line of words it is part of, where the page asked for places. */
  id?: string;
  seen?: boolean;
  /** It is in a duplicate made by hand. */
  copy?: StageCopiedText;
}

/** A text node's duplicate: its entry id and, when the node is in one of its lines, that line's key and words. */
export interface StageCopiedText {
  id: string;
  key?: string;
  text?: string;
}

/** A hand title on show: its id and its size in film pixels. */
export interface TitleBox {
  id: string;
  w: number;
  h: number;
}

/** The caption on show, in film pixels: its words and the box around them. */
export interface StageCaption {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A part of the picture, in film pixels. */
export interface FilmRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Words a person is typing on the paused picture, laid over the film's own text so they show in its type. Nothing is
 * saved by the stage: it lifts them off before it draws, reads or photographs the picture, and lays them again after.
 */
export interface TypingAsk {
  /** One typing session; another key starts again. */
  key: number;
  /** What the words said before, newest last: the stage finds the text by any of them. */
  was: string[];
  /** Where the page saw the words: of several places that say them, the nearest is typed into. */
  box: FilmRect;
  /** Every place that says the same words takes the typing. */
  all?: boolean;
  /** A hand title's id: its words are typed into. */
  title?: string;
  /** A duplicate's line: the duplicate's id and the line's key. */
  copy?: { id: string; key: string };
  text: string;
  /** The selection, in UTF-16 units of `text`. */
  a: number;
  b: number;
  /** A point in film pixels: the stage answers with the caret place nearest to it (`hit`). */
  at?: { x: number; y: number };
  /** The typing is over: the words stay laid until the film says them itself. */
  done?: boolean;
}

/** The caret before a unit: its left edge, top and height in film pixels. */
export interface TypedCaret {
  x: number;
  y: number;
  h: number;
}

/**
 * What the stage shows of words being typed. `none`: they are not on the picture. `sel`: the selection's rows;
 * `painted`: the stage marks the selection itself. `ink`: the words' colour. `hit`: the caret place nearest the
 * asked point.
 */
export interface Typed {
  key: number;
  none?: true;
  box?: FilmRect;
  sel?: FilmRect[];
  caret?: TypedCaret | null;
  ink?: string;
  hit?: number;
  painted?: true;
}

export type ConsoleLevel = 'log' | 'info' | 'warn' | 'error';
export type ErrorPhase = 'load' | 'render';

export type HostToStage =
  | { type: 'load'; film: StageFilm }
  /** Seek, play and pause: the moment to show and whether the film is playing on from it. */
  /** `pace`: played seconds per second while playing, when not 1. */
  | { type: 'render'; seq: number; t: PlaySeconds; playing: boolean; pace?: number }
  | { type: 'mode'; mode: RenderMode }
  /**
   * A snapshot of the stage at `t`, `scale` times its size. `lift`: an export's frame, which may take the backdrop out
   * of the snapshot and answer with it as `under`. `check`: a look's frame, checked for faults that come back as
   * console errors; `toDraw` names the moments the look has still to draw.
   */
  | {
      type: 'frame';
      seq: number;
      t: PlaySeconds;
      scale: number;
      smallMedia: boolean;
      readFx: boolean;
      smooth: boolean;
      lift?: boolean;
      captions?: boolean;
      check?: boolean;
      toDraw?: PlaySeconds[];
      /** A look's scan of how a reel uses its frame: `read` this frame into it, `end` the scan (what is left is said). */
      space?: 'read' | 'end';
      /** Draw one layer alone, for its small picture: where it stands (its id's numbers and tag); `bare` leaves out what it holds. */
      solo?: LayerSolo;
      /**
       * A file export's frame asks whether the stage's canvases were lost: `ever` since it came up (the page may load
       * it again), `now` at this moment. A lost frame fails with `lost`.
       */
      lost?: 'ever' | 'now';
    }
  /** Read the stage's text nodes now and after each paused frame (`watch` on), with their places if asked. */
  | { type: 'watch'; on: boolean; places: boolean }
  /** Check the stage for what a snapshot cannot show; findings come as console errors. */
  | { type: 'scan' }
  /**
   * Read the layers of the stretch `from`–`to`, drawing it many times over, and their boxes and looks at `at`.
   * `scene`: the scene the stretch is, whose class prefix names things; null in a film not made of scenes.
   * `stop`: no reading is wanted any more, so one under way ends unanswered.
   */
  | { type: 'layers'; seq: number; from: PlaySeconds; to: PlaySeconds; at: PlaySeconds; scene: string | null; stop: boolean }
  /**
   * A person's changes by hand to how things look (modules/retouched.json, parsed), laid over the film from the next
   * frame on and drawn at once on the moment on show. null: none.
   */
  | { type: 'retouch'; record: RetouchedRecord | null }
  /** A record of what is laid over the film (modules/laid.json, parsed), tried at once on the moment on show; null: the one it loaded with. */
  | { type: 'captions'; show: boolean | null }
  | { type: 'laid'; record: LaidRecord | null }
  /** How the film itself draws the thing `id` names in the stretch on show; `t`: the moment on show, if not the last asked. */
  | { type: 'look'; seq: number; id: string; t: PlaySeconds | null; face?: true }
  /** A person's titles (modules/hand-titles.json, its text), drawn over the film from now on. null: none. */
  | { type: 'tune'; text: string | null }
  | { type: 'titles'; text: string | null }
  /** Words being typed on the picture; null: none any more. */
  | { type: 'typing'; ask: TypingAsk | null }
  /** Is the stage still answering? It says `pong`. */
  | { type: 'ping' };

export type StageToHost =
  | { type: 'hello'; version: number }
  /** The answer to `ping`. */
  | { type: 'pong' }
  /** `clips`: the clips whose own sound plays (kit.video's `sound`), on the play clock; absent when none does. */
  | { type: 'ready'; meta: StageMeta; score: PlayedScore | null; narration: NarrationReport | null; loadMs: number; clips?: ClipSoundUse[] }
  /** The frame asked for with `seq` (and every one before it) is on show. */
  | { type: 'presented'; seq: number; t: PlaySeconds; ok: boolean; ms: number }
  /**
   * `under`: the backdrop taken out of the snapshot, `pw` × `ph`, to be drawn under it. `clipLate`: a small frame drawn
   * before a video clip reached its frame, which may show a stale picture of the clip.
   */
  | { type: 'frame'; seq: number; t: FilmSeconds; svg: string; pw: number; ph: number; ms: number; under?: ImageBitmap; clipLate?: boolean }
  /** hold: this frame failed but the next may not. env: the browser's doing (a tab in the background), not the film's. */
  | { type: 'frame-error'; seq: number; hold: boolean; env: boolean; message: string; lost?: boolean }
  | { type: 'console'; level: ConsoleLevel; text: string }
  | { type: 'error'; phase: ErrorPhase; message: string; stack: string }
  /** The frame is about to navigate away: the film is gone. */
  | { type: 'navigating' }
  /** `caption`: the caption on show with the words, `null` for none; absent from a stage that does not tell it. */
  | { type: 'texts'; nodes: StageText[]; caption?: StageCaption | null }
  | { type: 'layers'; report: LayersReport }
  /** null: nothing could be told of it (it is not there, the stage is not displayed, or the film's render gives promises). */
  | { type: 'looked'; seq: number; id: string; look: AskedLook | null; lost: string[] }
  /** A person clicked a link on the stage; the frame never follows it, the host decides. */
  | { type: 'link'; href: string }
  /** Sent after 'ready': the clips whose own sound plays, before what is laid over the film turns any off. */
  | { type: 'clip-sound'; own: ClipSoundUse[] }
  /** The size of each hand title on show, in film pixels; null while a scene comes on over a held picture. */
  | { type: 'titles'; boxes: TitleBox[] | null }
  /** How the words being typed show, after each change to them or to the picture. */
  | { type: 'typed'; typed: Typed };

export type HostToStageType = HostToStage['type'];
export type StageToHostType = StageToHost['type'];
