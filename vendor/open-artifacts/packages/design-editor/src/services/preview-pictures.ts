import { BLANK_GIF, blobToDataUrl, cssUrls, shrinkPictureWithScale, SHRINK_MIN_BYTES } from '@openartifactsai/export-kit';

interface Picture {
  data: string;
  scale: number;
}

const blank = { data: BLANK_GIF, scale: 1 };
/** Keep at most sixteen resized pictures of up to 512 KiB each across artboards in this editor. */
const recent = new Map<string, Picture>();

async function load(src: string, maxEdge: number, yieldToInput: () => Promise<void>): Promise<Picture> {
  if (src.startsWith('data:image/') && src.length < SHRINK_MIN_BYTES) return { data: src, scale: 1 };
  try {
    const response = await fetch(src);
    if (!response.ok) return blank;
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) return blank;
    if (blob.size >= SHRINK_MIN_BYTES) {
      // Artboards can share a sprite, and a project file can change at the same
      // URL without an ETag. Reuse a resize only for identical source bytes.
      await yieldToInput();
      const key = crypto.subtle && `${maxEdge}:${new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))}`;
      const cached = key && recent.get(key);
      if (cached) return cached;
      await yieldToInput();
      const smaller = await shrinkPictureWithScale(blob, maxEdge, 0.78);
      if (smaller) {
        const picture = { data: await blobToDataUrl(smaller.blob), scale: smaller.scale };
        if (key && picture.data.length <= 512 * 1024) {
          if (recent.size >= 16) recent.delete(recent.keys().next().value!);
          recent.set(key, picture);
        }
        return picture;
      }
    }
    return { data: await blobToDataUrl(blob), scale: 1 };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return blank;
  }
}

/** One copy of a picture in the SVG, even when a list uses the same avatar or sprite in every row. */
export function previewPictures(yieldToInput: () => Promise<void>) {
  const files = new Map<string, Promise<Picture>>();
  const names = new Map<string, string>();
  const read = (src: string) => {
    // The browser parses the whole SVG in one task. Use smaller pictures in a
    // gallery, even when each individual file would fit in a preview.
    if (!files.has(src)) files.set(src, load(src, names.size > 4 ? 640 : 1280, yieldToInput));
    return files.get(src)!;
  };
  const image = (src: string): string => {
    if (!names.has(src)) names.set(src, `--oa-preview-image-${names.size}`);
    return `var(${names.get(src)})`;
  };
  const css = async (): Promise<string> => {
    if (!names.size) return '';
    const rules = await Promise.all([...names].map(async ([src, name]) => {
      const { data, scale } = await read(src);
      const url = `url(${JSON.stringify(data)})`;
      // Preserve natural dimensions, including sprites with fixed background positions.
      return `${name}:${scale === 1 ? url : `image-set(${url} ${scale}x)`}`;
    }));
    return `:root{${rules.join(';')}}`;
  };
  const local = (value: string, base: string) => {
    if (value.startsWith('data:image/') || value.startsWith('#')) return value;
    const address = new URL(value, base);
    if (address.origin !== location.origin) throw new Error('External image');
    return address.href;
  };
  const inline = (css: string, base: string): string => {
    for (const { match, url } of cssUrls(css)) {
      if (url.startsWith('#') || (url.startsWith('data:') && !url.startsWith('data:image/'))) continue;
      css = css.replace(match, () => image(local(url, base)));
    }
    return css;
  };
  return { image, css, local, read, inline };
}
