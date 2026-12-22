import {
  DEFAULT_ENTER_SECONDS,
  enterLook,
  enterProgress,
  enterSeconds,
  isSceneEnterKind,
  type SceneEnter,
  type SceneEnterKind,
  type SceneFault,
  type SceneFaultWhen,
  type SharedFault,
} from '@openartifactsai/motion-core';
import { pickedEntrance, playedPieces, type PlayedPiece } from '../recut.ts';
import type { RenderMode, SceneEntrance, SceneReport } from '../../protocol.ts';
import type { Kit } from '../kit/index.ts';
import { sceneSeed } from '../kit/random.ts';
import { inkOn } from './card.ts';
import { sceneFault, type RunningModule } from './faults.ts';
import { readScenes, sharedNumber, sharedParts } from './read.ts';
import type { SceneEntry } from './read.ts';
import { giveSeam, type Arrival } from './seams.ts';
import { timedSceneText, TUNED_MODULE } from '@openartifactsai/motion-core';
import { cameraEffects } from '../kit/lens-effects.ts';
import { controlTime, parameters, sceneEffects, tuneMath } from '../kit/controls.ts';
import { SceneImports } from './imported.ts';
import { scopedKit } from './scoped.ts';
import type { Mounting } from './scoped.ts';

/** Outlines a rough scene's box as pen strokes; gives back the pen that draws them again after each render. */
export type Sketcher = (box: HTMLElement, id: string) => () => void;

export interface SceneSystem {
  /** Runs a js module with `kit` in reach (`own`: strict, in a scope of its own); gives back what it threw, or null. */
  run(name: string, kit: Kit, own: boolean): unknown;
  reseed(seed: number): void;
  /** The line the page gave for what the last module run threw, or null. */
  thrownAt?(): number | null;
  /** Hears what deferred code throws while the film loads. */
  late(handler: ((error: unknown) => void) | null): void;
  now(): number;
  /** Gives the fx canvas its own width again; done by the film it would count as a touch of the canvas. */
  resetFx(): void;
  /** This viewer gets narration. */
  voice: boolean;
  /** Told each scene's box once the scene has come up. */
  box(node: HTMLElement): void;
  sketch: Sketcher | null;
  mode(): RenderMode;
  /** Told, as a scene's module is about to run, whose code it is: the scene's id, or null for a shared module or the score. */
  scene?(id: string | null): void;
  /** The music variation picked by hand: 1 is score.js's own. */
  take?(): number;
  /** Given the picked variation's score once its module has run; null when it wrote none. */
  taken?(take: number, write: ((builder: unknown) => void) | null): void;
}

export interface SceneApi {
  scene(id: unknown, definition: unknown): void;
  score(write: unknown): void;
  narration(speak: unknown): void;
  scenes(): SceneCut;
}

/** A moment the stage holds a picture of: the last of scene `from`, whose next scene comes on over it. */
export interface HeldNeed {
  from: string;
  /** Film time, just before the next scene starts. */
  t: number;
}

/** What the stage does with entrances: the pictures to make, where to put them, and which entrance is on show. */
export interface SceneEntrances {
  needs(): HeldNeed[];
  /** The picture to make for the entrance on show at film time `t`, or null. */
  needAt(t: number): HeldNeed | null;
  /** Where the stage finds the picture of scene `from` that the scene after it comes on over; null: it cuts in. */
  use(pick: (from: string) => HTMLImageElement | null): void;
  /** The entrance on show at film time `t`, or null. */
  at(t: number): SceneEntrance | null;
  all(): SceneEntrance[];
}

/** What `kit.scenes()` gives the film to set as window.CUT. */
export interface SceneCut {
  width: number;
  height: number;
  fps: number;
  duration: number;
  background: string;
  chapters: Array<{ t: number; label: string }>;
  speed?: number;
  init(): Promise<void>;
  render(t: number): unknown;
  score?: (builder: unknown) => void;
  narration?: unknown;
}

