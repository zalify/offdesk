import decompress from 'woff2-encoder/decompress';

self.onmessage = async ({ data: { id, bytes } }: MessageEvent<{ id: number; bytes: Uint8Array }>) => {
  try {
    const font = await decompress(bytes);
    self.postMessage({ id, font }, { transfer: [font.buffer] });
  } catch {
    self.postMessage({ id });
  }
};
