import { isBandTrack, isLaidAsset, isLaidSceneKey, parseLaidItem, type LaidRecord } from '@openartifactsai/motion-core';
import { isClipSoundList } from './clip-guards.ts';
import { isAskedLook, isLayersReport, isRetouchedRecord } from './layer-guards.ts';
import { STAGE_CONNECT } from './types.ts';
import type {
  TitleBox,
  FilmRect,
  Typed,
  TypedCaret,
  TypingAsk,
  Chapter,
  FilmPart,
  HostToStage,
  LayerSolo,
  NarrationLimits,
  NarrationReport,
  PlayedScore,
  SceneEntrance,
  SceneReport,
  StageAsset,
  StageConnect,
  StageFace,
  StageFaces,
  StageFilm,
  StageMeta,
  StageModule,
  StageCaption,
  StageText,
  StageToHost,
} from './types.ts';

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isOptional = <T>(value: unknown, is: (inner: unknown) => inner is T): boolean => value === undefined || is(value);
const isNullable = <T>(value: unknown, is: (inner: unknown) => inner is T): boolean => value === null || is(value);
const isListOf = <T>(value: unknown, is: (inner: unknown) => inner is T): value is T[] => Array.isArray(value) && value.every(is);
/** A picture made by the browser; where there are none (a test in Node), nothing is one. */
const isBitmap = (value: unknown): value is ImageBitmap => typeof ImageBitmap === 'function' && value instanceof ImageBitmap;
const isNumberPair = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(isNumber);

const MODULE_KINDS: readonly string[] = ['js', 'css', 'html', 'json', 'text'];

function isModule(value: unknown): value is StageModule {
  return isFields(value) && isString(value['name']) && isString(value['kind']) && MODULE_KINDS.includes(value['kind']) && isString(value['text']);
}

function isAsset(value: unknown): value is StageAsset {
  return (
    isFields(value) &&
    isString(value['name']) &&
    isString(value['mime']) &&
    isNumber(value['w']) &&
    isNumber(value['h']) &&
    (value['bytes'] instanceof ArrayBuffer || value['media'] instanceof Blob || isString(value['url']))
  );
}

function isFace(value: unknown): value is StageFace {
  return (
    isFields(value) &&
    isString(value['family']) &&
    isString(value['url']) &&
    isString(value['weight']) &&
    isString(value['style']) &&
    isOptional(value['range'], isString) &&
    isOptional(value['box'], isNumberPair) &&
    isOptional(value['sample'], isString)
  );
}

function isFaces(value: unknown): value is StageFaces {
  if (!isFields(value) || !isListOf(value['fonts'], isFace)) return false;
  const slots = value['slots'];
  const picks = value['picks'];
  return (
    isFields(slots) &&
    ['sans', 'serif', 'mono', 'display'].every((stack) => isOptional(slots[stack], isString)) &&
    (picks === undefined || (isFields(picks) && Object.values(picks).every(isString)))
  );
}

function isLimits(value: unknown): value is NarrationLimits {
  return isFields(value) && isNumber(value['maxLines']) && isNumber(value['maxLineSeconds']);
}

const isMode = (value: unknown): value is 'rough' | 'final' => value === 'rough' || value === 'final';

function isFilm(value: unknown): value is StageFilm {
  return (
    isFields(value) &&
    isString(value['script']) &&
    isListOf(value['modules'], isModule) &&
    isListOf(value['assets'], isAsset) &&
    isNullable(value['faces'], isFaces) &&
    isNullable(value['narration'], isLimits) &&
    isNumber(value['clippedTextWaitMs']) &&
    isMode(value['mode']) &&
    isOptional(value['animPlayer'], isString) &&
    isOptional(value['motifs'], isString)
  );
}

function isLayerSolo(value: unknown): value is LayerSolo {
  if (typeof value !== 'object' || value === null) return false;
  const path = Reflect.get(value, 'path');
  return Array.isArray(path) && path.every((step) => Number.isInteger(step) && step >= 0) && typeof Reflect.get(value, 'tag') === 'string' && isOptional(Reflect.get(value, 'bare'), isBoolean);
}

export function isStageConnect(value: unknown): value is StageConnect {
  return isFields(value) && value['type'] === STAGE_CONNECT && isNumber(value['version']);
}

