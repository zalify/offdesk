/** Link details on the canvas, separate from a caret's editable link card. */
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import { LinkDetailsCard, isComposingKey } from '@openartifactsai/ui';
import { isSafeHref } from '@openartifactsai/slides-core';
import { useDeck } from '../state/deck.ts';
import { localSlide, openAddress } from '../services/location.ts';
import { copyLink } from './TextLinkCard.tsx';

export function followsLink(key: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return !key.shiftKey && !key.altKey && (useDeck.getState().readOnly || key.metaKey || (key.ctrlKey && !isApplePlatform()));
}

export function StageLinkPreview({ stage }: { stage: HTMLElement | null }): ReactNode {
  const [anchor, setAnchor] = useState<HTMLAnchorElement | null>(null);
  useEffect(() => {
    if (!stage) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hovered: HTMLAnchorElement | null | undefined = null;
    function close(): void {
      clearTimeout(timer);
      hovered = null;
      setAnchor(null);
    }
    function move(event: PointerEvent): void {
      const element = event.target as Element;
      if (element.closest('[data-slide-link-preview]')) {
        hovered = undefined;
        clearTimeout(timer);
        return;
      }
      const link = !event.buttons && stage?.contains(element) ? element.closest<HTMLAnchorElement>('a[href]') : null;
      if (hovered === link) return;
      hovered = link;
      clearTimeout(timer);
      timer = setTimeout(() => setAnchor(link), link ? 320 : 180);
    }
    function down(event: PointerEvent): void {
      if (!(event.target as Element).closest('[data-slide-link-preview]')) close();
    }
    function key(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || isComposingKey(event) || !document.querySelector('[data-slide-link-preview]')) return;
      event.stopPropagation();
      event.preventDefault();
      close();
    }
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    document.addEventListener('pointermove', move, options);
    document.addEventListener('pointerdown', down, options);
    document.addEventListener('keydown', key, options);
    stage.addEventListener('scroll', close, options);
    window.addEventListener('resize', close, options);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [stage]);
  if (!anchor?.isConnected) return null;
  const href = anchor.getAttribute('href') ?? '';
  const rect = anchor.getBoundingClientRect();
  return createPortal(
    <LinkDetailsCard
      data-slide-link-preview=""
      href={href}
      anchor={{ x: rect.x, y: rect.y, w: rect.width, h: rect.height }}
      openable={isSafeHref(href)}
      onOpen={localSlide(href) ? openAddress : undefined}
      onCopy={copyLink}
      onClose={() => setAnchor(null)}
      className="z-[1000]"
    />,
    document.body,
  );
}
