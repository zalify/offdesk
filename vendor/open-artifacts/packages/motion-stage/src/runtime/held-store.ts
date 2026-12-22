/** How a frame is taken, as far as it changes a picture of the stage: small clips, smoothed edges, the canvas read anew. */
export interface HeldLook {
  smallMedia?: boolean;
  smooth?: boolean;
  readFx?: boolean;
}

/** The pictures made one way share a key: the load's is the empty key. */
export const heldKey = (look: HeldLook): string => (look.smallMedia === true ? 'm' : '') + (look.smooth === true ? 's' : '') + (look.readFx === true ? 'r' : '');

/** Scale steps closer than this are the same scale. */
const SAME_SCALE = 1e-6;

/**
 * The pictures of each scene's end, kept by the way they were taken and the scale they were drawn at. A frame drawn
 * at a scale is laid over a picture drawn at that scale at least; a larger picture replaces a smaller one taken the
 * same way, never the other way round.
 */
export class HeldStore<P> {
  private readonly pictures = new Map<string, Map<string, { picture: P; scale: number }>>();
  private readonly failed = new Set<string>();
  /** The way the frame being taken now is drawn, or null between frames. */
  private pulling: string | null = null;

  /** Keeps `picture` of scene `from`, unless a picture taken the same way is as large already. */
  put(from: string, key: string, scale: number, picture: P): void {
    let own = this.pictures.get(from);
    if (!own) this.pictures.set(from, (own = new Map()));
    const had = own.get(key);
    if (!had || had.scale < scale - SAME_SCALE) own.set(key, { picture, scale });
  }

  /** Whether a picture of scene `from` taken this way is there, at any scale. */
  has(from: string, key: string): boolean {
    return this.pictures.get(from)?.has(key) === true;
  }

  /** Remembers that no picture of scene `from` could be made this way at this scale: a frame does not try it again. */
  fail(from: string, key: string, scale: number): void {
    this.failed.add(from + '\n' + key + '@' + scale);
  }

  /** Whether a frame at `scale` taken this way still needs a picture of scene `from` made. */
  due(from: string, key: string, scale: number): boolean {
    const had = this.pictures.get(from)?.get(key);
    if (had && had.scale >= scale - SAME_SCALE) return false;
    return !this.failed.has(from + '\n' + key + '@' + scale);
  }

  /** The frame being taken lays only pictures taken its own way; null puts the film back to playing. */
  pull(key: string | null): void {
    this.pulling = key;
  }

  /**
   * The picture laid over the entrance after scene `from`. While a frame is taken, only one taken its own way.
   * Otherwise the one the load made, or else the largest one taken in full: one with small clips or smoothed edges
   * would show through as play goes on.
   */
  pick(from: string): P | null {
    const own = this.pictures.get(from);
    if (!own) return null;
    if (this.pulling !== null) return own.get(this.pulling)?.picture ?? null;
    const loaded = own.get('');
    if (loaded) return loaded.picture;
    let best: { picture: P; scale: number } | null = null;
    for (const [key, made] of own) if (!/[ms]/.test(key) && (!best || made.scale > best.scale)) best = made;
    return best?.picture ?? null;
  }
}
