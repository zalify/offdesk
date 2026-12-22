/**
 * What the video workers (shrinking a large video, converting a part of one) put in place before they read or write
 * anything, so that each browser's codecs behave alike.
 */

import { firefoxI420Frames, watchEncoders, type EncoderWatch } from './encoders.ts';
import { findMissedKeyPackets } from './packets.ts';
import { steadyWebKitDecoder } from './webkit-decoder.ts';

export { aacBroken, firstAudioCodec, type AacAsk } from './aac.ts';
export { fixDecoderConfig, readSpsColour, undoubleAvcHeaders, withColourDescription, escapeNal, unescapeNal } from './avc-config.ts';
export { firefoxI420Frames, watchEncoders, type EncoderWatch } from './encoders.ts';
export { colrTransfer, releaseToneMappers, standardRangeStep, type FrameStep, type HdrTransfer } from './hdr.ts';
export { rgbaToI420 } from './i420.ts';
export { defaultTracks, findMissedKeyPackets, longestShown, longestShownSize, type ShownSize } from './packets.ts';
export { DecoderGate, FrameOrder, isAppleWebKit, steadyWebKitDecoder } from './webkit-decoder.ts';

/**
 * Safari's resizable `ArrayBuffer`s break the muxer's growing buffers: `resize` is taken off the prototype for the
 * worker's life.
 */
function hideBufferResize(): void {
  const resize = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resize');
  if (resize?.configurable === true && Object.isExtensible(ArrayBuffer.prototype)) Reflect.deleteProperty(ArrayBuffer.prototype, 'resize');
}

let installed: EncoderWatch | undefined;

/** Puts every fix in place (once) and answers the encoders' controls. */
export function installCodecFixes(): EncoderWatch {
  if (installed) return installed;
  hideBufferResize();
  firefoxI420Frames();
  installed = watchEncoders();
  steadyWebKitDecoder();
  findMissedKeyPackets();
  return installed;
}

/** The encoder took frames and has given nothing back for too long. */
export class EncoderSilent extends Error {
  constructor() {
    super('the video encoder took frames and gave nothing back');
    this.name = 'EncoderSilent';
  }
}

/**
 * Rejects `silent` once an encoder has held a frame for `ms`. When the checks come late (the page was frozen) the
 * waits start again from then.
 */
export function watchForSilence(encoders: EncoderWatch, ms: number, everyMs = 250): { silent: Promise<never>; stop: () => void } {
  let timer: ReturnType<typeof setInterval> | undefined;
  let last = performance.now();
  const silent = new Promise<never>((_, reject) => {
    timer = setInterval(() => {
      const now = performance.now();
      if (now - last > everyMs * 4) encoders.rewind();
      last = now;
      if (!encoders.stalled(ms)) return;
      clearInterval(timer);
      reject(new EncoderSilent());
    }, everyMs);
  });
  silent.catch(() => undefined);
  return { silent, stop: () => clearInterval(timer) };
}
