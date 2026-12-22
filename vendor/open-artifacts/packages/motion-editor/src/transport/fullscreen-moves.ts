/** How long a window moving between screens in full screen is given to settle. */
export const FULLSCREEN_MOVE_SETTLE_MS = 1_200;

/**
 * A window in full screen whose display mode changes is moving between screens. Until it settles, leaving full
 * screen is only noted (and done once it has settled) and entering it is refused; once settled, a window that is no
 * longer in the full-screen display mode takes the page out of full screen too.
 */
export class FullscreenMoves {
  #moving: ReturnType<typeof setTimeout> | undefined;
  #asked = false;
  readonly #inFullscreenMode: () => boolean;
  readonly #exit: () => Promise<void>;

  constructor(inFullscreenMode: () => boolean, exit: () => Promise<void>) {
    this.#inFullscreenMode = inFullscreenMode;
    this.#exit = exit;
  }

  get moving(): boolean {
    return this.#moving !== undefined;
  }

  /** The window's display mode changed while `fullscreen`. */
  modeChanged(fullscreen: boolean): void {
    if (!fullscreen || (this.#moving === undefined && this.#inFullscreenMode())) return;
    clearTimeout(this.#moving);
    this.#moving = setTimeout(() => {
      const leave = this.#asked || !this.#inFullscreenMode();
      this.reset();
      if (!leave) return;
      void this.#exit().then(() => (this.#inFullscreenMode() ? undefined : this.#exit()));
    }, FULLSCREEN_MOVE_SETTLE_MS);
  }

  /** Leaving full screen was asked for: true when it waits for the move to settle. */
  askExit(): boolean {
    if (this.#moving === undefined) return false;
    this.#asked = true;
    return true;
  }

  reset(): void {
    clearTimeout(this.#moving);
    this.#moving = undefined;
    this.#asked = false;
  }
}
