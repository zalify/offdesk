import { uiText } from '../i18n/locale.ts';
import { readSourceAddress } from '@openartifactsai/data-core';
import { writeClipboardText } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { pickOf, pickSourceOf } from '../app/source-pick.ts';
import { dashboardLink, pageFragment } from '../page/anchors.ts';
import { pointAt } from '../page/point.ts';
import { describeElementPoint, describeElementSelection, INTERACTIVE_ELEMENT_SELECTOR, type ElementSelection, type SelectionPoint } from '../page/selection.ts';
import { maybeSession } from '../services/session.ts';

export interface ChartHit {
  frame: Element;
  hit: Element;
  id?: string;
  openSource(): void;
  read(): ElementSelection;
  location: SelectionPoint;
}

const plots = 'svg, canvas, [data-draw]';

function linkTarget(plot: Element, root: Element): string | undefined {
  const card = plot.closest('[data-embeddable]');
  const block = plot.closest('article, figure, section, [data-card]');
  const shared = [...(block?.querySelectorAll(plots + ', table') ?? [])].some(
    (other) => !other.contains(plot) && !plot.contains(other) && other.getBoundingClientRect().height >= 40,
  );
  const owner = plot.parentElement?.childElementCount === 1 ? plot.parentElement : null;
  for (const target of [card, shared ? null : block, plot, owner]) {
    if (!target?.id || !root.contains(target) || target === root || !pageFragment(target.id)) continue;
    if (target.ownerDocument.getElementById(target.id) === target && root.querySelectorAll('#' + CSS.escape(target.id)).length === 1) return target.id;
  }
  return undefined;
}

function sourceIn(hit: Element, plot: Element, root: Element): Element | null {
  for (let node = hit.closest('[data-source]'); node && root.contains(node); node = node.parentElement?.closest('[data-source]') ?? null) {
    if (pickOf(node)) return node;
  }
  return [...plot.querySelectorAll('[data-source]')].find((node) => pickOf(node) !== null) ?? null;
}

/** Only offer actions for drawings backed by a source. Leave page controls, sparklines and drags alone. */
export function chartHit(hit: Element, root: Element): ChartHit | null {
  if (!root.contains(hit) || hit.closest('table') || hit.closest(INTERACTIVE_ELEMENT_SELECTOR) || getComputedStyle(hit).cursor === 'pointer') return null;
  const plot = hit.closest('svg, canvas') ?? hit.closest('[data-draw][data-source]:not(:empty)');
  if (!plot || !root.contains(plot) || !plot.childElementCount && !plot.matches('canvas') || plot.getBoundingClientRect().height < 40 || plot.querySelector('table')) return null;
  const mark = sourceIn(hit, plot, root);
  if (!mark || mark.querySelector('table')) return null;
  const frame = plot.contains(mark) ? plot : mark;
  const id = linkTarget(frame, root);
  const point = pointAt(hit, frame);
  const address = readSourceAddress(mark, pickOf(mark)?.id);
  const source = frame === mark ? address : { source: address.source, ...(address.field ? { field: address.field } : {}) };
  const location = { ...describeElementPoint(frame, root), sources: [source.source], field: source.field ?? '' };
  return {
    frame,
    hit,
    ...(id ? { id } : {}),
    location,
    read: () => ({ ...describeElementSelection(frame, root), kind: 'Chart', point: point || 'not known', source }),
    openSource: () => pickSourceOf(mark),
  };
}

let copying = false;
let alertAfter = 0;
export async function copyChartLink(id: string): Promise<void> {
  const link = dashboardLink(location.href, id);
  const hash = pageFragment(id);
  if (!link || !hash || copying) return;
  const shell = maybeSession()?.shell;
  if (shell?.copyDashboardLink) return shell.copyDashboardLink(hash);
  copying = true;
  try {
    await writeClipboardText(link, shell).catch((error: unknown) => {
      const copy = (event: ClipboardEvent): void => {
        if (!event.clipboardData) return;
        event.preventDefault();
        event.clipboardData.setData('text/plain', link);
      };
      // The copy event also works in older or insecure local contexts without disturbing focus or selection.
      document.addEventListener('copy', copy, true);
      try {
        if (!document.execCommand('copy')) throw error;
      } finally {
        document.removeEventListener('copy', copy, true);
      }
    });
    toast.add({ title: uiText('Link copied') });
  } catch {
    if (Date.now() < alertAfter) return;
    alertAfter = Date.now() + 6000;
    toast.add({ title: uiText('Couldn\u2019t copy the link. Try again.') });
  } finally {
    copying = false;
  }
}
