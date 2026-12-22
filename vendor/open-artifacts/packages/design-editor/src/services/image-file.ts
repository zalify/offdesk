import { uiText } from '../i18n/locale.ts';
import { maybeSession } from './session.ts';
import { toast } from '@openartifactsai/ui';

const GIF_LIMIT = 2 * 1024 * 1024;
const DEFAULT_LIMIT = 32 * 1024 * 1024;
export const ALT_LIMIT = 500;

/** Said when an SVG file can't be drawn as a picture, or its drawing reaches outside it (embedded web content). */
export const SVG_UNREADABLE = uiText('This SVG couldn\u2019t be read as an image. Try a PNG or JPEG instead.');
/** Said when an SVG file doesn't draw within {@link SVG_READ_MS}. */
export const SVG_SLOW = uiText('Reading this SVG took too long. Try a PNG or JPEG instead.');
/** How long an SVG file may take to draw. */
const SVG_READ_MS = 20_000;

function isSvgFile(file: Blob): boolean {
  return file.type.split(';')[0]!.trim().toLowerCase() === 'image/svg+xml';
}

/**
 * Why an SVG file can't be placed: it doesn't draw, draws too slowly, or
 * draws what a page can't read back (a canvas it is drawn on is tainted).
 * Null when it reads as a picture.
 */
async function svgRefusal(file: Blob): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    const drawn = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(SVG_SLOW), SVG_READ_MS);
      image.onload = () => {
        clearTimeout(timer);
        resolve(null);
      };
      image.onerror = () => {
        clearTimeout(timer);
        resolve(SVG_UNREADABLE);
      };
      image.src = url;
    });
    if (drawn) return drawn;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, 1, 1);
    try {
      context.getImageData(0, 0, 1, 1);
    } catch {
      return SVG_UNREADABLE;
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}


/** Check the same file on drop, paste, replace, and when filling a slot or a video cover. */
export async function imageFile(input: File): Promise<{ file: File; size: { w: number; h: number } }> {
  if (isSvgFile(input)) {
    const refusal = await svgRefusal(input);
    if (refusal) throw new Error(refusal);
  }
  const url = URL.createObjectURL(input);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error(uiText('The image couldn\u2019t be read. Try a PNG or JPEG.'));
    }
    const w = image.naturalWidth;
    const h = image.naturalHeight;
    if (!w || !h) throw new Error(uiText('The image has no visible area.'));
    const still = input.type === 'image/gif' && input.size > GIF_LIMIT;
    const limit = maybeSession()?.assets?.maxBytes ?? DEFAULT_LIMIT;
    if (!still && input.size <= limit) return { file: input, size: { w, h } };
    // Reading a GIF into a canvas takes its first frame. Bound the working bitmap for oversized files.
    const scale = Math.min(1, 4096 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
    let blob = await encode(still ? 'image/png' : 'image/webp');
    if (blob && blob.size > limit) blob = await encode('image/webp');
    if (!blob || blob.size > limit) throw new Error(uiText('The compressed image is too large. Try a smaller image.'));
    const ext = blob.type === 'image/webp' ? 'webp' : 'png';
    const file = new File([blob], `${input.name.replace(/\.[^.]*$/, '') || 'Image'}.${ext}`, { type: blob.type });
    toast.add({ title: still ? uiText('GIFs over 2 MB are added as still images.') : uiText('The image was compressed to fit.') });
    return { file, size: { w: canvas.width, h: canvas.height } };
  } finally {
    URL.revokeObjectURL(url);
  }
}
