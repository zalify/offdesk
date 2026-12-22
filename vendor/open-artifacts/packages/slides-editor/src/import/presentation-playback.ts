import type { ReportLoss } from './import-messages.ts';
import {
  LIMITS, normalizeNodeTiming, normalizeSlideAdvance, TIMING_BOUNDS,
  type NodeTiming, type Slide, type StyledTransition, type TimingEffect, type TransitionDetails, type TransitionSide,
} from '@openartifactsai/slides-core';
import { allByLocal, firstByLocal, localChildren } from './presentation-xml.ts';

const effects = new Map<string, StyledTransition>([
  ['cover', 'cover'], ['pull', 'uncover'], ['wipe', 'wipe'], ['split', 'split'],
  ['diamond', 'diamond'], ['circle', 'circle'], ['wheel', 'clock'], ['blinds', 'blinds'],
  ['zoom', 'zoom'], ['cube', 'cube'], ['box', 'box'],
]);
const sides = new Map<string, TransitionSide>([['l', 'left'], ['r', 'right'], ['u', 'top'], ['d', 'bottom']]);

export function slidePlayback(doc: Document, warn: ReportLoss): Pick<Slide, 'advance' | 'transition' | 'transitionStyle'> {
  const tr = firstByLocal(doc, 'transition');
  if (!tr) return {};
  const result: Pick<Slide, 'advance' | 'transition' | 'transitionStyle'> = {};
  const ms = Number(tr.getAttribute('advTm'));
  if (ms > 0) result.advance = normalizeSlideAdvance(ms / 1000);
  if (tr.hasAttribute('advTm') && result.advance !== ms / 1000) warn('transition');
  const details: TransitionDetails = {};
  const duration = Number(tr.getAttributeNS('http://schemas.microsoft.com/office/powerpoint/2010/main', 'dur') ?? tr.getAttribute('dur'));
  if (duration > 0) {
    details.ms = Math.max(TIMING_BOUNDS.transitionMin, Math.min(TIMING_BOUNDS.transitionMax, Math.round(duration)));
    if (details.ms !== duration) warn('transition');
  } else if (tr.getAttribute('spd') === 'slow') details.ms = 1000;
  else if (tr.getAttribute('spd') === 'fast') details.ms = 300;
  for (const child of localChildren(tr)) {
    const name = child.localName;
    if (name === 'extLst') continue;
    if (name === 'sndAc') {
      warn('audio');
      continue;
    }
    const dir = child.getAttribute('dir') ?? '';
    const side = sides.get(dir);
    if (side) details.from = side;
    if (name === 'fade') {
      if (['1', 'true'].includes(child.getAttribute('thruBlk') ?? '')) details.as = 'black';
      else result.transition = 'fade';
    } else if (name === 'push') result.transition = 'push';
    else if (name === 'cut') {
      if (child.getAttribute('thruBlk') === '1') details.as = 'black';
    } else if (effects.has(name)) {
      details.as = name === 'zoom' && dir === 'in' ? 'box' : effects.get(name);
      if (name === 'split' && dir === 'in') details.inward = true;
    } else {
      result.transition = 'fade';
      warn('transition');
    }
  }
  if (Object.keys(details).length) result.transitionStyle = details;
  return result;
}

function effectOf(node: Element, warn: ReportLoss): TimingEffect {
  const preset = node.getAttribute('presetID');
  const filter = firstByLocal(node, 'animEffect')?.getAttribute('filter');
  if (filter === 'fade' || preset === '10') return 'fade';
  if (preset === '2') {
    switch (node.getAttribute('presetSubtype')) {
      case '1': return 'drop';
      case '2': return 'right';
      case '8': return 'left';
      default: return 'rise';
    }
  }
  if (preset === '23' || firstByLocal(node, 'animScale')) return 'scale';
  warn('animation');
  return 'fade';
}

function conditionDelay(node: Element): number {
  const start = localChildren(node, 'stCondLst')[0];
  const delay = start && firstByLocal(start, 'cond')?.getAttribute('delay');
  return Number.isFinite(Number(delay)) ? Math.max(0, Number(delay)) : 0;
}

/** Read one event per effect container. Its set, animation and visibility commands can all point at the same shape. */
export function objectTimings(doc: Document, warn: ReportLoss): Map<string, NodeTiming> {
  const result = new Map<string, NodeTiming>();
  const tree = firstByLocal(doc, 'timing');
  if (!tree) return result;
  let step = 0;
  const changed = () => warn('animation');
  for (const node of allByLocal(tree, 'cTn')) {
    const kind = node.getAttribute('presetClass');
    const trigger = node.getAttribute('nodeType');
    if (trigger === 'interactiveSeq') warn('trigger');
    if (!['clickEffect', 'withEffect', 'afterEffect'].includes(trigger ?? '') && !kind) continue;
    if (kind === 'mediacall') continue;
    const behavior = firstByLocal(node, 'cBhvr');
    const target = firstByLocal(behavior ?? node, 'spTgt');
    const shape = target?.getAttribute('spid');
    if (!shape || (kind && kind !== 'entr' && kind !== 'exit')) {
      changed();
      continue;
    }
    if (target && firstByLocal(target, 'txEl')) changed();
    const withPrevious = trigger === 'withEffect' && step > 0;
    const auto = trigger === 'afterEffect' || (trigger === 'withEffect' && !step);
    if (!withPrevious) step++;
    if (step > LIMITS.buildOrder) {
      changed();
      continue;
    }
    const exit = kind === 'exit' || firstByLocal(node, 'animEffect')?.getAttribute('transition') === 'out';
    let duration = Number(node.getAttribute('dur')) || 0;
    let delay = conditionDelay(node);
    for (let parent = node.parentElement; parent && parent !== tree; parent = parent.parentElement) {
      if (parent.localName === 'cTn') delay += conditionDelay(parent);
    }
    for (const child of allByLocal(node, 'cTn')) {
      if (child.parentElement?.parentElement?.localName === 'set') continue;
      duration = Math.max(duration, Number(child.getAttribute('dur')) || 0);
    }
    const previous = result.get(shape);
    if (previous) {
      if (exit && !previous.exit && previous.leaves === undefined && step > (previous.step ?? 0)) {
        previous.leaves = step;
        if (auto || duration !== previous.duration || delay !== (previous.delay ?? 0)) changed();
      } else changed();
      continue;
    }
    const timing = normalizeNodeTiming({
      step, effect: effectOf(node, warn), exit, auto: auto || undefined, with: withPrevious,
      duration: duration || undefined, delay: delay || undefined,
    });
    if (timing && timing !== 'none') result.set(shape, timing);
  }
  if (!result.size && (firstByLocal(tree, 'anim') || firstByLocal(tree, 'animEffect'))) changed();
  return result;
}
