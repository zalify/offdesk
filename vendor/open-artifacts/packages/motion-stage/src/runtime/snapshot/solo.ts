/**
 * A layer's small picture is a snapshot of the stage with that layer alone on a clear ground: every other thing on
 * the copy is made invisible, and what holds the layer keeps its box but loses its fill, borders and shadow.
 */

/** Kept as they are: what draws nothing itself but what the layer may use. */
const USED_BY_OTHERS = new Set(['defs', 'style', 'clippath', 'mask', 'filter', 'symbol', 'pattern', 'marker', 'lineargradient', 'radialgradient']);
const NO_FILL = 'background:none!important;box-shadow:none!important;border-color:transparent!important;border-image:none!important;outline:none!important';
const NOTHING = 'opacity:0!important';
/** Marks what holds the layer, whose ::before and ::after are put out of sight. */
const HOLDER_MARK = 'data-film-solo';

/** Appends declarations to an element's style as text: a write through `style` re-serializes the whole attribute. */
function addStyle(el: Element, css: string): void {
  el.setAttribute('style', `${el.getAttribute('style') ?? ''};${css}`);
}

/** Hides every child of `from` but `spare` on its copy `to`; children with no box of their own are gone into. */
function hideOthers(from: Element, to: Element, spare: Element | null, painted: boolean): void {
  const copies = to.children;
  [...from.children].forEach((child, i) => {
    const copy = copies[i];
    if (copy === undefined || child === spare || USED_BY_OTHERS.has(child.tagName.toLowerCase())) return;
    // A painted thing is drawn on its backdrop's canvas: the canvas stays, without its flat colour.
    if (painted && child.hasAttribute('data-film-backdrop')) return addStyle(copy, NO_FILL);
    // `visibility` would also take away a clip or a mask defined inside.
    const holdsDefinitions = child.querySelector('clipPath, mask, pattern') !== null;
    addStyle(copy, holdsDefinitions ? NOTHING : `${NOTHING};visibility:hidden!important`);
    if (getComputedStyle(child).display === 'contents') hideOthers(child, copy, null, painted);
  });
}

/**
 * Leaves `layer` alone on the copy `clone` of `stage`. `bare`: the layer is the ground, drawn without what it holds.
 * With no layer (it is not on the stage now) the whole copy is left empty.
 */
export function leaveAlone(stage: Element, clone: Element, layer: Element | null, bare: boolean): void {
  if (layer === null || !stage.contains(layer)) return addStyle(clone, NOTHING);
  const painted = layer.hasAttribute('data-film-thing');
  const line: Element[] = [];
  for (let at: Element | null = layer; at !== null && at !== stage; at = at.parentElement) line.unshift(at);
  let [from, to] = [stage, clone];
  for (const next of line) {
    hideOthers(from, to, next, painted);
    if (!bare) {
      addStyle(to, NO_FILL);
      to.setAttribute(HOLDER_MARK, '');
    }
    const copy = to.children[[...from.children].indexOf(next)];
    if (copy === undefined) return addStyle(clone, NOTHING);
    [from, to] = [next, copy];
  }
  if (bare) {
    hideOthers(from, to, null, painted);
    return;
  }
  const sheet = clone.ownerDocument.createElement('style');
  sheet.textContent = `[${HOLDER_MARK}]::before,[${HOLDER_MARK}]::after{visibility:hidden!important}`;
  clone.appendChild(sheet);
}
