/**
 * Filling picture slots from the page: one picture pasted with a slot (or something in it) selected, or dropped on a
 * slot, replaces the slot with an `<img>` of the uploaded picture (see `lib/picture-slot.ts`).
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { attributeValue, elementPath, type HtmlElement } from '@openartifactsai/dc';
import { imageFile } from './image-file.ts';
import { toast } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { fillableSlotOf, isFillableSlot, slotPictureHtml, type SlotBox, type SlotLook } from '../lib/picture-slot.ts';
import { addressOf, type Address } from '../lib/ops.ts';
import { templateOf } from './agent.ts';
import { edit } from './commands.ts';
import { frameOf } from './frames.ts';
import { session } from './session.ts';

/** Stamped by the board runtime on each element it draws from the template. */
const TID_ATTRIBUTE = 'data-dc-tpl';

/** A slot that can take a picture, by its artboard and address. */
export interface SlotTarget {
  board: string;
  address: Address;
}

function boardModel(board: string) {
  const source = useDocument.getState().boards[board]?.source;
  return source == null ? null : templateOf(source);
}

function target(board: string, element: HtmlElement | null): SlotTarget | null {
  const model = boardModel(board);
  if (!model || !element) return null;
  return { board, address: addressOf(model, element) };
}

/** The slot the one selected element is or sits in, when it can take a picture. */
export function selectedSlot(): SlotTarget | null {
  const { selection } = useView.getState();
  if (selection.kind !== 'elements' || selection.items.length !== 1) return null;
  const model = boardModel(selection.board);
  const element = model?.elements[selection.items[0]!.tid];
  return target(selection.board, fillableSlotOf(element));
}

/** Elements that show a picture of their own, so nothing behind them shows through. */
const MEDIA_TAGS = new Set(['img', 'video', 'canvas']);
/** At or above this opacity an element (or its background colour) hides what is behind it. */
const SOLID = 0.9;

/** The alpha of a computed colour (`rgb(…)`, `rgba(…, a)`, `color(… / a)`). */
function alphaOf(color: string): number {
  if (color === 'transparent') return 0;
  const inner = color.slice(color.indexOf('(') + 1, color.lastIndexOf(')'));
  const slash = inner.lastIndexOf('/');
  if (slash >= 0) return parseFloat(inner.slice(slash + 1));
  const parts = inner.split(',');
  return parts.length === 4 ? parseFloat(parts[3]!) : 1;
}

/** Whether an element's background hides the slot under it: an opaque fill, an image or an opaque gradient. */
function paintsOver(style: CSSStyleDeclaration): boolean {
  if (alphaOf(style.backgroundColor) >= SOLID) return true;
  const image = style.backgroundImage;
  if (image === 'none') return false;
  return image.includes('url(') || (!image.includes('rgba(') && !image.includes('/'));
}

/** The slot under a point of an artboard (board coordinates), when nothing solid covers it there. */
export function slotAt(board: string, x: number, y: number): SlotTarget | null {
  const doc = frameOf(board)?.contentDocument;
  const model = boardModel(board);
  if (!doc || !model) return null;
  for (const hit of doc.elementsFromPoint(x, y)) {
    if (hit.checkVisibility?.({ opacityProperty: true }) === false) continue;
    // Inside an imported component only the import itself is stamped, and an import never sits in a slot.
    const stamped = hit.closest(`[${TID_ATTRIBUTE}]`)?.getAttribute(TID_ATTRIBUTE);
    const slot = fillableSlotOf(stamped == null ? null : model.elements[Number(stamped)]);
    if (slot) return target(board, slot);
    const style = doc.defaultView?.getComputedStyle(hit);
    if (!style || MEDIA_TAGS.has(hit.localName)) return null;
    if (Number(style.opacity) < SOLID) continue;
    if (paintsOver(style)) return null;
  }
  return null;
}

/** Values of `justify-self` / `align-self` (or the parent's `*-items` when `auto`) that stretch an item. */
const STRETCHING = new Set(['normal', 'stretch', 'legacy']);

