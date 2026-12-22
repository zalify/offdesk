/**
 * The canvas player clips every mask of a layer into one shape, as if all were "add" masks, and ignores mask opacity.
 * This replaces that step on the player's mask class (once, for every animation): add masks still form one clip,
 * while subtract, intersect and inverted masks each clip on their own (outside or inside their path), and a mask
 * below half opacity is off.
 */

interface Points {
  _length: number;
  v: number[][];
  i: number[][];
  o: number[][];
}
interface Matrix {
  applyToPointArray(x: number, y: number, z: number): number[];
  applyToTriplePoints(out: number[], into: number[], at: number[]): number[];
}
interface MaskProperty {
  k?: boolean;
  v: number;
  getValue(): void;
}
interface MaskedLayer {
  finalTransform: { mat: Matrix };
  canvasContext: CanvasRenderingContext2D;
  globalData: { renderer: { save(actually: boolean): void } };
}
interface MaskManager {
  hasMasks: boolean;
  element: MaskedLayer;
  masksProperties: { mode: string; inv?: boolean; o?: unknown }[];
  viewData: { v: Points }[];
  /** Each mask's opacity, made on its first frame. */
  opacities?: MaskProperty[];
}
export interface PropertyFactory {
  getProp(layer: MaskedLayer, data: unknown, kind: number, scale: number, container: MaskedLayer): MaskProperty;
}

const FAR = 100_000;

function trace(context: CanvasRenderingContext2D, matrix: Matrix, points: Points): void {
  const count = points._length;
  const first = points.v[0];
  if (count < 1 || !first) return;
  const start = matrix.applyToPointArray(first[0] ?? 0, first[1] ?? 0, 0);
  context.moveTo(start[0] ?? 0, start[1] ?? 0);
  for (let j = 1; j <= count; j++) {
    const to = j % count;
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = matrix.applyToTriplePoints(points.o[j - 1] ?? [0, 0], points.i[to] ?? [0, 0], points.v[to] ?? [0, 0]);
    context.bezierCurveTo(a, b, c, d, e, f);
  }
}

function drawMasks(this: MaskManager, factory: PropertyFactory): void {
  if (!this.hasMasks) return;
  const layer = this.element;
  const context = layer.canvasContext;
  const matrix = layer.finalTransform.mat;
  const masks = this.masksProperties;
  this.opacities ??= masks.map((mask) => factory.getProp(layer, mask.o ?? { a: 0, k: 100 }, 0, 0.01, layer));
  const joined: number[] = [];
  const apart: number[] = [];
  masks.forEach((mask, index) => {
    const opacity = this.opacities?.[index];
    if (opacity?.k) opacity.getValue();
    if (mask.mode === 'n') return;
    (mask.mode !== 's' && mask.mode !== 'i' && !mask.inv ? joined : apart).push(index);
  });
  const shown = (index: number): boolean => (this.opacities?.[index]?.v ?? 1) >= 0.5;
  layer.globalData.renderer.save(true);
  if (joined.length > 0) {
    context.beginPath();
    for (const index of joined) if (shown(index)) trace(context, matrix, this.viewData[index]!.v);
    context.clip();
  }
  for (const index of apart) {
    if (!shown(index)) continue;
    const mask = masks[index]!;
    const outside = (mask.mode === 's') !== !!mask.inv;
    context.beginPath();
    if (outside) context.rect(-FAR, -FAR, 2 * FAR, 2 * FAR);
    trace(context, matrix, this.viewData[index]!.v);
    context.clip(outside ? 'evenodd' : 'nonzero');
  }
}

let replaced = false;

/** Puts {@link drawMasks} on the mask class of the first layer that has masks; later animations share it. */
export function replaceMaskDrawing(layers: readonly unknown[], factory: PropertyFactory | null): void {
  if (replaced || !factory) return;
  const owner = layers.find((layer): layer is { maskManager: MaskManager } => typeof layer === 'object' && layer !== null && 'maskManager' in layer && !!layer.maskManager);
  if (!owner) return;
  replaced = true;
  const prototype = Object.getPrototypeOf(owner.maskManager) as { renderFrame: (this: MaskManager) => void };
  prototype.renderFrame = function (this: MaskManager) {
    drawMasks.call(this, factory);
  };
}
