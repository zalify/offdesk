/** A widget (a chart, a diagram) as a PNG: copied to the clipboard or offered as a file. */
import { announce, assertMayExport, saveFile } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { session } from '../app/session.ts';
import { offerImageDownload } from '../images/actions.ts';
import { type WidgetNoun, widgetPictureName } from './noun.ts';
import type { DrawnPicture } from './view.ts';

/** Whether this page may put a picture on the clipboard. */
export function canCopyImages(): boolean {
  if (typeof ClipboardItem !== 'function' || typeof navigator.clipboard?.write !== 'function') return false;
  const policy = (document as Document & { featurePolicy?: { allowsFeature(feature: string): boolean } }).featurePolicy;
  return policy?.allowsFeature('clipboard-write') !== false;
}

type ExportKit = typeof import('@openartifactsai/export-kit');
let kit: Promise<ExportKit> | null = null;

/** The drawing's pixels, on white as the page shows it. */
async function pngOf(picture: DrawnPicture): Promise<Blob> {
  const { rasterize } = await (kit ??= import('@openartifactsai/export-kit'));
  return rasterize(picture.svg, picture.width, picture.height, { background: '#ffffff' });
}

const cantBeImage = (noun: WidgetNoun) => `This ${noun} can’t be turned into an image.`;

export function copyWidgetPicture(picture: DrawnPicture | null, noun: WidgetNoun): void {
  if (!picture) {
    toast.add({ title: cantBeImage(noun), type: 'error' });
    return;
  }
  // The bytes are handed over as a promise, so the write still counts as part of the click.
  const item = new ClipboardItem({ 'image/png': pngOf(picture) });
  navigator.clipboard.write([item]).then(
    () => announce('Image copied'),
    () => toast.add({ title: 'Couldn’t copy the image. Try again.', type: 'error' }),
  );
}

async function saveImage(name: string, data: Blob): Promise<void> {
  const { downloads } = session();
  await assertMayExport(downloads);
  await saveFile(downloads, name, data);
}

export function downloadWidgetPicture(picture: DrawnPicture | null, noun: WidgetNoun, tabName: string | undefined): void {
  if (!picture) {
    toast.add({ title: cantBeImage(noun), type: 'error' });
    return;
  }
  void offerImageDownload(async () => ({ name: widgetPictureName(tabName, noun), blob: await pngOf(picture) }), saveImage);
}
