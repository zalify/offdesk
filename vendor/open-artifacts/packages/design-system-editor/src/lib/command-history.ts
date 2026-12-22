/** Reversible changes made outside browser input, such as typing in a separate address field. */
export class CommandHistory<Change> {
  private back: Change[] = [];
  private forward: Change[] = [];

  clear(): void {
    this.back.length = this.forward.length = 0;
  }

  record(inverse: Change): void {
    this.forward.length = 0;
    this.back.push(inverse);
    if (this.back.length > 40) this.back.shift();
  }

  step(redo: boolean, apply: (change: Change) => Change | null): boolean {
    const entry = (redo ? this.forward : this.back).pop();
    if (entry === undefined) return false;
    const inverse = apply(entry);
    if (inverse === null) {
      this.clear();
      return false;
    }
    (redo ? this.back : this.forward).push(inverse);
    return true;
  }
}
