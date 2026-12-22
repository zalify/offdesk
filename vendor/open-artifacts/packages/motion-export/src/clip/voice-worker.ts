import { processTake, type FilterJob, type WorkerReply } from './voice-filter.ts';

const port: {
  onmessage: ((event: MessageEvent<FilterJob>) => void) | null;
  postMessage(value: WorkerReply, options?: { transfer: Transferable[] }): void;
} = self;

port.onmessage = ({ data }) => {
  try {
    let sent = 0;
    const result = processTake(data, (progress) => {
      if (progress < sent + 0.05) return;
      sent = progress;
      port.postMessage({ progress });
    });
    port.postMessage(result, { transfer: [result.pcm.buffer] });
  } catch (error) {
    port.postMessage({ error: String(error) });
  }
};
