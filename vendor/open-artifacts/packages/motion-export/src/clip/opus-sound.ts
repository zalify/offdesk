import { ALL_FORMATS, BufferSource, BufferTarget, Conversion, Input, Output, WebMOutputFormat } from 'mediabunny';

/**
 * A video file's Opus sound copied, as it is, into a WebM of its own: some browsers decode Opus only from WebM.
 * Null when the file's sound is not Opus or cannot be copied.
 */
export async function opusSoundAsWebm(bytes: ArrayBuffer): Promise<ArrayBuffer | null> {
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (track?.codec !== 'opus') return null;
    const target = new BufferTarget();
    const output = new Output({ format: new WebMOutputFormat(), target });
    const conversion = await Conversion.init({ input, output, tracks: 'primary', video: { discard: true }, showWarnings: false });
    if (!conversion.isValid || !conversion.utilizedTracks.some((used) => used.isAudioTrack())) return null;
    await conversion.execute();
    return target.buffer;
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}
