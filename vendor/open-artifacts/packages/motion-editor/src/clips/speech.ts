/** Hearing where the speech is in a converted part's sound, on this computer, to time typed words to it. */

import { SPEECH_LISTEN_MS, findSpeechSpans, type SpeechSpan } from '@openartifactsai/motion-core';

/** Rate the sound is read at: enough for speech, little to hold. */
const LISTEN_RATE = 16_000;

/** The stretches of speech in an MP4's sound; none when it has none, cannot be read here, or takes too long. */
export async function hearSpeech(bytes: Uint8Array<ArrayBuffer>, wait = SPEECH_LISTEN_MS): Promise<SpeechSpan[]> {
  if (typeof OfflineAudioContext === 'undefined') return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<SpeechSpan[]>((resolve) => {
    timer = setTimeout(() => resolve([]), wait);
  });
  const heard = (async (): Promise<SpeechSpan[]> => {
    const context = new OfflineAudioContext({ numberOfChannels: 1, length: 1, sampleRate: LISTEN_RATE });
    const buffer = await context.decodeAudioData(bytes.slice().buffer);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
    return findSpeechSpans(channels, buffer.sampleRate);
  })().catch((): SpeechSpan[] => []);
  try {
    return await Promise.race([heard, late]);
  } finally {
    clearTimeout(timer);
  }
}
