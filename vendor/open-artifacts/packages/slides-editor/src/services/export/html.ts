/**
 * HTML export: one self-contained page that presents the deck.
 *
 * Every slide is rendered offscreen and its fitted markup copied as it is
 * (text already shrunk to fit, so the page needs no layout code), with the
 * slide stylesheet, the page reset and the build keyframes. Pictures,
 * uploaded clips and fonts are inlined as `data:` URLs while they fit the
 * budgets; larger clips stay links to the deck online. A page that would
 * pass the download limit gets its largest pictures made smaller, one by
 * one, until it fits (picture-fit.ts). Embedded pages run again in sandboxed
 * frames; hosted videos load their player while their slide shows. The
 * built-in player (player.ts) scales and plays the deck.
 */

import { uiFormat, uiText } from '../../i18n/locale.ts';
import { nodeAt, parsePathKey, SLIDE_HEIGHT, SLIDE_WIDTH, videoEmbedUrl, type ImageNode, type TransitionDetails } from '@openartifactsai/slides-core';
import type { HtmlQuality } from '../exports.ts';
import { BUILD_MS, buildVariables, slideStylesheet } from '../../render/css.ts';
import { fontFaceRule, localFonts } from '../../render/fonts.ts';
import { embedDocument } from '../../render/embed-still.ts';
import { mountSlide, PAGE_RESET } from '../capture.ts';
import { localSlide } from '../location.ts';
import { currentSourceDeck } from '../../state/deck.ts';
import { elementMotion, readMotionRules } from '../motion.ts';
import { buildSteps, TRANSITION_MS } from '../present.ts';
import { blobToDataUrl, shrinkPicture } from '@openartifactsai/export-kit';
import { deckFontCss, deckText } from './fonts.ts';
import { BROWSER_LIMIT } from './files.ts';
import { linkToFit, picturesShrunkNote, shrinkToFit, stepsBelow } from './picture-fit.ts';
import { breathe, type ExportJob, type ExportSlide } from './job.ts';
import { PAGE_LABELS } from './page-tools.ts';
import { PLAYER_CSS, PLAYER_SCRIPT, READER_CSS } from './player.ts';
import { TEXT_SCALE_SCRIPT } from '../../lib/text-scale.ts';

/** Largest uploaded clip inlined, bytes (clips are never re-encoded). */
const MAX_INLINE_CLIP = Math.floor(BROWSER_LIMIT * 3 / 4);
/** Most bytes of fonts inlined in one page. */
const MAX_FONT_BYTES = 8 * 1024 * 1024;

/** How much smaller pictures get at one step. */
export interface HtmlPictureStep {
  /** The long edge is at most this many times the size the picture is shown at on its slide. */
  scale: number;
  /** Encoder quality. */
  quality: number;
}

/**
 * The picture steps, sharpest first. Better starts at the second, Good at
 * the last; Best keeps every file as it is. A page that would pass the
 * download limit shrinks pictures through the steps below its start.
 */
export const HTML_STEPS: readonly HtmlPictureStep[] = [
  { scale: 2, quality: 0.85 },
  { scale: 1.5, quality: 0.8 },
  { scale: 1, quality: 0.72 },
];

/** The step a quality starts at; null keeps pictures as they are. */
export function htmlStartStep(quality: HtmlQuality): number | null {
  return quality === 'best' ? null : quality === 'better' ? 1 : HTML_STEPS.length - 1;
}

/** Smallest long edge a shrunk picture keeps, px. */
const MIN_SHRINK_EDGE = 256;

/** The long edge a picture is shrunk to at a step, px (`shown`: its long edge on the slide, the slide's when unknown). */
function shrinkEdge(step: HtmlPictureStep, shown: number): number {
  return Math.max(MIN_SHRINK_EDGE, Math.ceil((shown > 0 ? shown : Math.max(SLIDE_WIDTH, SLIDE_HEIGHT)) * step.scale));
}

// Never write an editor's temporary asset URL into a portable file.
const EMPTY_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** A file inlined in the page. */
interface PageFile {
  /** What the markup holds in its place. */
  mark: string;
  src: string;
  /** Public fallback for a remote picture, a transparent pixel or an omitted clip. */
  link: string;
  /** The `data:` URL written for it. */
  data: string;
  bytes: number;
  /** Times the page writes it (counted once the page is put together). */
  uses: number;
  /** Long edge it is shown at, px (0 when unknown); pictures only. */
  shown: number;
  online: 'pictureOnline' | 'videoOnline';
  slides: number[];
}

