import { FILM_SCHEMA_VERSION, MAX_ASSETS, MAX_MODULES, MAX_SCENES } from '../limits.ts';
import { isPlainObject, parseJsonRecord } from '../json.ts';
import { isSceneId } from '../names.ts';
import { FILM_PROMPT } from '../scenes-file.ts';
import { SCENES_CUT, VIDEO_FILM_BACKGROUND, VIDEO_FILM_FPS, type AddVideoFilm } from './add.ts';
import { readRawScenes, writeRawScenes } from './film.ts';
import { cleanPhotoDesc } from './photo.ts';
import { SAID_LINES_HARD_MAX, readSaidLine, saidLineCode, splitSaidText, timeSaidLines, type SaidLine } from './said.ts';
import { timeSaidToSpeech, type SpeechSpan } from './speech.ts';

/** Scenes recorded on the page are called `rec-` and six letters or digits. */
export const RECORDING_SCENE_PREFIX = 'rec-';
/** A film holding a recording lasts this long at most, in seconds. */
export const MAX_RECORDING_FILM_SECONDS = 300;
export const MIN_RECORDING_SECONDS = 0.5;
/** The most files one recording may have: its screen's parts and the face. */
export const MAX_RECORDING_FILES = 12;
/** A recording may run this much past the room left and still go in, cut to fit. */
export const RECORDING_OVERRUN_SECONDS = 1.5;
/** A recorded scene is called this until someone names it. */
export const RECORDING_SCENE_NAME = 'Recording';

/** How a recording is kept small: the screen, the face circle and the camera, and the voice. */
export interface RecordingSettings {
  screenPx: number;
  screenFps: number;
  screenKbps: number;
  facePx: number;
  faceKbps: number;
  cameraPx: number;
  cameraKbps: number;
  voiceKbps: number;
  clean: boolean;
}

export const RECORDING_SETTINGS: RecordingSettings = {
  screenPx: 1080,
  screenFps: 15,
  screenKbps: 1200,
  facePx: 360,
  faceKbps: 300,
  cameraPx: 720,
  cameraKbps: 1500,
  voiceKbps: 96,
  clean: false,
};

const RECORDING_ID_TAIL = 6;
const isIdChar = (char: string): boolean => (char >= 'a' && char <= 'z') || (char >= '0' && char <= '9');

export const isRecordingSceneId = (id: string): boolean =>
  id.length === RECORDING_SCENE_PREFIX.length + RECORDING_ID_TAIL && id.startsWith(RECORDING_SCENE_PREFIX) && [...id.slice(RECORDING_SCENE_PREFIX.length)].every(isIdChar);
export const recordingPartAsset = (id: string, number: number): string => `${id}-${number}.mp4`;
export const recordingFaceAsset = (id: string): string => `${id}-face.mp4`;

/** Where the face circle sits: its middle and its width, as fractions of the frame. */
export interface FacePlace {
  x: number;
  y: number;
  w: number;
}

export interface FrameSize {
  width: number;
  height: number;
}

