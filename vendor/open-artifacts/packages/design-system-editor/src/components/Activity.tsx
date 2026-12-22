import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useAgent } from '../services/agent.ts';
import { useActivity } from '../services/activity.ts';
import { usePresence } from '../services/presence.ts';
import { useFiles } from '../state/files.ts';
import { useView } from '../state/view.ts';
import { parseAnchor } from '../lib/comment-anchors.ts';
import { illuminate, type Indicator } from '../lib/activity-glow.ts';

export function AgentIndicator() {
  const { name, busy, available, waitingForPerson } = useAgent((s) => s.status);
  const targets = useActivity((s) => s.targets);
  const item = targets.length === 1 && targets[0]?.item ? parseAnchor(targets[0].item)?.name : null;
  const label = waitingForPerson ? uiFormat`${name} is waiting for your answer`
    : busy ? (item ? uiFormat`${name} is working on ${item}` : uiFormat`${name} is working`)
    : available ? uiFormat`${name} is connected` : uiText('No agent connected');
  return (
    <span data-connected={available || undefined} data-agent-status={waitingForPerson ? 'waiting' : busy ? 'working' : 'idle'}
      className="ds-agent-state" aria-live="polite" aria-atomic="true" title={label}>
      <span className={busy ? 'max-lg:sr-only truncate' : 'sr-only'}>{label}</span>
    </span>
  );
}

/** Mirror room selections and the latest agent changes without taking focus,
 * scrolling the reader or changing the contents of any editable element. */
export function Activity({ main }: { main: RefObject<HTMLElement | null> }) {
  const targets = useActivity((s) => s.targets);
  const peers = usePresence((s) => s.peers);
  const active = useAgent((s) => s.status.busy && !s.status.waitingForPerson);
  const preview = useFiles((s) => s.preview);
  const texts = useFiles((s) => s.texts);
  const section = useView((s) => s.section);
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [fallback, setFallback] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const following = targets.length > 0 || peers.some((peer) => peer.kind === 'agent' && peer.target);
  const show = preview === null && active && following && section !== 'files';
  const animate = show && !reduced && !fallback;

  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  const indicator = useRef<Indicator | null>(null);
  useLayoutEffect(() => {
    const surface = canvas.current;
    if (!main.current || !surface || !animate) return;
    const lost = () => setFallback(true);
    surface.addEventListener('webglcontextlost', lost);
    try {
      indicator.current = illuminate(surface, main.current);
    } catch {
      lost();
    }
    return () => {
      surface.removeEventListener('webglcontextlost', lost);
      indicator.current?.dispose();
      indicator.current = null;
    };
  }, [main, animate]);

  useLayoutEffect(() => {
    const port = main.current;
    if (!port || preview !== null || (!show && !peers.length)) return;
    const marked = new Set<HTMLElement>();
    const locate = () => {
      const items = new Map<string, HTMLElement>();
      for (const row of port.querySelectorAll<HTMLElement>('[data-comment-item]')) {
        if (!row.closest('[hidden], [inert]')) items.set(row.dataset.commentItem!, row);
      }
      const selection = new Set<HTMLElement>();
      for (const peer of peers) {
        const row = peer.target && items.get(peer.target);
        if (!row) continue;
        if (peer.kind === 'agent') {
          if (show && !targets.length) selection.add(row);
        } else {
          row.dataset.peerSelection = '';
          row.style.setProperty('--peer-color', peer.color);
          marked.add(row);
        }
      }
      if (show) for (const target of targets) {
        const row = target.item && items.get(target.item);
        const sheet = document.getElementById(`ds-page-${target.section}`);
        if (row || sheet) selection.add(row || sheet!);
      }
      for (const tab of document.querySelectorAll<HTMLElement>('[data-system-nav]')) {
        if (show && targets.some((target) => target.section === tab.dataset.systemNav)) {
          tab.dataset.agentSection = '';
          marked.add(tab);
        }
      }
      const rows = [...selection].slice(0, 4);
      indicator.current?.follow(rows);
      for (const node of rows) {
        node.dataset.agentChange = '';
        marked.add(node);
      }
    };
    locate();
    return () => {
      for (const node of marked) {
        delete node.dataset.agentChange;
        delete node.dataset.agentSection;
        delete node.dataset.peerSelection;
        node.style.removeProperty('--peer-color');
      }
    };
  }, [main, texts, section, targets, show, peers, animate, preview]);

  if (!animate) return null;
  return <canvas ref={canvas} aria-hidden="true" data-agent-surface="" className="pointer-events-none fixed z-10" />;
}
