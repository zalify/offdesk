/**
 * Snapshots take an animation's canvas as a PNG. Making one is slow, so it is made once for each frame the canvas
 * shows and kept until the canvas draws another.
 */

const pictures = new WeakMap<HTMLCanvasElement, string | null>();

/** The canvas is an animation's, and has drawn something new since its last picture. */
export function forgetAnimationPicture(canvas: HTMLCanvasElement): void {
  pictures.set(canvas, null);
}

/** The PNG of an animation canvas's frame, made now if need be; null for any other canvas. */
export function animationPicture(canvas: HTMLCanvasElement): string | null {
  if (!pictures.has(canvas)) return null;
  let picture = pictures.get(canvas) ?? null;
  if (picture === null) {
    picture = canvas.toDataURL('image/png');
    pictures.set(canvas, picture);
  }
  return picture;
}
