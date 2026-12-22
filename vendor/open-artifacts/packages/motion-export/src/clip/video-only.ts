import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, WebMOutputFormat } from 'mediabunny';
import { withoutResizableArrayBuffers } from '../video/output.ts';

/** Muted movie copies must stay silent even if taken out of the folder and opened on their own. */
export async function pictureOnly(file: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
  signal?.throwIfAborted();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.getPrimaryVideoTrack())) throw new Error('No video track');
    const target = new BufferTarget();
    const format = file.type === 'video/webm' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' });
    const output = withoutResizableArrayBuffers(() => new Output({ format, target }));
    const convert = await withoutResizableArrayBuffers(() =>
      Conversion.init({ input, output, tracks: 'primary', audio: { discard: true }, showWarnings: false }),
    );
    if (!convert.isValid) throw new Error('Cannot copy video');
    signal?.throwIfAborted();
    const cancel = (): void => {
      void convert.cancel().catch(() => undefined);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await convert.execute();
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    signal?.throwIfAborted();
    if (!target.buffer?.byteLength) throw new Error('Empty movie');
    return target.buffer;
  } finally {
    input.dispose();
  }
}
