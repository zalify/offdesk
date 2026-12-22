/** Check the destination on each attempt, including after a change of permissions. */
import { uiFormat, uiText } from '../i18n/locale.ts';
import { isUploadId } from '@openartifactsai/design-system-core';
import { validByteLimit, type AssetsCapability, type AssetRecord } from '@openartifactsai/runtime';

type ResolveStore = () => Promise<AssetsCapability | null>;
type Pause = (delay: number) => Promise<void>;

/** Avoid creating an orphan upload for an empty image or a non-image with a raster extension.
 * Read just the header. Keep recognizable images even if a file was saved with the wrong suffix. */
export async function readableImage(file: File): Promise<boolean> {
  if (!/\.(?:png|jpe?g|webp|gif|svg|avif)$/i.test(file.name)) return true;
  if (!file.size) return false;
  if (!/\.(?:png|jpe?g|webp)$/i.test(file.name)) return true;
  const header = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  return header.startsWith('\x89PNG\r\n\x1a\n') || header.startsWith('\xff\xd8\xff')
    || (header.startsWith('RIFF') && header.endsWith('WEBP'))
    || /^GIF8[79]a/.test(header) || header.slice(4) === 'ftypavif';
}

export async function storeAsset(file: File, resolve: ResolveStore, pause: Pause): Promise<AssetRecord> {
  // Each kind of temporary failure gets one retry per file.
  const delays = new Map([['busy', 3000], ['down', 1500]]);
  for (;;) {
    const store = await resolve();
    if (!store || typeof store.upload !== 'function') throw new Error(uiText('Uploads are unavailable.'));
    const limit = validByteLimit(store.maxBytes) ? store.maxBytes : 20 * 1024 * 1024;
    if (file.size > limit) throw new Error(uiFormat`The upload limit is ${limit.toLocaleString()} bytes.`);
    try {
      const record = await store.upload(file, { name: file.name });
      if (!record || !isUploadId(record.id) || record.url !== `/_blob/${record.id}`) {
        throw new Error(uiText('The upload returned an invalid file reference.'));
      }
      // Hosts can leave out optional metadata. The bytes on hand give their size and type.
      const contentType = typeof record.contentType === 'string' && record.contentType || file.type;
      return { ...record, contentType, sizeBytes: validByteLimit(record.sizeBytes) ? record.sizeBytes : file.size };
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      const reason = code === 'rate_limited' ? 'busy' : code === 'store_unavailable' || code === 'unavailable' ? 'down' : '';
      const wait = delays.get(reason);
      if (!wait) throw error;
      delays.delete(reason);
      await pause(wait);
    }
  }
}
