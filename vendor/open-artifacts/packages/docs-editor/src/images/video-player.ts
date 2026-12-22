/**
 * The page's own controls for a video in the doc: a round Play button over the first frame, then a bar of Play or
 * Pause, the position, the time and Mute that fades while the video plays. The controls are reached with Enter on the
 * selected video and keep the keyboard among themselves; the rest of the frame selects the video like a picture.
 */

/** Seconds an arrow key moves the position. */
export const SEEK_STEP = 5;

/** What the controls are called, with the video's file name when it has one. */
const WORDS = {
  video: (name: string) => (name ? `Video: ${name}` : 'Video'),
  start: (name: string) => (name ? `Play video: ${name}` : 'Play video'),
  bar: (name: string) => (name ? `Video controls: ${name}` : 'Video controls'),
  play: 'Play',
  pause: 'Pause',
  position: 'Video position',
  mute: 'Mute',
  unmute: 'Unmute',
};

/** The controls' selector: events inside them belong to the player, not the editor. */
export const PLAYER_CONTROLS = '.doc-video-start,.doc-video-bar';

const wholeSeconds = (seconds: number): number => (Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0);

/** `m:ss`, or `h:mm:ss` from an hour, as the bar shows the time. */
export function clockTime(seconds: number): string {
  const all = wholeSeconds(seconds);
  const hours = Math.floor(all / 3600);
  const two = (n: number) => String(n).padStart(2, '0');
  const rest = `${two(Math.floor((all % 3600) / 60))}:${two(all % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest.replace(/^0(?=\d)/, '');
}

const counted = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** A length read aloud: "1 minute 5 seconds", leaving out the parts that are zero ("0 seconds" when all are). */
export function spokenTime(seconds: number): string {
  const all = wholeSeconds(seconds);
  const parts: [number, string][] = [
    [Math.floor(all / 3600), 'hour'],
    [Math.floor((all % 3600) / 60), 'minute'],
    [all % 60, 'second'],
  ];
  const said = parts.filter(([n]) => n > 0).map(([n, unit]) => counted(n, unit));
  return said.length ? said.join(' ') : counted(0, 'second');
}

/** What the position slider says: where the video is, and of how long once that is known. */
export const positionText = (at: number, length: number): string => (Number.isFinite(length) && length > 0 ? `${spokenTime(at)} of ${spokenTime(length)}` : spokenTime(at));

/** The keys the position slider moves by, in seconds; a tenth of the video for the page keys. */
export function seekBy(key: string, length: number): number | undefined {
  const page = length / 10 || SEEK_STEP;
  return { ArrowLeft: -SEEK_STEP, ArrowDown: -SEEK_STEP, ArrowRight: SEEK_STEP, ArrowUp: SEEK_STEP, PageDown: -page, PageUp: page }[key];
}

const SVG = 'http://www.w3.org/2000/svg';

/** A stroked 24-unit icon of `shapes` (`[tag, attributes]`), drawn at `size` pixels. */
function icon(doc: Document, size: number, shapes: readonly [string, Record<string, string>][]): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  for (const [name, value] of Object.entries({ width: String(size), height: String(size), viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }))
    svg.setAttribute(name, value);
  for (const [tag, attributes] of shapes) {
    const shape = doc.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    svg.append(shape);
  }
  return svg;
}

const PLAY: [string, Record<string, string>][] = [['polygon', { points: '6 3 20 12 6 21 6 3', fill: 'currentColor' }]];
const PAUSE: [string, Record<string, string>][] = [
  ['rect', { x: '14', y: '4', width: '4', height: '16', rx: '1', fill: 'currentColor' }],
  ['rect', { x: '6', y: '4', width: '4', height: '16', rx: '1', fill: 'currentColor' }],
];
const SOUND: [string, Record<string, string>][] = [
  ['path', { d: 'M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z' }],
  ['path', { d: 'M16 9a5 5 0 0 1 0 6' }],
  ['path', { d: 'M19.4 18.4a9 9 0 0 0 0-12.8' }],
];

/** The Play sign of the round button over a video at rest. */
export const playIcon = (doc: Document): SVGSVGElement => icon(doc, 18, PLAY);

export interface VideoPlayerOptions {
  /** The video's file name, for the controls' labels; empty when it has none. */
  name: string;
  /** Whether the doc may be edited: Tab and Escape then lead back to the page. */
  editable: () => boolean;
  /** Gives the keyboard back to the page, with the video selected. */
  leave: () => void;
}

export interface VideoPlayer {
  dom: HTMLElement;
  video: HTMLVideoElement;
  /** Names the controls after a new file name. */
  rename(name: string): void;
}

/** Puts the keyboard on the control a person would use next: Play at rest, else the bar's current control. */
export function focusPlayer(frame: Element | null): boolean {
  const player = frame?.querySelector<HTMLElement>('.doc-video');
  const target = player?.querySelector<HTMLElement>(player.dataset.state === 'rest' ? '.doc-video-start' : '.doc-video-bar [tabindex="0"], .doc-hosted-frame');
  target?.focus();
  return !!target && target.ownerDocument.activeElement === target;
}

/** Whether `event` is one the player's controls handle, leaving the editor out of it (drags and undo still go to it). */
export function playerTakes(event: Event): boolean {
  if (!(event.target instanceof Element) || !event.target.closest(PLAYER_CONTROLS)) return false;
  if (event.type.startsWith('drag') || event.type === 'drop') return false;
  if (event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey) && !event.altKey && /^[zy]$/i.test(event.key)) return false;
  return true;
}

export function videoPlayer(doc: Document, video: HTMLVideoElement, options: VideoPlayerOptions): VideoPlayer {
  const dom = doc.createElement('span');
  dom.className = 'doc-video';
  dom.dataset.state = 'rest';
  video.controls = false;

  const button = (className: string): HTMLButtonElement => {
    const made = doc.createElement('button');
    made.type = 'button';
    made.className = className;
    return made;
  };
  const start = button('doc-video-start');
  start.append(playIcon(doc));
  const bar = doc.createElement('span');
  bar.className = 'doc-video-bar';
  bar.setAttribute('role', 'toolbar');
  const play = button('doc-video-button');
  const seek = doc.createElement('input');
  seek.type = 'range';
  seek.className = 'doc-video-seek';
  seek.min = '0';
  seek.step = 'any';
  seek.setAttribute('aria-label', WORDS.position);
  const time = doc.createElement('span');
  time.className = 'doc-video-time';
  time.setAttribute('aria-hidden', 'true');
  const mute = button('doc-video-button');
  mute.append(icon(doc, 16, SOUND));
  bar.append(play, seek, time, mute);

  const rename = (name: string) => {
    video.setAttribute('aria-label', WORDS.video(name));
    start.setAttribute('aria-label', WORDS.start(name));
    bar.setAttribute('aria-label', WORDS.bar(name));
  };
  rename(options.name);

  // One control of the bar takes Tab at a time; the arrow keys move between them.
  const controls: HTMLElement[] = [play, seek, mute];
  const usable = (control: HTMLElement) => !(control as HTMLButtonElement | HTMLInputElement).disabled;
  const rove = (to: HTMLElement, focus = false) => {
    if (!usable(to)) return;
    for (const control of controls) control.tabIndex = control === to ? 0 : -1;
    if (focus) to.focus();
  };
  const current = () => controls.find(control => control.tabIndex === 0 && usable(control)) ?? play;
  const neighbour = (from: number, step: number): HTMLElement | undefined => {
    const open = controls.filter(usable);
    if (Math.abs(step) > 1) return step < 0 ? open[0] : open.at(-1);
    for (let at = from + step; at >= 0 && at < controls.length; at += step) if (usable(controls[at]!)) return controls[at];
    return undefined;
  };
  rove(play);
  bar.addEventListener('focusin', event => {
    const control = controls.find(each => each === event.target);
    if (control) rove(control);
  });

  const length = () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0);
  const isPlaying = () => !(video.paused || video.ended);
  let shownPlaying: boolean | null = null;
  let dragging = false;

  const drawPlay = (playing: boolean) => {
    if (playing === shownPlaying) return;
    shownPlaying = playing;
    play.replaceChildren(icon(doc, 16, playing ? PAUSE : PLAY));
    play.setAttribute('aria-label', playing ? WORDS.pause : WORDS.play);
  };
  const drawPosition = (seeking: boolean, playing: boolean) => {
    const total = length();
    const at = total > 0 ? Math.min(video.currentTime || 0, total) : video.currentTime || 0;
    seek.max = total > 0 ? String(total) : '1';
    seek.disabled = !total;
    if (seek.disabled && seek.tabIndex === 0) rove(play);
    // While the slider is held, the pointer says where it is, not the video.
    if (seeking || !dragging) {
      seek.style.setProperty('--doc-video-at', total > 0 ? String(at / total) : '0');
      seek.value = total > 0 ? String(at) : '0';
    }
    // While it plays, a slider that has the keyboard keeps quiet rather than reading every second.
    const said = positionText(at, total);
    const quiet = playing && !seeking && doc.activeElement === seek;
    if (!quiet && seek.getAttribute('aria-valuetext') !== said) seek.setAttribute('aria-valuetext', said);
    time.textContent = total > 0 ? `${clockTime(at)} / ${clockTime(total)}` : clockTime(at);
  };
  const drawMute = () => {
    const muted = String(video.muted);
    if (mute.dataset.muted === muted) return;
    mute.dataset.muted = muted;
    mute.setAttribute('aria-label', video.muted ? WORDS.unmute : WORDS.mute);
  };
  const show = (seeking = false) => {
    const playing = isPlaying();
    if (dom.dataset.state !== 'rest') dom.dataset.state = playing ? 'playing' : 'paused';
    drawPlay(playing);
    drawPosition(seeking, playing);
    drawMute();
  };

  const startPlaying = () => {
    video.play()?.catch(() => undefined);
  };
  // The first press leaves the rest state for good: from then on the bar shows, and takes the keyboard.
  const begin = () => {
    dom.dataset.state = 'paused';
    startPlaying();
    show();
    rove(play, true);
  };
  const toggle = () => {
    if (dom.dataset.state === 'rest') return begin();
    if (isPlaying()) return video.pause();
    startPlaying();
  };
  const toggleMute = () => {
    video.muted = !video.muted;
    show();
  };
  for (const [control, act] of [[start, begin], [play, toggle], [mute, toggleMute]] as const) control.addEventListener('click', act);
  seek.addEventListener('pointerdown', () => void (dragging = true));
  for (const type of ['pointerup', 'pointercancel', 'change', 'blur']) seek.addEventListener(type, () => void (dragging = false));
  seek.addEventListener('input', () => {
    video.currentTime = Number(seek.value);
    show(true);
  });
  for (const type of ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'loadedmetadata', 'volumechange']) video.addEventListener(type, () => show());

  dom.addEventListener('keydown', event => {
    if (!(event.target instanceof Element) || !event.target.closest(PLAYER_CONTROLS)) return;
    const editable = options.editable();
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    // Holding a key down acts once.
    if (event.repeat && ['Enter', ' ', 'k', 'm'].includes(event.key)) return done();
    if (event.key === 'Escape') {
      if (!editable) return;
      done();
      options.leave();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const from = controls.indexOf(event.target as HTMLElement);
    const tab = event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0;
    const arrow = event.target === seek ? 0 : ({ ArrowLeft: -1, ArrowRight: 1, Home: -9, End: 9 } as Record<string, number>)[event.key] ?? 0;
    const step = event.target === seek || editable ? tab || arrow : arrow;
    const next = from >= 0 && step !== 0 ? neighbour(from, step) : undefined;
    if (next && next !== event.target) {
      done();
      rove(next, true);
      return;
    }
    // Tab past the last control (or before the first) goes back to the page in an editable doc.
    if (tab !== 0 && editable) {
      done();
      options.leave();
      return;
    }
    const by = event.target === seek ? seekBy(event.key, length()) : undefined;
    if (by !== undefined) {
      done();
      video.currentTime = Math.max(0, Math.min(length() || Infinity, (video.currentTime || 0) + by));
      show(true);
    } else if (event.key === 'k') {
      done();
      toggle();
    } else if (event.key === 'm') {
      done();
      toggleMute();
    }
  });

  dom.addEventListener('mousedown', event => {
    const on = event.target instanceof Element ? event.target : null;
    const control = on?.closest<HTMLElement>('button,input') ?? null;
    if (on?.closest(PLAYER_CONTROLS) && (control === null || !usable(control))) event.preventDefault();
  });
  dom.addEventListener('pointerdown', event => {
    const onControls = event.target instanceof Element ? event.target.closest(PLAYER_CONTROLS) : null;
    if (onControls) {
      const control = (event.target as Element).closest<HTMLElement>('button,input');
      const live = control !== null && usable(control);
      // A press on the bar's empty part keeps the editor's selection, and gives the keyboard to the bar.
      if (!live) event.preventDefault();
      (live ? control : dom.dataset.state === 'rest' ? start : current()).focus({ preventScroll: true });
    }
    // A drag that starts on the controls moves the slider, not the video: the frame stops being draggable until the press ends.
    const frame = onControls ? dom.closest<HTMLElement>('[draggable="true"]') : null;
    if (!frame) return;
    frame.draggable = false;
    const ended = new AbortController();
    const back = () => {
      ended.abort();
      frame.draggable = true;
    };
    for (const type of ['pointerup', 'pointercancel']) doc.addEventListener(type, back, { capture: true, signal: ended.signal });
  });

  show();
  dom.append(video, start, bar);
  return { dom, video, rename };
}
