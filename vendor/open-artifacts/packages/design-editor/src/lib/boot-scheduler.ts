/** Only one background artboard boots at a time. An explicit interaction can jump the queue. */
interface BootEnvironment {
  busySince(): number | null;
  rank(file: string): number;
}

interface Request {
  file: string;
  grant(): void;
}

export class ArtboardBootScheduler {
  private readonly env: BootEnvironment;
  private waiting: Request[] = [];
  private readonly booting = new Map<string, ReturnType<typeof setTimeout>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private booted = 0;

  constructor(env: BootEnvironment) {
    this.env = env;
  }

  request(file: string, grant: () => void): () => void {
    this.drop(file);
    this.waiting = this.waiting.filter(item => item.file !== file);
    const state = { file, grant };
    if (this.env.rank(file) < 0) this.start(state);
    else {
      this.waiting.push(state);
      this.pump();
    }
    return () => {
      const index = this.waiting.indexOf(state);
      if (index >= 0) this.waiting.splice(index, 1);
    };
  }

  done(file: string): void {
    const length = this.waiting.length;
    this.waiting = this.waiting.filter(item => item.file !== file);
    if (this.drop(file) || this.waiting.length !== length) this.pump();
  }

  expedite(file: string): void {
    const index = this.waiting.findIndex(item => item.file === file);
    if (index >= 0) this.start(this.waiting.splice(index, 1)[0]!);
  }

  get inFlight(): number {
    return this.booting.size;
  }

  stop(): void {
    clearTimeout(this.timer);
    this.waiting = [];
    for (const timer of this.booting.values()) clearTimeout(timer);
    this.booting.clear();
    this.booted = 0;
  }

  private drop(file: string): boolean {
    const entry = this.booting.get(file);
    if (entry === undefined) return false;
    clearTimeout(entry);
    this.booting.delete(file);
    this.booted++;
    return true;
  }

  private start(item: Request): void {
    // A frame that never reports ready must not strand the rest of the queue.
    this.booting.set(item.file, setTimeout(() => this.done(item.file), 2500));
    item.grant();
  }

  private pump(): void {
    clearTimeout(this.timer);
    const since = this.env.busySince();
    const busy = this.booted > 0 && since != null && performance.now() - since < 2000;
    while (!busy && this.waiting.length && this.booting.size < 1) this.start(this.next());
    if (busy && this.waiting.length) this.timer = setTimeout(() => this.pump(), 120);
  }

  private next(): Request {
    let index = 0;
    let rank = this.env.rank(this.waiting[0]!.file);
    for (let i = 1; i < this.waiting.length; i++) {
      const value = this.env.rank(this.waiting[i]!.file);
      if (value < rank) {
        index = i;
        rank = value;
      }
    }
    return this.waiting.splice(index, 1)[0]!;
  }
}
