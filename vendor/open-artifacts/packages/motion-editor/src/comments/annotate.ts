/**
 * Drawing on the film in comment mode: the Motion surface of the shared annotation tools (`@openartifactsai/editor-kit`,
 * annotate/surface.ts), the place every Motion comment records for the agent, and the hold on the playhead while marks
 * wait to be posted.
 *
 * A mark names one frame. Marks are kept in the film's own pixels at one moment: the space is
 * `{kind: 'frame', unit: 'px', width, height, at: {t, frame, fps, timecode, played?, scene?, version?, ratio?}}`, where
 * `t` is the film's own second (the one its code counts, to the millisecond, never before the frame starts), `frame`
 * and `timecode` the frame as the editor shows it, `played` the second as played when a recut plays it elsewhere, and
 * `scene`, `version` and `ratio` the scene the frame is in and the cut and shape on the stage. Two spaces are the same
 * frame when their frame number, scene, cut, shape and size agree (not their timecode text).
 *
 * Taking up a mark tool pauses the film on the start of its frame, so the marks, the picture and the time name one
 * frame. While marks wait to be posted the playhead stays there: Play, the keys and the timeline say why and offer to
 * clear the marks (or the person writes the comment, or discards it). With a tool in hand and nothing drawn, playing
 * puts the tool down and a move lands on the start of a frame.
 */