const PLAY_ICON =
  '<svg width="72" height="72" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z"/></svg>';

/** Escapes text for HTML. */
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Turns asset references into marks for inlined files, or into absolute links. */
class Inliner {
  /** Address (and size it is shrunk to) → what was written and how. */
  private readonly done = new Map<string, { url: string; how: 'inlined' | 'online' | 'missing' | 'foreign'; file?: PageFile }>();
  /** The files inlined, by the number in their mark. */
  readonly files: PageFile[] = [];
  // A slide, title, note or pasted HTML can itself mention a file-shaped string.
  readonly prefix = `data:,page-${crypto.getRandomValues(new Uint32Array(4)).join('-')}-`;
  readonly clips = new Map<string, number>();

  private readonly job: ExportJob;
  private readonly step: HtmlPictureStep | undefined;

  constructor(job: ExportJob, step: HtmlPictureStep | undefined) {
    this.job = job;
    this.step = step;
  }

  /**
   * Remote pictures can keep their public link. For a missing local picture
   * keep the placement and description. At a quality step a picture is
   * shrunk to the size it is shown at (`shown`, its long edge in slide px;
   * the slide's when unknown) before it is inlined.
   */
  async url(src: string, slide: number, online: 'pictureOnline' | 'videoOnline', shown?: number): Promise<string> {
    if (!src || src.startsWith('data:')) return src;
    const assets = this.job.capture.assets;
    const absolute = assets.url(src);
    const tier = online === 'pictureOnline' ? this.step : undefined;
    const edge = tier ? shrinkEdge(tier, shown ?? 0) : 0;
    const key = tier ? `${absolute} ${edge}` : absolute;
    let result = this.done.get(key);
    if (!result) {
      const foreign = /^https?:/i.test(absolute) && new URL(absolute).origin !== location.origin;
      const original = await assets.blob(src);
      const link = online === 'videoOnline' ? '' : foreign ? absolute : EMPTY_PICTURE;
      result = { url: link, how: foreign ? original ? 'online' : 'foreign' : 'missing' };
      const blob = original && tier ? ((await shrinkPicture(original, edge, tier.quality).catch(() => null)) ?? original) : original;
      if (blob && (online === 'pictureOnline' || blob.size <= MAX_INLINE_CLIP)) {
        const data = blob === original ? await assets.dataUrl(src) : await blobToDataUrl(blob).catch(() => null);
        if (data) {
          const file: PageFile = { mark: this.prefix + this.files.length, src, link, data, bytes: data.length, uses: 0, shown: 0, online, slides: [] };
          this.files.push(file);
          result = { url: file.mark, how: 'inlined', file };
        }
      }
      this.done.set(key, result);
    }
    if (result.file) {
      result.file.shown = Math.max(result.file.shown, shown ?? 0);
      result.file.slides.push(slide);
    }
    if (result.how === 'online') this.job.notes.add(online, slide);
    else if (result.how === 'missing') this.job.notes.add(online === 'videoOnline' ? 'video' : 'picture', slide);
    return result.url;
  }
}

/** The long edge an element is shown at, in slide px (layout size, so the offscreen scale does not count). */
function shownEdge(el: Element | undefined): number | undefined {
  if (!(el instanceof HTMLElement)) return undefined;
  const edge = Math.max(el.offsetWidth, el.offsetHeight);
  return edge > 0 ? edge : undefined;
}

/** Replaces `url(…)` references in an element's inline style. */
async function inlineStyle(el: Element, inliner: Inliner, slide: number, shown?: number): Promise<void> {
  const style = el.getAttribute('style');
  if (!style || !style.includes('url(')) return;
  let next = style;
  for (const match of style.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
    const raw = match[2]!.replace(/&quot;/g, '');
    if (raw.startsWith('data:')) continue;
    next = next.replace(match[0], `url("${await inliner.url(raw, slide, 'pictureOnline', shown)}")`);
  }
  el.setAttribute('style', next);
}