/** A recorded scene's take: what its TAKE line says. */
export interface RecordingTake {
  id: string;
  /** The take's second at the scene's start. */
  from: number;
  shows: 'screen' | 'camera';
  /** The screen's files in turn: file, the take's second it starts at, its seconds. */
  parts: Array<[string, number, number]>;
  face: (FacePlace & { src: string }) | null;
  /** The file heard all through the scene. */
  voice: string | null;
  /** Captions typed on the page for the voice, in the take's seconds. */
  said?: SaidLine[];
  /** The face shows in a rounded square, not a circle. */
  faceShape?: 'square';
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The TAKE line's value, numbers to the millisecond, keys in their written order. */
function takeJson(take: RecordingTake): string {
  return JSON.stringify({
    from: round3(take.from),
    shows: take.shows,
    parts: take.parts.map(([file, start, seconds]) => [file, round3(start), round3(seconds)]),
    face: take.face === null ? null : { src: take.face.src, x: round3(take.face.x), y: round3(take.face.y), w: round3(take.face.w) },
    voice: take.voice,
  });
}

/** The line that puts the face circle on: while a module has it as written, its face can be moved, hidden and shown. */
const faceLine = (said: boolean, square = false): string =>
  `      const circle = kit.video(face.src, { sound: talks, ${said ? 'captions: talks ? SAID : null, ' : ''}from: TAKE.from, style: 'position:absolute;aspect-ratio:1;translate:-50% -50%;border-radius:${square ? '12%' : '50%'};object-fit:cover;' + spot });`;

const headOf = (square: boolean): string =>
  `/* Recorded on the page. TAKE: from, the take's second at the scene's start; parts, the screen's files in turn [file, start, seconds]; face, ${square ? 'a rounded square' : 'a circle'}; voice, the file heard throughout.`;

/** A recorded scene's module: a comment, the TAKE line (and a SAID line), and the scene that plays them. */
export function recordingSceneModule(take: RecordingTake): string {
  const said = (take.said ?? []).length > 0;
  const captioned = (when: string): string => (said ? `captions: ${when} ? SAID : null, ` : '');
  const square = take.faceShape === 'square';
  const head = [`${headOf(square)}${said ? " SAID: the voice's captions, typed on the page, in the take's seconds." : ''} */`, `const TAKE = ${takeJson(take)};`];
  if (said) head.push(saidLineCode(take.said ?? []).trimEnd());
  const setUp = [
    "    const cover = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain';",
    "    const label = TAKE.shows === 'camera' ? 'Camera' : 'Screen';",
    '    const lone = TAKE.parts.length === 1;',
    "    this.holder = kit.el('div', { style: cover + ';isolation:isolate' });",
    '    kit.stage.append(this.holder);',
    '    this.clips = [];',
    '    for (const [file, begins, length] of TAKE.parts) {',
    '      const voiced = lone && file === TAKE.voice;',
    `      const clip = kit.video(file, { sound: voiced, ${captioned('voiced')}start: begins - TAKE.from, dur: length, style: cover });`,
    '      /* the name the Layers list shows */',
    "      clip.setAttribute('data-label', label);",
    '      this.clips.push(clip);',
    '    }',
    '    const face = TAKE.face;',
    '    if (face) {',
    "      const at = (side, share) => side + ':' + share * 100 + '%;';",
    "      const spot = at('left', face.x) + at('top', face.y) + at('width', face.w);",
    '      const talks = face.src === TAKE.voice;',
    faceLine(said, square),
    "      circle.setAttribute('data-label', 'Face');",
    '      kit.stage.append(circle);',
    '    }',
    '    const heard = new Set([face === null ? null : face.src, lone ? TAKE.parts[0][0] : null]);',
    `    if (TAKE.voice !== null && !heard.has(TAKE.voice)) kit.video(TAKE.voice, { sound: true, from: TAKE.from${said ? ', captions: SAID' : ''} });`,
  ];
  const showing = [
    '    let current = 0;',
    '    TAKE.parts.forEach(([, begins], index) => {',
    '      if (begins - TAKE.from <= t) current = index;',
    '    });',
    '    this.clips.forEach((clip, index) => {',
    '      const lead = TAKE.parts[index][1] - TAKE.from - t;',
    '      const keep = index === current || (index === current + 1 && lead < 2);',
    '      if (keep && !clip.isConnected) this.holder.append(clip);',
    '      if (!keep && clip.isConnected) clip.remove();',
    "      clip.style.zIndex = index === current ? '1' : '0';",
    '    });',
  ];
  return [...head, `kit.scene(${JSON.stringify(take.id)}, {`, '  init(kit) {', ...setUp, '  },', '  render(t) {', ...showing, '  },', '});', ''].join('\n');
}

const TAKE_START = 'const TAKE = ';
const SAID_START = 'const SAID = ';
const OPENER_START = 'kit.scene("';
const OPENER_END = '", {';

/** A recorded module's first lines: the TAKE value as written, the SAID line (with its line end, or ''), and the id. */
function moduleHead(text: string): { take: string; said: string; id: string } | null {
  const lines = text.split('\n');
  const [comment = '', takeLine = ''] = lines;
  if (comment.length < 4 || !comment.startsWith('/*') || !comment.endsWith('*/')) return null;
  if (!takeLine.startsWith(TAKE_START) || !takeLine.endsWith(';') || takeLine.length <= TAKE_START.length) return null;
  const saidThere = (lines[2] ?? '').startsWith(SAID_START);
  const at = saidThere ? 3 : 2;
  const opener = lines[at];
  if (opener === undefined || at + 1 >= lines.length || !opener.startsWith(OPENER_START) || !opener.endsWith(OPENER_END)) return null;
  const id = opener.slice(OPENER_START.length, opener.length - OPENER_END.length);
  if (!isRecordingSceneId(id)) return null;
  return { take: takeLine.slice(TAKE_START.length, -1), said: saidThere ? `${lines[2]}\n` : '', id };
}

/** The recording id a take's files carry (a copy of a recorded scene shows another scene's files). */
export function takeFilesId(take: Pick<RecordingTake, 'parts'>): string | null {
  const first = take.parts[0]?.[0] ?? '';
  const ending = '-1.mp4';
  const id = first.endsWith(ending) ? first.slice(0, -ending.length) : '';
  return isRecordingSceneId(id) ? id : null;
}

/** The take a module's TAKE line holds, whatever follows it; `null` when there is none that reads. */
export function parseRecordingModule(text: string): RecordingTake | null {
  const head = moduleHead(text);
  if (head === null) return null;
  const said = head.said === '' ? [] : (readSaidLine(head.said)?.lines ?? null);
  if (said === null || (head.said !== '' && said.length === 0)) return null;
  const record = parseJsonRecord(head.take);
  if (record === null || !finite(record.from) || (record.shows !== 'screen' && record.shows !== 'camera') || !Array.isArray(record.parts)) return null;
  if (record.voice !== null && typeof record.voice !== 'string') return null;
  const parts: Array<[string, number, number]> = [];
  for (const part of record.parts as unknown[]) {
    if (!Array.isArray(part) || part.length !== 3 || typeof part[0] !== 'string' || !finite(part[1]) || !finite(part[2])) return null;
    parts.push([part[0], part[1], part[2]]);
  }
  const face = record.face;
  if (face !== null && !(isPlainObject(face) && typeof face.src === 'string' && finite(face.x) && finite(face.y) && finite(face.w))) return null;
  const take: RecordingTake = {
    id: head.id,
    from: record.from,
    shows: record.shows,
    parts,
    face: face === null ? null : { src: face.src as string, x: face.x as number, y: face.y as number, w: face.w as number },
    voice: record.voice as string | null,
    ...(said.length > 0 ? { said } : {}),
    ...(text.startsWith(headOf(true)) ? { faceShape: 'square' as const } : {}),
  };
  if (takeJson(take) !== head.take || !takeIsSound(take) || (said.length > 0 && take.voice === null)) return null;
  return take;
}

/**
 * The take of a module that is as the page wrote it (nobody rewrote it; its captions may have been retimed); `null`
 * otherwise.
 */
export function readRecordingModule(text: string): RecordingTake | null {
  const take = parseRecordingModule(text);
  if (take === null) return null;
  const plain = text.replace(/\s*$/, '\n');
  const said = take.said === undefined ? null : readSaidLine(plain);
  const written = said === null ? plain : plain.slice(0, said.start) + saidLineCode(said.lines) + plain.slice(said.end);
  return recordingSceneModule(take) === written ? take : null;
}

/** Whether a module still has its face line, so its face can be moved, hidden or shown. */
export function hasFaceLine(text: string): boolean {
  return [false, true].some((said) => text.includes(faceLine(said)) || text.includes(faceLine(said, true)));
}

/** The shape a recorded scene's face shows in. */
export const recordingFaceShape = (take: Pick<RecordingTake, 'faceShape'>): 'circle' | 'square' => take.faceShape ?? 'circle';

/** The module with its face in a circle or a rounded square; the same text when nothing changes, `null` when it can't. */
export function setRecordingFaceShape(text: string, shape: 'circle' | 'square'): string | null {
  const take = parseRecordingModule(text);
  if (take === null || take.face === null || !hasFaceLine(text)) return null;
  if (recordingFaceShape(take) === shape) return text;
  const square = shape === 'square';
  let written = text.replace(headOf(!square), headOf(square));
  for (const said of [false, true]) written = written.replace(faceLine(said, !square), faceLine(said, square));
  return parseRecordingModule(written)?.faceShape === (square ? 'square' : undefined) ? written : null;
}

/** The take names only its own files, within the limits. */
function takeIsSound(take: RecordingTake): boolean {
  const filesId = takeFilesId(take);
  if (filesId === null || take.parts.length < 1 || take.parts.length + (take.face === null ? 0 : 1) > MAX_RECORDING_FILES) return false;
  const inFilm = (seconds: number): boolean => seconds >= 0 && seconds <= MAX_RECORDING_FILM_SECONDS;
  if (!inFilm(take.from)) return false;
  for (const [index, [file, start, seconds]] of take.parts.entries()) {
    if (file !== recordingPartAsset(filesId, index + 1) || !inFilm(start) || !inFilm(seconds) || seconds < 0.001) return false;
  }
  const face = take.face;
  if (face !== null) {
    if (face.src !== recordingFaceAsset(filesId)) return false;
    if (Math.min(face.x, face.y) < 0 || Math.max(face.x, face.y) > 1 || face.w < 0.1 || face.w > 0.75) return false;
  }
  if (take.voice === null || take.voice === recordingFaceAsset(filesId)) return true;
  return take.parts.some(([file]) => file === take.voice);
}

/** The face's first place: the bottom right corner, 26% of the frame's height across. */
export function defaultFacePlace(frame: FrameSize): FacePlace {
  const across = 0.26 * (frame.height / frame.width);
  return { x: round3(0.97 - across / 2), y: 0.82, w: round3(across) };
}

/** The face kept inside the frame: 10% to 75% of its width, never taller than the frame. */
export function fitFacePlace(place: FacePlace, frame: FrameSize): FacePlace {
  const asTallAsTheFrame = frame.height / frame.width;
  let across = place.w;
  if (across > 0.75) across = 0.75;
  if (across > asTallAsTheFrame) across = asTallAsTheFrame;
  if (across < 0.1) across = 0.1;
  const down = across / asTallAsTheFrame;
  return { x: round3(keepWithin(place.x, across / 2)), y: round3(keepWithin(place.y, down / 2)), w: round3(across) };
}

/** A middle kept `half` away from both edges of 0..1 (in the middle when it can't be). */
function keepWithin(middle: number, half: number): number {
  if (half * 2 > 1) return 0.5;
  if (middle < half) return half;
  if (middle > 1 - half) return 1 - half;
  return middle;
}

export type FaceCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** The face in a corner of the frame, its size kept. */
export function cornerFacePlace(place: FacePlace, corner: FaceCorner, frame: FrameSize): FacePlace {
  const width = fitFacePlace(place, frame).w;
  const halfAcross = width / 2;
  const halfDown = (width * frame.width) / frame.height / 2;
  const x = corner.endsWith('left') ? halfAcross + 0.03 : 1 - halfAcross - 0.03;
  const y = corner.startsWith('top') ? halfDown + 0.05 : 1 - halfDown - 0.05;
  return fitFacePlace({ x, y, w: width }, frame);
}

/** The face where the recording had it (in its first part's frame, fitted into the film's), else in the corner. */
export function placedFace(frame: FrameSize, first: { w: number; h: number } | undefined, place: FacePlace | undefined): FacePlace {
  const inCorner = (): FacePlace => fitFacePlace(defaultFacePlace(frame), frame);
  if (place === undefined || first === undefined) return inCorner();
  if (!(first.w > 0) || !(first.h > 0)) return inCorner();
  // The recording is shown whole in the film: wider than the film, it spans its width; taller, its height.
  const wider = (first.w / first.h) / (frame.width / frame.height);
  const spanX = Math.min(1, wider);
  const spanY = Math.min(1, 1 / wider);
  const fromMiddle = (value: number, span: number): number => 0.5 + span * (value - 0.5);
  return fitFacePlace({ x: fromMiddle(place.x, spanX), y: fromMiddle(place.y, spanY), w: spanX * place.w }, frame);
}

/** The film's frame, from `scenes.json` (1920 × 1080 when it gives none). */
export function filmFrame(scenesText: string | null): FrameSize {
  const record = scenesText === null ? null : parseJsonRecord(scenesText);
  const width = record?.width;
  const height = record?.height;
  return finite(width) && finite(height) && width > 0 && height > 0 ? { width, height } : { width: 1920, height: 1080 };
}

/** Why no recording can go in now: not a film of scenes, too many scenes, no room for its files, or no time left. */
export type RecordingBlock = 'form' | 'scenes' | 'files' | 'length';
export type RecordingRoom = { ok: true; left: number; blank: boolean } | { ok: false; reason: RecordingBlock };

const sumOf = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);
const durOf = (scene: Record<string, unknown>): number => (finite(scene.dur) ? scene.dur : 0);

