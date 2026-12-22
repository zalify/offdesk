/**
 * Properties panel section for object-level links (`data-href`).
 *
 * Lets the user link a box, image, shape, icon, or text block to a web URL,
 * an email address (`mailto:`), a relative slide (`next`, `previous`, `first`,
 * `last`), or a specific slide in the deck (`#<id>`).
 */

import { useState, type ReactNode } from 'react';
import {
  canLinkNode,
  isSafeObjectHref,
  slideTitle,
  updateNodeAt,
  type SlideNode,
} from '@openartifactsai/slides-core';
import { uiFormat, uiText } from '../../i18n/locale.ts';
import { normalizeLinkAddress } from '../../lib/link-address.ts';
import { changeCurrent } from '../../services/commands.ts';
import { useDeck } from '../../state/deck.ts';
import { useOrder } from '../../state/outline.ts';
import { Row, Section, SelectInput, TextInput, type Option } from './kit.tsx';
import { targetLocked, type Target } from './shared.tsx';

type LinkChoice = '' | 'url' | 'next' | 'previous' | 'first' | 'last' | `#${string}`;

function classifyHref(href: string | undefined): LinkChoice {
  if (!href) return '';
  if (href === 'next' || href === 'previous' || href === 'first' || href === 'last') return href;
  if (href.startsWith('#')) return href as `#${string}`;
  return 'url';
}

export function ObjectLinkSection({ target }: { target: Target }): ReactNode {
  const slides = useDeck((s) => s.slides);
  const order = useOrder();
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  if (target.nodes.length !== 1) return null;
  const node = target.nodes[0]!;
  if (!canLinkNode(node)) return null;
  // Linked artifact cards have their own LinkSection.
  if (node.kind === 'box' && node.artifact) return null;

  const path = target.paths[0]!;
  const locked = targetLocked(target);
  const current = node.link;
  const choice = classifyHref(current);
  const missingSlide = choice.startsWith('#') && !slides[choice.slice(1)];

  const options: Option<LinkChoice>[] = [
    { value: '', label: uiText('Nothing') },
    { value: 'url', label: uiText('Web or email address') },
    { value: 'next', label: uiText('Next slide') },
    { value: 'previous', label: uiText('Previous slide') },
    { value: 'first', label: uiText('First slide') },
    { value: 'last', label: uiText('Last slide') },
    ...order.map((id, i) => {
      const entry = slides[id];
      const title = entry ? slideTitle(entry.slide) : '';
      return {
        value: `#${id}` as LinkChoice,
        label: title ? uiFormat`${i + 1}. ${title}` : uiFormat`Slide ${i + 1}`,
      };
    }),
  ];
  if (missingSlide) {
    options.push({ value: choice, label: uiText('Deleted slide') });
  }

  const commitHref = (href: string | undefined): void => {
    if (locked) return;
    changeCurrent(uiText('Link'), (s) =>
      updateNodeAt(s, path, (n): SlideNode => {
        const copy = { ...n };
        if (href) copy.link = href;
        else delete copy.link;
        return copy;
      }),
    );
  };

  const handleChoice = (next: LinkChoice): void => {
    setInvalid(false);
    if (next === '') {
      setUrlDraft(null);
      commitHref(undefined);
    } else if (next === 'url') {
      setUrlDraft(choice === 'url' ? (current ?? '') : '');
    } else {
      setUrlDraft(null);
      commitHref(next);
    }
  };

  const commitUrl = (raw: string): void => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setInvalid(false);
      setUrlDraft(null);
      commitHref(undefined);
      return;
    }
    const normalized = normalizeLinkAddress(trimmed);
    if (normalized && isSafeObjectHref(normalized)) {
      setInvalid(false);
      setUrlDraft(null);
      commitHref(normalized);
    } else {
      setInvalid(true);
    }
  };

  const showUrlField = choice === 'url' || urlDraft !== null;

  return (
    <Section title={uiText('Link')} collapsible defaultOpen={Boolean(current)}>
      <Row label={uiText('Opens')}>
        <SelectInput<LinkChoice>
          aria-label={uiText('Opens')}
          disabled={locked}
          value={urlDraft !== null ? 'url' : choice}
          options={options}
          onChange={handleChoice}
        />
      </Row>
      {showUrlField ? (
        <Row label={uiText('Web or email address')}>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <TextInput
              aria-label={uiText('Web or email address')}
              disabled={locked}
              placeholder={uiText('Enter a web or email address')}
              value={urlDraft ?? (choice === 'url' ? (current ?? '') : '')}
              onChange={(e) => {
                setUrlDraft(e.target.value);
                if (invalid) setInvalid(false);
              }}
              onBlur={(e) => commitUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitUrl(e.currentTarget.value);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setUrlDraft(null);
                  setInvalid(false);
                }
              }}
            />
            {invalid ? <span className="text-[11px] text-danger">{uiText('Enter a web or email address')}</span> : null}
          </div>
        </Row>
      ) : null}
    </Section>
  );
}
