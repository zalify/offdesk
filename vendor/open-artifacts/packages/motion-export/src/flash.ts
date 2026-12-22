import { createFlashAnalyzer, FLASH_RASTER_SCALE, FLASH_SAMPLE_FPS, type FlashFrameAnalyzer } from '@openartifactsai/wasm-motion';
import type { FramePlan } from './types.ts';

type Observation = (image: ImageBitmap | null, index: number) => void;
interface Meter {
  analyzer: FlashFrameAnalyzer;
  hz: number;
  next: number;
}

/** Sample the finished sequence, including repeated frames, at playback speed and at 30 fps. */
export class FlashSequence {
  readonly width: number;
  readonly fps: number;
  private meters: Meter[] = [];
  private last?: Uint8ClampedArray;
  first: number | null = null;

  constructor(width: number, fps: number) {
    this.width = width;
    this.fps = fps;
  }

  add(pixels: Uint8ClampedArray | null, frame: number): void {
    if (frame === 0) {
      this.dispose();
      this.first = null;
      for (const hz of new Set([FLASH_SAMPLE_FPS, Math.max(this.fps, FLASH_SAMPLE_FPS)])) {
        this.meters.push({ hz, next: 0, analyzer: createFlashAnalyzer({ fromFrame: 0, toFrame: 0xffffffff }) });
      }
    }
    if (this.first !== null) return;
    if (pixels) this.last = pixels;
    if (!this.last) return;
    for (const meter of this.meters) {
      const target = Math.ceil(((frame + 1) * meter.hz) / this.fps - 1e-7);
      while (meter.next < target) {
        meter.analyzer.add(this.last, this.width);
        meter.next++;
        const span = meter.analyzer.report().fastest;
        if (span && span.last - span.first <= meter.hz) {
          this.first = span.first / meter.hz;
          return;
        }
      }
    }
  }

  dispose(): void {
    for (const meter of this.meters) meter.analyzer.dispose();
    this.meters = [];
    delete this.last;
  }
}

export async function watchFrames<T extends object>(
  plan: FramePlan,
  encode: (inspect: Observation) => Promise<T>,
): Promise<T & { flashAt?: number }> {
  const w = Math.max(2, Math.round(plan.width * FLASH_RASTER_SCALE)),
    h = Math.max(2, Math.round(plan.height * FLASH_RASTER_SCALE));
  const sequence = new FlashSequence(w, plan.fps);
  let surface: OffscreenCanvasRenderingContext2D | null = null;
  try {
    if (typeof OffscreenCanvas !== 'undefined') surface = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true, alpha: false });
  } catch {
    /* An export can still be saved on a device without a second canvas. */
  }
  try {
    const made = await encode((image, index) => {
      if (!surface || (index !== 0 && sequence.first !== null)) return;
      try {
        if (!image) {
          sequence.add(null, index);
          return;
        }
        surface.fillStyle = 'black';
        surface.fillRect(0, 0, w, h);
        surface.drawImage(image, 0, 0, w, h);
        sequence.add(surface.getImageData(0, 0, w, h).data, index);
      } catch {
        surface = null;
      }
    });
    return { ...made, ...(sequence.first === null ? {} : { flashAt: sequence.first }) };
  } finally {
    sequence.dispose();
  }
}