/** Whether a recording can be added now and how long it may run; `played`: the film's length as it plays, when more. */
export function recordingRoom(film: AddVideoFilm, played = 0): RecordingRoom {
  if (film.script.trim() === '' && film.scenes === null) return { ok: true, left: MAX_RECORDING_FILM_SECONDS, blank: true };
  const raw = film.scenes === null ? null : readRawScenes(film.scenes);
  if (raw === null || raw.scenes.length < 1) return { ok: false, reason: 'form' };
  if (raw.scenes.length >= MAX_SCENES) return { ok: false, reason: 'scenes' };
  if (film.assetCount + 2 > MAX_ASSETS || film.moduleCount + 1 > MAX_MODULES) return { ok: false, reason: 'files' };
  const used = Math.max(sumOf(raw.scenes.map(durOf)), played);
  const left = Math.floor((MAX_RECORDING_FILM_SECONDS - used) * 10) / 10;
  return left < MIN_RECORDING_SECONDS ? { ok: false, reason: 'length' } : { ok: true, left, blank: false };
}

/** A recording's seconds cut to what fits the film (it may run up to RECORDING_OVERRUN_SECONDS over); `null` when it can't. */
export function fitRecordingSeconds(seconds: number, others: readonly number[]): number | null {
  const room = MAX_RECORDING_FILM_SECONDS - sumOf(others);
  if (seconds - room > RECORDING_OVERRUN_SECONDS) return null;
  let kept = Math.floor(Math.min(seconds, MAX_RECORDING_FILM_SECONDS) * 1000) / 1000;
  while (kept >= MIN_RECORDING_SECONDS && sumOf(others) + kept > MAX_RECORDING_FILM_SECONDS) kept = Math.round(kept * 1000 - 1) / 1000;
  return kept >= MIN_RECORDING_SECONDS ? kept : null;
}

