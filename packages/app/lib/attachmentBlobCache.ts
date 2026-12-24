// The downloaded copies (blob URLs) of Cloud task attachments, kept while the app is open
// so thumbnails and previews survive polling and task switches, and nothing is downloaded
// twice.
//
// An image uploaded as a file (what this app does, and agents) has no thumbnail in Cloud:
// `?thumb` answers with the image itself, under an address the browser caches separately.
// Its thumbnail is then also its full copy, so opening it needs no second download.

export interface AttachmentBlobSource {
  id: string;
  url: string;
  thumbUrl: string | null;
  size: number;
  /** Set only for what was uploaded as a file */
  name: string | null;
}

type Size = "thumb" | "full";

export class AttachmentBlobCache {
  private readonly urls = new Map<string, string>();
  private readonly loading = new Map<string, Promise<string>>();

  constructor(
    private readonly sizeOf: (blobUrl: string) => Promise<number> = async (url) =>
      (await (await fetch(url)).blob()).size,
    private readonly revoke: (blobUrl: string) => void = (url) => URL.revokeObjectURL(url),
  ) {}

  peek(baseUrl: string, id: string, size: Size): string | null {
    return this.urls.get(`${baseUrl}:${id}:${size}`) ?? null;
  }

  /** Keep a copy made on this device: a picture just uploaded is its own thumbnail. */
  putOriginal(baseUrl: string, id: string, blobUrl: string): void {
    this.urls.set(`${baseUrl}:${id}:thumb`, blobUrl);
    this.urls.set(`${baseUrl}:${id}:full`, blobUrl);
  }

  loadThumb(
    baseUrl: string,
    att: AttachmentBlobSource,
    fetchUrl: (path: string) => Promise<string>,
  ): Promise<string> {
    return this.once(`${baseUrl}:${att.id}:thumb`, async () => {
      const full = this.peek(baseUrl, att.id, "full");
      if (full) return full;
      // The image is on the way (a task's text shows it) and is its own thumbnail
      const loadingFull = att.name ? this.loading.get(`${baseUrl}:${att.id}:full`) : undefined;
      if (loadingFull) {
        const shared = await loadingFull.catch(() => null);
        if (shared) return shared;
      }
      const url = await fetchUrl(att.thumbUrl || att.url);
      const original =
        !att.thumbUrl || (att.size > 0 && (await this.sizeOf(url).catch(() => -1)) === att.size);
      if (original) this.urls.set(`${baseUrl}:${att.id}:full`, url);
      return url;
    });
  }

  loadFull(
    baseUrl: string,
    att: AttachmentBlobSource,
    fetchUrl: (path: string) => Promise<string>,
  ): Promise<string> {
    return this.once(`${baseUrl}:${att.id}:full`, async () => {
      // Its thumbnail is on the way and is probably the image itself: wait for that one
      const thumb = this.loading.get(`${baseUrl}:${att.id}:thumb`);
      if (thumb && att.name) {
        await thumb.catch(() => {});
        const shared = this.peek(baseUrl, att.id, "full");
        if (shared) return shared;
      }
      return fetchUrl(att.url);
    });
  }

  evict(baseUrl: string, id: string): void {
    const urls = new Set<string>();
    for (const size of ["thumb", "full"] as const) {
      const key = `${baseUrl}:${id}:${size}`;
      const url = this.urls.get(key);
      if (url) urls.add(url);
      this.urls.delete(key);
    }
    for (const url of urls) {
      try {
        this.revoke(url);
      } catch {
        // Already gone
      }
    }
  }

  private once(key: string, load: () => Promise<string>): Promise<string> {
    const cached = this.urls.get(key);
    if (cached) return Promise.resolve(cached);
    const running = this.loading.get(key);
    if (running) return running;
    const next = load()
      .then((url) => {
        this.urls.set(key, url);
        return url;
      })
      .finally(() => this.loading.delete(key));
    this.loading.set(key, next);
    return next;
  }
}

/** The app's copies, shared by the attachment list, the preview and images in task text. */
export const cloudAttachmentBlobs = new AttachmentBlobCache();