/** Turns a video frame's poster into a playable clip (or a hosted player's holder). */
async function videoFrame(frame: HTMLElement, node: ImageNode, entry: ExportSlide, inliner: Inliner, job: ExportJob): Promise<void> {
  const video = node.video!;
  const poster = Array.from(frame.children).find((child): child is HTMLImageElement => child instanceof HTMLImageElement) ?? null;
  frame.setAttribute('data-open-artifacts-media', '');
  frame.setAttribute('data-open-artifacts-start', video.startOnClick ? 'click' : 'auto');
  if (video.delay && !video.startOnClick) frame.setAttribute('data-open-artifacts-delay', String(video.delay));
  if (video.src) {
    const clip = frame.ownerDocument.createElement('video');
    const mark = await inliner.url(video.src, entry.number, 'videoOnline');
    if (!mark) return;
    if (!inliner.clips.has(mark)) inliner.clips.set(mark, inliner.clips.size);
    clip.setAttribute('data-open-artifacts-clip', String(inliner.clips.get(mark)));
    if (node.alt) clip.setAttribute('aria-label', node.alt);
    clip.setAttribute('playsinline', '');
    clip.setAttribute('preload', 'none');
    if (!video.sound) clip.setAttribute('muted', '');
    if (video.loop !== false) clip.setAttribute('loop', '');
    if (poster) {
      const src = poster.getAttribute('src');
      if (src) clip.setAttribute('poster', src);
      const style = poster.getAttribute('style');
      if (style) clip.setAttribute('style', style);
      poster.replaceWith(clip);
    } else {
      clip.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover');
      frame.prepend(clip);
    }
  } else if (video.link) {
    const url = videoEmbedUrl(video.link);
    if (url) {
      frame.setAttribute('data-open-artifacts-hosted', url);
      job.notes.add('hostedVideo', entry.number);
    }
  }
  if (node.alt) frame.setAttribute('aria-label', node.alt);
  if (video.src || video.link) {
    const button = frame.ownerDocument.createElement('button');
    button.type = 'button';
    button.className = 'open-artifacts-play';
    button.setAttribute('aria-label', PAGE_LABELS.play);
    button.innerHTML = PLAY_ICON;
    frame.appendChild(button);
  }
}

/** The plan of one slide for the player. */
interface SlidePlan {
  id: string;
  transition?: string;
  transitionStyle?: TransitionDetails;
  advance?: number;
  loop?: true;
  builds: { child: number; enters: boolean }[];
  steps: { enter: number[]; exit: number[]; auto: boolean }[];
}

