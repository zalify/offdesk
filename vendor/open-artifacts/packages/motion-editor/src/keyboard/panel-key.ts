/**
 * Mod+\ hides the side panel and, where the page sits in a host with a sidebar, the host's sidebar too; the next press
 * brings back what that press hid (or opens the panel when nothing was hidden by it). A sidebar the person opens again
 * themselves forgets what was hidden. The host answers by telling its sidebar again; a press made before it answered
 * waits for the answer (at most {@link HOST_ANSWER_MS}), and one less than {@link PRESS_GAP_MS} after the last waits
 * that long; a second press while one waits takes both back.
 */

export const PRESS_GAP_MS = 500;
export const HOST_ANSWER_MS = 1500;

/** What a press does: the panel's new state (`undefined`: left as it is) and what the host is asked (`null`: nothing). */
export interface PanelKeyStep {
  panel: boolean | undefined;
  sidebar: boolean | null;
}

/** What the page has: the panel open, closed or none (`null`); the host's sidebar shown, hidden or none (`null`). */
export interface PanelKeyView {
  panel: boolean | null;
  sidebar: boolean | null;
}

export class PanelKey {
  /** What the last hiding press hid; `null` after a press that showed. */
  #hid: { panel: boolean; sidebar: boolean } | null = null;
  /** The ask the host has not answered yet. */
  #asked: { show: boolean; at: number } | null = null;
  #askedAt = Number.NEGATIVE_INFINITY;
  #sidebar: boolean | null = null;

  /** The host told its sidebar (again). */
  heard(sidebar: boolean | null): void {
    const before = this.#sidebar;
    this.#sidebar = sidebar;
    if (sidebar === before) return;
    this.#asked = null;
    if (before === false && sidebar === true) this.#hid = null;
  }

  /** How long a press made `now` waits before it counts (0: at once). */
  waitFor(now: number): number {
    const gap = this.#asked === null ? PRESS_GAP_MS : HOST_ANSWER_MS;
    return Math.max(0, this.#askedAt + gap - now);
  }

  /** What a press does now, without doing it. */
  step(view: PanelKeyView, now: number): PanelKeyStep {
    const hiddenByUs = view.sidebar === false && (this.#hid === null ? view.panel === null : this.#hid.sidebar);
    // The host did not hide its sidebar when asked: the press shows what it can instead of asking again.
    const unanswered = this.#asked !== null && !this.#asked.show && now - this.#asked.at >= HOST_ANSWER_MS;
    if (unanswered && (view.panel === false || (view.panel === null && hiddenByUs))) {
      return { panel: view.panel === false ? true : undefined, sidebar: hiddenByUs ? true : null };
    }
    if (view.panel === true || view.sidebar === true) {
      return { panel: view.panel === true ? false : undefined, sidebar: view.sidebar === true ? false : null };
    }
    const reopens = view.panel === false && (this.#hid?.panel === true || !hiddenByUs);
    return { panel: reopens ? true : undefined, sidebar: hiddenByUs ? true : null };
  }

  /** Makes a press: works out its step, remembers what it hid and what it asked, and returns the step. */
  press(view: PanelKeyView, now: number): PanelKeyStep {
    const step = this.step(view, now);
    const showing = this.#asked?.show === true;
    const hides = step.panel === false || step.sidebar === false;
    this.#hid = hides ? { panel: step.panel === false || this.#hid?.panel === true, sidebar: view.sidebar === true || showing } : null;
    if (step.sidebar !== null) {
      this.#asked = { show: step.sidebar, at: now };
      this.#askedAt = now;
    } else if (!showing) this.#asked = null;
    return step;
  }
}