interface SceneDefinition {
  init: ((kit: Kit) => unknown) | null;
  render: (t: number, kit: Kit) => unknown;
  rough: boolean;
}

// Of the 20 s the page gives a film to load, 15 are for the scenes' inits; one may take 5 at most, and never what is kept for those after it.
const LOAD_MS = 15000;
const MOST_MS = 5000;
const KEPT_MS = 250;
const LATE = 'a timer, a listener or an unawaited promise threw while the film loaded: ';

const sceneFile = (id: string): string => 'scene-' + id + '.js';
/** The picture of a scene's end is taken this long before it, so it is the scene's own last frame. */
const HELD_BEFORE_S = 1 / 240;


function words(error: unknown): string {
  try {
    const message = error instanceof Error ? error.message : error;
    return String(message || error || 'error').slice(0, 300);
  } catch {
    return 'error';
  }
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  value !== null && (typeof value === 'object' || typeof value === 'function') && typeof Reflect.get(value, 'then') === 'function';

function definitionOf(given: unknown): SceneDefinition | null {
  if (given === null || typeof given !== 'object') return null;
  const render: unknown = Reflect.get(given, 'render');
  const init: unknown = Reflect.get(given, 'init');
  if (typeof render !== 'function') return null;
  return {
    render: (t, kit) => Reflect.apply(render, given, [t, kit]),
    init: typeof init === 'function' ? (kit) => Reflect.apply(init, given, [kit]) : null,
    rough: Reflect.get(given, 'rough') === true,
  };
}

/** What installing scenes gives the load: the kit's scene calls, each scene's state, and the entrances between them. */
export interface InstalledScenes {
  api: SceneApi;
  states: () => SceneReport[] | null;
  entrances: SceneEntrances;
  /** The kit of the scene being brought up (its module running, or its init), while one is. */
  mounting: () => Kit | null;
}

/** A film written one scene at a time. Adds kit.scene, kit.scenes, kit.score and kit.narration. */
export function installScenes(kit: Kit, sys: SceneSystem): InstalledScenes {
  type ById<T> = Map<string, T>;
  const said = new Set<string>();
  const greys = new WeakSet<HTMLElement>();
  const drawCamera = cameraEffects(kit);
  tuneMath(kit);
  const definitions: ById<SceneDefinition> = new Map();
  /** Why each scene that failed did, and the shared module that had failed first by then. */
  const faults = new Map<string, { why: SceneFault; first: SharedFault | null }>();
  let firstShared: SharedFault | null = null;
  const kits: ById<Kit> = new Map(),
    pens: ById<() => void> = new Map();
  const boxes: ById<HTMLElement> = new Map(),
    cards: ById<HTMLElement> = new Map();
  let list: SceneEntry[] | null = null,
    open: string | null = null;
  let mounting: Mounting | null = null,
    mountingKit: Kit | null = null;
  const faultIn = (error: unknown, when: SceneFaultWhen, own: RunningModule): SceneFault =>
    sceneFault(error, when, own, {
      thrownLine: sys.thrownAt?.() ?? null,
      lines: (name) => (kit.module(name) ?? '').split('\n').length,
      sceneNumber: (id) => (list?.findIndex((scene) => scene.id === id) ?? -1) + 1,
    });
  let scoreWrite: ((builder: unknown, times: Record<string, number>) => void) | null = null;
  const writtenScore = (): typeof scoreWrite => scoreWrite;
  let speak: ((times: Record<string, number>) => unknown) | null = null;
  let shown: HTMLElement | null = null;
  let ground = '#ffffff';
  let rough = false;
  let frames = 0;
  let toned: { filter: string; round: string } | null = null;
  /** The scenes as pieces (a scene split by hand is several), each piece's entrance (null: a cut), and where each starts. */
  let imports: SceneImports | null = null;
  let alias: string | null = null;
  const seedIds = new Map<string, string>();
  let runs: PlayedPiece[] = [];
  let ins: Array<{ kind: SceneEnterKind; dur: number } | null> = [];
  let begins: number[] = [];
  /** The drawings scenes arrive by, by the arriving piece. */
  const arrivals = new Map<string, Arrival>();
  let held: (from: string) => HTMLImageElement | null = () => null;
  /** The held picture on the stage, and what a push moved: [node, its own translate, its priority]. */
  let laid: HTMLImageElement | null = null;
  let pushed: Array<[HTMLElement, string, string]> = [];

  // Logged once per scene and kind of fault: a message may hold the time, and render runs every frame.
  const tell = (id: string, when: string, error: unknown): void => {
    if (said.has(id + when)) return;
    said.add(id + when);
    console.error('scene ' + id + ': ' + words(error));
  };
  // A scene's randomness follows from its id and its own clock, never from the scenes round it.
  const seed = (id: string, t: number): void => sys.reseed(sceneSeed(seedIds.get(id) ?? id, t * 1000));
  const box = (): HTMLElement => kit.el('div', { style: 'position:absolute;inset:0;overflow:hidden;isolation:isolate' });
  const sketching = (): boolean => sys.mode() === 'rough';

  /*
   * While a greyed box is on show, one filter on the stage greys the ground, the box, the canvas and what shared.js
   * put beside them alike, and a snapshot carries it. #film-root takes the ground's grey meanwhile, where that can
   * be told, so no hairline of colour shows round the stage.
   */
  const tone = (): void => {
    const on = !!shown && greys.has(shown) && sketching();
    if (on === (toned !== null)) return;
    const root = kit.stage.parentElement;
    if (on) toned = { filter: kit.stage.style.filter, round: root?.style.background ?? '' };
    kit.stage.style.filter = on ? 'grayscale(1)' : (toned?.filter ?? '');
    if (root) {
      const grey = greyGround();
      if (grey !== null) root.style.background = on ? `rgb(${grey}, ${grey}, ${grey})` : (toned?.round ?? '');
    }
    if (!on) toned = null;
  };
  const greyGround = (): number | null => {
    const context = kit.fx;
    const before = context.fillStyle;
    context.fillStyle = '#ffffff';
    context.fillStyle = ground;
    const light = String(context.fillStyle);
    context.fillStyle = '#000000';
    context.fillStyle = ground;
    const dark = String(context.fillStyle);
    context.fillStyle = before;
    const found = light === dark ? /^#(..)(..)(..)$/.exec(light) : null;
    if (!found) return null;
    const [r, g, b] = [found[1], found[2], found[3]].map((hex) => parseInt(hex ?? '0', 16));
    return Math.round(0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0));
  };
  const grey = (node: HTMLElement): HTMLElement => {
    greys.add(node);
    tone();
    return node;
  };
  const show = (node: HTMLElement): void => {
    if (shown === node) {
      tone();
      return;
    }
    shown?.remove();
    // A scene may have taken the canvas into its box.
    if (kit.fxCanvas.parentNode !== kit.stage) kit.stage.appendChild(kit.fxCanvas);
    kit.stage.insertBefore(node, kit.fxCanvas);
    shown = node;
    tone();
  };
  const card = (scene: SceneEntry): HTMLElement => {
    // Every film's stage is "rough" until its last write, so only a scene that says rough: true marks a rough cut.
    const greyed = rough && sketching() && (list ?? []).some((each) => definitions.get(each.id)?.rough === true);
    const key = scene.id + (greyed ? ':grey' : '');
    const made = cards.get(key);
    if (made) return made;
    const node = greyed ? grey(box()) : box();
    node.appendChild(
      kit.el('div', {
        text: scene.name,
        style: `position:absolute;inset:0;display:grid;place-content:center;text-align:center;padding:0 8%;font:500 ${Math.round(kit.H / 19)}px ${kit.fonts.sans};color:${inkOn(kit.fx, ground, greyed)}`,
      }),
    );
    cards.set(key, node);
    return node;
  };
  // After the first throw of deferred code, init is waited for only a little longer: long enough for what else the same fault throws to fall to this scene.
  const hurry = (me: Mounting): void => {
    if (me.no && !me.soon) {
      const no = me.no;
      const late = me.late;
      me.soon = setTimeout(() => no(late?.error), KEPT_MS);
    }
  };
  const within = (returned: unknown, ms: number, me: Mounting): unknown => {
    if (!isThenable(returned)) return returned;
    const why = 'init was cut off after ' + (ms / 1000).toFixed(2) + ' s' + (ms < MOST_MS ? ', when the film’s time to load ran out' : '');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cut = new Promise<never>((_, no) => {
      me.no = no;
      if (me.late) hurry(me);
      timer = setTimeout(() => no(new Error(why + (document.hidden === true ? ' (this tab was in the background)' : ''))), ms);
    });
    return Promise.race([returned, cut]).finally(() => {
      clearTimeout(timer);
      if (me.soon) clearTimeout(me.soon);
      me.no = null;
    });
  };
  // The scene's box is on the stage while it loads, so init can measure. A scene that fails leaves nothing behind.
  const mount = async (scene: SceneEntry, start: number, times: Readonly<Record<string, number>>, ms: number): Promise<void> => {
    const me: Mounting = { late: null, no: null, soon: 0, gone: false };
    mounting = me;
    const stage = box();
    controlTime(kit, scene.id, 0);
    let scoped = scopedKit(kit, stage, start, scene.dur, me, sys.run);
    Object.assign(
      scoped,
      parameters(() => kit, scene.id),
    );
    giveSeam(scoped, {
      before() {
        const k = runs.findIndex((piece) => piece.id === scene.id);
        const piece = runs[k];
        const last = runs[k - 1];
        if (!piece || !last || ins[k] || !piece.start || !last.end) return null;
        return { id: last.id, from: piece.a0 - start };
      },
      arrive(arrival) {
        if (arrivals.has(scene.id)) return false;
        arrivals.set(scene.id, arrival);
        return true;
      },
    });
    const typed = kit.typing.times.length;
    let when: SceneFaultWhen = 'read';
    let unnamed = false;
    const fail = (error: unknown): void => {
      mounting = null;
      mountingKit = null;
      me.gone = true;
      kit.typing.times.length = typed;
      tell(scene.id, 'load', error);
      const own: RunningModule = { name: sceneFile(scene.id), in: 'scene', n: (list?.indexOf(scene) ?? -1) + 1 };
      const late = me.late !== null && me.late.error === error;
      faults.set(scene.id, { why: unnamed ? { kind: 'unnamed' } : faultIn(error, late ? 'later' : when, own), first: firstShared });
      if (me.late && me.late.error !== error) console.error(LATE + words(me.late.error));
    };
    sys.resetFx();
    show(stage);
    seed(scene.id, 0);
    imports?.activate();
    try {
      const guest = imports?.forScene(scene.id, scoped, start, times);
      if (guest) {
        scoped = guest.kit;
        guest.open();
        seedIds.set(scene.id, guest.original);
        seed(scene.id, 0);
        alias = guest.original;
      }
    } catch (error) {
      return fail(error);
    }
    mountingKit = scoped;
    open = scene.id;
    sys.scene?.(scene.id);
    const thrown = sys.run(sceneFile(scene.id), scoped, true);
    alias = null;
    open = null;
    sys.scene?.(null);
    if (thrown) return fail(thrown);
    const definition = definitions.get(scene.id);
    if (!definition) {
      unnamed = true;
      return fail("the module must call kit.scene('" + scene.id + "', { render(t, kit) { … } })");
    }
    try {
      when = 'init';
      if (definition.rough) grey(stage);
      if (definition.init) await within(definition.init(scoped), ms, me);
      when = 'render';
      // Its first frame is tried, so a render that can never draw is a scene that failed. A promise is not waited for.
      seed(scene.id, 0);
      drawCamera.begin(scene.id, seedIds.get(scene.id) ?? scene.id, scene.dur, 0);
      const first = definition.render(0, scoped);
      if (isThenable(first)) first.then(undefined, () => undefined);
      if (me.late) throw me.late.error;
      if (definition.rough && sys.sketch) {
        const pen = sys.sketch(stage, scene.id);
        pens.set(scene.id, pen);
        if (sketching()) pen();
      }
      boxes.set(scene.id, stage);
      kits.set(scene.id, scoped);
      mounting = null;
      mountingKit = null;
      sys.box(stage);
    } catch (error) {
      fail(error);
    }
  };

  /** Both pieces are drawn by a scene that loaded and is not a sketch. */
  const drawn = (piece: PlayedPiece): boolean => boxes.has(piece.of) && definitions.get(piece.of)?.rough !== true;
  /** How far into its entrance piece i is at its own time `local`, or null when it is not coming on. */
  const entering = (i: number, local: number): { from: string; kind: SceneEnterKind; k: number } | null => {
    const e = ins[i];
    const piece = runs[i];
    const before = runs[i - 1];
    if (!e || !piece || !before || !(local < e.dur) || local < 0 || !drawn(piece) || !drawn(before)) return null;
    return { from: before.id, kind: e.kind, k: enterProgress(local / e.dur) };
  };
  const unpush = (): void => {
    for (const [node, translate, priority] of pushed) node.style.setProperty('translate', translate, priority);
    pushed = [];
  };
  // The picture goes on the stage itself, above the canvas and under the captions; what a person laid on the film stays above it.
  const lay = (e: { from: string; kind: SceneEnterKind; k: number } | null, node: HTMLElement | null): void => {
    const picture = e ? held(e.from) : null;
    unpush();
    if (laid && laid !== picture) laid.remove();
    laid = picture;
    if (!picture || !e) return;
    let caption: Element | null = null;
    for (let c = kit.stage.lastElementChild; c && !caption; c = c.previousElementSibling) if (c.classList.contains('film-caption')) caption = c;
    let next = picture.nextElementSibling;
    while (next && next !== caption && next.hasAttribute('data-film-placed')) next = next.nextElementSibling;
    if (picture.parentNode !== kit.stage || next !== caption) kit.stage.insertBefore(picture, caption);
    const look = enterLook(e.kind, e.k, kit.W, kit.H);
    picture.style.setProperty('opacity', String(look.opacity), 'important');
    picture.style.setProperty('clip-path', look.clipPath, 'important');
    picture.style.setProperty('translate', look.translate, 'important');
    if (look.incoming === null || !node) return;
    for (const moved of kit.fxCanvas.parentNode === kit.stage ? [node, kit.fxCanvas] : [node]) {
      pushed.push([moved, moved.style.getPropertyValue('translate'), moved.style.getPropertyPriority('translate')]);
      moved.style.setProperty('translate', look.incoming, 'important');
    }
  };
  const entrance = (i: number): SceneEntrance | null => {
    const e = ins[i];
    const piece = runs[i];
    const before = runs[i - 1];
    if (!e || !piece || !before) return null;
    return { from: before.id, to: piece.id, at: begins[i] ?? 0, kind: e.kind, dur: e.dur, held: held(before.id) !== null };
  };
  // The picture is keyed by the piece it shows, so two pieces of one scene never share one.
  const need = (i: number): HeldNeed | null => {
    const before = runs[i - 1];
    const piece = runs[i];
    return ins[i] && before && piece && boxes.has(before.of) && boxes.has(piece.of)
      ? { from: before.id, t: Math.max(0, before.a0 + before.nat - HELD_BEFORE_S) }
      : null;
  };
  /** The arrival of piece `k`, where both sides of its seam play and the piece before has time for it. */
  const arrivalOf = (k: number): Arrival | null => {
    const piece = runs[k];
    const last = runs[k - 1];
    const arrival = piece ? arrivals.get(piece.id) : undefined;
    if (!arrival || !piece || !last || arrival.from !== last.id || ins[k] || !piece.start || !last.end || !drawn(piece) || !drawn(last)) return null;
    return last.nat >= arrival.lead - 1e-6 && piece.nat >= arrival.end - 1e-6 ? arrival : null;
  };
  // Leave an arrival's own framing intact. The effect eases out on the approach and back in afterwards.
  const roomForCamera = (k: number, t: number): number => {
    const left = arrivalOf(k),
      right = arrivalOf(k + 1);
    const elapsed = t - (begins[k] ?? 0);
    const remaining = (runs[k]?.nat ?? 0) - elapsed;
    return Math.min(left ? elapsed - left.end : Infinity, right ? remaining - right.lead : Infinity);
  };
  /** Draws the arrival under way at film time `t`: the next piece's over the end of this one, or this one's own. */
  const arriveAt = (t: number): void => {
    const k = showing(t);
    const local = t - (begins[k] ?? 0);
    const nat = runs[k]?.nat ?? 0;
    const next = arrivalOf(k + 1);
    const own = arrivalOf(k);
    if (next && local - nat >= -next.lead) next.draw(Math.min(local - nat, -1e-6));
    else if (own && local < own.end) own.draw(Math.max(0, local));
  };
  const showing = (t: number): number => {
    let i = 0;
    for (let k = 1; k < begins.length; k++) {
      const start = begins[k]!;
      if (start <= t && (begins[i]! > t || start > begins[i]!)) i = k;
    }
    return i;
  };
  const entrances: SceneEntrances = {
    needs: () => ins.flatMap((_, i) => need(i) ?? []),
    needAt(t) {
      const i = showing(t);
      return entering(i, t - (begins[i] ?? 0)) ? need(i) : null;
    },
    use(pick) {
      held = pick;
    },
    at(t) {
      const i = showing(t);
      return entering(i, t - (begins[i] ?? 0)) ? entrance(i) : null;
    },
    all: () => ins.flatMap((_, i) => entrance(i) ?? []),
  };

  const api: SceneApi = {
    scene(id, given) {
      if (open === null || (id !== open && id !== alias)) {
        console.warn('kit.scene: ' + String(id).slice(0, 40) + ' is not this module’s own scene; ignored');
        return;
      }
      const definition = definitionOf(given);
      if (definition) definitions.set(open, definition);
    },
    score(write) {
      if (typeof write === 'function') scoreWrite = (builder, times) => Reflect.apply(write, undefined, [builder, times]);
    },
    narration(given) {
      if (typeof given === 'function') speak = (times) => Reflect.apply(given, undefined, [times]);
    },
    scenes() {
      return scenesCut();
    },
  };

  const blank = (init: () => Promise<void>): SceneCut => ({
    width: 1920,
    height: 1080,
    fps: 60,
    duration: 1,
    background: '#ffffff',
    chapters: [],
    init,
    render: () => undefined,
  });

  const scenesCut = (): SceneCut => {
    const text = kit.module('scenes.json');
    // The script may reach the page ahead of the list, whose arrival loads the film again.
    if (text === null) {
      console.warn('kit.scenes: no modules/scenes.json yet');
      return blank(async () => undefined);
    }
    let record;
    try {
      record = readScenes(timedSceneText(text, kit.module(TUNED_MODULE)));
    } catch (error) {
      // Thrown from init, which the stage calls itself: of what a script throws as it is read, a browser may pass on no more than "Script error."
      return blank(async () => {
        throw error;
      });
    }
    const scenes = record.scenes;
    list = scenes;
    for (const label of record.odd)
      console.warn(`scenes.json: ${label} cuts in. An "enter" is one of fade, push, wipe or iris, or {"kind", "dur"} with dur in seconds (above 0, up to 1.5).`);
    if (scenes[0]?.enter) console.warn('scenes.json: scene 1 has no scene before it, so its "enter" does nothing');
    // A person's pick in recut.json comes before the film's own entrance. A piece of a scene split by hand cuts in
    // from the piece before it unless a person picked otherwise. A piece cuts in when the end of the piece before it,
    // or its own start, is not played (hidden, or trimmed off).
    const recutText = kit.module('recut.json');
    runs = playedPieces(scenes, recutText);
    const entranceOf = (piece: PlayedPiece): SceneEnter | null => {
      const own = piece.id === piece.of ? (scenes.find((scene) => scene.id === piece.id)?.enter ?? null) : null;
      const picked = pickedEntrance(piece.id, own?.kind ?? 'cut', recutText);
      if (picked === null) return own;
      return isSceneEnterKind(picked) ? { kind: picked, dur: own?.dur ?? DEFAULT_ENTER_SECONDS } : null;
    };
    ins = runs.map((piece, i) => {
      const before = runs[i - 1];
      const enter = entranceOf(piece);
      const dur = before && enter && before.end && piece.start ? enterSeconds(enter, before.nat, piece.nat) : 0;
      return dur > 0 && enter ? { kind: enter.kind, dur } : null;
    });
    ground = record.background;
    rough = record.stage === 'rough';
    const starts: number[] = [];
    const times: Record<string, number> = Object.create(null);
    let end = 0;
    for (const scene of scenes) {
      starts.push(end);
      times[scene.id] = end;
      end += scene.dur;
    }
    times['END'] = end;
    begins = runs.map((piece) => piece.a0);
    arrivals.clear();
    const cut: SceneCut = {
      width: record.width,
      height: record.height,
      fps: record.fps,
      duration: end,
      background: ground,
      chapters: scenes.map((scene, i) => ({ t: starts[i] ?? 0, label: scene.name })),
      ...(record.speed !== undefined ? { speed: record.speed } : {}),
      async init() {
        const have = kit.modules();
        if (have.some((n) => n.startsWith('scene-') && kit.module(n)?.startsWith('kit.from('))) {
          imports = new SceneImports(kit, sys);
          imports.begin();
        }
        const css = kit.module('base.css');
        const began = sys.now();
        let unwritten = scenes.filter((scene) => have.includes(sceneFile(scene.id))).length;
        // The first thing deferred code throws is put down to the scene being brought up; the rest is logged. Either way the film comes up.
        sys.late((error) => {
          if (!mounting || mounting.late) {
            console.error(LATE + words(error));
            return;
          }
          mounting.late = { error: error || new Error('error') };
          hurry(mounting);
        });
        faults.clear();
        firstShared = null;
        const aside = (name: string): void => {
          const thrown = have.includes(name) ? sys.run(name, kit, true) : null;
          if (!thrown) return;
          console.error(name + ': ' + words(thrown));
          const number = sharedNumber(name);
          if (number === null || firstShared !== null) return;
          const n = number === 'main' ? undefined : number;
          firstShared = { ...(n === undefined ? {} : { n }), why: faultIn(thrown, 'read', { name, in: 'shared', ...(n === undefined ? {} : { n }) }) };
        };
        if (css !== null) kit.css(css);
        sys.scene?.(null);
        aside('shared.js');
        // Then each shared-<n>-<thing>.js, in number order, each with a seed of its own.
        const shared = sharedParts(have);
        for (const name of shared.skipped) console.warn(name + ': not run; only modules named shared-<n>-<thing>.js run after shared.js');
        for (const name of shared.run) {
          seed(name, 0);
          aside(name);
        }
        imports?.mark();
        for (const [i, scene] of scenes.entries()) {
          if (!have.includes(sceneFile(scene.id))) continue;
          unwritten--;
          await mount(scene, starts[i] ?? 0, times, Math.max(KEPT_MS, Math.min(MOST_MS, LOAD_MS - (sys.now() - began) - KEPT_MS * unwritten)));
        }
        imports?.activate();
        // A picked variation gets the times as score.js was given them, whatever score.js does to its own.
        const takeTimes: Record<string, number> = Object.assign(Object.create(null), times);
        seed('score.js', 0);
        aside('score.js');
        const write = scoreWrite;
        if (write)
          cut.score = (builder) => {
            seed('score.js', 0);
            write(builder, times);
          };
        const take = sys.take?.() ?? 1;
        const takeModule = `score-${take}.js`;
        if (take > 1 && have.includes(takeModule)) {
          scoreWrite = null;
          seed(takeModule, 0);
          aside(takeModule);
          const variation = writtenScore();
          scoreWrite = write;
          sys.taken?.(
            take,
            variation === null
              ? null
              : (builder) => {
                  seed(takeModule, 0);
                  variation(builder, takeTimes);
                },
          );
        }
        if (sys.voice) {
          // narration.js gets a copy of the times, and a kit.score call it makes is undone: the score is the same with the voice or without it.
          const kept = scoreWrite;
          aside('narration.js');
          let lines: unknown = null;
          try {
            lines = speak ? speak({ ...times }) : null;
          } catch (error) {
            console.error('narration.js: ' + words(error));
          }
          scoreWrite = kept;
          if (lines) cut.narration = lines;
        }
      },
      render(t) {
        let i = 0;
        while (i + 1 < scenes.length && t >= (starts[i + 1] ?? Infinity)) i++;
        const scene = scenes[i];
        if (!scene) return undefined;
        const start = starts[i] ?? 0;
        const frame = ++frames;
        // The one canvas starts every frame blank and in its default state, so nothing one scene sets on kit.fx reaches another.
        sys.resetFx();
        const sceneBox = boxes.get(scene.id);
        const definition = definitions.get(scene.id);
        const sceneKit = kits.get(scene.id);
        imports?.activate(sceneKit ? scene.id : undefined);
        // What a push moved stands where the scene put it while the scene draws, so what it measures is its own.
        unpush();
        drawCamera.clear();
        if (!sceneBox || !definition || !sceneKit) {
          lay(null, null);
          return show(card(scene));
        }
        show(sceneBox);
        controlTime(kit, scene.id, t - start);
        const at = showing(t);
        drawCamera.begin(scene.id, seedIds.get(scene.id) ?? scene.id, scene.dur, roomForCamera(at, t));
        seed(scene.id, t - start);
        // A fault shows the card for this frame alone: a frame follows from t, never from the frames before it.
        const fail = (error: unknown): void => {
          tell(scene.id, 'render', error);
          if (frame !== frames) return;
          sys.resetFx();
          lay(null, null);
          show(card(scene));
        };
        // The piece before, held as a picture, laid over this one as it comes on.
        const enter = (): void => {
          try {
            arriveAt(t);
          } catch (error) {
            console.error('kit.scene ' + scene.id + ': the drawing that brings on the next scene failed: ' + words(error));
          }
          lay(entering(at, t - (begins[at] ?? 0)), sceneBox);
        };
        try {
          const drawn = definition.render(t - start, sceneKit);
          if (!isThenable(drawn)) drawCamera.apply(sceneBox, t - start);
          const pen = sketching() ? pens.get(scene.id) : undefined;
          // At once, and again when a promise settles: the browser may paint in between.
          pen?.();
          enter();
          if (isThenable(drawn))
            return Promise.resolve(drawn)
              .then(pen ? () => pen() : undefined)
              .then(() => {
                if (frame === frames) enter();
              })
              .then(undefined, fail);
          return drawn;
        } catch (error) {
          fail(error);
          return undefined;
        }
      },
    };
    return cut;
  };

  const states = (): SceneReport[] | null => {
    if (!list) return null;
    const have = kit.modules();
    return list.map((scene): SceneReport => {
      const state = !have.includes(sceneFile(scene.id)) ? 'todo' : !boxes.has(scene.id) ? 'failed' : definitions.get(scene.id)?.rough ? 'rough' : 'final';
      const fault = state === 'failed' ? faults.get(scene.id) : undefined;
      const effects = state === 'final' || state === 'rough' ? sceneEffects(kit, scene.id) : [];
      if (fault === undefined) return { id: scene.id, state, ...(effects.length && { effects }) };
      return { id: scene.id, state, why: fault.why, ...(fault.first === null ? {} : { first: fault.first }) };
    });
  };

  return { api, states, entrances, mounting: () => mountingKit };
}
