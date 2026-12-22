/**
 * A YouTube video in the doc: its still picture with a round Play over it, and YouTube's own player in its place once it
 * is played. Nothing but the picture is loaded until then. The picture comes back when the video ends, and when a paused
 * one is left for the text.
 */
import { type HostedVideo, UNTITLED_VIDEO, videoStills } from '@openartifactsai/docs-core';
import { videoEmbedUrl } from '@openartifactsai/protocol/video-links';
import { playIcon } from './video-player.ts';

/** Where YouTube's player is, and the only place its messages are taken from. */
const PLAYER_ORIGIN = 'https://www.youtube-nocookie.com';

/** Why a video did not play. */
export type PlayFailure = 'refused' | 'silent' | 'offline';

export interface HostedPlayerOptions {
  editable: () => boolean;
  /** Gives the keyboard back to the page, with the video selected. */
  leave: () => void;
  failed: (why: PlayFailure, video: HostedVideo) => void;
}

export interface HostedPlayer {
  dom: HTMLElement;
  /** Shows `video`; one that was playing stops when it is another one. */
  show(video: HostedVideo): void;
  destroy(): void;
}

/** What a message from YouTube's player says. */
export type PlayerSays = { kind: 'playing' | 'paused' | 'ended' | 'blocked' | 'error' | 'alive' } | null;

/** Reads a message YouTube's player posted; null for one that isn't its own kind. */
export function readPlayerMessage(data: unknown): PlayerSays {
  let message: unknown = data;
  if (typeof data === 'string') {
    try {
      message = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!message || typeof message !== 'object') return null;
  const { event, info } = message as { event?: unknown; info?: unknown };
  if (event === 'onError') return { kind: 'error' };
  if (event === 'onAutoplayBlocked') return { kind: 'blocked' };
  if (typeof event !== 'string') return null;
  const state = event === 'onStateChange' ? info : info && typeof info === 'object' ? (info as { playerState?: unknown }).playerState : undefined;
  if (state === 0) return { kind: 'ended' };
  if (state === 1) return { kind: 'playing' };
  if (state === 2) return { kind: 'paused' };
  return { kind: 'alive' };
}

/** The player's address: it starts as it loads, as the person has just pressed Play. */
export function hostedPlayerUrl(video: Pick<HostedVideo, 'id' | 'start'>, origin: string): string {
  return `${videoEmbedUrl({ provider: 'youtube', ...video }, origin) ?? ''}&autoplay=1`;
}

/** How long the player's page may take to load, and to say something once it has, ms. */
const LOAD_MS = 30_000;
const SPEAK_MS = 8_000;

export function hostedPlayer(doc: Document, options: HostedPlayerOptions): HostedPlayer {
  const dom = doc.createElement('span');
  dom.className = 'doc-video doc-hosted';
  const still = doc.createElement('img');
  still.className = 'doc-hosted-still';
  still.draggable = false;
  still.alt = '';
  still.referrerPolicy = 'no-referrer';
  const start = doc.createElement('button');
  start.type = 'button';
  start.className = 'doc-video-start';
  start.append(playIcon(doc));
  const words = doc.createElement('span');
  words.className = 'doc-hosted-words';
  words.setAttribute('aria-hidden', 'true');
  dom.append(words, still, start);

  let shown: HostedVideo | null = null;
  let stills: string[] = [];
  /** The run of the player now in the page; ending it takes the player out. */
  let run: AbortController | null = null;

  const rest = () => {
    run?.abort();
    run = null;
    dom.dataset.state = 'rest';
    start.removeAttribute('aria-busy');
  };

  const nextStill = () => {
    const src = stills.shift();
    if (!src) {
      still.hidden = true;
      return;
    }
    still.hidden = false;
    still.src = src;
  };
  still.addEventListener('error', nextStill);
  // For a video without the large picture YouTube answers with a small grey one.
  still.addEventListener('load', () => {
    if (stills.length && still.naturalWidth <= 120) nextStill();
  });

  const play = () => {
    const video = shown;
    if (!video || run) return;
    const view = doc.defaultView!;
    if (view.navigator.onLine === false) return options.failed('offline', video);
    const here = new AbortController();
    run = here;
    const { signal } = here;
    const fail = (why: PlayFailure) => {
      if (signal.aborted) return;
      rest();
      options.failed(why, video);
    };
    dom.dataset.state = 'loading';
    start.setAttribute('aria-busy', 'true');

    const frame = doc.createElement('iframe');
    frame.className = 'doc-hosted-frame';
    frame.title = `${video.title || UNTITLED_VIDEO} (YouTube player)`;
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    // YouTube refuses to play without the page's origin; the path, which holds the page's token, stays here.
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups');
    let timer = view.setTimeout(() => fail('silent'), LOAD_MS);
    signal.addEventListener('abort', () => {
      view.clearTimeout(timer);
      frame.remove();
    });
    const tell = (message: object) => frame.contentWindow?.postMessage(JSON.stringify(message), PLAYER_ORIGIN);
    const reveal = () => {
      view.clearTimeout(timer);
      if (dom.dataset.state === 'playing') return;
      const hadKeyboard = doc.activeElement === start;
      dom.dataset.state = 'playing';
      start.removeAttribute('aria-busy');
      if (hadKeyboard) frame.focus({ preventScroll: true });
    };
    frame.addEventListener('load', () => {
      tell({ event: 'listening' });
      for (const name of ['onStateChange', 'onError', 'onAutoplayBlocked']) tell({ event: 'command', func: 'addEventListener', args: [name] });
      view.clearTimeout(timer);
      timer = view.setTimeout(() => fail('silent'), SPEAK_MS);
    });
    let paused = false;
    view.addEventListener('message', event => {
      if (event.origin !== PLAYER_ORIGIN || event.source !== frame.contentWindow) return;
      const says = readPlayerMessage(event.data);
      if (!says) return;
      view.clearTimeout(timer);
      paused = says.kind === 'paused' || (paused && says.kind === 'alive');
      if (says.kind === 'error') fail('refused');
      else if (says.kind === 'playing' || says.kind === 'blocked') reveal();
      else if (says.kind === 'ended') {
        const hadKeyboard = doc.activeElement === frame;
        rest();
        if (hadKeyboard) start.focus({ preventScroll: true });
      }
    }, { signal });
    doc.addEventListener('pointerdown', event => {
      if (paused && event.target instanceof Node && !dom.contains(event.target)) rest();
    }, { capture: true, signal });
    frame.src = hostedPlayerUrl(video, view.location.origin);
    dom.append(frame);
  };
  start.addEventListener('click', play);

  dom.addEventListener('keydown', event => {
    if (event.target !== start || !options.editable()) return;
    if (event.key !== 'Escape' && event.key !== 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    options.leave();
  });

  rest();
  return {
    dom,
    show(video) {
      const other = shown?.id !== video.id || shown.start !== video.start;
      if (other) rest();
      if (shown?.id !== video.id) {
        stills = videoStills(video.id);
        nextStill();
      }
      shown = video;
      const name = video.title || UNTITLED_VIDEO;
      words.textContent = name;
      start.setAttribute('aria-label', `Play video: ${name}`);
    },
    destroy: rest,
  };
}
