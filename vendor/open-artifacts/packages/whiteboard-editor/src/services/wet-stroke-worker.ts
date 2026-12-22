/**
 * The wet stroke worker: paints brush strokes in wet paint off the page's
 * thread. Each job is a stroke, its seed, a scale and a scheme; the answer
 * is a PNG and where it sits (or `null` when it cannot be painted).
 */

import { paintWetJob, type WetJob, type WetJobResult } from './wet-stroke-paint.ts';

addEventListener('message', (event: MessageEvent<WetJob>) => {
  void paintWetJob(event.data).then((painting) => {
    const result: WetJobResult = { id: event.data.id, painting };
    postMessage(result);
  });
});