/** A file a recording made, as uploaded. */
export interface RecordedFile {
  w: number;
  h: number;
  /** Its seconds. */
  dur: number;
}

/** A recording to put in as a scene. */
export interface RecordedScene {
  id: string;
  name: string;
  /** Put it after this scene; `null`: last. */
  after: string | null;
  seconds: number;
  shows: 'screen' | 'camera';
  /** The screen's (or the camera's) files in turn, each from its second in the recording. */
  parts: Array<RecordedFile & { at: number }>;
  face: RecordedFile | null;
  /** Where the face was while recording, in the first part's frame. */
  facePlace?: FacePlace;
  /** Which file holds the voice: the face's, the first part's, or none. */
  voice: 'face' | 'part' | null;
  said?: SaidLine[];
}

/** What adding a recording writes. */
export interface AddedRecording {
  /** The cut, when the film had none. */
  script: string | null;
  scenes: string;
  module: string;
  /** Where the scene is, from 0. */
  index: number;
  /** The assets to write, by name. */
  assets: Array<{ name: string } & RecordedFile>;
}

/** A frame of the recording's shape, 1920 on its long side, in even pixels. */
export function recordingFilmSize(width: number, height: number): FrameSize {
  const longSide = 1920;
  const landscape = width >= height;
  const shortSide = longSide * (landscape ? height / width : width / height);
  const evenShort = Math.max(16, Math.min(4096, Math.round(shortSide / 2) * 2));
  return landscape ? { width: longSide, height: evenShort } : { width: evenShort, height: longSide };
}

