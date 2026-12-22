/**
 * The inside of a link card: a tile with the kind of artifact it opens, its title and a second line, and an arrow
 * that opens it in a new tab. The title is what the host says the artifact is called now (services/linked-artifacts.ts).
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { AppWindow, ArrowUpRight, ChartLine, CirclePlay, NotebookText, Palette, Presentation, Shapes, Table2, type LucideIcon } from 'lucide-react';
import type { CanvasNote, LinkKind } from '@openartifactsai/design-core';
import { linkCardKind, linkCardSubtitle, linkCardTitle, linkWithoutQuery } from '../lib/link-card.ts';
import { useDocument } from '../state/document.ts';
import { useInlinePage, useLinkedArtifact } from '../services/linked-artifacts.ts';

const KIND_ICONS: Record<LinkKind, LucideIcon> = {
  slides: Presentation,
  motion: CirclePlay,
  doc: NotebookText,
  sheet: Table2,
  design: Palette,
  dashboard: ChartLine,
  whiteboard: Shapes,
};

export function LinkCardFace({ note }: { note: CanvasNote }) {
  const live = useLinkedArtifact(note.href);
  const kind = linkCardKind(note, live);
  const Icon = kind ? KIND_ICONS[kind] : AppWindow;
  const title = linkCardTitle(note, live);
  return (
    <>
      <span aria-hidden="true" data-link-kind={kind ?? 'artifact'} className="grid size-[72px] shrink-0 place-items-center rounded-[20px] bg-black/[0.05] text-[#6b6b66]">
        <Icon className="size-10" strokeWidth={1.5} />
      </span>
      <span className="flex max-h-[72px] min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
        <span data-link-title className="line-clamp-2 shrink-0 text-[28px] leading-[36px] font-semibold [overflow-wrap:anywhere] text-[#1d1d1b]">{title}</span>
        <span data-link-subtitle className="shrink-0 truncate text-[23px] leading-[30px] text-[#6b6b66]">{linkCardSubtitle(note, live)}</span>
      </span>
      {note.href ? (
        <a
          href={note.href}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={uiFormat`Open ${title}`}
          title={linkWithoutQuery(note.href)}
          onPointerDown={(event) => event.stopPropagation()}
          className="pointer-events-auto shrink-0 rounded-md text-[#6b6b66] hover:text-[#1d1d1b]"
        >
          <ArrowUpRight className="size-8" strokeWidth={1.75} />
        </a>
      ) : null}
    </>
  );
}

/** Leave a draggable title above the live page. Editing still requires access to the linked artifact. */
export function InlineLink({ note }: { note: CanvasNote }) {
  const page = useInlinePage(note.href);
  const known = useLinkedArtifact(note.href);
  const readOnly = useDocument(s => s.readOnly);
  if (!page || !known) return <LinkCardFace note={note} />;
  const enabled = !readOnly && !note.locked && note.live?.editable === true;
  const url = new URL(page);
  if (!enabled && !url.hash && (known.type === 'slides' || known.type === 'data')) url.hash = 'view-inline';
  url.searchParams.set('toolbar', '0');
  url.searchParams.set('ask', '0');
  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden rounded-lg bg-white text-black">
      <div className="flex h-10 shrink-0 items-center gap-3 border-b border-black/10 px-3">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{known.title}</span>
        <span className="text-xs text-black/60">{enabled ? uiText('Allow edits') : uiText('View only here')}</span>
        <a aria-label={uiFormat`Open ${known.title}`} className="pointer-events-auto" target="_blank" rel="noopener noreferrer" href={page} onPointerDown={event => event.stopPropagation()}>
          <ArrowUpRight className="size-4" />
        </a>
      </div>
      <iframe
        src={url.href}
        title={known.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        inert={!enabled}
        className={`min-h-0 w-full flex-1 border-0 ${enabled ? 'pointer-events-auto' : 'pointer-events-none'}`}
      />
    </div>
  );
}