/** Whether the slot is as wide as its content where it stands, rather than stretched across its container. */
function hugsContent(own: CSSStyleDeclaration, parent: CSSStyleDeclaration | null): boolean {
  const placed = (self: string, items: string): boolean => !STRETCHING.has((self === 'auto' ? items : self) || 'normal');
  if (parent?.display.includes('grid')) return placed(own.justifySelf, parent.justifyItems);
  if (parent?.display.includes('flex')) {
    // Along a row the item keeps its own width unless it grows; across a column it is placed like a grid item.
    return parent.flexDirection.startsWith('row') ? own.flexGrow === '0' : placed(own.alignSelf, parent.alignItems);
  }
  return own.display.startsWith('inline');
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const sideValues = (style: CSSStyleDeclaration, name: (side: (typeof SIDES)[number]) => string): string[] => SIDES.map((side) => style.getPropertyValue(name(side)));

/** How the slot is drawn now: its size and the parts of its look that come from outside its own `style`. */
function measure(board: string, tid: number, slot: HtmlElement): { box: SlotBox | null; look: SlotLook } {
  const drawn = frameOf(board)?.contentDocument?.querySelector<HTMLElement>(`[${TID_ATTRIBUTE}="${tid}"]`) ?? null;
  const view = drawn?.ownerDocument.defaultView;
  const own = (attributeValue(slot, 'style') ?? '').toLowerCase();
  const writes = (prefix: string): boolean => new RegExp(`(^|;)\\s*${prefix}`).test(own);
  if (!drawn || !view) {
    return { box: null, look: { display: slot.tag === 'span' ? 'inline' : 'block', positioned: false, covers: false, dashed: false, classPadding: false, classBackground: false, classBorder: false } };
  }
  const style = view.getComputedStyle(drawn);
  const parent = drawn.parentElement ? view.getComputedStyle(drawn.parentElement) : null;
  const positioned = style.position === 'absolute' || style.position === 'fixed';
  const lines = [...sideValues(style, (side) => `border-${side}-style`), style.outlineStyle];
  return {
    box: { w: drawn.offsetWidth, h: drawn.offsetHeight, hugs: hugsContent(style, parent) },
    look: {
      display: style.display,
      positioned,
      covers: positioned && SIDES.every((side) => style.getPropertyValue(side) === '0px'),
      dashed: lines.some((line) => line === 'dashed' || line === 'dotted'),
      classPadding: sideValues(style, (side) => `padding-${side}`).some((value) => parseFloat(value) > 0) && !writes('padding'),
      classBackground: (alphaOf(style.backgroundColor) > 0 || style.backgroundImage !== 'none') && !writes('background'),
      classBorder: sideValues(style, (side) => `border-${side}-width`).some((value) => parseFloat(value) > 0) && !writes('border'),
    },
  };
}

/** Uploads a picture and puts it in the slot. False when the slot is gone or no longer takes one. */
export async function fillSlot(slot: SlotTarget, file: File): Promise<boolean> {
  const { assets } = session();
  if (!assets) {
    toast.add({ title: uiText('Images cannot be added here'), description: uiText('This host does not accept uploads.') });
    return true;
  }
  let url: string;
  try {
    const { file: prepared } = await imageFile(file);
    url = (await assets.upload(prepared, { name: prepared.name })).url;
  } catch (error) {
    toast.add({ title: uiFormat`Could not upload ${file.name}`, description: error instanceof Error ? error.message : String(error) });
    return true;
  }
  // The artboard may have changed during the upload: the slot must still be there, and still take a picture.
  const model = boardModel(slot.board);
  const element = model?.elements[slot.address.tid];
  if (!model || !element || elementPath(model, element).join() !== slot.address.path.join() || !isFillableSlot(element)) return false;
  const { box, look } = measure(slot.board, slot.address.tid, element);
  return edit(slot.board, { kind: 'replace', edits: [{ target: slot.address, html: slotPictureHtml(element, { src: url }, box, look) }] }, { selectCreated: true });
}
