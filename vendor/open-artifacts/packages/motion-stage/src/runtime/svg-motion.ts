/**
 * Honor reduced motion for autonomous SVG loops. Keep gestures, finite cues and
 * reveals intact. Retargeting a SMIL element leaves its timing and key list alone.
 */
const smil = 'animate,animateMotion,animateTransform,animateColor,set';
const svgNamespace = 'http://www.w3.org/2000/svg';
const paused = '#oa-inactive-smil';
const units = new Map([
  ['s', 1],
  ['ms', 0.001],
  ['min', 60],
  ['h', 3600],
]);

export function seconds(text: string | null) {
  const raw = text?.trim().replace(/^\+/, '') ?? '';
  const scalar = /^(\d*\.?\d+)(ms|min|s|h)?$/.exec(raw);
  if (scalar) return Number(scalar[1]) * (units.get(scalar[2] ?? 's') ?? 1);
  const clock = /^(?:(\d+):)?([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(raw);
  return clock ? Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : undefined;
}

const attr = (node: Element, key: string) => node.getAttribute(key)?.trim() ?? '';
const timings = (node: Element, key: string) =>
  attr(node, key)
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
const animation = (n: Element | null): n is SVGElement => !!n && n.namespaceURI === svgNamespace && n.matches(smil);
const idOf = (n: Element, id: string) => (n.getRootNode() as Document | ShadowRoot).getElementById?.(id) ?? null;

function dependency(token: string) {
  const m = /^((?:\\.|[^.\s])+)\.(beginEvent|endEvent|begin|end|repeatEvent|repeat\(\s*\d+\s*\))(?:\s*[+-]\s*(.*))?$/.exec(token);
  if (!m?.[1] || !m[2] || (m[3] && seconds(m[3]) == null)) return null;
  return { id: m[1].replace(/\\(.)/g, '$1'), event: m[2] };
}

function repeating(n: Element) {
  const count = attr(n, 'repeatCount'),
    repeat = attr(n, 'repeatDur');
  if (count !== 'indefinite' && repeat !== 'indefinite') return false;
  if ((seconds(repeat) ?? 0) > 0 || (Number.isFinite(+count) && +count > 0)) return false;
  const max = seconds(attr(n, 'max')) ?? 0;
  return !(max > 0 && max >= (seconds(attr(n, 'min')) ?? 0));
}
function fixed(n: Element) {
  return n.localName === 'set' && (seconds(attr(n, 'dur')) == null || repeating(n));
}

/** A cycle alone cannot start a clock. Look for an independent scheduled start. */
function scheduled(node: Element, visiting = new Set<Element>()): boolean {
  if (visiting.size > 500 || visiting.has(node)) return false;
  visiting.add(node);
  const begin = timings(node, 'begin');
  if (!begin.length || begin.some((token) => seconds(token) != null || /^-\s*\d/.test(token))) return true;
  return begin.some((token) => {
    const event = dependency(token);
    const ref = event && idOf(node, event.id);
    return animation(ref) && scheduled(ref, visiting);
  });
}
function restarts(node: Element, base: Element, seen = new Set<Element>()): boolean {
  if (seen.has(node) || seen.size >= 500 || fixed(node) || attr(node, 'restart') === 'never') return false;
  seen.add(node);
  return timings(node, 'begin').some((token) => {
    const link = dependency(token);
    const other = link && idOf(node, link.id);
    return other === base || (animation(other) && restarts(other, base, seen));
  });
}
function ends(node: Element, seen = new Set<Element>()): boolean {
  if (seen.size >= 500 || seen.has(node)) return false;
  seen.add(node);
  for (const token of timings(node, 'end')) {
    if (seconds(token) != null) return true;
    const event = dependency(token);
    if (!event) continue;
    const ref = idOf(node, event.id);
    if (!animation(ref) || !scheduled(ref)) continue;
    if (ref === node && !event.event.startsWith('end')) return true;
    if (repeating(ref) && !ends(ref, seen)) continue;
    if (event.event.startsWith('begin')) return true;
    const duration = seconds(attr(ref, 'dur')) ?? 0;
    if (event.event.startsWith('repeat')) {
      const index = Number(event.event.match(/\d+/)?.[0] ?? 1);
      const count = Number(attr(ref, 'repeatCount')) || (seconds(attr(ref, 'repeatDur')) ?? 0) / (duration || 1);
      if (duration > 0 && count > index) return true;
    } else if (duration > 0 || (seconds(attr(ref, 'max')) ?? 0) > 0 || ends(ref, seen)) return true;
  }
  return false;
}
export function loops(node: Element) {
  return !fixed(node) && scheduled(node) && ((repeating(node) && !ends(node)) || restarts(node, node));
}

function targetOf(node: SVGElement) {
  const href = written(node) ?? node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
  return href?.startsWith('#') ? idOf(node, href.slice(1)) : node.parentElement;
}
function written(node: SVGElement) {
  const href = node.getAttribute('href');
  return href === paused ? null : href?.startsWith(paused + ':') ? href.slice(paused.length + 1) : href;
}

/** A drawing that would disappear without its loop is more useful with it. */
function reveals(node: SVGElement, root: SVGSVGElement) {
  const target = targetOf(node);
  if (!(target instanceof SVGElement)) return false;
  const property = attr(node, 'attributeName');
  const base = (name: string) => target.style.getPropertyValue(name).trim() || attr(target, name);
  if (/^(opacity|fill-opacity|stroke-opacity)$/.test(property)) return !!base(property) && parseFloat(base(property)) === 0;
  if (property === 'display' || property === 'visibility') return /^(none|hidden|collapse)$/.test(base(property));
  if (/^(r|rx|ry|width|height)$/.test(property)) return !(parseFloat(base(property)) > 0);
  if (property === 'd' || property === 'points') return !base(property);
  if (property.startsWith('stroke-dash')) {
    const dash = parseFloat(base('stroke-dasharray'));
    if (dash > 0 && Math.abs(parseFloat(base('stroke-dashoffset'))) >= dash) return true;
  }
  if (property === 'transform' && attr(node, 'type') === 'scale') return /scale\(\s*0(?:\.0*)?\s*[, )]/.test(base('transform'));
  if (!/^(?:c?[xy]|transform)$/.test(property) && node.localName !== 'animateMotion') return false;
  const box = root.viewBox?.baseVal;
  if (!box || !box.width || !box.height) return false;
  try {
    if (!(target instanceof SVGGraphicsElement)) return false;
    const b = target.getBBox();
    return b.x + b.width < box.x || b.y + b.height < box.y || b.x > box.x + box.width || b.y > box.y + box.height;
  } catch {
    return false;
  }
}

function quiet(root: SVGSVGElement, held: Set<SVGElement>) {
  const nodes = [...root.querySelectorAll(smil)].filter(animation);
  const recurring = nodes.filter((node) => loops(node));
  const needed = new Set<string>();
  for (const node of nodes) {
    if (recurring.includes(node)) continue;
    const edges = [...timings(node, 'begin'), ...timings(node, 'end')];
    for (const key of edges) {
      const ref = dependency(key);
      if (ref && /^(repeat|beginEvent)/.test(ref.event)) needed.add(ref.id);
    }
  }
  const essential = recurring.some((node) => reveals(node, root));
  for (const node of nodes) {
    if (!essential && recurring.includes(node) && !needed.has(node.id)) {
      const current = written(node);
      const href = current === null ? paused : paused + ':' + current;
      if (node.getAttribute('href') !== href) node.setAttribute('href', href);
      held.add(node);
    } else restore(node, held);
  }
}
function restore(node: SVGElement, held: Set<SVGElement>) {
  const href = written(node);
  if (href !== node.getAttribute('href')) {
    if (href === null) node.removeAttribute('href');
    else node.setAttribute('href', href);
  }
  held.delete(node);
}

export function respectMotion(doc: Document) {
  const win = doc.defaultView;
  if (!win?.matchMedia) return () => {};
  const query = win.matchMedia('(prefers-reduced-motion: reduce)');
  const held = new Set<SVGElement>();
  const watch: MutationObserverInit = {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['href', 'begin', 'end', 'repeatCount', 'repeatDur', 'dur', 'min', 'max', 'restart'],
  };
  let observer: MutationObserver | undefined;
  let revert: (() => void) | undefined;
  function scan(node: Document | Element | ShadowRoot) {
    const root = node instanceof SVGElement ? (node.ownerSVGElement ?? (node instanceof SVGSVGElement ? node : null)) : null;
    if (root) quiet(root, held);
    else for (const svg of node.querySelectorAll('svg')) quiet(svg, held);
    if (!(node instanceof SVGElement)) {
      for (const el of [node, ...node.querySelectorAll('*')]) {
        if (el instanceof Element && el.shadowRoot) {
          observer?.observe(el.shadowRoot, watch);
          scan(el.shadowRoot);
        }
      }
    }
  }
  function stop() {
    observer?.disconnect();
    observer = undefined;
    revert?.();
    revert = undefined;
    for (const node of held) restore(node, held);
  }
  function update() {
    if (!query.matches && doc.documentElement.getAttribute('data-reduce-motion') !== 'true') {
      stop();
      return;
    }
    if (observer) return;
    observer = new MutationObserver((changes) => {
      const roots = new Set<Document | Element | ShadowRoot>();
      for (const change of changes) {
        if (change.type === 'attributes' && change.target instanceof SVGElement) roots.add(change.target.ownerSVGElement ?? change.target);
        for (const node of change.addedNodes) if (node instanceof Element) roots.add(node);
        for (const node of change.removedNodes)
          if (node instanceof Element && !node.isConnected && held.size) {
            for (const anim of held) if (node.contains(anim)) restore(anim, held);
          }
      }
      for (const root of roots) scan(root);
    });
    observer.observe(doc, watch);
    const prototype = Element.prototype;
    const original = prototype.attachShadow;
    function attach(this: Element, init: ShadowRootInit) {
      const root = original.call(this, init);
      observer?.observe(root, watch);
      return root;
    }
    if (original) {
      try {
        prototype.attachShadow = attach;
        revert = () => {
          if (prototype.attachShadow === attach) prototype.attachShadow = original;
        };
      } catch {
        /* Existing roots and new light DOM are still observed. */
      }
    }
    scan(doc);
  }
  const preference = new MutationObserver(update);
  preference.observe(doc.documentElement, { attributeFilter: ['data-reduce-motion'] });
  query.addEventListener('change', update);
  update();
  return () => {
    query.removeEventListener('change', update);
    preference.disconnect();
    stop();
  };
}
