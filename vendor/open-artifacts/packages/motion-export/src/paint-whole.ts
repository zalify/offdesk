type Context2d = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Covers the whole canvas with one frame, scaled to the canvas, over `backdrop` (a colour) or over nothing. */
export function paintWhole(context: Context2d, image: CanvasImageSource | null, backdrop: string | null): void {
  const { width, height } = context.canvas;
  if (backdrop === null) {
    context.clearRect(0, 0, width, height);
  } else {
    context.fillStyle = backdrop;
    context.fillRect(0, 0, width, height);
  }
  if (image !== null) context.drawImage(image, 0, 0, width, height);
}
