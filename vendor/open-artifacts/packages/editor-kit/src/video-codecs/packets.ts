/**
 * Fixes on how files are read and written: key packets an index missed, default track flags, and the picture size a
 * clip shows longest (phone videos can change size partway).
 */

import { EncodedPacketSink, VideoSampleSink, type EncodedPacket, type InputVideoTrack, type Output, type PacketRetrievalOptions } from 'mediabunny';

/** Timestamps of the key packets at or before `until`, from the first packet on, latest first. */
async function keyTimesBefore(sink: EncodedPacketSink, until: number): Promise<number[]> {
  const times: number[] = [];
  let packet = await sink.getFirstPacket({ metadataOnly: true });
  while (packet && packet.timestamp <= until) {
    if (packet.type === 'key') times.push(packet.timestamp);
    packet = await sink.getNextPacket(packet, { metadataOnly: true });
  }
  return times.reverse();
}

/** The latest packet at or before `timestamp` that really is a key packet, found by walking the packets. */
async function walkedKeyPacket(sink: EncodedPacketSink, timestamp: number, options: PacketRetrievalOptions | undefined): Promise<EncodedPacket | null> {
  for (const at of await keyTimesBefore(sink, timestamp)) {
    const packet = await sink.getPacket(at, options);
    if (packet?.type === 'key') return packet;
  }
  return null;
}

let keyPacketsPatched = false;

/**
 * When a file's index lists no key packet before a time, `getKeyPacket` answers null and a seek there fails. Then the
 * packets are walked and the latest one that really is a key packet is used.
 */
export function findMissedKeyPackets(): void {
  if (keyPacketsPatched) return;
  keyPacketsPatched = true;
  const fromIndex = EncodedPacketSink.prototype.getKeyPacket;
  const busy = new WeakSet<EncodedPacketSink>();
  async function getKeyPacket(this: EncodedPacketSink, timestamp: number, options?: PacketRetrievalOptions): Promise<EncodedPacket | null> {
    // While a sink is walked, its own calls go straight to the index.
    if (busy.has(this)) return fromIndex.call(this, timestamp, options);
    busy.add(this);
    try {
      return (await fromIndex.call(this, timestamp, options)) ?? (await walkedKeyPacket(this, timestamp, options));
    } finally {
      busy.delete(this);
    }
  }
  EncodedPacketSink.prototype.getKeyPacket = getKeyPacket;
}

/** Every track `output` gets is marked a default track. */
export function defaultTracks<O extends Output>(output: O): O {
  const addVideo = output.addVideoTrack.bind(output);
  const addAudio = output.addAudioTrack.bind(output);
  output.addVideoTrack = (source, metadata) => addVideo(source, { ...metadata, disposition: { ...metadata?.disposition, default: true } });
  output.addAudioTrack = (source, metadata) => addAudio(source, { ...metadata, disposition: { ...metadata?.disposition, default: true } });
  return output;
}

export interface ShownSize {
  /** Seconds into the clip. */
  at: number;
  width: number;
  height: number;
}

/** Of sizes sampled at times through a `duration`-second clip, the one shown longest; null with no samples. */
export function longestShown(samples: ShownSize[], duration: number): { width: number; height: number } | null {
  const seconds = new Map<string, { width: number; height: number; seconds: number }>();
  samples.forEach((sample, index) => {
    const until = samples[index + 1]?.at ?? duration;
    const key = `${sample.width}x${sample.height}`;
    const size = seconds.get(key) ?? { width: sample.width, height: sample.height, seconds: 0 };
    size.seconds += Math.max(0, until - sample.at);
    seconds.set(key, size);
  });
  let best: { width: number; height: number; seconds: number } | null = null;
  for (const size of seconds.values()) if (!best || size.seconds > best.seconds) best = size;
  return best ? { width: best.width, height: best.height } : null;
}

const SIZE_SAMPLES = 32;
const SIZE_WAIT_MS = 20_000;

/** Up to {@link SIZE_SAMPLES} key packet times spread evenly over the clip (each the latest key at or before its spot). */
function spreadKeys(keys: number[], duration: number): number[] {
  const picks: number[] = [];
  let key = 0;
  for (let index = 0; index < SIZE_SAMPLES && keys.length > 0; index++) {
    const spot = (duration * index) / SIZE_SAMPLES;
    while (key + 1 < keys.length && keys[key + 1]! <= spot) key += 1;
    if (picks[picks.length - 1] !== keys[key]) picks.push(keys[key]!);
  }
  return picks;
}

/**
 * The picture size the clip shows longest, from decoding key frames spread over it; null when that fails or takes
 * longer than twenty seconds.
 */
export async function longestShownSize(track: InputVideoTrack, duration: number): Promise<{ width: number; height: number } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const measure = async (): Promise<{ width: number; height: number } | null> => {
    const sink = new EncodedPacketSink(track);
    const keys: number[] = [];
    let packet = await sink.getFirstPacket({ metadataOnly: true });
    if (packet && packet.type !== 'key') packet = await sink.getNextKeyPacket(packet, { metadataOnly: true });
    while (packet) {
      keys.push(packet.timestamp);
      packet = await sink.getNextKeyPacket(packet, { metadataOnly: true });
    }
    const frames = new VideoSampleSink(track);
    const sizes: ShownSize[] = [];
    for (const at of spreadKeys(keys, duration)) {
      const frame = await frames.getSample(at).catch(() => null);
      if (!frame) continue;
      sizes.push({ at, width: frame.displayWidth, height: frame.displayHeight });
      frame.close();
    }
    return longestShown(sizes, duration);
  };
  try {
    return await Promise.race([measure(), new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), SIZE_WAIT_MS)))]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
