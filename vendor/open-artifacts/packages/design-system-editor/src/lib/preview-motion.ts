/**
 * Freeze the preview's loops while reduced motion is on. When animation
 * supplies the only visible frame, sample the drawing and pause it there.
 * Toggling the setting restores each drawing's timing and targets.
 */

/** Runs inside the preview document; it uses nothing from outside, as it is sent there as text. */
export function followReducedMotion(doc: Document): void {
  const view = doc.defaultView;
  if (!view) return;
  const query = view.matchMedia('(prefers-reduced-motion: reduce)');
  const links = new Map<Element, string | null>();
  const paused = new Map<SVGSVGElement, number>();
  const frozen = new Map<Animation, CSSNumberish | null>();
  const detached = '#motion-off';
  const endless = (node: Element) => ['repeatCount', 'repeatDur'].some((key) => node.getAttribute(key)?.trim() === 'indefinite');
  const targetOf = (node: Element): Element | null => {
    const saved = links.has(node) ? links.get(node) : node.getAttribute('href');
    const href = saved ?? node.getAttribute('xlink:href');
    if (!href) return node.parentElement;
    return href.startsWith('#') ? doc.getElementById(href.slice(1)) : null;
  };
  const zero = (value: string): boolean => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px|em|rem|%)?$/i.test(value) && parseFloat(value) === 0;
  const sizes: Record<string, string[]> = { r: ['circle'], rx: ['ellipse'], ry: ['ellipse'], width: ['rect', 'image'], height: ['rect', 'image'] };
  const outlines: Record<string, string[]> = { d: ['path'], points: ['polyline', 'polygon'] };
  const hiddenWithout = (animation: Element, target: Element): boolean => {
    const attribute = animation.localName === 'animateTransform' ? 'transform' : (animation.getAttribute('attributeName') ?? '');
    const style = (target as Element & { style?: CSSStyleDeclaration }).style;
    const drawn = ((style?.getPropertyValue(attribute) || target.getAttribute(attribute)) ?? '').trim().toLowerCase();
    const sized = sizes[attribute];
    if (sized) return sized.includes(target.localName) && (drawn === '' || zero(drawn));
    const outlined = outlines[attribute];
    if (outlined) return outlined.includes(target.localName) && drawn === '';
    switch (attribute) {
      case 'visibility':
        return drawn === 'hidden' || drawn === 'collapse';
      case 'display':
        return drawn === 'none';
      case 'transform':
        return animation.getAttribute('type') === 'scale' && [...drawn.matchAll(/scale\s*\(([^)]*)\)/g)].some((found) => (found[1] ?? '').split(/[\s,]+/).filter(Boolean).some(zero));
      default:
        return attribute.endsWith('opacity') && drawn !== '' && parseFloat(drawn) <= 0;
    }
  };
  const restoreLink = (node: Element) => {
    const href = links.get(node);
    links.delete(node);
    if (node.getAttribute('href') !== detached) return;
    if (href == null) node.removeAttribute('href');
    else node.setAttribute('href', href);
  };

  function holdFrame(svg: SVGSVGElement, targets: Element[], moving: SVGAnimationElement[]) {
    if (svg.animationsPaused() && !paused.has(svg)) return;
    const times = new Set([0.5, 0.25, 0.75, 0]);
    for (const motion of moving.slice(0, 12)) {
      // A click-triggered animation might not have any start time yet.
      try {
        const start = motion.getStartTime();
        const duration = motion.getSimpleDuration();
        if (Number.isFinite(duration) && duration > 0) {
          for (const part of [0.5, 0.25, 0.75, 0.99]) times.add(Math.max(0, start + part * duration));
        }
      } catch { /* skip an unresolved time */ }
    }
    if (!paused.has(svg)) paused.set(svg, svg.getCurrentTime());
    svg.pauseAnimations();
    let best = 0;
    let score = -1;
    for (const at of times) {
      svg.setCurrentTime(at);
      let visible = 0;
      for (const node of targets) {
        const style = view!.getComputedStyle(node);
        if (style.display === 'none' || style.visibility !== 'visible') continue;
        const box = node.getBoundingClientRect();
        if (box.width || box.height) visible += Number(style.opacity) * Math.max(Number(style.fillOpacity), Number(style.strokeOpacity));
      }
      if (visible > score) {
        best = at;
        score = visible;
      }
      if (score >= targets.length) break;
    }
    svg.setCurrentTime(best);
  }

  const observer = new view.MutationObserver(() => schedule());
  let frame = 0;
  function schedule() {
    if (!frame) frame = view!.requestAnimationFrame(refresh);
  }
  function refresh() {
    frame = 0;
    observer.disconnect();
    const reduce = query.matches;
    const detach = new Set<Element>();
    const hold = new Set<SVGSVGElement>();
    const wanted: [SVGSVGElement, Element[], SVGAnimationElement[]][] = [];
    if (reduce) {
      for (const svg of doc.querySelectorAll('svg')) {
        const loops = [...svg.querySelectorAll<SVGAnimationElement>('animate, animateTransform, animateMotion, animateColor, set')]
          .filter((node) => node.closest('svg') === svg && endless(node));
        const hidden = new Set<Element>();
        for (const node of loops) {
          if (links.has(node) && node.getAttribute('href') !== detached) links.delete(node);
          const target = targetOf(node);
          if (target && hiddenWithout(node, target)) hidden.add(target);
        }
        if (hidden.size) {
          wanted.push([svg, [...hidden], loops]);
          hold.add(svg);
        } else for (const node of loops) detach.add(node);
      }
    }
    for (const node of links.keys()) if (!detach.has(node)) restoreLink(node);
    for (const [svg, time] of paused) {
      if (hold.has(svg)) continue;
      paused.delete(svg);
      svg.setCurrentTime(time);
      svg.unpauseAnimations();
    }
    for (const node of detach) {
      if (links.has(node)) continue;
      links.set(node, node.getAttribute('href'));
      node.setAttribute('href', detached);
    }
    for (const args of wanted) holdFrame(...args);

    // CSS and Web Animations have timelines separate from SMIL.
    for (const [animation, time] of frozen) {
      if (reduce && animation.playState === 'paused') continue;
      frozen.delete(animation);
      if (animation.playState === 'paused') {
        animation.currentTime = time;
        animation.play();
      }
    }
    if (!reduce) return;
    for (const animation of doc.getAnimations?.() ?? []) {
      const effect = animation.effect as KeyframeEffect | null;
      if (!effect?.target?.closest('svg') || animation.playState !== 'running') continue;
      const timing = effect.getComputedTiming();
      if (timing.iterations !== Infinity || typeof timing.duration !== 'number') continue;
      frozen.set(animation, animation.currentTime);
      animation.pause();
      animation.currentTime = (timing.delay ?? 0) + timing.duration / 2;
    }
    // A theme swap can replace the root element while this frame is queued.
    observer.observe(doc, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ['id', 'class', 'style', 'repeatCount', 'repeatDur', 'type', 'attributeName', 'href', 'begin', 'dur', 'values',
        'r', 'rx', 'ry', 'width', 'height', 'visibility', 'display', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform'],
    });
  }
  query.addEventListener('change', schedule);
  doc.addEventListener('animationstart', (event) => {
    if (query.matches && event.target instanceof view.Element && event.target.closest('svg')) schedule();
  });
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', schedule);
  else schedule();
}

/** The preview's script that runs `followReducedMotion`. */
export const PREVIEW_STILL_DRAWINGS = `<script>(${followReducedMotion.toString()})(document);</script>`;

/**
 * Under reduced motion a preview's CSS animations run one iteration and jump between keyframes instead of easing.
 * The anonymous layer lets a component's own unlayered `!important` rules lose to it. `linear()` replaces
 * `step-start` where the browser supports it.
 */
export const PREVIEW_REDUCED_MOTION_CSS = '<style>@layer{@media (prefers-reduced-motion: reduce){*,*::before,*::after{'
  + 'animation-iteration-count:1!important;animation-timing-function:step-start!important;'
  + 'animation-timing-function:linear(0, 1 0.01%, 1)!important}}}</style>';
