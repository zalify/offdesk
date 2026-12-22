import { musicDetector } from './recognition.ts';

let detector: ReturnType<typeof musicDetector> | undefined;
globalThis.onmessage = (event: MessageEvent<{ samples: Float32Array; model?: ArrayBuffer; windows: number }>): void => {
  try {
    const { model, samples, windows } = event.data;
    if (model) detector = musicDetector(model);
    globalThis.postMessage(detector?.(samples, windows) ?? null);
  } catch {
    globalThis.postMessage(null);
  }
};
