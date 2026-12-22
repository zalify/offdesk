/** A live local view is only mounted on the stage or in a show. The ordinary
 * slide content remains available for print, export and disconnected hosts. */
import { useState, type ReactNode } from 'react';
import { ArrowUpRight, File, Link } from 'lucide-react';
import { samePath, type ArtifactCard, type NodePath } from '@openartifactsai/slides-core';
import { cardDestination } from '../lib/cards.ts';
import { cardHost, useLinkedCards } from '../services/linked-artifacts.ts';
import { useView } from '../state/view.ts';
import { useDeck } from '../state/deck.ts';

interface Props {
  path: NodePath;
  card: ArtifactCard;
  presenting: boolean;
  allowFrame: boolean;
  children: ReactNode;
}

export function LinkedCard({ path, card, presenting, allowFrame, children }: Props): ReactNode {
  const info = useLinkedCards(s => s.known.get(card.href));
  const selected = useView(s => !s.textEdit && s.selection.length === 1 && samePath(path, s.selection[0]!));
  const readOnly = useDeck(s => s.readOnly);
  const target = cardDestination(card, cardHost(presenting || readOnly), info);
  const [missing, failed] = useState<string>();
  if (!info || !target) return children;
  const frame = allowFrame && card.live ? target.frame : undefined;
  const usable = presenting || selected || readOnly;
  if (frame && missing !== frame) {
    return (
      <iframe
        data-open-artifacts-card={target.editable ? 'edit' : 'read'} title={card.call || info.title}
        src={frame} referrerPolicy="no-referrer" tabIndex={usable ? 0 : -1}
        onError={() => failed(frame)}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0,
          borderRadius: 'inherit', background: 'white', pointerEvents: usable ? 'auto' : 'none' }}
      />
    );
  }
  if (card.live) return children;
  return (
    <a href={target.href} target="_blank" rel="noopener noreferrer" tabIndex={usable ? 0 : -1}
      data-open-artifacts-card="link" aria-label={card.call}
      onClick={event => { if (!presenting && !readOnly && !event.metaKey && !event.ctrlKey) event.preventDefault(); event.stopPropagation(); }}
      style={{ display: 'flex', alignItems: 'center', gap: 20, overflow: 'hidden', textDecoration: 'none', color: 'inherit' }}>
      <span style={{ flexShrink: 0 }}>{presenting ? <File size={38} /> : <Link size={38} />}</span>
      <span style={{ minWidth: 0, flex: 1, lineHeight: '1.15' }}>
        <strong style={{ display: 'block', fontSize: 30, textOverflow: 'ellipsis', whiteSpace: 'nowrap', overflow: 'hidden' }}>{info.title}</strong>
        <span style={{ display: 'block', fontSize: 22, opacity: 0.75, textTransform: 'capitalize' }}>{info.type}</span>
      </span>
      <ArrowUpRight size={30} />
    </a>
  );
}
