/**
 * Stills of the film for the timeline, pulled from a second stage of its own so a pull never redraws the one on
 * show. The preview stage is made on the first request and loads a changed film only when a still is asked of it.
 * Stills are kept by revision and frame; one pull runs at a time. A scene card asks with its scene's revision (see
 * `still-revisions.ts`), so a change to one scene leaves the other cards' stills as they are. A still found to be
 * one flat colour is marked blank, for the card to show a cover instead.
 */

import type { PlaySeconds } from '@openartifactsai/motion-core';
import type { StageFilm } from '@openartifactsai/motion-stage';
import { StageController } from './stage-controller.ts';
import { sceneStillRevision, stillRevisions, uniformPixels, type StillRevisions } from './still-revisions.ts';
import { PREVIEW_STAGE_TITLE } from './words.ts';

export const MAX_KEPT_STILLS = 160;
/** How long a still whose clip came late stays usable before its URL is let go. */
const LATE_STILL_KEPT_MS = 60_000;

/** The key a still is kept under: the same frame of the same film at the same width is the same still. */
export const stillKey = (revision: number | string, t: number, fps: number, width: number): string =>
  `${revision}:${Math.round(t * (fps > 0 ? fps : 30))}:${Math.round(width)}`;

/** The side of the small copy a still is read back at to tell whether it is blank. */
const BLANK_PROBE_PX = 24;

/** True when the image at `url` is one flat colour (or cannot be read). */
async function blankStill(url: string): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = BLANK_PROBE_PX;
    canvas.height = BLANK_PROBE_PX;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) return false;
    context.drawImage(image, 0, 0, BLANK_PROBE_PX, BLANK_PROBE_PX);
    return uniformPixels(context.getImageData(0, 0, BLANK_PROBE_PX, BLANK_PROBE_PX).data);
  } catch {
    return false;
  }
}

export class ThumbnailCache {
  readonly #runtime: string;
  #stage: StageController | null = null;
  #host: HTMLDivElement | null = null;
  #film: StageFilm | null = null;
  #revision = -1;
  #revisions: StillRevisions = { shared: '', scenes: new Map() };
  readonly #blank = new Set<string>();
  #loadedRevision = -1;
  #filmWidth = 0;
  #ready: Promise<boolean> | null = null;
  #settleReady: ((ok: boolean) => void) | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #stills = new Map<string, string>();
  readonly #asked = new Map<string, Promise<string | null>>();

  constructor(runtime: string) {
    this.#runtime = runtime;
  }

  /**
   * A new film to take stills of. Stills asked by scene revision are kept while what the scenes share is unchanged
   * (a scene that changed has a new revision, so its old stills are no longer asked for); the rest are let go.
   */
  setFilm(film: StageFilm, revision: number): void {
    const revisions = stillRevisions(film);
    const shared = revisions.shared === this.#revisions.shared;
    this.#film = film;
    this.#revision = revision;
    this.#revisions = revisions;
    if (!shared) this.#clear();
    else this.#asked.clear();
  }

  /** The revision a scene card's stills are kept under (see {@link sceneStillRevision}). */
  sceneRevision(scene: { key: string | null; before: string | null; start: number; dur: number }): string {
    return sceneStillRevision(this.#revisions, scene);
  }

  /** True when the still at `url` is one flat colour. */
  isBlank(url: string): boolean {
    return this.#blank.has(url);
  }

  /** A still already taken, if any; `revision`: the card's scene revision, else the whole film's. */
  peek(t: PlaySeconds, fps: number, width: number, revision?: string): string | undefined {
    const key = stillKey(revision ?? this.#revision, t, fps, width);
    const kept = this.#stills.get(key);
    if (kept !== undefined) {
      this.#stills.delete(key);
      this.#stills.set(key, kept);
    }
    return kept;
  }

  /** A still of the moment `t`, `width` pixels wide, as an image URL; `null` when the stage could not give one. */
  get(t: PlaySeconds, fps: number, width: number, revision?: string): Promise<string | null> {
    const key = stillKey(revision ?? this.#revision, t, fps, width);
    const kept = this.#stills.get(key);
    if (kept !== undefined) return Promise.resolve(kept);
    const asked = this.#asked.get(key);
    if (asked !== undefined) return asked;
    const film = this.#revision;
    const pull = this.#queue.then(() => this.#pull(key, film, t, width));
    this.#queue = pull.catch(() => null);
    this.#asked.set(key, pull);
    void pull.finally(() => this.#asked.delete(key));
    return pull;
  }

  dispose(): void {
    this.#clear();
    this.#stage?.dispose();
    this.#host?.remove();
    this.#stage = null;
    this.#host = null;
  }

  async #pull(key: string, revision: number, t: PlaySeconds, width: number): Promise<string | null> {
    if (revision !== this.#revision) return null;
    const ready = await this.#loaded();
    if (!ready || revision !== this.#revision || this.#stage === null || this.#filmWidth <= 0) return null;
    try {
      const frame = await this.#stage.pullFrame({ t, scale: width / this.#filmWidth, smallMedia: true, readFx: false, smooth: false });
      if (revision !== this.#revision) return null;
      const url = URL.createObjectURL(new Blob([frame.svg], { type: 'image/svg+xml' }));
      // A still drawn before its clip reached the frame is shown, but taken again the next time it is asked for.
      if (frame.clipLate === true) {
        setTimeout(() => URL.revokeObjectURL(url), LATE_STILL_KEPT_MS);
      } else {
        if (await blankStill(url)) this.#blank.add(url);
        this.#keep(key, url);
      }
      return url;
    } catch {
      return null;
    }
  }

  #loaded(): Promise<boolean> {
    if (this.#film === null) return Promise.resolve(false);
    if (this.#ready !== null && this.#loadedRevision === this.#revision) return this.#ready;
    const stage = this.#stage ?? this.#makeStage();
    this.#settleReady?.(false);
    this.#ready = new Promise<boolean>((resolve) => {
      this.#settleReady = resolve;
    });
    this.#loadedRevision = this.#revision;
    stage.load(this.#film);
    return this.#ready;
  }

  #makeStage(): StageController {
    const host = document.createElement('div');
    // On screen but unseen: browsers throttle frames that are off screen or hidden, which would stall the pulls.
    host.style.cssText = 'position:fixed;right:0;bottom:0;width:192px;height:108px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden';
    host.setAttribute('aria-hidden', 'true');
    document.body.appendChild(host);
    const stage = new StageController({
      runtime: this.#runtime,
      title: PREVIEW_STAGE_TITLE,
      events: {
        ready: (message) => {
          this.#filmWidth = message.meta.width;
          this.#settleReady?.(true);
          this.#settleReady = null;
        },
        error: (phase) => {
          if (phase !== 'load') return;
          this.#settleReady?.(false);
          this.#settleReady = null;
        },
      },
    });
    stage.attach(host);
    this.#host = host;
    this.#stage = stage;
    return stage;
  }

  #keep(key: string, url: string): void {
    this.#stills.set(key, url);
    while (this.#stills.size > MAX_KEPT_STILLS) {
      const [oldest, oldUrl] = this.#stills.entries().next().value ?? [];
      if (oldest === undefined || oldUrl === undefined) break;
      this.#stills.delete(oldest);
      this.#blank.delete(oldUrl);
      URL.revokeObjectURL(oldUrl);
    }
  }

  #clear(): void {
    for (const url of this.#stills.values()) URL.revokeObjectURL(url);
    this.#stills.clear();
    this.#blank.clear();
    this.#asked.clear();
  }
}
