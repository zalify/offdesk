/** Slide coordinates and text measurements passed to the drawing worker. */
export interface WordBox {
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  glyphs?: Glyph[];
}

interface Glyph extends WordBox {
  word: number;
  line: number;
  key: string;
}

interface Transform {
  x?: number;
  y?: number;
  scale?: number;
  rotate?: number;
  opacity?: number;
}

export interface WordPose extends Transform {
  type?: number;
  letters?: (Transform | null)[];
  masked?: boolean;
  clip?: number | (WordBox & { r?: number });
  clipOut?: number | (WordBox & { r?: number });
}

export type WordBoxes = Record<string, WordBox>;

function anchors(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-slide-anchor][data-open-artifacts-kind="text"]'));
}

/** Range measurements keep ligatures, wrapping and actual font metrics in the browser. */
export function measureSlideWordBoxes(root: HTMLElement | null): WordBoxes {
  const out: WordBoxes = Object.create(null);
  if (!root) return out;
  const origin = root.getBoundingClientRect();
  const sx = root.offsetWidth / origin.width || 1;
  const sy = root.offsetHeight / origin.height || 1;
  const read = (rect: DOMRect): WordBox => ({
    x: (rect.left - origin.left) * sx, y: (rect.top - origin.top) * sy,
    w: rect.width * sx, h: rect.height * sy,
  });
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const range = root.ownerDocument.createRange();
  for (const el of anchors(root)) {
    const id = el.dataset.slideAnchor;
    if (!id) continue;
    const text = el.textContent ?? '';
    const box = read(el.getBoundingClientRect());
    const glyphs: Glyph[] = [];
    out[id] = { ...box, text, glyphs };
    if (text.length > 2500 || /[\p{Script=Arabic}\p{Script=Syriac}]/u.test(text)) continue;
    const walker = root.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let line = 0;
    let word = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const str = node.textContent ?? '';
      for (const { segment, index } of segmenter.segment(str)) {
        range.setStart(node, index);
        range.setEnd(node, index + segment.length);
        const rect = read(range.getBoundingClientRect());
        if (!rect.w || !rect.h) continue;
        const previous = glyphs.at(-1);
        if (previous && rect.y > previous.y + previous.h / 2) line++;
        if (/\s/.test(segment)) word++;
        glyphs.push({ ...rect, line, word, text: segment, key: segment.normalize('NFC') });
      }
    }
  }
  return out;
}

const finite = (v: number | undefined, fallback = 0): number => v !== undefined && Number.isFinite(v) ? v : fallback;
const opacity = (number?: number): string => String(Math.max(0, Math.min(1, finite(number, 1))));

function transform(pose: Transform): string {
  const parts = [];
  if (pose.x || pose.y) parts.push(`translate(${finite(pose.x)}px,${finite(pose.y)}px)`);
  if (pose.scale !== undefined && pose.scale !== 1) parts.push(`scale(${finite(pose.scale, 1)})`);
  if (pose.rotate) parts.push(`rotate(${finite(pose.rotate)}rad)`);
  return parts.join(' ');
}

function clipPath(pose: WordPose, box: WordBox): string {
  const clip = pose.clip ?? pose.clipOut;
  if (typeof clip === 'number') {
    const part = Math.max(0, Math.min(1, clip)) * 100;
    return pose.clip !== undefined ? `inset(0 ${100 - part}% 0 0)` : `inset(0 0 0 ${part}%)`;
  }
  if (!clip) return pose.masked ? 'inset(0)' : '';
  const x = finite(clip.x) - box.x;
  const y = finite(clip.y) - box.y;
  const w = Math.max(0, finite(clip.w));
  const h = Math.max(0, finite(clip.h));
  const r = Math.min(w / 2, h / 2, Math.max(0, finite(clip.r)));
  if (pose.clip) return `inset(${y}px ${box.w - x - w}px ${box.h - y - h}px ${x}px round ${r}px)`;
  return `path(evenodd, "M0 0H${box.w}V${box.h}H0Z M${x + r} ${y}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}h${2 * r - w}q${-r} 0 ${-r} ${-r}v${2 * r - h}q0 ${-r} ${r} ${-r}Z")`;
}

/** Per-glyph animation uses a visual copy. React keeps ownership of the original text. */
function glyphLayer(root: HTMLElement, el: HTMLElement, box: WordBox): HTMLElement {
  const layer = root.ownerDocument.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = `position:absolute;pointer-events:none;left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`;
  const style = getComputedStyle(el);
  layer.style.font = style.font;
  layer.style.color = style.color;
  for (const glyph of box.glyphs ?? []) {
    const span = root.ownerDocument.createElement('span');
    span.textContent = glyph.text ?? '';
    span.style.cssText = `position:absolute;white-space:pre;left:${glyph.x - box.x}px;top:${glyph.y - box.y}px;line-height:${glyph.h}px`;
    layer.append(span);
  }
  el.after(layer);
  return layer;
}

/** Restore the saved appearance when a pose ends, the scene reloads or the show closes. */
export function poseController(root: HTMLElement | null, boxes: WordBoxes) {
  const blocks = root ? anchors(root).flatMap(el => {
    const id = el.dataset.slideAnchor!;
    const box = boxes[id];
    const style = getComputedStyle(el);
    if (!box || style.transform !== 'none' || Number(style.opacity) !== 1 ||
        style.backgroundImage !== 'none' || el.className.includes('open-artifacts-build-')) return [];
    const saved = { transform: el.style.transform, opacity: el.style.opacity, clipPath: el.style.clipPath };
    let layer: HTMLElement | undefined;
    return [(poses: Record<string, WordPose>) => {
      const pose = Object.hasOwn(poses, id) ? poses[id] : null;
      const letters = box.glyphs;
      const perLetter = pose && letters?.length && (pose.letters || pose.type !== undefined);
      if (!perLetter && layer) {
        layer.remove();
        layer = undefined;
      }
      if (!pose) {
        Object.assign(el.style, saved);
        return;
      }
      if (perLetter && letters) {
        layer ??= glyphLayer(root, el, box);
        el.style.opacity = '0';
        const limit = Math.round(finite(pose.type, 1) * letters.length);
        Array.from(layer.children).forEach((span, i) => {
          const glyph = pose.letters?.[i];
          if (span instanceof HTMLElement) {
            span.style.transform = glyph ? transform(glyph) : '';
            span.style.opacity = i < limit ? opacity(glyph?.opacity) : '0';
          }
        });
      }
      const target = layer ?? el;
      target.style.transform = transform(pose) || saved.transform;
      target.style.opacity = pose.opacity === undefined ? saved.opacity : opacity(pose.opacity);
      target.style.clipPath = clipPath(pose, box) || saved.clipPath;
    }];
  }) : [];
  return (poses: Record<string, WordPose>) => blocks.forEach(update => update(poses));
}
