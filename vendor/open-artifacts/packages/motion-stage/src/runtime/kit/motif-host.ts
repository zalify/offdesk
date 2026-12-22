import { injectScript } from '../modules.ts';
import type { Kit } from './index.ts';
import { MOTIF_NAMES, MOTIFS_GLOBAL } from './motif-names.ts';

/** A motif: called with its options (and, for some, a second argument), it gives what the scene draws with. */
export type Motif = (options?: unknown, more?: unknown) => unknown;
export type MotifSet = Record<string, Motif>;

/** What the stage gives the motifs' script. */
export interface MotifHost {
  /** The film's own kit. */
  film: Kit;
  /** The kit of the scene being brought up, while one is. */
  mounting(): Kit | null;
}

/** What the motifs' script leaves: given the stage, the names it draws and a way to make them in a scene's kit. */
export interface MotifMaker {
  names: readonly string[];
  make(where: () => Kit): MotifSet;
  /** The seconds at which the film's chapters were joined so far. */
  joins?(): number[];
}

export type MakeMotifs = (host: MotifHost) => MotifMaker;

const isMaker = (v: unknown): v is MotifMaker =>
  typeof v === 'object' && v !== null && Array.isArray(Reflect.get(v, 'names')) && typeof Reflect.get(v, 'make') === 'function';

/** The loaded film's motifs: null when its code names none. */
let inFilm: { maker: MotifMaker | null } | null = null;

/** The seconds at which the film's chapters were joined, or null when its code names no motifs. */
export function motifJoins(): number[] | null {
  if (inFilm === null) return null;
  return inFilm.maker?.joins?.() ?? [];
}

/** A film whose code names no motifs is loaded. */
export function forgetMotifs(): void {
  inFilm = null;
}

/**
 * Puts `kit.motifs` on the film's kit. Read from a scene's kit it makes motifs in that scene; read from the film's kit
 * it makes each one in the scene being brought up when it is called, so that a helper in shared code draws in the
 * scene that calls it. With no script (a page that sent none) every motif throws, so its scene fails and says why.
 */
export function installMotifs(kit: Kit, script: string | null, mounting: () => Kit | null): void {
  let maker: MotifMaker | null = null;
  let why = 'the motifs’ file did not load here, so no motif can be drawn';
  if (script !== null) {
    try {
      injectScript(script, 'motifs');
      const left: unknown = Reflect.get(window, MOTIFS_GLOBAL);
      if (typeof left !== 'function') throw new Error('its script left no maker');
      const made: unknown = Reflect.apply(left, undefined, [{ film: kit, mounting } satisfies MotifHost]);
      if (!isMaker(made)) throw new Error('its maker gave no motifs');
      maker = made;
    } catch (error) {
      why = 'the motifs could not start: ' + String(error instanceof Error ? error.message : error).slice(0, 300);
      console.error('kit.motifs: ' + why);
    } finally {
      Reflect.deleteProperty(window, MOTIFS_GLOBAL);
    }
  }
  inFilm = { maker };
  const missing = (): MotifSet =>
    Object.fromEntries(
      MOTIF_NAMES.map((name): [string, Motif] => [
        name,
        () => {
          throw new Error('kit.motifs.' + name + ': ' + why + '.');
        },
      ]),
    );
  let filmSet: MotifSet | null = null;
  const sceneSets = new WeakMap<Kit, MotifSet>();
  const make = (where: () => Kit, over: MotifSet | null): MotifSet => {
    const set: MotifSet = over ? Object.create(over) : {};
    return Object.assign(set, maker ? maker.make(where) : missing());
  };
  Object.defineProperty(kit, 'motifs', {
    configurable: true,
    // A film that sets kit.motifs keeps its own.
    set(value: unknown) {
      Object.defineProperty(this, 'motifs', { value, writable: true, configurable: true, enumerable: true });
    },
    get(this: Kit) {
      filmSet ??= make(() => mounting() ?? kit, null);
      if (this === kit || !Object.prototype.isPrototypeOf.call(kit, this)) return filmSet;
      let set = sceneSets.get(this);
      if (!set) {
        const scene = this;
        set = make(() => scene, filmSet);
        sceneSets.set(this, set);
      }
      return set;
    },
  });
}
