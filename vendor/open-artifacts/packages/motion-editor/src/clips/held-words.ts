/** Words typed into a scene while the agent works, kept per scene until it is done and then written in one go. */
export class HeldWords {
  #held = new Map<string, string>();

  /** What is held for scene `id`, if anything. */
  of(id: string): string | undefined {
    return this.#held.get(id);
  }

  hold(id: string, text: string): void {
    this.#held.set(id, text);
  }

  get size(): number {
    return this.#held.size;
  }

  /** Hands every held text to `write`, in the order they were first held, and forgets them. */
  release(write: (id: string, text: string) => void): void {
    const held = [...this.#held];
    this.#held.clear();
    for (const [id, text] of held) write(id, text);
  }

  /** Forgets everything held; `true` when something was. */
  drop(): boolean {
    const had = this.#held.size > 0;
    this.#held.clear();
    return had;
  }
}
