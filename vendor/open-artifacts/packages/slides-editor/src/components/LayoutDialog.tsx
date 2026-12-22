/** A local check of the rendered slides, including the pages outside the viewport. */
import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Dialog } from '@openartifactsai/ui';
import { deckOrder, slideText, useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { REVEAL_FOCUS_EVENT } from '../lib/reveal.ts';
import { resolveSrc } from '../services/session.ts';
import { inspectLayout, LAYOUT_MESSAGES, type LayoutFinding } from '../render/inspection.ts';

interface Result extends LayoutFinding {
  id: string;
  number: number;
}

const limit = 40;

export function LayoutDialog({ onClose }: { onClose: () => void }): ReactNode {
  const slides = useDeck((s) => s.slides);
  const index = useDeck((s) => s.index);
  const [results, setResults] = useState<Result[]>([]);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const order = deckOrder({ slides, index });
  useEffect(() => {
    let stopped = false;
    const run = async (): Promise<void> => {
      setProgress(0);
      setDone(false);
      setFailed(false);
      setResults([]);
      const { mountSlide } = await import('../services/capture.ts');
      const ids = deckOrder({ slides, index });
      const report: Result[] = [];
      for (const [i, id] of ids.entries()) {
        if (stopped) return;
        const entry = slides[id];
        let findings: LayoutFinding[];
        try {
          if (!entry || entry.held) throw new Error(uiText('unavailable slide'));
          const mounted = await mountSlide(entry.slide, { resolveSrc, faces: index.faces });
          try {
            if (stopped) return;
            const html = (entry.slide === entry.saved && entry.savedText) || slideText(entry.slide, entry);
            findings = inspectLayout(mounted.root, entry.slide, html);
          } finally {
            mounted.dispose();
          }
        } catch {
          findings = [{ code: 'held', distance: 0, site: { path: [] } }];
        }
        if (stopped) return;
        if (findings.length) {
          report.push(...findings.map((finding) => ({ ...finding, id, number: i + 1 })));
          setResults(report.slice(0, limit + 1));
        }
        setProgress(i + 1);
        if (report.length > limit) break;
      }
      if (!stopped) setDone(true);
    };
    void run().catch(() => { if (!stopped) setFailed(true); });
    return () => { stopped = true; };
  }, [slides, index]);

  const visit = (result: Result): void => {
    const view = useView.getState();
    onClose();
    if (view.mode !== 'edit') view.setMode('edit');
    if (view.current !== result.id) view.showSlide(result.id);
    useView.getState().select(result.site.path.length ? [result.site.path] : []);
    requestAnimationFrame(() => window.dispatchEvent(new Event(REVEAL_FOCUS_EVENT)));
  };
  const status = failed ? uiText('Couldn\u2019t finish checking this presentation.')
    : !done ? uiFormat`Checking slide ${Math.min(progress + 1, order.length)} of ${order.length}\u2026`
    : results.length > limit ? uiFormat`Showing the first ${limit} findings. Run the check again after editing.`
    : !results.length ? uiText('No layout problems found.')
    : results.length === 1 ? uiText('1 item to review') : uiFormat`${results.length} items to review`;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={uiText('Check layout')} className="w-[min(32rem,calc(100vw-2rem))]">
      <div className="mt-2 text-[13px] text-fg-muted" role="status" data-layout-done={done || undefined}>{status}</div>
      {results.length ? (
        <div className="mt-3 max-h-[58vh] space-y-1 overflow-auto px-1 py-1">
          {results.slice(0, limit).map((result, i) => (
            <button
              key={i} type="button"
              data-layout-finding={result.code}
              className="flex w-full items-center gap-3 rounded-[8px] p-2 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
              onClick={() => visit(result)}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{LAYOUT_MESSAGES[result.code]}</span>
                <span className="block truncate text-[12px] text-fg-muted">
                  {uiFormat`Slide ${result.number}`}
                  {result.site.line ? ' \u00b7 ' + uiFormat`line ${result.site.line}` : null}
                  {result.site.row ? ' \u00b7 ' + uiFormat`row ${result.site.row}, column ${result.site.column}` : null}
                  {result.distance > 0 ? ' \u00b7 ' + uiFormat`${result.distance} px` : null}
                  {result.excerpt ? ` \u00b7 \u201c${result.excerpt}\u201d` : null}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}
    </Dialog>
  );
}
