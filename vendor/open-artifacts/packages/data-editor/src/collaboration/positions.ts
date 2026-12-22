import type { DashboardPosition } from '@openartifactsai/data-core';
import { createPresenceSender } from '@openartifactsai/editor-kit';
import type { RoomCapability } from '@openartifactsai/runtime';
import { getScrollContainer } from '../edit/pieces.ts';
import { openPanel, panelsIn } from '../page/tabs.ts';
import type { Tour } from './visitors.ts';

export function watchPositions(root: HTMLElement, room: RoomCapability, read: () => Tour) {
  const port = getScrollContainer(root) ?? document.scrollingElement ?? document.documentElement;
  const range = () => Math.max(0, port.scrollHeight - port.clientHeight);
  const events = new AbortController();
  const { signal } = events;
  let sent = '';
  let seen = '';
  let delayed = 0;
  let retry = 0;
  let retryDelay = 1000;

  const sender = createPresenceSender(async patch => {
    try {
      await room.presence(patch);
      window.clearTimeout(retry);
      retryDelay = 1000;
    } catch {
      if (signal.aborted) return;
      window.clearTimeout(retry);
      retry = window.setTimeout(() => {
        sent = '';
        send();
      }, retryDelay * (0.5 + Math.random() / 2));
      retryDelay = Math.min(30_000, retryDelay * 2);
    }
  }, { minGapMs: 50 });

  function send(): void {
    window.clearTimeout(delayed);
    const { guide, leading } = read();
    const progress = range() > 0 ? port.scrollTop / range() : 0;
    const data: DashboardPosition = {
      panel: guide?.panel ?? panelsIn(root).findIndex(panel => !panel.hidden),
      progress: guide?.progress ?? Math.min(1, Math.max(0, progress)),
    };
    if (document.hidden) data.hidden = true;
    if (leading) data.leading = leading;
    if (guide) data.follows = guide.id;
    const key = JSON.stringify(data);
    if (key !== sent) {
      sent = key;
      sender.send({ data });
    }
  }

  function update(resized = false): void {
    const { guide } = read();
    const position = guide ? JSON.stringify([guide.id, guide.panel, guide.progress]) : '';
    if (guide && (resized || seen !== position)) {
      const panel = panelsIn(root)[guide.panel];
      if (panel?.hidden) openPanel(root, panel);
      port.scrollTo({ top: guide.progress * range(), behavior: 'instant' });
    }
    seen = position;
    send();
  }

  const schedule = () => {
    if (read().leading) return send();
    window.clearTimeout(delayed);
    delayed = window.setTimeout(send, 400);
  };
  const layout = new ResizeObserver(() => update(true));
  const tabs = new MutationObserver(schedule);
  tabs.observe(root, { subtree: true, attributeFilter: ['hidden'] });
  layout.observe(port);
  layout.observe(root);
  document.addEventListener('visibilitychange', send, { signal });
  port.addEventListener('scroll', schedule, { passive: true, signal });
  if (port === document.scrollingElement) window.addEventListener('scroll', schedule, { passive: true, signal });
  return {
    update,
    dispose() {
      events.abort();
      tabs.disconnect();
      layout.disconnect();
      window.clearTimeout(delayed);
      window.clearTimeout(retry);
      sender.dispose();
      void room.presence({ data: null }).catch(() => {});
    },
  };
}
