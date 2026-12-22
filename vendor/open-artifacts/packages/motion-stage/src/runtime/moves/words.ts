import type { Cues } from './cues.ts';
import { E, fraction } from './rhythm.ts';
import { lines, type Scope } from './sheet.ts';

function content(el: Element) {
  const result: Text[] = [];
  const reader = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (reader.nextNode()) {
    const n = reader.currentNode;
    if (n instanceof Text && n.data.trim() && !n.parentElement?.closest('style, svg, script')) result.push(n);
  }
  return result;
}

export function words(scope: Scope, { sheet, keys }: Cues, first: boolean) {
  const tasks: ((time: number) => void)[] = [];
  for (const [selector, t = 0, end, gap = first ? 0.15 : 0.055] of lines(sheet.say)) {
    scope.all(selector).forEach((node, i) => {
      let j = 0;
      for (const text of content(node)) {
        const parts = text.data
          .split(/(\s+)/u)
          .filter(Boolean)
          .map((piece) => {
            if (!piece.trim()) return piece;
            const word = document.createElement('span');
            word.textContent = piece;
            word.style.display = 'inline-block';
            const index = j++;
            const at = t + i * 0.22 + gap * index - (t < 0.4 ? 0.5 : 0);
            tasks.push((time) => {
              const enter = E.come(time - at);
              const exit = end == null ? 0 : E.go(time - end - index * 0.02);
              word.style.opacity = String(fraction(enter * 1.4) * (1 - exit));
              word.style.transform = sheet.rise
                ? `translateY(${(1 - enter) * 0.5 - exit * 0.3}em)`
                : `translateX(${(1 - enter) * 0.6 - exit * 0.4}em)`;
            });
            return word;
          });
        if (text.parentElement && /grid|flex/.test(getComputedStyle(text.parentElement).display)) {
          const span = document.createElement('span');
          span.append(...parts);
          text.replaceWith(span);
        } else text.replaceWith(...parts);
      }
    });
  }

  for (const [s, t = 0, cps = 24] of lines(sheet.type)) {
    const node = scope.q(s);
    const last = node && content(node).at(-1);
    if (!last) continue;
    const whole = last.data;
    const schedule = scope.kit.typist(whole, t, Math.max(1, cps));
    keys.push(schedule.times);
    const wrap = document.createElement('span');
    const visible = document.createElement('span');
    const remaining = document.createElement('span');
    remaining.style.visibility = 'hidden';
    wrap.append(visible, remaining);
    last.replaceWith(wrap);
    tasks.push((time) => {
      const str = schedule.at(time);
      if (visible.textContent !== str || !remaining.textContent) {
        visible.textContent = str;
        remaining.textContent = whole.slice(str.length);
      }
      const blink = time > (schedule.times[0] ?? t) - 0.5 && time < schedule.end + 0.6 && (time < schedule.end || Math.floor(time / 0.3) % 2);
      visible.style.boxShadow = blink ? '.09em 0 currentColor' : '';
    });
  }
  return (t: number) => {
    for (const draw of tasks) draw(t);
  };
}
