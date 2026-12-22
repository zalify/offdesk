/** Device pixels per CSS pixel the grid snaps its sizes to; at least 1. */
export let sheetPixelScale = 1;
export function setSheetPixelScale(devicePixelRatio: number): number {
  sheetPixelScale = Number.isFinite(devicePixelRatio) ? Math.max(1, devicePixelRatio) : 1;
  return sheetPixelScale;
}
export const toSheetPixels = (cssPixels: number): number => cssPixels * sheetPixelScale;
export const SHEET_PIXEL_EPSILON = 0.000001;
export const ceilSheetPixels = (cssPixels: number): number =>
  sheetPixelScale === 1 ? cssPixels : Math.ceil(toSheetPixels(cssPixels) - SHEET_PIXEL_EPSILON);
export const fromSheetPixels = (devicePixels: number): number => devicePixels / sheetPixelScale;
/** A computed length in CSS pixels as it reads at a text scale of 1. */
export const unscaleComputedPixels = (computed: string): string =>
  computed.endsWith('px') ? `${fromSheetPixels(Number.parseFloat(computed))}px` : computed;
/**
 * Measures how much larger the browser draws text than its CSS pixels say (a text-size setting), snaps the grid to it,
 * and sets `--sheet-text-scale` and `--sheet-text-scale-over-rem` for styles that size by it.
 */
export function measureSheetTextUnits(documentNode: Document) {
  let probe = documentNode.createElement('div');
  documentNode.body.append(probe);
  let scaleOf = (length: string): number => {
    Object.assign(probe.style, { lineHeight: length, textIndent: length });
    let computed = documentNode.defaultView?.getComputedStyle(probe);
    let scale = Number.parseFloat(computed?.lineHeight ?? '') / Number.parseFloat(computed?.textIndent ?? '');
    return Math.round(scale * 100) / 100;
  };
  let [pixelScale, remScale] = [scaleOf('100px'), scaleOf('10rem')];
  probe.remove();
  let textScale = setSheetPixelScale(pixelScale);
  if (textScale === 1) return;
  let { style } = documentNode.documentElement;
  style.setProperty('--sheet-text-scale', String(textScale));
  if (remScale > 1) style.setProperty('--sheet-text-scale-over-rem', String(Math.min(remScale, textScale)));
}