/** The film with the recording added as a scene (a blank film starts from it, in its shape); `null` when it can't go in. */
export function addRecordingScene(film: AddVideoFilm, scene: RecordedScene): AddedRecording | null {
  const fileCount = scene.parts.length + (scene.face === null ? 0 : 1);
  if (!isRecordingSceneId(scene.id) || !isSceneId(scene.id) || scene.parts.length < 1 || fileCount > MAX_RECORDING_FILES) return null;
  if (!(scene.seconds >= MIN_RECORDING_SECONDS) || (scene.voice === 'face' && scene.face === null)) return null;
  const room = recordingRoom(film);
  if (!room.ok) return null;
  const assets = scene.parts.map((part, index) => ({ name: recordingPartAsset(scene.id, index + 1), w: part.w, h: part.h, dur: round3(part.dur) }));
  if (scene.face !== null) assets.push({ name: recordingFaceAsset(scene.id), ...scene.face, dur: round3(scene.face.dur) });
  const raw = room.blank ? null : film.scenes === null ? null : readRawScenes(film.scenes);
  const others = raw === null ? [] : raw.scenes.map(durOf);
  const seconds = fitRecordingSeconds(scene.seconds, others);
  if (seconds === null || (raw !== null && raw.scenes.some((entry) => entry.id === scene.id))) return null;
  if (film.assetCount + assets.length > MAX_ASSETS || film.moduleCount + 1 > MAX_MODULES) return null;
  const frame = raw === null ? recordingFilmSize(scene.parts[0]!.w, scene.parts[0]!.h) : filmFrame(film.scenes);
  const voice = scene.voice === 'face' ? recordingFaceAsset(scene.id) : scene.voice === 'part' ? recordingPartAsset(scene.id, 1) : null;
  const take: RecordingTake = {
    id: scene.id,
    from: 0,
    shows: scene.shows,
    parts: scene.parts.map((part, index) => [recordingPartAsset(scene.id, index + 1), round3(part.at), round3(Math.max(0.001, Math.min(part.dur, seconds - part.at)))]),
    face: scene.face === null ? null : { src: recordingFaceAsset(scene.id), ...placedFace(frame, scene.parts[0], scene.facePlace) },
    voice,
    ...(scene.said !== undefined && scene.said.length > 0 && voice !== null ? { said: scene.said } : {}),
  };
  const entry = { id: scene.id, name: scene.name.trim().slice(0, 48) || RECORDING_SCENE_NAME, dur: seconds };
  const module = recordingSceneModule(take);
  if (raw === null) {
    const record = { v: FILM_SCHEMA_VERSION, stage: 'final', prompt: FILM_PROMPT, ...frame, fps: VIDEO_FILM_FPS, background: VIDEO_FILM_BACKGROUND, scenes: [entry] };
    return { script: SCENES_CUT, scenes: `${JSON.stringify(record, null, 2)}\n`, module, index: 0, assets };
  }
  const ids = raw.scenes.map((item) => item.id);
  const index = scene.after !== null && ids.includes(scene.after) ? ids.indexOf(scene.after) + 1 : ids.length;
  const scenes = [...raw.scenes];
  scenes.splice(index, 0, entry);
  return { script: film.script.trim() === '' ? SCENES_CUT : null, scenes: writeRawScenes(raw, scenes), module, index, assets };
}