/** A laid record as the page parsed it: every item one the record would keep, every mute a scene and an asset. */
const isLaidRecordShape = (value: unknown): value is LaidRecord =>
  isFields(value) &&
  Array.isArray(value['items']) &&
  Array.isArray(value['mutes']) &&
  value['items'].every((item: unknown) => parseLaidItem(item) !== null) &&
  value['mutes'].every((mute: unknown) => isFields(mute) && isLaidSceneKey(mute['scene']) && isLaidAsset(mute['asset']));

const isFilmRect = (value: unknown): value is FilmRect =>
  isFields(value) && isNumber(value['x']) && isNumber(value['y']) && isNumber(value['w']) && isNumber(value['h']);

const isFilmPoint = (value: unknown): value is { x: number; y: number } => isFields(value) && isNumber(value['x']) && isNumber(value['y']);

function isTypingAsk(value: unknown): value is TypingAsk {
  if (!isFields(value)) return false;
  const copy = value['copy'];
  return (
    isNumber(value['key']) &&
    isListOf(value['was'], isString) &&
    isFilmRect(value['box']) &&
    isOptional(value['all'], isBoolean) &&
    isOptional(value['title'], isString) &&
    (copy === undefined || (isFields(copy) && isString(copy['id']) && isString(copy['key']))) &&
    isString(value['text']) &&
    isNumber(value['a']) &&
    isNumber(value['b']) &&
    isOptional(value['at'], isFilmPoint) &&
    isOptional(value['done'], isBoolean)
  );
}

const isTypedCaret = (value: unknown): value is TypedCaret => isFields(value) && isNumber(value['x']) && isNumber(value['y']) && isNumber(value['h']);

function isTyped(value: unknown): value is Typed {
  return (
    isFields(value) &&
    isNumber(value['key']) &&
    (value['none'] === undefined || value['none'] === true) &&
    isOptional(value['box'], isFilmRect) &&
    (value['sel'] === undefined || isListOf(value['sel'], isFilmRect)) &&
    (value['caret'] === undefined || value['caret'] === null || isTypedCaret(value['caret'])) &&
    isOptional(value['ink'], isString) &&
    isOptional(value['hit'], isNumber) &&
    (value['painted'] === undefined || value['painted'] === true)
  );
}

/** Checked in the frame before any message is acted on. */
export function isHostToStage(value: unknown): value is HostToStage {
  if (!isFields(value) || !isString(value['type'])) return false;
  const message = value as Fields & { type: HostToStage['type'] };
  switch (message.type) {
    case 'load':
      return isFilm(message['film']);
    case 'render':
      return isNumber(message['seq']) && isNumber(message['t']) && isBoolean(message['playing']) && isOptional(message['pace'], isNumber);
    case 'mode':
      return isMode(message['mode']);
    case 'frame':
      return (
        isNumber(message['seq']) &&
        isNumber(message['t']) &&
        isNumber(message['scale']) &&
        isBoolean(message['smallMedia']) &&
        isBoolean(message['readFx']) &&
        isBoolean(message['smooth']) &&
        isOptional(message['lift'], isBoolean) &&
        isOptional(message['solo'], isLayerSolo)
      );
    case 'watch':
      return isBoolean(message['on']) && isBoolean(message['places']);
    case 'scan':
      return true;
    case 'layers':
      return (
        isNumber(message['seq']) &&
        isNumber(message['from']) &&
        isNumber(message['to']) &&
        isNumber(message['at']) &&
        isNullable(message['scene'], isString) &&
        isBoolean(message['stop'])
      );
    case 'retouch':
      return isNullable(message['record'], isRetouchedRecord);
    case 'captions':
      return isNullable(message['show'], isBoolean);
    case 'laid':
      return isNullable(message['record'], isLaidRecordShape);
    case 'look':
      return isNumber(message['seq']) && isString(message['id']) && isNullable(message['t'], isNumber) && (message['face'] === undefined || message['face'] === true);
    case 'tune':
    case 'titles':
      return isNullable(message['text'], isString);
    case 'typing':
      return isNullable(message['ask'], isTypingAsk);
    case 'ping':
      return true;
    default: {
      const never: never = message.type;
      void never;
      return false;
    }
  }
}

const isChapter = (value: unknown): value is Chapter<number> => isFields(value) && isNumber(value['t']) && isString(value['label']);

