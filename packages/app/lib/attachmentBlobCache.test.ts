import { describe, expect, it, vi } from "vitest";
import { AttachmentBlobCache } from "./attachmentBlobCache";

const CLOUD = "https://cloud.test";
const att = (more = {}) => ({
  id: "a1", url: "/api/attachments/a1", thumbUrl: "/api/attachments/a1?thumb", size: 471_000, name: "shot.jpg", ...more,
});
/** A Cloud whose files have these sizes; each download gets its own blob URL. */
function setup(sizes: Record<string, number>) {
  const bytes = new Map<string, number>();
  const revoke = vi.fn();
  const fetchUrl = vi.fn(async (path: string) => {
    await Promise.resolve();
    const url = `blob:${bytes.size + 1}`;
    bytes.set(url, sizes[path]);
    return url;
  });
  return { cache: new AttachmentBlobCache(async (url) => bytes.get(url)!, revoke), fetchUrl, revoke };
}

describe("attachment copies", () => {
  it("opens an image whose thumbnail is the image itself without a second download", async () => {
    const { cache, fetchUrl } = setup({ "/api/attachments/a1?thumb": 471_000 });
    const thumb = await cache.loadThumb(CLOUD, att(), fetchUrl);
    expect(await cache.loadFull(CLOUD, att(), fetchUrl)).toBe(thumb);
    expect(fetchUrl).toHaveBeenCalledTimes(1);
  });

  it("waits for that download when the image is opened before it ends", async () => {
    const { cache, fetchUrl } = setup({ "/api/attachments/a1?thumb": 471_000 });
    const [thumb, full] = await Promise.all([
      cache.loadThumb(CLOUD, att(), fetchUrl),
      cache.loadFull(CLOUD, att(), fetchUrl),
    ]);
    expect(full).toBe(thumb);
    expect(fetchUrl).toHaveBeenCalledTimes(1);
  });

  it("shares the image a task's text is already downloading with its thumbnail", async () => {
    const { cache, fetchUrl } = setup({ "/api/attachments/a1": 471_000 });
    const [full, thumb] = await Promise.all([
      cache.loadFull(CLOUD, att(), fetchUrl),
      cache.loadThumb(CLOUD, att(), fetchUrl),
    ]);
    expect(thumb).toBe(full);
    expect(fetchUrl).toHaveBeenCalledTimes(1);
  });

  it("downloads the full image when Cloud has a real thumbnail", async () => {
    const image = att({ name: null });
    const { cache, fetchUrl } = setup({ "/api/attachments/a1?thumb": 20_000, "/api/attachments/a1": 471_000 });
    const thumb = await cache.loadThumb(CLOUD, image, fetchUrl);
    expect(await cache.loadFull(CLOUD, image, fetchUrl)).not.toBe(thumb);
    expect(fetchUrl.mock.calls.map((c) => c[0])).toEqual(["/api/attachments/a1?thumb", "/api/attachments/a1"]);
  });

  it("downloads once however often it is asked, and again after a failure", async () => {
    const { cache, fetchUrl } = setup({ "/api/attachments/a1": 471_000 });
    fetchUrl.mockRejectedValueOnce(new Error("offline"));
    await expect(cache.loadFull(CLOUD, att(), fetchUrl)).rejects.toThrow("offline");
    const [a, b] = await Promise.all([cache.loadFull(CLOUD, att(), fetchUrl), cache.loadFull(CLOUD, att(), fetchUrl)]);
    expect(a).toBe(b);
    expect(fetchUrl).toHaveBeenCalledTimes(2);
  });

  it("frees a shared copy once when the attachment is deleted", () => {
    const { cache, revoke } = setup({});
    cache.putOriginal(CLOUD, "a1", "blob:mine");
    cache.evict(CLOUD, "a1");
    expect(revoke.mock.calls).toEqual([["blob:mine"]]);
    expect(cache.peek(CLOUD, "a1", "full")).toBeNull();
  });
});