/** A fresh `rec-` id no scene, module or asset uses; `null` if a few tries all collide. */
export function newRecordingSceneId(taken: (id: string) => boolean, random: () => number = Math.random): string | null {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  for (let attempt = 0; attempt < 32; attempt++) {
    let id = RECORDING_SCENE_PREFIX;
    for (let index = 0; index < 6; index++) id += chars[Math.floor(random() * chars.length) % chars.length];
    if (!taken(id)) return id;
  }
  return null;
}

/** The files a recorded scene plays (none when its module was rewritten), with a hidden face's file. */
export function recordingSceneFiles(text: string, assetNames: ReadonlySet<string>): string[] {
  const take = readRecordingModule(text);
  const filesId = take === null ? null : takeFilesId(take);
  if (take === null || filesId === null) return [];
  const files = new Set(take.parts.map(([file]) => file));
  if (take.face !== null) files.add(take.face.src);
  if (take.voice !== null) files.add(take.voice);
  const faceFile = recordingFaceAsset(filesId);
  if (take.face === null && assetNames.has(faceFile)) files.add(faceFile);
  return [...files];
}

/**
 * The module with its face put at `place`, back in its corner (`'corner'`, only when hidden) or hidden (`null`); the
 * same text when nothing changes, `null` when it has no face that can be changed.
 */
export function setRecordingFace(text: string, place: FacePlace | 'corner' | null, frame: FrameSize): string | null {
  const take = parseRecordingModule(text);
  const filesId = take === null ? null : takeFilesId(take);
  if (take === null || filesId === null || !hasFaceLine(text)) return null;
  if (place === 'corner' && take.face !== null) return text;
  const face = place === null ? null : { src: recordingFaceAsset(filesId), ...fitFacePlace(place === 'corner' ? defaultFacePlace(frame) : place, frame) };
  const lines = text.split('\n');
  lines[1] = `${TAKE_START}${takeJson({ ...take, face })};`;
  return lines.join('\n');
}

/** A recorded scene taken out: what it takes to put it back where it was. */
export interface RemovedRecording {
  sceneId: string;
  entry: Record<string, unknown>;
  /** The scene before it (`null`: it was first), and its place from 0 for when that one is gone too. */
  after: string | null;
  index: number;
  module: string;
  /** Its files that go with it: no other scene plays them. */
  files: string[];
  /** It was the film's only scene: the film went back to blank (its `scenes.json` and cut went too). */
  only: boolean;
}

