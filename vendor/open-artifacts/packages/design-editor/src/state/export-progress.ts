/** The download is the point of no return. A cancelled job may finish a read, never a save. */
import { create } from 'zustand';

interface Progress {
  owner: AbortController;
  title: string;
  completed: number;
  total: number;
  saving: boolean;
}

export const useExportProgress = create<{ job: Progress | null }>(() => ({ job: null }));
export const exportBusy = () => useExportProgress.getState().job !== null;
export const exportSignal = () => useExportProgress.getState().job?.owner.signal;

export function beginExport(title: string): AbortController | null {
  if (exportBusy()) return null;
  const owner = new AbortController();
  useExportProgress.setState({ job: { owner, title, completed: 0, total: 0, saving: false } });
  return owner;
}

export function finishExport(owner: AbortController): void {
  if (useExportProgress.getState().job?.owner === owner) useExportProgress.setState({ job: null });
}

export function cancelExport(): void {
  const job = useExportProgress.getState().job;
  if (job && !job.saving) job.owner.abort();
}

export function progress(label?: string, completed = 0, total = 0): void {
  const { job } = useExportProgress.getState();
  if (!job) return;
  job.owner.signal.throwIfAborted();
  useExportProgress.setState({ job: { ...job, title: label ?? job.title, completed, total } });
}

/** Release an unresponsive read on cancellation. Its eventual result is ignored. */
export function reading<T>(read: Promise<T>): Promise<T> {
  const signal = exportSignal();
  if (!signal) return read;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    read.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Let the browser paint the controls and process the last click before handing bytes to the host. */
export async function writing<T>(write: () => Promise<T>): Promise<T> {
  const { job } = useExportProgress.getState();
  if (!job) throw new Error('The export has ended.');
  await reading(new Promise(resolve => setTimeout(resolve, 32)));
  job.owner.signal.throwIfAborted();
  if (useExportProgress.getState().job?.owner !== job.owner) throw new Error('The export has ended.');
  useExportProgress.setState({ job: { ...job, completed: job.total, saving: true } });
  try {
    return await write();
  } finally {
    if (useExportProgress.getState().job?.owner === job.owner) useExportProgress.setState({ job });
  }
}