/** One slide's markup, ready for the page. */
async function slideMarkup(entry: ExportSlide, job: ExportJob, inliner: Inliner, rules: ReturnType<typeof readMotionRules>): Promise<{ html: string; plan: SlidePlan; keyframes: string }> {
  const slide = entry.slide;
  const mounted = await mountSlide(slide, job.capture, false);
  try {
    const copy = mounted.root.cloneNode(true) as HTMLElement;
    copy.setAttribute('data-open-artifacts-mode', 'present');
    // Pictures and backgrounds.
    // The clone keeps the mounted slide's element order, so sizes read from the original.
    const shownImgs = Array.from(mounted.root.querySelectorAll('img'));
    for (const [i, img] of Array.from(copy.querySelectorAll('img')).entries()) {
      img.removeAttribute('srcset');
      img.removeAttribute('loading');
      const src = img.getAttribute('src');
      if (src) img.setAttribute('src', await inliner.url(src, entry.number, 'pictureOnline', shownEdge(shownImgs[i])));
    }
    const shownStyled = Array.from(mounted.root.querySelectorAll('[style*="url("]'));
    for (const [i, el] of Array.from(copy.querySelectorAll('[style*="url("]')).entries()) await inlineStyle(el, inliner, entry.number, shownEdge(shownStyled[i]));
    await inlineStyle(copy, inliner, entry.number, shownEdge(mounted.root));
    for (const image of Array.from(copy.querySelectorAll<SVGImageElement>('svg image'))) {
      const href = image.getAttribute('href') ?? image.getAttribute('xlink:href');
      if (href && !href.startsWith('data:')) image.setAttribute('href', await inliner.url(href, entry.number, 'pictureOnline'));
    }
    // Keep jumps within the exported deck functional when the file is offline.
    for (const element of [copy, ...Array.from(copy.querySelectorAll('[lang]'))]) element.removeAttribute('lang');
    for (const link of Array.from(copy.querySelectorAll('a[href]'))) {
      link.removeAttribute('tabindex');
      const linked = localSlide(link.getAttribute('href')!);
      const destination = linked ? job.slides.findIndex((item) => item.slide.id === linked) : -1;
      if (destination >= 0) {
        link.setAttribute('href', `#${destination + 1}`);
        link.setAttribute('data-slide-jump', String(destination));
        link.removeAttribute('target');
        link.removeAttribute('rel');
        continue;
      }
      if (linked) {
        link.removeAttribute('href');
        link.removeAttribute('target');
        continue;
      }
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    }
    // Embedded pages run again (code frames stay as captured stills offline).
    for (const still of Array.from(copy.querySelectorAll<HTMLElement>('.open-artifacts-embed-still'))) {
      const node = nodeAt(slide, parsePathKey(still.getAttribute('data-open-artifacts-path') ?? ''));
      if (node?.kind !== 'embed' || node.scene) continue;
      const frame = copy.ownerDocument.createElement('iframe');
      for (const name of ['data-open-artifacts-path', 'data-open-artifacts-kind', 'style']) {
        const value = still.getAttribute(name);
        if (value !== null) frame.setAttribute(name, value);
      }
      frame.className = still.className.replace(/\bopen-artifacts-embed-still\b/, '').trim();
      frame.setAttribute('title', uiText('Embedded page'));
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('loading', 'lazy');
      frame.setAttribute('tabindex', '-1');
      frame.style.pointerEvents = 'none';
      frame.setAttribute('srcdoc', embedDocument(node.html));
      still.replaceWith(frame);
    }
    // Videos.
    for (const frame of Array.from(copy.querySelectorAll<HTMLElement>('[data-open-artifacts-kind="image"]'))) {
      const node = nodeAt(slide, parsePathKey(frame.getAttribute('data-open-artifacts-path') ?? ''));
      if (node?.kind === 'image' && node.video) await videoFrame(frame, node, entry, inliner, job);
    }
    // Pinned children: ids for magic move, effects for builds/timing, object-level data-href jumps.
    for (const el of Array.from(copy.children)) {
      const key = el.getAttribute('data-open-artifacts-path') ?? '';
      if (!/^\d+$/.test(key)) continue;
      const node = slide.children[Number(key)];
      if (!node) continue;
      if (node.id) el.setAttribute('data-open-artifacts-id', node.id);
      if (node.timing && node.timing !== 'none') {
        const eff = node.timing.effect ?? 'fade';
        if (node.timing.leaves) el.setAttribute('data-open-artifacts-out', eff);
        if (el instanceof HTMLElement || el instanceof SVGElement) {
          for (const [name, value] of Object.entries(buildVariables(node.timing))) el.style.setProperty(name, value);
        }
        el.setAttribute(node.timing.exit ? 'data-open-artifacts-out' : 'data-open-artifacts-in', eff);
      } else {
        if (node.buildIn) el.setAttribute('data-open-artifacts-in', node.buildIn.effect);
        if (node.buildOut) el.setAttribute('data-open-artifacts-out', node.buildOut.effect);
      }
      if (node.link) {
        if (node.link.startsWith('#')) {
          const dest = job.slides.findIndex((item) => item.slide.id === node.link!.slice(1));
          if (dest >= 0) el.setAttribute('data-slide-jump', String(dest));
        } else if (node.link === 'next' || node.link === 'previous' || node.link === 'first' || node.link === 'last') {
          el.setAttribute('data-slide-jump', node.link);
        } else {
          el.setAttribute('data-object-href', node.link);
        }
      }
    }
    let keyframes = '';
    if (slide.motion) {
      const motion = slide.motion;
      const fragments = new Set(motion.fragments.map(fragment => fragment.origin));
      for (const element of [copy, ...copy.querySelectorAll<HTMLElement>('[data-open-artifacts-path]')]) {
        const node = element === copy ? undefined : nodeAt(slide, parsePathKey(element.dataset.openArtifactsPath ?? ''));
        const origin = element === copy ? 0 : node?.origin;
        if (origin === undefined) continue;
        if (fragments.has(origin)) element.dataset.fragment = String(origin);
        if (node?.buildIn || node?.buildOut || !(motion.elements[origin] || motion.starting[origin])) continue;
        const effect = elementMotion(motion.elements[origin] ?? {}, motion.starting[origin], rules, `oa-start-${entry.number}-${origin}`);
        if (effect.animation) element.dataset.animation = effect.animation;
        if (effect.count) element.dataset.count = JSON.stringify(effect.count);
        keyframes += effect.keyframes;
      }
    }
    const builds: SlidePlan['builds'] = [];
    slide.children.forEach((child, i) => {
      if (child.timing && child.timing !== 'none') {
        builds.push({ child: i, enters: !child.timing.exit });
      } else if (child.buildIn || child.buildOut) {
        builds.push({ child: i, enters: Boolean(child.buildIn) });
      }
    });
    const plan: SlidePlan = {
      id: slide.id,
      transition: slide.transitionStyle?.as ?? slide.transition,
      transitionStyle: slide.transitionStyle,
      ...(slide.advance ? { advance: slide.advance } : {}),
      ...(slide.loop ? { loop: true } : {}),
      builds,
      steps: buildSteps(slide),
    };
    return { html: copy.outerHTML, plan, keyframes };
  } finally {
    mounted.dispose();
  }
}