import { toast } from '@openartifactsai/ui';
import type { AnnotateSurface, AnnotationBox, AnnotationSpace, CommentPlace } from '@openartifactsai/editor-kit';
import { flattenLayers, isLayerOnAt } from '@openartifactsai/motion-stage/layers';
import type { LayerRow, LayersReport } from '@openartifactsai/motion-stage/protocol';
import { filmSeconds, floorToFrame, frameTimecode, makePointCommentAnchor, playSeconds, ratioShape, readRatioName, toFilmAnchorTime, toPlaybackAnchorTime, trackName, type CommentAnchor } from '@openartifactsai/motion-core';
import { useCaptionBox } from '../captions/CaptionOnPicture.tsx';
import { filmEngine } from '../engine/engine-context.ts';
import { holdPlayback, pause, seekTo } from '../engine/actions.ts';
import { currentStretch } from '../layers/reader.ts';
import { useLayers } from '../layers/store.ts';
import { filmFrame } from '../review/frame-save.ts';
import { frameToSave } from '../review/frame-file.ts';
import { selectDuration, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { useStoryboard } from '../storyboard/board.ts';
import { useVersions } from '../versions/store.ts';
import { anchorWorldBox, stageCamera, type VideoAnchor } from './anchor-place.ts';
import { AROUND_LEAST_MATCH, FILM_KEYS, frameOf, HOLDER_MOST_SHARE, overlap, sameFrame, thingOf, upToMs, type Thing } from './marking.ts';
import { commentView, inCurrentView } from './view.ts';
import * as words from './words.ts';

/** Element names and labels, as long as a comment label's. */
const LABEL_CHARS = 40;
/** How far (film px) from the marks' box a thing is still offered to the tools. */
const TARGET_REACH = 24;
/** Seconds between two "the marks hold the film here" notes. */
const REFUSED_EVERY_MS = 1500;

type Size = { width: number; height: number };

/** Frames a second, whole; 30 when the film says none. */
const wholeFps = (): number => {
  const fps = useFilm.getState().meta?.fps ?? useFilm.getState().scenes?.fps ?? 30;
  return Number.isFinite(fps) && fps > 0 ? Math.round(fps) : 30;
};

/** The film's size as the stage shows it, or null before it is known. */
function filmSize(): Size | null {
  const { meta, scenes } = useFilm.getState();
  const width = meta?.width ?? scenes?.width;
  const height = meta?.height ?? scenes?.height;
  return width && height ? { width, height } : null;
}

/** What `space.at` says of the moment `played` (seconds as played) in the view on the stage. */
function momentAt(played: number): Record<string, string | number> {
  const fps = wholeFps();
  const { frame, start } = frameOf(played, fps);
  const clock = useFilm.getState().clock;
  const t = upToMs(toFilmAnchorTime(clock, playSeconds(start)));
  const at: Record<string, string | number> = { t, frame, fps, timecode: frameTimecode(start, fps) };
  if (Math.abs(t - start) >= 0.0015) at.played = upToMs(start);
  const scene = sceneAt(played);
  if (scene !== null) at.scene = scene;
  const view = commentView();
  if (view?.version) at.version = view.version;
  if (view?.ratio) at.ratio = view.ratio;
  return at;
}

/** The scene a moment as played is in, in a film made of scenes. */
function sceneAt(played: number): string | null {
  const stretch = currentStretch();
  if (played >= stretch.from - 1e-6 && played < stretch.to + 1e-6) return stretch.scene;
  return null;
}

/** The picture can be drawn on now: the film is ready and on the stage, not under the grid or the storyboard. */
function onStage(): boolean {
  return useFilm.getState().stage === 'ready' && useUi.getState().stageBox !== null && !useVersions.getState().grid && !useStoryboard.getState().open && filmSize() !== null;
}

/** The space of the frame at a moment as played, in the view on the stage. */
function frameSpace(played: number): AnnotationSpace | null {
  const size = filmSize();
  if (size === null) return null;
  return { kind: 'frame', unit: 'px', width: size.width, height: size.height, at: momentAt(played) };
}

/* -------------------------------------------------------------------------- */
/* What is on the picture at a frame                                          */
/* -------------------------------------------------------------------------- */

/** The things on the picture at one frame, as the stage read them. */
let seen: { key: string; targets: Thing[] } | null = null;
/** A reading asked for and not answered yet. */
let asking: { seq: number; key: string } | null = null;
/** Readings this page asks for are numbered far from the Layers section's, so neither takes the other's answer. */
let seq = 1_000_000_000;

const round = (value: number): number => Math.round(value * 10) / 10 || 0;
const short = (text: string): string => {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length > LABEL_CHARS ? `${chars.slice(0, LABEL_CHARS - 1).join('')}…` : chars.join('');
};

/** Which reading a frame's things come from: the frame, the film's revision, and the view. */
function readingKey(played: number): string {
  const view = useVersions.getState().view;
  return `${frameOf(played, wholeFps()).frame}|${useFilm.getState().revision}|${view.version ?? ''}|${view.ratio ?? ''}`;
}

/** A layer as a target: its id, kind, words (or name) and the box of what it shows, in film pixels. */
function layerTarget(row: LayerRow): Thing | null {
  const box = row.wordsBox ?? row.box;
  if (box === null || !(box[2] > 0 && box[3] > 0)) return null;
  const label = short(row.texts.join(' ')) || short(row.name);
  return { id: row.id, kind: row.kind, ...(label ? { label } : {}), bounds: [round(box[0]), round(box[1]), round(box[2]), round(box[3])] };
}

function keep(report: LayersReport, key: string): void {
  const at = report.at;
  const targets = flattenLayers(report.rows)
    // A layer as big as the frame is a backdrop, unless it has words (a title as wide as the frame; its words' box is kept).
    .filter((row) => row.kind !== 'ground' && !(row.full && (row.texts.length === 0 || row.wordsBox === null)) && row.hidden === false && isLayerOnAt(row, at))
    .flatMap((row) => layerTarget(row) ?? []);
  seen = { key, targets };
}

/** Reads what is on the picture at the frame on the stage, unless it is read already. */
export function readFrameTargets(): void {
  const engine = filmEngine();
  if (engine === null || !onStage()) return;
  const played = floorToFrame(usePlayback.getState().time, wholeFps());
  const key = readingKey(played);
  if (seen?.key === key || asking?.key === key) return;
  // The Layers section's own reading, when it is of this frame.
  const own = useLayers.getState().report;
  if (own?.rows && Math.abs(own.at - played) < 1e-4 && useLayers.getState().revision === useFilm.getState().revision) {
    keep(own, key);
    return;
  }
  const stretch = currentStretch();
  seq += 1;
  asking = { seq, key };
  engine.send({ type: 'layers', seq, from: playSeconds(stretch.from), to: playSeconds(stretch.to), at: playSeconds(played), scene: stretch.scene, stop: false });
}

/** The things on the picture at the frame on stage now (film px), with the caption shown there. */
function frameTargets(): Thing[] {
  const key = readingKey(floorToFrame(usePlayback.getState().time, wholeFps()));
  const things = seen?.key === key ? [...seen.targets] : [];
  const caption = useCaptionBox.getState().box;
  if (caption !== null && caption.w > 0 && caption.h > 0) {
    things.push({ id: 'captions', kind: 'caption', label: short(caption.text), bounds: [round(caption.x), round(caption.y), round(caption.w), round(caption.h)] });
  }
  return things;
}

/* -------------------------------------------------------------------------- */
/* The surface                                                                */
/* -------------------------------------------------------------------------- */

/** The anchor of a box (film px) at the frame on the stage. */
function boxAnchor(box: AnnotationBox, size: Size): CommentAnchor {
  const left = Math.max(0, Math.min(size.width, box.x));
  const top = Math.max(0, Math.min(size.height, box.y));
  const right = Math.max(left, Math.min(size.width, box.x + box.w));
  const bottom = Math.max(top, Math.min(size.height, box.y + box.h));
  const t = filmSeconds(Number(momentAt(usePlayback.getState().time).t));
  return inCurrentView(makePointCommentAnchor(t, { x: left / size.width, y: top / size.height, w: (right - left) / size.width, h: (bottom - top) / size.height }));
}

/** The box (film px) of a thread's place: a box, a point, or the whole frame for a stretch. */
function anchorBoxOf(anchor: VideoAnchor, size: Size): AnnotationBox | null {
  if (anchor.kind === 'film' || (anchor.kind !== 'range' && anchor.on !== undefined)) return null;
  if (anchor.kind === 'range') return { x: 0, y: 0, w: size.width, h: size.height };
  return anchorWorldBox(anchor, size) ?? { x: anchor.x * size.width, y: anchor.y * size.height, w: 0, h: 0 };
}

/** The Motion surface of the annotation tools. `pending` says whether marks wait to be posted. */
export function motionAnnotate(pending: () => boolean, clearMarks: () => void, putToolDown: () => void): AnnotateSurface<VideoAnchor> {
  let drawingNow = false;
  let refusedAt = 0;
  /** The note saying why the film stays, while it shows. */
  let said: string | null = null;
  const unsay = (): void => {
    if (said !== null) toast.close(said);
    said = null;
  };
  holdPlayback({
    held: () => drawingNow && pending(),
    refused() {
      const now = Date.now();
      if (now - refusedAt < REFUSED_EVERY_MS) return;
      refusedAt = now;
      unsay();
      said = toast.add({ title: words.MARKS_HOLD_FRAME, actionProps: { children: words.CLEAR_MARKS, onClick: clearMarks } });
    },
    at: (t) => (drawingNow ? floorToFrame(t, wholeFps()) : t),
    playing() {
      if (drawingNow && !pending()) putToolDown();
    },
  });
  return {
    space() {
      if (!onStage()) return null;
      return frameSpace(usePlayback.getState().time);
    },
    sameSpace: sameFrame,
    camera() {
      const box = useUi.getState().stageBox;
      const size = filmSize();
      return box === null || size === null ? { x: 0, y: 0, zoom: 1 } : stageCamera(box, size);
    },
    anchorOf(box) {
      const size = filmSize() ?? { width: 1920, height: 1080 };
      const thing = thingOf(box, size, frameTargets());
      if (thing) return boxAnchor({ x: thing.bounds[0], y: thing.bounds[1], w: thing.bounds[2], h: thing.bounds[3] }, size);
      return boxAnchor(box, size);
    },
    boxOf(anchor) {
      const size = filmSize();
      return size === null ? null : anchorBoxOf(anchor, size);
    },
    targets(box) {
      return frameTargets()
        .filter((t) => t.bounds[0] <= box.x + box.w + TARGET_REACH && t.bounds[0] + t.bounds[2] >= box.x - TARGET_REACH && t.bounds[1] <= box.y + box.h + TARGET_REACH && t.bounds[1] + t.bounds[3] >= box.y - TARGET_REACH)
        .map((t) => ({ ...t, bounds: [...t.bounds] as [number, number, number, number] }));
    },
    async picture(box, scale) {
      const film = useFilm.getState();
      if (film.meta === null) throw new Error('The film is not ready.');
      const { at } = frameToSave(usePlayback.getState().time, film.meta.fps, selectDuration(film));
      const frame = await filmFrame(at);
      try {
        const width = Math.max(1, Math.round(box.w * scale));
        const height = Math.max(1, Math.round(box.h * scale));
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        const context = canvas.getContext('2d');
        if (context === null) throw new Error('No canvas to draw the frame on.');
        // The frame's pixels are the film's: the box is cut from them as they are.
        const kx = frame.width / (filmSize()?.width ?? frame.width);
        const ky = frame.height / (filmSize()?.height ?? frame.height);
        context.drawImage(frame, box.x * kx, box.y * ky, box.w * kx, box.h * ky, 0, 0, width, height);
        return await new Promise<Blob>((resolve, reject) => canvas.toBlob((made) => (made === null ? reject(new Error('The frame could not be encoded.')) : resolve(made)), 'image/png'));
      } finally {
        frame.close();
      }
    },
    // R marks a stretch, J, K and L step back, pause and play: the film's own, on the toolbar too (the line and the
    // rectangle are in the Shapes menu).
    reservedKeys: FILM_KEYS,
    drawing(on) {
      drawingNow = on;
      // The marks went (written, cleared or dropped): the film is free, and the note says nothing true now.
      if (!on) return unsay();
      pause();
      const time = usePlayback.getState().time;
      const start = floorToFrame(time, wholeFps());
      if (Math.abs(start - time) > 1e-6) seekTo(start);
      readFrameTargets();
    },
  };
}

/** Starts listening to the stage for the readings asked for here; stops with the returned function. */
export function startFrameTargets(): () => void {
  let unlisten: (() => void) | null = null;
  const listen = (): void => {
    if (unlisten !== null) return;
    const engine = filmEngine();
    if (engine === null) return;
    unlisten = engine.onStageMessage((message) => {
      if (message.type !== 'layers' || asking === null || message.report.seq !== asking.seq) return;
      const { key } = asking;
      asking = null;
      if (message.report.rows !== null) keep(message.report, key);
    });
  };
  listen();
  const late = useFilm.subscribe(() => listen());
  return () => {
    late();
    unlisten?.();
    seen = null;
    asking = null;
  };
}

/* -------------------------------------------------------------------------- */
/* Where a comment is, for the agent                                          */
/* -------------------------------------------------------------------------- */

/** The frame's size in the view a comment was made in (its ratio's shape, else the film's). */
function sizeIn(anchor: CommentAnchor): Size | null {
  const ratio = anchor.view?.ratio ?? null;
  const pair = ratio === null ? null : readRatioName(ratio);
  const shape = pair === null ? null : ratioShape(pair);
  return shape ?? filmSize();
}

/**
 * Where a comment is, for the agent, in the shape every type shares: the frame (the moment, as `space.at`; a stretch
 * from its first frame `to` its last) and what it points at (the thing on the picture whose box it is, an area, a
 * point, the stretch or a track of the timeline), in film pixels.
 */
export function motionPlace(anchor: VideoAnchor): CommentPlace {
  if (anchor.kind === 'film') return {};
  const size = sizeIn(anchor);
  if (size === null) return {};
  const clock = useFilm.getState().clock;
  const fps = wholeFps();
  const from = toPlaybackAnchorTime(clock, anchor.kind === 'point' ? anchor.t : anchor.from);
  const base = frameSpace(from);
  if (base === null) return {};
  const at: Record<string, string | number | boolean | null> = { ...base.at, t: anchor.kind === 'point' ? anchor.t : anchor.from };
  if (anchor.view?.version) at.version = anchor.view.version;
  if (anchor.view?.ratio) at.ratio = anchor.view.ratio;
  if (anchor.kind === 'range') {
    const to = toPlaybackAnchorTime(clock, anchor.to);
    at.to = anchor.to;
    at.toFrame = frameOf(to, fps).frame;
  }
  const space: AnnotationSpace = { kind: 'frame', unit: 'px', width: size.width, height: size.height, at };
  const scene = typeof at.scene === 'string' ? at.scene : null;
  const track = trackName(anchor.on);
  if (track !== null && anchor.on !== undefined) return { target: { id: anchor.on, kind: 'track', label: track }, space };
  if (anchor.kind === 'range') return { target: { id: scene ?? 'film', kind: 'stretch', bounds: [0, 0, size.width, size.height] }, space };
  const box = anchorBoxOf(anchor, size)!;
  // What is on the picture there, when the frame on the stage is the comment's.
  const here = Math.abs(floorToFrame(usePlayback.getState().time, fps) - floorToFrame(from, fps)) < 1e-6;
  const things = here ? frameTargets() : [];
  if (box.w > 0 && box.h > 0) {
    const thing = thingOf(box, size, things);
    if (thing && overlap(box, thing.bounds) >= AROUND_LEAST_MATCH) return { target: thing, space };
    return { target: { id: scene ?? 'frame', kind: 'area', bounds: [round(box.x), round(box.y), round(box.w), round(box.h)] }, space };
  }
  const under = things
    .filter((t) => box.x >= t.bounds[0] && box.y >= t.bounds[1] && box.x <= t.bounds[0] + t.bounds[2] && box.y <= t.bounds[1] + t.bounds[3])
    .sort((a, b) => a.bounds[2] * a.bounds[3] - b.bounds[2] * b.bounds[3])[0];
  if (under && under.bounds[2] * under.bounds[3] <= HOLDER_MOST_SHARE * size.width * size.height) return { target: under, space };
  return { target: { id: scene ?? 'frame', kind: 'point', bounds: [round(box.x), round(box.y), 0, 0] }, space };
}
