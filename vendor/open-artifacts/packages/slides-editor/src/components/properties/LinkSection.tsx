import { uiText } from '../../i18n/locale.ts';
import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@openartifactsai/ui';
import { cardDestination, previewAllowed } from '../../lib/cards.ts';
import { cardHost, displayCard, useLinkedCards } from '../../services/linked-artifacts.ts';
import { targetLocked, type Target } from './shared.tsx';
import { Note, Row, Section, SwitchInput } from './kit.tsx';

export function LinkSection({ target }: { target: Target }): ReactNode {
  const node = target.nodes[0];
  const path = target.paths[0];
  const card = node?.kind === 'box' ? node.artifact : undefined;
  const info = useLinkedCards(s => card ? s.known.get(card.href) : undefined);
  if (!card || node?.kind !== 'box' || !path || target.nodes.length !== 1) return null;
  const host = cardHost();
  const link = cardDestination(card, host, info);
  const canPreview = !!link?.frame && previewAllowed(target.slide) && path.length === 1 && node.style.position === 'absolute';
  const enabled = !targetLocked(target) && host?.editable;
  return (
    <Section title={uiText('Linked artifact')}>
      <Note>{info?.title ?? card.href}</Note>
      {link && (
        <Button size="sm" variant="ghost" icon={<ArrowUpRight className="size-3.5" />} onClick={() => window.open(link.href, '_blank', 'noopener,noreferrer')}>
          {uiText('Open artifact')}
        </Button>
      )}
      {enabled && (card.live || canPreview) && (
        <Button size="sm" variant="ghost" onClick={() => displayCard(target.slide.id, path, node, card.live ? undefined : 'read')}>
          {card.live ? uiText('Show as card') : uiText('Show in slide')}
        </Button>
      )}
      {enabled && canPreview && card.live && (
        <Row label={uiText('Allow edits')} tip={uiText('Only people who can edit the linked artifact can change it here. Presentations are always read-only.')}>
          <SwitchInput aria-label={uiText('Allow edits')} checked={card.live === 'edit'}
            onChange={on => displayCard(target.slide.id, path, node, on ? 'edit' : 'read')} />
        </Row>
      )}
      {!canPreview && card.live && <Note>{uiText('This preview is unavailable. The link stays on the slide.')}</Note>}
    </Section>
  );
}
