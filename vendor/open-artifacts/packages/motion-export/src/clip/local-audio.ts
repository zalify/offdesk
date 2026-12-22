import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';

/** Read the audio packets overlapping a clip. The video track and the rest of the file stay on disk. */
export async function localAudio(file: Blob, from: number, seconds: number, current: () => boolean): Promise<AudioBuffer | null> {
  if (!Number.isFinite(from + seconds) || from < 0 || seconds <= 0 || seconds > 1200) return null;
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !current() || !(await track.canDecode())) return null;
    const rate = track.sampleRate;
    const channels = Math.min(2, track.numberOfChannels);
    if (!(channels > 0 && rate >= 8000 && rate <= 96000)) return null;
    const end = Math.min(from + seconds, await input.computeDuration());
    const length = Math.ceil((end - from) * rate);
    if (length <= 0 || !current() || length * channels > 60_000_000) return null;
    const sink = new AudioBufferSink(track);
    let selected: AudioBuffer | null = null;
    for await (const { buffer, timestamp } of sink.buffers(from, end)) {
      if (!current()) return null;
      const at = Math.round((timestamp - from) * rate);
      if (at + buffer.length <= 0 || at >= length || buffer.sampleRate !== rate) continue;
      selected ??= new AudioBuffer({ length, numberOfChannels: channels, sampleRate: rate });
      for (let ch = 0; ch < channels; ch++) {
        const data = buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1));
        selected.getChannelData(ch).set(data.subarray(Math.max(0, -at), Math.min(data.length, length - at)), Math.max(0, at));
      }
    }
    return selected;
  } finally {
    input.dispose();
  }
}