function isPart(value: unknown): value is FilmPart {
  return (
    isFields(value) &&
    isNullable(value['key'], isString) &&
    isString(value['label']) &&
    isString(value['own']) &&
    isNumber(value['a0']) &&
    isNumber(value['nat']) &&
    isNumber(value['p0']) &&
    isNumber(value['dur']) &&
    (value['trim'] === undefined || (isFields(value['trim']) && isNumber(value['trim']['from']) && isNumber(value['trim']['was']))) &&
    (value['split'] === undefined ||
      (isFields(value['split']) && isString(value['split']['of']) && isNumber(value['split']['from']) && isNumber(value['split']['was'])))
  );
}

const SCENE_STATES: readonly string[] = ['todo', 'failed', 'rough', 'final'];
const isSceneReport = (value: unknown): value is SceneReport =>
  isFields(value) &&
  isString(value['id']) &&
  isString(value['state']) &&
  SCENE_STATES.includes(value['state']) &&
  (value['effects'] === undefined || (isListOf(value['effects'], isString) && value['effects'].length <= 7)) &&
  (value['why'] === undefined || isFields(value['why'])) &&
  (value['first'] === undefined || (isFields(value['first']) && isFields(value['first']['why'])));

const ENTRANCE_KINDS: readonly string[] = ['fade', 'push', 'wipe', 'iris'];
const isSceneEntrance = (value: unknown): value is SceneEntrance =>
  isFields(value) &&
  isString(value['from']) &&
  isString(value['to']) &&
  isNumber(value['at']) &&
  isString(value['kind']) &&
  ENTRANCE_KINDS.includes(value['kind']) &&
  isNumber(value['dur']) &&
  typeof value['held'] === 'boolean';

function isMeta(value: unknown): value is StageMeta {
  const background = isFields(value) ? value['background'] : null;
  return (
    isFields(value) &&
    isNumber(value['width']) &&
    isNumber(value['height']) &&
    (value['fps'] === 24 || value['fps'] === 30 || value['fps'] === 60) &&
    isNumber(value['duration']) &&
    isNumber(value['filmDuration']) &&
    isListOf(value['chapters'], isChapter) &&
    isOptional(value['captionsOff'], isBoolean) &&
    (value['narrators'] === undefined || (isFields(value['narrators']) &&
      isOptional(value['narrators']['voice'],isString) && Array.isArray(value['narrators']['voices']) &&
      value['narrators']['voices'].length<=65 && value['narrators']['voices'].every((entry:unknown)=>isFields(entry)&&isString(entry['id'])&&isOptional(entry['sample'],isString)))) &&
    (value['captionCues'] === undefined || (Array.isArray(value['captionCues']) &&
      value['captionCues'].every((cue: unknown) => isFields(cue) && isNumber(cue['from']) && isNumber(cue['to']) &&
        isString(cue['text']) && isOptional(cue['lang'], isString)))) &&
    isNullable(value['scenes'], (inner: unknown): inner is SceneReport[] => isListOf(inner, isSceneReport)) &&
    Array.isArray(background) &&
    background.length === 2 &&
    background.every(isString) &&
    isListOf(value['parts'], isPart) &&
    (value['entrances'] === undefined || isListOf(value['entrances'], isSceneEntrance)) &&
    isOptional(value['speed'], isNumber)
  );
}

const SCORE_KINDS: readonly string[] = ['note', 'drum', 'fx'];
function isScoreEvent(value: unknown): boolean {
  return (
    isFields(value) &&
    isNumber(value['t']) &&
    isNumber(value['dur']) &&
    isString(value['kind']) &&
    SCORE_KINDS.includes(value['kind']) &&
    isString(value['patch']) &&
    isNumber(value['midi']) &&
    isNumber(value['vel']) &&
    isOptional(value['shift'],isNumber) && isOptional(value['level'],isNumber) &&
    isOptional(value['off'],isBoolean) && isOptional(value['by'],isNumber) && isOptional(value['whole'],isNumber) &&
    (value['cue']===undefined||(isFields(value['cue'])&&isString(value['cue']['scene'])&&isNumber(value['cue']['t'])&&
    isString(value['cue']['sound'])&&isOptional(value['cue']['note'],isNumber))) &&
    (value['params'] === undefined || (isFields(value['params']) && Object.values(value['params']).every(isNumber))) &&
    (value['track'] === undefined || isBandTrack(value['track']))
  );
}