/** The recorded scenes that play a recording's files, by their files' recording id. */
function scenesOfFiles(film: VideoSceneFilmLike, filesId: string): string[] {
  const out: string[] = [];
  for (const [name, text] of film.modules) {
    if (!name.startsWith('scene-rec-')) continue;
    const take = parseRecordingModule(text);
    if (take !== null && takeFilesId(take) === filesId && name === `scene-${take.id}.js`) out.push(take.id);
  }
  return out;
}

/** What taking a recorded scene out reads: the cut, every module by name, the asset names. */
export interface VideoSceneFilmLike {
  script: string;
  modules: ReadonlyMap<string, string>;
  assets: ReadonlySet<string>;
}

/**
 * The film without a recorded scene the page wrote: its new `scenes.json` (`null` when it was the only scene and the
 * film goes back to blank) and what went; `null` when the page may not take it out.
 */
export function removeRecordingScene(film: VideoSceneFilmLike, sceneId: string): { scenes: string | null; removed: RemovedRecording } | null {
  const module = film.modules.get(`scene-${sceneId}.js`);
  const take = module === undefined ? null : readRecordingModule(module);
  const scenesText = film.modules.get('scenes.json');
  const raw = scenesText === undefined ? null : readRawScenes(scenesText);
  if (module === undefined || take === null || take.id !== sceneId || raw === null) return null;
  const index = raw.scenes.findIndex((scene) => scene.id === sceneId);
  const entry = raw.scenes[index];
  if (entry === undefined) return null;
  const filesId = takeFilesId(take);
  const shared = filesId === null ? [] : scenesOfFiles(film, filesId).filter((other) => other !== sceneId);
  const files = shared.length > 0 ? [] : recordingSceneFiles(module, film.assets).filter((name) => film.assets.has(name));
  const only = raw.scenes.length === 1 && film.modules.size === 2 && film.script.trim() === SCENES_CUT;
  if (raw.scenes.length === 1 && !only) return null;
  const before = raw.scenes[index - 1]?.id;
  return {
    scenes: only ? null : writeRawScenes(raw, raw.scenes.filter((scene) => scene !== entry)),
    removed: { sceneId, entry, after: typeof before === 'string' ? before : null, index, module, files, only },
  };
}

/** Why a recorded scene taken out can't go back now (see {@link RecordingBlock}; `taken`: its id is in use again). */
export function restoreRecordingBlock(film: VideoSceneFilmLike, removed: RemovedRecording): RecordingBlock | 'taken' | null {
  if (removed.only) return film.script.trim() === '' && film.modules.size === 0 ? null : 'form';
  const scenesText = film.modules.get('scenes.json');
  const raw = scenesText === undefined ? null : readRawScenes(scenesText);
  if (raw === null) return 'form';
  if (film.modules.has(`scene-${removed.sceneId}.js`) || raw.scenes.some((scene) => scene.id === removed.sceneId)) return 'taken';
  if (raw.scenes.length + 1 > MAX_SCENES) return 'scenes';
  if (sumOf(raw.scenes.map(durOf)) + durOf(removed.entry) > MAX_RECORDING_FILM_SECONDS + 1e-9) return 'length';
  const back = removed.files.filter((name) => !film.assets.has(name)).length;
  if (film.modules.size + 1 > MAX_MODULES || film.assets.size + back > MAX_ASSETS) return 'files';
  return null;
}

/** The `scenes.json` with the scene back after the one it followed, else at its old place; `null` when it can't go back. */
export function restoreRecordingScene(film: VideoSceneFilmLike, removed: RemovedRecording): string | null {
  if (restoreRecordingBlock(film, removed) !== null || removed.only) return null;
  const raw = readRawScenes(film.modules.get('scenes.json') ?? '');
  if (raw === null) return null;
  const ids = raw.scenes.map((scene) => scene.id);
  const follows = removed.after === null ? -1 : ids.indexOf(removed.after);
  const scenes = [...raw.scenes];
  scenes.splice(follows < 0 ? Math.min(removed.index, scenes.length) : follows + 1, 0, removed.entry as (typeof scenes)[number]);
  return writeRawScenes(raw, scenes);
}

