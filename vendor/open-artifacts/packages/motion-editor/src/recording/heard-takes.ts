/**
 * The speech heard in each recording just added, by scene: listened for while the person types what is said, so the
 * words they keep are timed to it. Listening gives up after a while; then the words share the take evenly.
 */

import type { SpeechSpan } from '@openartifactsai/motion-core';
import { hearSpeech } from '../clips/speech.ts';

const heard = new Map<string, Promise<SpeechSpan[]>>();

export function listenToTake(sceneId: string, voice: Uint8Array<ArrayBuffer>): void {
  heard.set(sceneId, hearSpeech(voice));
}

/** The speech heard in the scene's take; none when it was not listened to. */
export const heardInTake = (sceneId: string): Promise<SpeechSpan[]> => heard.get(sceneId) ?? Promise.resolve([]);

export function forgetTakes(): void {
  heard.clear();
}