function isScore(value: unknown): value is PlayedScore {
  if (!isFields(value) || !Array.isArray(value['events']) || !value['events'].every(isScoreEvent)) return false;
  const master = value['master'];
  const tempo = value['tempo'];
  return (
    isFields(master) &&
    isNumber(master['gain']) &&
    isNumber(master['fadeOut']) &&
    (master['loudness'] === undefined || isNullable(master['loudness'], isNumber)) &&
    (master['pump'] === undefined || isNumber(master['pump'])) &&
    (tempo === undefined || (isFields(tempo) && isNumber(tempo['bpm']) && isNumber(tempo['t0'])))
  );
}

function isNarration(value: unknown): value is NarrationReport {
  const hush = isFields(value) ? value['hush'] : undefined;
  return (
    isFields(value) &&
    isNullable(value['duck'], isNumber) &&
    (hush === undefined || hush === 'all' || isListOf(hush, (span: unknown): span is [number, number] => Array.isArray(span) && span.length === 2 && isNumber(span[0]) && isNumber(span[1]))) &&
    isListOf(value['lines'], (line: unknown): line is NarrationReport['lines'][number] =>
      isFields(line) &&
      isNumber(line['at']) &&
      isNumber(line['dur']) &&
      isString(line['text']) &&
      isString(line['audio']) &&
      (line['from'] === undefined || isNumber(line['from'])),
    )
  );
}

function isStageCaption(value: unknown): value is StageCaption {
  if (value === null || typeof value !== 'object') return false;
  const caption = value as Record<string, unknown>;
  return typeof caption['text'] === 'string' && ['x', 'y', 'w', 'h'].every((key) => isNumber(caption[key]));
}

function isStageText(value: unknown): value is StageText {
  return (
    isFields(value) &&
    isString(value['text']) &&
    ['x', 'y', 'w', 'h', 'line'].every((key) => isOptional(value[key], isNumber)) &&
    isOptional(value['id'], isString) &&
    isOptional(value['seen'], isBoolean)
  );
}

const isTitleBox = (value: unknown): value is TitleBox => isFields(value) && isString(value['id']) && isNumber(value['w']) && isNumber(value['h']);

const CONSOLE_LEVELS: readonly string[] = ['log', 'info', 'warn', 'error'];

/** Checked by the host: everything from the frame is the film's to forge. */
export function isStageToHost(value: unknown): value is StageToHost {
  if (!isFields(value) || !isString(value['type'])) return false;
  const message = value as Fields & { type: StageToHost['type'] };
  switch (message.type) {
    case 'hello':
      return isNumber(message['version']);
    case 'pong':
      return true;
    case 'ready':
      return (
        isMeta(message['meta']) &&
        isNullable(message['score'], isScore) &&
        isNullable(message['narration'], isNarration) &&
        isNumber(message['loadMs']) &&
        isOptional(message['clips'], isClipSoundList)
      );
    case 'presented':
      return isNumber(message['seq']) && isNumber(message['t']) && isBoolean(message['ok']) && isNumber(message['ms']);
    case 'frame':
      return (
        isNumber(message['seq']) &&
        isNumber(message['t']) &&
        isString(message['svg']) &&
        isNumber(message['pw']) &&
        isNumber(message['ph']) &&
        isNumber(message['ms']) &&
        isOptional(message['under'], isBitmap) &&
        isOptional(message['clipLate'], isBoolean)
      );
    case 'frame-error':
      return isNumber(message['seq']) && isBoolean(message['hold']) && isBoolean(message['env']) && isString(message['message']);
    case 'console':
      return isString(message['level']) && CONSOLE_LEVELS.includes(message['level']) && isString(message['text']);
    case 'error':
      return (message['phase'] === 'load' || message['phase'] === 'render') && isString(message['message']) && isString(message['stack']);
    case 'navigating':
      return true;
    case 'texts':
      return isListOf(message['nodes'], isStageText) && (message['caption'] === undefined || message['caption'] === null || isStageCaption(message['caption']));
    case 'layers':
      return isLayersReport(message['report']);
    case 'looked':
      return (
        isNumber(message['seq']) &&
        isString(message['id']) &&
        isNullable(message['look'], isAskedLook) &&
        isListOf(message['lost'], isString)
      );
    case 'link':
      return isString(message['href']);
    case 'clip-sound':
      return isClipSoundList(message['own']);
    case 'titles':
      return isNullable(message['boxes'], (boxes: unknown): boxes is TitleBox[] => isListOf(boxes, isTitleBox));
    case 'typed':
      return isTyped(message['typed']);
    default: {
      const never: never = message.type;
      void never;
      return false;
    }
  }
}
