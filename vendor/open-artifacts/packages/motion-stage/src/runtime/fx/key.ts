/**
 * What a step is drawn from, as text: a step whose text is the same as when the picture was last drawn needs no
 * draw. Functions are left out. A thing that is not plain data (a canvas, a path) is told by identity, and counts as
 * changed every frame unless `stable` says it cannot change (a decoded picture, or one marked still).
 */
export interface KeyContext {
  frame: number;
  idOf(thing: object): number;
  stable(thing: object): boolean;
}

export function stepKey(value: unknown, context: KeyContext): string {
  try {
    return (
      JSON.stringify(value, (_name, item: unknown) => {
        if (typeof item === 'function') return undefined;
        if (typeof item === 'number' && !Number.isFinite(item)) return String(item);
        if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
        if (ArrayBuffer.isView(item)) return item instanceof DataView ? '@view' : Array.from(item as Float64Array);
        const proto: unknown = Object.getPrototypeOf(item);
        if (proto === Object.prototype || proto === null) return item;
        return '@' + context.idOf(item) + (context.stable(item) ? '' : ':' + context.frame);
      }) ?? ''
    );
  } catch {
    return '@loop:' + context.frame;
  }
}