/** The deck's fonts for the page: inlined within budget, else linked. */
async function pageFonts(job: ExportJob): Promise<string> {
  const faces = job.capture.faces;
  const bundle = await deckFontCss(faces, {
    text: deckText(job.slides.map((entry) => entry.slide)),
    assets: job.capture.assets,
    maxBytes: MAX_FONT_BYTES,
  });
  const parts: string[] = [];
  for (const href of bundle.links) parts.push(`<link rel="stylesheet" href="${escapeHtml(href)}">`);
  if (bundle.links.length) job.notes.add('fontsLinked');
  const rules = [bundle.css];
  for (const face of Object.values(faces)) {
    const files = localFonts(face);
    if (!files.length || !bundle.missing.includes(face.family)) continue;
    for (const file of files) rules.push(fontFaceRule(face, job.capture.assets.url(file.src), file));
    job.notes.text(uiText('Some uploaded fonts load from the deck online.'));
  }
  parts.push(`<style>${rules.join('\n').replace(/<\/style/gi, '<\\/style')}</style>`);
  return parts.join('\n');
}

/**
 * Fits the page under the download limit: pictures are made smaller through
 * the steps below `start`, the largest first; when that cannot save enough,
 * the largest files are linked to the deck online instead. Changes the
 * files' `data` in place; `skeleton` is the page's bytes besides them.
 */
async function fitPage(job: ExportJob, files: PageFile[], skeleton: number, start: number | null): Promise<void> {
  const over = files.reduce((sum, file) => sum + file.bytes * file.uses, skeleton) - BROWSER_LIMIT;
  if (over <= 0) return;
  const assets = job.capture.assets;
  const pictures = files.filter((file) => file.online === 'pictureOnline');
  const shrunk = await shrinkToFit(pictures, stepsBelow(start, HTML_STEPS.length), over, async (file, step) => {
    const original = await assets.blob(file.src);
    const smaller = original && (await shrinkPicture(original, shrinkEdge(HTML_STEPS[step]!, file.shown), HTML_STEPS[step]!.quality).catch(() => null));
    const data = smaller ? await blobToDataUrl(smaller).catch(() => null) : null;
    await breathe();
    return data ? { data, bytes: data.length } : null;
  });
  if (shrunk) {
    for (const [file, smaller] of shrunk) Object.assign(file, smaller);
    if (shrunk.size) job.notes.text(picturesShrunkNote(shrunk.size));
    return;
  }
  for (const file of linkToFit(files, over, (file) => file.link.length)) {
    Object.assign(file, { data: file.link, bytes: file.link.length });
    const message = file.online === 'videoOnline' ? 'video' : file.link === EMPTY_PICTURE ? 'picture' : 'pictureOnline';
    for (const slide of file.slides) job.notes.add(message, slide);
  }
}

