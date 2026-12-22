/**
 * Keeps an imported component's crash inside its own box: the box shows a
 * placeholder with the error and the rest of the artboard keeps drawing.
 *
 * A crashed component is tried again whenever new props reach it, a few times
 * in a row; after that each try waits longer, so a component that keeps
 * throwing on every render does not spin.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Tries in a row, one per new set of props, before the guard starts waiting between them. */
export const TRIES_IN_A_ROW = 5;
/** The first wait once the tries in a row are used up; it doubles each time. */
export const FIRST_WAIT_MS = 1_000;
/** The longest wait; a component that draws this long after its last try starts its count over. */
export const LONGEST_WAIT_MS = 30_000;

export interface GuardState {
  /** Why the component failed, or `null` while it draws. */
  error: string | null;
  /** The owner's version the state belongs to: a new one starts over. */
  version: number;
  /** The content last handed in, to tell new props from a plain re-render. */
  content: ReactNode;
  tries: number;
  triedAt: number;
  /** New props came while it was failing and out of tries in a row: the next try is on a timer. */
  dueLater: boolean;
}

export const FRESH_GUARD: GuardState = { error: null, version: Number.NaN, content: null, tries: 0, triedAt: 0, dueLater: false };

/** The state change new props (or a new owner version) make; `null` when nothing changes. */
export function guardOnProps(state: GuardState, version: number, content: ReactNode, now: number): Partial<GuardState> | null {
  if (!Object.is(version, state.version)) return { ...FRESH_GUARD, version, content };
  if (content === state.content) return null;
  const failing = state.error !== null;
  if (!failing) return { content, tries: now - state.triedAt > LONGEST_WAIT_MS ? 0 : state.tries };
  const outOfTries = state.tries >= TRIES_IN_A_ROW;
  return outOfTries ? { content, dueLater: true } : { ...FRESH_GUARD, version, content, tries: state.tries + 1, triedAt: now };
}

/** How long a guard that is out of tries in a row waits before its next try. */
export function waitBeforeTry(tries: number): number {
  return Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** Math.max(0, tries - TRIES_IN_A_ROW));
}

/**
 * Told by the guarded imports in a component's content whether they are failing. A component whose logic replaced an
 * earlier one (the script was edited) does not mount while one of them is: its `componentDidMount` waits until they
 * draw again, so it does not reach into content that is not there.
 */
export interface MountHolder {
  importFailing(guard: object, failing: boolean): void;
}

export interface ImportGuardProps {
  /** Names the component in the error: `Lib.Card in Main`. */
  label: string;
  /** Bumped when the owner's template or logic changes: the guard starts over. */
  version: number;
  /** What the box shows while the component is failing. */
  fallback(message: string): ReactNode;
  /** Told after every draw while the component fails (`true`), and once when that error goes away (`false`). */
  onError?(message: string, failing: boolean): void;
  /** The component whose content this is, told whether it fails (it waits for it to mount). */
  holder?: MountHolder;
  /** Told when it catches a failure (components drawn without boxes inside it fall back to boxes). */
  onCrash?(): void;
  children: ReactNode;
}

const describe = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error));

export class ImportGuard extends Component<ImportGuardProps, GuardState> {
  override state: GuardState = FRESH_GUARD;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private told: string | null = null;

  static getDerivedStateFromProps(props: ImportGuardProps, state: GuardState): Partial<GuardState> | null {
    return guardOnProps(state, props.version, props.children, Date.now());
  }

  static getDerivedStateFromError(error: unknown): Partial<GuardState> {
    return { error: describe(error) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`${this.props.label} could not draw:`, error, info.componentStack ?? '');
    this.props.onCrash?.();
  }

  override componentDidMount(): void {
    this.afterDraw();
  }

  override componentDidUpdate(previous: ImportGuardProps): void {
    if (previous.holder !== this.props.holder) previous.holder?.importFailing(this, false);
    this.afterDraw();
  }

  override componentWillUnmount(): void {
    this.clearTimer();
    this.tell(null);
    this.props.holder?.importFailing(this, false);
  }

  private afterDraw(): void {
    const { error, dueLater, tries } = this.state;
    this.props.holder?.importFailing(this, error !== null);
    // Said again after each draw: the owner may have cleared its list since (a new template keeps this guard).
    this.tell(error === null ? null : `${this.props.label}: ${error}`);
    if (!dueLater) {
      this.clearTimer();
      return;
    }
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.setState((state) => ({ error: null, dueLater: false, tries: state.tries + 1, triedAt: Date.now() }));
    }, waitBeforeTry(tries));
  }

  private clearTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private tell(message: string | null): void {
    if (message !== null) this.props.onError?.(message, true);
    if (this.told !== null && this.told !== message) this.props.onError?.(this.told, false);
    this.told = message;
  }

  override render(): ReactNode {
    return this.state.error === null ? this.props.children : this.props.fallback(this.state.error);
  }
}
