/** Is `value` an instance of the browser class named `name` (absent outside a browser)? */
function isA(value: object, name: string): boolean {
  const made: unknown = (globalThis as Record<string, unknown>)[name];
  return typeof made === 'function' && value instanceof made;
}

const sizeOf = (w: unknown, h: unknown): readonly [number, number] | null =>
  typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0 ? [w, h] : null;

/**
 * The size of a picture a shader can read: a canvas (an `OffscreenCanvas` too), an `ImageBitmap`, or an image that has
 * loaded. Anything else, or one with no pixels, gives null.
 */
export function pictureSize(value: unknown): readonly [number, number] | null {
  if (typeof value !== 'object' || value === null) return null;
  if (isA(value, 'HTMLImageElement')) {
    const image = value as HTMLImageElement;
    return image.complete ? sizeOf(image.naturalWidth, image.naturalHeight) : null;
  }
  if (isA(value, 'HTMLCanvasElement') || isA(value, 'OffscreenCanvas') || isA(value, 'ImageBitmap')) {
    const surface = value as { width: unknown; height: unknown };
    return sizeOf(surface.width, surface.height);
  }
  return null;
}

const ids = new WeakMap<object, number>();
let lastId = 0;

/** A number that stays with one picture object for as long as it lives. */
export function pictureId(picture: object): number {
  let id = ids.get(picture);
  if (id === undefined) {
    id = ++lastId;
    ids.set(picture, id);
  }
  return id;
}