/** Writes the deck as a self-contained HTML page. */
export async function exportHtml(job: ExportJob, options: { quality: HtmlQuality; notes?: boolean } = { quality: 'best' }): Promise<Blob> {
  const start = htmlStartStep(options.quality);
  const inliner = new Inliner(job, start === null ? undefined : HTML_STEPS[start]);
  const fonts = await pageFonts(job);
  const motionCss = [...(currentSourceDeck()?.sheet.motion ?? [])];
  const rules = readMotionRules(motionCss);
  const frames: string[] = [];
  const plans: SlidePlan[] = [];
  for (const [index, entry] of job.slides.entries()) {
    job.begin(entry.number);
    const { html, plan, keyframes } = await slideMarkup(entry, job, inliner, rules);
    if (keyframes) motionCss.push(keyframes);
    frames.push(`<section class="open-artifacts-frame${index === 0 ? ' open-artifacts-on' : ''}" aria-roledescription="${escapeHtml(uiText('slide'))}" aria-label="${escapeHtml(uiFormat`Slide ${index + 1}`)}">${html}</section>`);
    plans.push(plan);
    job.progress(index + 1);
    await breathe();
  }
  if (frames.length === 0) throw new Error(uiText('There are no slides to export.'));
  const speaker = options.notes ? job.slides.map(item => item.slide.notes.trim()) : undefined;
  const plan = JSON.stringify({
    buildMs: BUILD_MS, durations: TRANSITION_MS, slides: plans, labels: PAGE_LABELS,
    notes: speaker?.some(Boolean) ? speaker : undefined,
  }).replace(/</g, '\\u003c');
  const clips = [...inliner.clips].map(([mark, id]) =>
    `<script type="application/octet-stream" id="open-artifacts-video-${id}">${mark}</script>`,
  ).join('\n');
  const readerStyle = `:root{--slide-aspect:${SLIDE_WIDTH}/${SLIDE_HEIGHT};--page-scale:calc(100vw / ${SLIDE_WIDTH}px)}
${READER_CSS}`;
  const page =
    '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="generator" content="Open Artifacts">\n' +
    `<script>${TEXT_SCALE_SCRIPT}</script>\n` +
    `<title>${escapeHtml(job.title)}</title>\n` +
    `${fonts}\n` +
    `<style>${PAGE_RESET}\n${slideStylesheet()}\n${PLAYER_CSS.replaceAll('1920px', `${SLIDE_WIDTH}px`).replaceAll('1080px', `${SLIDE_HEIGHT}px`)}\n${readerStyle}\n${motionCss.join('\n').replace(/<\/style/gi, '<\\/style')}</style>\n` +
    `<noscript><style>${readerStyle.replaceAll('html.open-artifacts-reader', 'html').replaceAll('.open-artifacts-reader ', '')}</style></noscript>\n` +
    '</head>\n<body>\n' +
    `<main class="open-artifacts-deck" aria-roledescription="${escapeHtml(uiText('slide deck'))}" aria-label="${escapeHtml(job.title)}">\n${frames.join('\n')}\n</main>\n` +
    '<div class="open-artifacts-hud" aria-hidden="true"></div>\n' +
    clips +
    `<script type="application/json" id="open-artifacts-plan">${plan}</script>\n` +
    `<script>${PLAYER_SCRIPT.replace('var W = 1920, H = 1080', `var W = ${SLIDE_WIDTH}, H = ${SLIDE_HEIGHT}`)}</script>\n` +
    '</body>\n</html>\n';
  // Text and marks alternate; the page is put together from parts, so it never needs one string as large as the file.
  const parts = page.split(new RegExp(inliner.prefix + '(\\d+)', 'g'));
  const files = inliner.files;
  for (let i = 1; i < parts.length; i += 2) files[Number(parts[i])]!.uses += 1;
  const skeleton = new Blob(parts.filter((_, i) => i % 2 === 0)).size;
  await fitPage(job, files, skeleton, start);
  // Marks sit in attributes (`src`, `href`, inline styles): escape what the markup would have.
  const attribute = (text: string): string => (/[&"<>]/.test(text) ? escapeHtml(text) : text);
  return new Blob(
    parts.map((part, i) => (i % 2 === 0 ? part : attribute(files[Number(part)]!.data))),
    { type: 'text/html;charset=utf-8' },
  );
}