/** The words typed for what a recorded scene says, as one text; `null` when it has no voice to caption. */
export function recordingSaidText(text: string): string | null {
  const take = readRecordingModule(text);
  if (take === null || take.voice === null) return null;
  return (take.said ?? []).map((line) => line.text).join(' ');
}

/**
 * The module with what is said typed as its captions: the words split into lines and spread over the `seconds` the
 * scene plays, by length or along the `speech` heard in it (an empty text takes them out); `null` when it can have none.
 */
export function withRecordingSaid(text: string, said: string, seconds: number, speech: readonly SpeechSpan[] = []): string | null {
  const take = readRecordingModule(text);
  if (take === null || take.voice === null) return null;
  const to = take.from + Math.max(0, seconds);
  // Heard speech times the lines to it; without any they share the take evenly.
  const lines = speech.length > 0 ? timeSaidToSpeech(said, take.from, to, speech) : timeSaidLines(splitSaidText(said), take.from, to);
  const { said: _old, ...rest } = take;
  return recordingSceneModule(lines.length > 0 ? { ...rest, said: lines } : rest);
}

/** What someone typed for what a recorded scene shows (`''` when nothing); `null` when it isn't one. */
export function recordingSceneDesc(scenesText: string, sceneId: string): string | null {
  if (!isRecordingSceneId(sceneId)) return null;
  const scene = readRawScenes(scenesText)?.scenes.find((entry) => entry.id === sceneId);
  if (scene === undefined) return null;
  return typeof scene.desc === 'string' ? cleanPhotoDesc(scene.desc) : '';
}

/** `scenes.json` with the recorded scene's description set (an empty one taken out); `null` without that scene. */
export function withRecordingSceneDesc(scenesText: string, sceneId: string, desc: string): string | null {
  const raw = isRecordingSceneId(sceneId) ? readRawScenes(scenesText) : null;
  if (raw === null || !raw.scenes.some((entry) => entry.id === sceneId)) return null;
  const kept = cleanPhotoDesc(desc);
  return writeRawScenes(
    raw,
    raw.scenes.map((entry) => {
      if (entry.id !== sceneId) return entry;
      const { desc: _old, ...rest } = entry;
      return kept === '' ? rest : { ...rest, desc: kept };
    }),
  );
}

/** How long a scene plays, as `scenes.json` says (0 when it doesn't). */
export function recordingSceneSeconds(scenesText: string | null, sceneId: string): number {
  const scene = scenesText === null ? undefined : readRawScenes(scenesText)?.scenes.find((entry) => entry.id === sceneId);
  return typeof scene?.dur === 'number' && Number.isFinite(scene.dur) ? scene.dur : 0;
}

/** A recorded scene's own captions (its voice's said lines) over the stretch of the take it plays; `null` with no heard take. */
export function takeSaidSpan(text: string, sceneId: string, seconds: number): { from: number; to: number; lines: SaidLine[]; voice: string } | null {
  const take = readRecordingModule(text);
  if (take === null || take.id !== sceneId || take.voice === null || !(seconds > 0)) return null;
  return { from: take.from, to: round3(take.from + seconds), lines: [...(take.said ?? [])].sort((a, b) => a.at - b.at), voice: take.voice };
}

/**
 * The scenes' modules (name to text) once scene `sceneId`'s captions are `lines`: copies of its recording that said
 * the same lines say the new ones too. `null` when the scene has no heard take or there are too many lines.
 */
export function withTakeSaid(modules: ReadonlyMap<string, string>, sceneId: string, lines: readonly SaidLine[], name: (id: string) => string): Map<string, string> | null {
  const own = modules.get(name(sceneId));
  const take = own === undefined ? null : readRecordingModule(own);
  if (take === null || take.id !== sceneId || take.voice === null || lines.length > SAID_LINES_HARD_MAX) return null;
  const was = JSON.stringify(take.said ?? []);
  const files = takeFilesId(take);
  const changes = new Map<string, string>();
  for (const [module, text] of modules) {
    const form = module === name(sceneId) ? take : readRecordingModule(text);
    if (form === null || form.voice === null) continue;
    if (module !== name(sceneId) && (files === null || takeFilesId(form) !== files || JSON.stringify(form.said ?? []) !== was)) continue;
    const { said: _said, ...rest } = form;
    const next = recordingSceneModule(lines.length > 0 ? { ...rest, said: [...lines] } : rest);
    if (next !== text) changes.set(module, next);
  }
  return changes;
}
