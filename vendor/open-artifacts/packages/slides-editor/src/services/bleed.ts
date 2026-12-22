/**
 * Bleed: when a show's window is only a little wider or taller than the slide
 * (at most a sixth of the slide on each side), backgrounds and pictures that
 * run edge to edge are stretched into the spare room, so the window shows the
 * slide's own colours instead of black bars. Anything that would look wrong
 * stretched (a border on an edge, an embedded page filling the slide, a
 * picture that would zoom too far, an object parked off the slide) keeps the
 * bars for the whole slide.
 *
 * `createSlideBleed` closes over nothing: the downloaded deck's player embeds
 * it with `toString()`.
 */

/** Spare room on each side, in slide pixels. Zero when the slide does not bleed. */
export interface BleedRoom {
  x: number;
  y: number;
}

/** A box in slide pixels: left, top, right, bottom. */
export interface BleedBox {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** An element and a transform it plays (a build's start or end) while the slide shows. */
export type BleedTravel = readonly [Element, string];

/** Growth per side, in slide pixels: top, right, bottom, left. */
export type BleedSides = [number, number, number, number];

export interface SlideBleed {
  /** The spare room a `viewW` × `viewH` window leaves around a `slideW` × `slideH` slide. */
  room(viewW: number, viewH: number, slideW: number, slideH: number): BleedRoom;
  /** How far a box should grow on each side to reach the window's edges; null when it touches no edge. */
  reach(box: BleedBox, slideW: number, slideH: number, room: BleedRoom): BleedSides | null;
  /** True when a box sits wholly off the slide but inside the window. */
  offSlide(box: BleedBox, slideW: number, slideH: number, room: BleedRoom): boolean;
  /** Stretches a drawn slide into the room. Returns the undo. */
  apply(surface: HTMLElement, room: BleedRoom, travel?: readonly BleedTravel[]): () => void;
}

export function createSlideBleed(): SlideBleed {
  const NEAR = 1.5;
  const EDGES = ['top', 'right', 'bottom', 'left'];
  const DIMENSIONS = ['width', 'min-width', 'max-width', 'height', 'min-height', 'max-height', 'flex-basis'];
  const PATH = '[data-open-artifacts-path]';
  const SVG_PICTURE = 'img[src^="data:image/svg+xml"],img[src$=".svg"]';
  // A length set to something other than zero: a calc() or a number with a non-zero digit.
  const setLength = (value: string): boolean => {
    if (value.startsWith('calc')) return true;
    let i = 0;
    while (i < value.length && (value[i] === '.' || (value[i] >= '0' && value[i] <= '9'))) {
      if (value[i] !== '0' && value[i] !== '.') return true;
      i += 1;
    }
    return false;
  };
  const unpainted = (color: string): boolean =>
    color === 'transparent' || (color.startsWith('rgba(') && color.endsWith(', 0)'));

  function room(viewW: number, viewH: number, slideW: number, slideH: number): BleedRoom {
    const fit = Math.min(viewW / slideW, viewH / slideH);
    if (!(fit > 0) || !(slideW > 0) || !(slideH > 0)) return { x: 0, y: 0 };
    const spare = (view: number, size: number) => Math.ceil(Math.round(view / fit - size) / 2);
    const x = spare(viewW, slideW);
    const y = spare(viewH, slideH);
    const fits = x <= slideW / 6 + 1 && y <= slideH / 6 + 1;
    return fits && x + y > 0 ? { x, y } : { x: 0, y: 0 };
  }

  function reach(box: BleedBox, slideW: number, slideH: number, spare: BleedRoom): BleedSides | null {
    const beyond = [-box.t, box.r - slideW, box.b - slideH, -box.l];
    if (beyond.every((n) => n <= -NEAR)) return null;
    return beyond.map((n, side) => (n > -NEAR ? Math.max(0, (side % 2 === 0 ? spare.y : spare.x) - n) : 0)) as BleedSides;
  }

  function offSlide(box: BleedBox, slideW: number, slideH: number, spare: BleedRoom): boolean {
    if (!(box.r > box.l && box.b > box.t)) return false;
    const outside = box.l >= slideW || box.r <= 0 || box.t >= slideH || box.b <= 0;
    const seen = box.l < slideW + spare.x && box.r > -spare.x && box.t < slideH + spare.y && box.b > -spare.y;
    return outside && seen;
  }

  function apply(surface: HTMLElement, spare: BleedRoom, travel: readonly BleedTravel[] = []): () => void {
    if (spare.x + spare.y === 0) return () => {};
    const doc = surface.ownerDocument;
    const view = doc.defaultView;
    if (!view) return () => {};
    const W = surface.offsetWidth;
    const H = surface.offsetHeight;
    const frame = surface.getBoundingClientRect();
    const zoom = W > 0 ? frame.width / W : 1;
    if (!(zoom > 0)) return () => {};
    const boxOf = (r: DOMRect): BleedBox => ({
      l: (r.left - frame.left) / zoom,
      t: (r.top - frame.top) / zoom,
      r: (r.right - frame.left) / zoom,
      b: (r.bottom - frame.top) / zoom,
    });
    const overlaps = (a: BleedBox, b: BleedBox) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
    const area = (a: BleedBox) => (a.r - a.l) * (a.b - a.t);

    // What the slide shows: words, drawings and the innermost objects.
    const words: BleedBox[] = [];
    const walker = doc.createTreeWalker(surface, 4);
    while (walker.nextNode()) {
      const range = doc.createRange();
      range.selectNodeContents(walker.currentNode);
      const r = range.getBoundingClientRect();
      if (r.width > 0) words.push(boxOf(r));
    }
    const drawings = Array.from(
      surface.querySelectorAll(`svg,[data-open-artifacts-kind="shape"],${SVG_PICTURE}`),
      (el) => boxOf(el.getBoundingClientRect()),
    );
    const objects = Array.from(surface.querySelectorAll(PATH))
      .filter((el) => !el.closest('[data-open-artifacts-cell]') && !el.querySelector(PATH))
      .map((el) => ({ el, box: boxOf(el.getBoundingClientRect()) }));

    let blocked = false;
    const rules: Array<[Element, string]> = [];
    const watch = (box: BleedBox) => {
      if (offSlide(box, W, H, spare)) blocked = true;
    };

    // A build that starts or ends off the slide would show in the room.
    for (const [el, transform] of travel) {
      if (!transform || transform === 'none' || typeof (el as HTMLElement).animate !== 'function') continue;
      const own = view.getComputedStyle(el);
      const resolved = transform.replace(/var\((--[\w-]+)(?:,([^)]*))?\)/g, (_m, name: string, fallback?: string) => own.getPropertyValue(name).trim() || (fallback ?? '0px').trim());
      const held = (el as HTMLElement).animate([{ transform: resolved }, { transform: resolved }], { fill: 'both' });
      watch(boxOf(el.getBoundingClientRect()));
      held.cancel();
    }

    const px = (n: number) => `${Math.round(n * 100) / 100}px`;
    const straight = (style: CSSStyleDeclaration) => {
      if ((style.rotate && style.rotate !== 'none') || (style.scale && style.scale !== 'none')) return false;
      if (!style.transform || style.transform === 'none') return true;
      const m = /^matrix\(([^)]*)\)$/.exec(style.transform);
      if (!m) return false;
      const [a, b, c, d] = m[1]!.split(',').map(Number);
      return a === 1 && b === 0 && c === 0 && d === 1;
    };

    const visit = (element: Element): void => {
      const style = view.getComputedStyle(element);
      const children = () => Array.from(element.children).forEach(visit);
      if (style.display === 'contents') return children();
      const box = boxOf(element.getBoundingClientRect());
      if (!(element instanceof view.HTMLElement) || !straight(style)) return watch(box);
      if (style.display === 'none' || style.display === 'inline' || style.display.startsWith('table')) return;
      if (offSlide(box, W, H, spare)) {
        blocked = true;
        return;
      }
      const grow = reach(box, W, H, spare);
      if (!grow) return children();
      const touching = grow.filter((_n, side) => [-box.t, box.r - W, box.b - H, -box.l][side]! > -NEAR).length;
      const kind = element.getAttribute('data-open-artifacts-kind');
      const embed = kind === 'embed';
      const scene = embed && element.querySelector('canvas') !== null;
      // Pages and cards drawn from elsewhere cannot be stretched.
      if ((embed && !scene) || element.querySelector(':scope > [data-open-artifacts-card]')) {
        if (touching === 4) blocked = true;
        return;
      }
      if (scene && touching < 4) return;
      const clips = style.overflowX !== 'visible' || style.overflowY !== 'visible';
      const bordered = (side: number) => style.getPropertyValue(`border-${EDGES[side]}-width`) !== '0px';
      const picture = kind === 'image' ? element.querySelector('img') : null;
      const vector = picture !== null && picture.matches(SVG_PICTURE);
      const shaped =
        style.borderRadius !== '0px' ||
        (element.style.aspectRatio !== '' && element.style.aspectRatio !== 'auto' && !picture) ||
        (style.clipPath !== 'none' && style.clipPath !== '') ||
        (style.getPropertyValue('mask-image') || 'none') !== 'none' ||
        grow.some((n, side) => n !== 0 && bordered(side)) ||
        grow.every((n) => n === 0);
      if (shaped) {
        if (!clips) children();
        return;
      }

      // A thin bar on one edge moves out to the window's edge instead of growing.
      const width = box.r - box.l;
      const height = box.b - box.t;
      const crowded = (pad: number) => {
        const wider = { l: box.l - pad, t: box.t - pad, r: box.r + pad, b: box.b + pad };
        return words.some((w) => overlaps(w, box)) ||
          objects.some(({ el, box: o }) => el !== element && overlaps(o, wider) && !(o.l <= box.l && o.t <= box.t && o.r >= box.r && o.b >= box.b));
      };
      const thin = (size: number, a: number, b: number) =>
        (vector || (element.children.length === 0 && size <= 48)) && (a === 0) !== (b === 0) && !crowded(2);
      const [up, right, down, left] = grow;
      let shift: BleedSides = [0, 0, 0, 0];
      if (thin(height, up, down)) shift = [up - down, 0, down - up, 0];
      else if (thin(width, left, right)) shift = [0, right - left, 0, left - right];
      shift.forEach((n, side) => {
        if (n !== 0) grow[side] = 0;
      });

      const margins = () =>
        EDGES.map((edge, side) => `margin-${edge}:${px(parseFloat(style.getPropertyValue(`margin-${edge}`)) - grow[side]! - shift[side]!)}!important;`).join('');
      const sized = (measured: boolean, stretch = true): string => {
        const parent = element.parentElement;
        const outer = parent ? view.getComputedStyle(parent) : null;
        if (parent && outer && style.position !== 'absolute' && outer.display === 'block') rules.push([parent, 'display:flow-root!important;']);
        const row = outer ? outer.flexDirection.startsWith('row') : false;
        const across = grow[1] + grow[3];
        const along = grow[0] + grow[2];
        const lengths = DIMENSIONS.map((name, i) => {
          const own = element.style.getPropertyValue(name);
          const horizontal = i < 3 || (i === 6 && row);
          const by = stretch ? (horizontal ? across : along) : 0;
          let start = '';
          if (setLength(own) || (measured && own === '0%')) start = own;
          else if (measured && (name === 'width' || name === 'height')) start = style.getPropertyValue(name);
          if (start) return `${name}:calc(${start} + ${px(by)})!important;`;
          return name.startsWith('max-') ? `${name}:none!important;` : '';
        });
        return margins() + lengths.join('');
      };
      const clearBorders = () =>
        grow.map((n, side) => (n === 0 ? '' : `border-${EDGES[side]}:${px(n)} solid transparent!important;`)).join('');

      if (scene) {
        rules.push([element, sized(true)]);
        for (const drawn of Array.from(element.querySelectorAll('canvas,img'))) rules.push([drawn, 'object-fit:contain!important;']);
        return;
      }

      if (picture) {
        if (vector) {
          // Repeat the drawing's outermost line of pixels into the new border.
          const src = (picture.currentSrc || picture.src).replace(/["\\\n]/g, encodeURIComponent);
          rules.push([
            element,
            `${sized(true, style.boxSizing === 'border-box')}${clearBorders()}border-image:url("${src}") ${grow.map(Math.sign).join(' ')}/${grow.map((n) => px(n && n + 2)).join(' ')}!important;`,
          ]);
          return;
        }
        if (touching < 3 && up * down + left * right === 0) return;
        const fit = view.getComputedStyle(picture).objectFit;
        if (fit !== 'cover' && fit !== 'fill') return;
        if (picture.style.width !== '' && picture.style.width !== '100%') {
          blocked = true;
          return;
        }
        const natural = picture.naturalWidth > 0 && picture.naturalHeight > 0;
        const iw = natural ? picture.naturalWidth : width;
        const ih = natural ? picture.naturalHeight : height;
        const enlarge = Math.max((width + left + right) / iw, (height + up + down) / ih) / Math.max(width / iw, height / ih);
        const busy =
          drawings.some((d) => overlaps(d, box) && area(d) < area(box) * 0.9) ||
          words.filter((w) => overlaps(w, box) && w.r - w.l < 400).length > 2;
        const misfit = fit === 'fill' && !(natural && Math.abs((iw * height) / (ih * width) - 1) < 0.02);
        if (misfit || enlarge > 1.12 || (busy && (enlarge > 1.001 || left !== right || up !== down))) {
          blocked = true;
          return;
        }
        rules.push([element, sized(true)]);
        rules.push([picture, 'object-fit:cover!important;']);
        return;
      }

      if (EDGES.some((_e, side) => bordered(side))) {
        blocked = true;
        return;
      }
      const painted =
        style.backgroundImage !== 'none' ||
        !unpainted(element.style.backgroundColor || style.backgroundColor);
      if (painted || clips) {
        const origins = style.backgroundSize
          .split(', ')
          .map((size) => (['auto', 'cover', '100% 100%'].includes(size) ? 'border-box' : 'padding-box'));
        const opened = clips
          ? `overflow:visible!important;clip-path:inset(0);${style.display === 'block' ? 'display:flow-root!important;' : ''}`
          : '';
        rules.push([element, `${sized(false, style.boxSizing === 'border-box')}${clearBorders()}background-origin:${origins.join()}!important;${opened}`]);
      }
      children();
    };
    Array.from(surface.children).forEach(visit);
    if (blocked) return () => {};

    const ownOrigin = view.getComputedStyle(surface).backgroundSize
      .split(', ')
      .map((size) => (['auto', 'cover', '100% 100%'].includes(size) ? 'border-box' : 'padding-box'));
    rules.push([
      surface,
      `width:${px(W + 2 * spare.x)}!important;height:${px(H + 2 * spare.y)}!important;` +
        `border:solid transparent!important;border-width:${px(spare.y)} ${px(spare.x)}!important;` +
        `position:relative!important;left:${px(-spare.x)}!important;top:${px(-spare.y)}!important;background-origin:${ownOrigin.join()}!important;` +
        'overflow:visible!important;contain:none!important;clip-path:inset(0);',
    ]);

    const token = `b${Math.random().toString(36).slice(2, 10)}`;
    const sheet = doc.createElement('style');
    sheet.setAttribute('data-open-artifacts-bleeds', '');
    sheet.textContent = rules
      .map(([, css], i) => `[data-open-artifacts-bleed~="${token}-${i}"]{${css}}`)
      .join('')
      .replace(/</g, '\\3c ');
    rules.forEach(([el], i) => el.setAttribute('data-open-artifacts-bleed', `${el.getAttribute('data-open-artifacts-bleed') ?? ''} ${token}-${i}`.trim()));
    doc.head.append(sheet);
    return () => {
      sheet.remove();
      for (const [el] of rules) {
        const left = (el.getAttribute('data-open-artifacts-bleed') ?? '').split(' ').filter((t) => t && !t.startsWith(`${token}-`));
        if (left.length) el.setAttribute('data-open-artifacts-bleed', left.join(' '));
        else el.removeAttribute('data-open-artifacts-bleed');
      }
    };
  }

  return { room, reach, offSlide, apply };
}
