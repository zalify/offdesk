import type { StageFilm, StageAsset } from '@openartifactsai/motion-stage';
import { fileAtUrl } from '../footage/files.ts';

/** A sandbox cannot serialize a canvas after drawing a movie from a different origin.
 * Pass file handles as blobs through the stage port, and let that frame mint its own URLs.
 */
export async function mediaForSandbox(film: StageFilm, signal: AbortSignal): Promise<StageFilm> {
  const assets = await Promise.all(
    film.assets.map(async (asset): Promise<StageAsset | null> => {
      if (!asset.url || asset.url.startsWith('data:') || !/^(video|audio)\//.test(asset.mime)) return asset;
      const { url, ...rest } = asset;
      const local = fileAtUrl(url);
      if (local) return { ...rest, media: local };
      if (new URL(url, location.href).origin !== location.origin) return null;
      try {
        const response = await fetch(url, { credentials: 'same-origin', signal });
        if (response.ok) return { ...rest, media: await response.blob() };
      } catch {
        signal.throwIfAborted();
      }
      return null;
    }),
  );
  return { ...film, assets: assets.filter((asset): asset is StageAsset => asset !== null) };
}
