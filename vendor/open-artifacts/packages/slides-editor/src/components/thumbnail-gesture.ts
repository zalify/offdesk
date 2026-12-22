/** Shared press, cancellation and continuous edge scrolling for a band or a move. */
export function followThumbnails(
  list: HTMLElement, start: PointerEvent, gesture: AbortController,
  drag: (x: number, y: number) => void, end: (commit: boolean, traveled: boolean) => void,
): void {
  const { signal } = gesture;
  const id = start.pointerId;
  let x = start.clientX;
  let y = start.clientY;
  let moved = false;
  let commit = false;
  let loop = 0;
  const update = (): void => {
    if (!list.isConnected) return gesture.abort();
    drag(x, y);
  };
  const across = list.getAttribute('aria-orientation') === 'horizontal';
  const scroll = (): void => {
    loop = 0;
    const r = list.getBoundingClientRect();
    const edge = Math.min(42, (across ? r.width : r.height) / 4);
    const near = across ? x - r.left : y - r.top;
    const far = across ? x - r.right : y - r.bottom;
    const offset = Math.min(0, near - edge) + Math.max(0, far + edge);
    const outside = across ? (y < r.top - 32 || y > r.bottom + 32) : (x < r.left - 32 || x > r.right + 32);
    if (!offset || outside) return;
    const axis = across ? 'scrollLeft' : 'scrollTop';
    const before = list[axis];
    list[axis] += Math.sign(offset) * Math.min(22, Math.ceil(Math.abs(offset) / 2));
    if (list[axis] === before) return;
    update();
    if (!signal.aborted) loop = requestAnimationFrame(scroll);
  };
  const options = { capture: true, signal };
  const stop = (): void => gesture.abort();
  window.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    x = e.clientX;
    y = e.clientY;
    if (!moved) {
      if (Math.hypot(x - start.clientX, y - start.clientY) < 5) return;
      moved = true;
      try { list.setPointerCapture(id); } catch { /* document listeners still finish the drag */ }
    }
    update();
    if (!loop && !signal.aborted) loop = requestAnimationFrame(scroll);
  }, options);
  window.addEventListener('pointerup', (e) => {
    if (e.pointerId !== id) return;
    if (moved) drag(e.clientX, e.clientY);
    commit = list.isConnected;
    stop();
  }, options);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      stop();
    }
  }, options);
  list.addEventListener('lostpointercapture', (e) => {
    if (e.target === list && e.pointerId === id) stop();
  }, options);
  for (const type of ['blur', 'pagehide', 'pointercancel', 'pointerdown', 'contextmenu']) window.addEventListener(type, stop, options);
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(loop);
    if (list.hasPointerCapture(id)) list.releasePointerCapture(id);
    end(commit, moved);
  }, { once: true });
}

/** Hit test a band in scroll coordinates. The origin stays on the page where the press started. */
export function thumbnailBand(list: HTMLElement, press: PointerEvent, axis: 'x' | 'y' | 'grid') {
  const startY = press.clientY + list.scrollTop;
  const startX = press.clientX + list.scrollLeft;
  const band = document.createElement('div');
  band.dataset.slideBand = '';
  band.setAttribute('aria-hidden', 'true');
  const marked = new Set<HTMLElement>();
  let reverse = false;
  let hits: string[] = [];
  return {
    drag(x: number, y: number) {
      const rect = list.getBoundingClientRect();
      const x0 = startX - list.scrollLeft;
      const y0 = startY - list.scrollTop;
      const left = Math.min(x0, x), top = Math.min(y0, y);
      const right = Math.max(x0, x), bottom = Math.max(y0, y);
      reverse = axis === 'y' || (axis === 'grid' && Math.abs(y - y0) > 8) ? y < y0 : x < x0;
      hits = [];
      for (const thumb of list.querySelectorAll<HTMLElement>('[data-slide-index][data-slide-id]')) {
        const box = thumb.getBoundingClientRect();
        const inside = (axis === 'x' || (box.bottom >= top && box.top <= bottom)) && (axis === 'y' || (box.right >= left && box.left <= right));
        if (inside) {
          hits.push(thumb.dataset.slideId!);
          marked.add(thumb);
        }
        thumb.toggleAttribute('data-swept', inside);
      }
      if (!band.isConnected) document.body.append(band);
      const l = Math.max(left, rect.left), t = Math.max(top, rect.top);
      Object.assign(band.style, {
        left: `${l}px`, top: `${t}px`,
        width: `${Math.max(1, Math.min(right, rect.right) - l)}px`,
        height: `${Math.max(1, Math.min(bottom, rect.bottom) - t)}px`,
      });
    },
    clear() {
      for (const el of marked) el.removeAttribute('data-swept');
      band.remove();
      return { hits, reverse };
    },
  };
}
