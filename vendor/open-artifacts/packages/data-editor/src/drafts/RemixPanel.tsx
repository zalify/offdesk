/**
 * The remix format cards: each asks the agent for a draft of the dashboard
 * in that format (the picked one stays marked while the request is out),
 * plus the line saying someone else has a draft waiting.
 */

import { uiText } from '../i18n/locale.ts';
import { ChartLine, CirclePlay, LayoutDashboard, LoaderCircle, ScrollText, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { REMIX_FORMS } from '@openartifactsai/data-core';
import { Button, Section, cn } from '@openartifactsai/ui';
import { askWithEdits } from './edit-flow.ts';
import { redoDraft, remixDraft, useDraftFlow } from './flow.ts';
import { usePersonName } from './people.ts';
import { useCanAskAgent } from './request.ts';
import { useSharedDraft } from './shared-flow.ts';
import {
  DRAFT_PICK_FORMAT_MESSAGE,
  DRAFT_PICK_FORMAT_REPLACES_MESSAGE,
  REMIX_FORMAT_TITLE,
  REMIX_SHARED_HELD_MESSAGE,
  REMIX_STYLE_HELD_MESSAGE,
  VIEW_DRAFT_LABEL,
  draftWaitingMessage,
} from './words.ts';

const pictures: Record<string, LucideIcon> = {
  'visual-analysis': ChartLine,
  'scroll-story': ScrollText,
  'visual-short': CirclePlay,
};

/** Asks for a remix once unsaved hand edits are dealt with. */
function pick(form: string): void {
  askWithEdits(() => void remixDraft(form));
}

/**
 * The Format section of the Properties panel; `titled` heads it "Format". `held`: unsaved style changes keep the formats
 * waiting; so does a shared draft holding changes.
 */
export function RemixPanel({ titled = true, held: styleHeld = false }: { titled?: boolean; held?: boolean }): ReactNode {
  const canAsk = useCanAskAgent();
  const sharedHeld = useSharedDraft((state) => state.on && state.view.ready);
  const held = styleHeld || sharedHeld;
  const flow = useDraftFlow();
  const { view } = flow;
  const owner = usePersonName(view.head !== null && !view.mine ? view.head.by : '');
  const busy = flow.asked || view.working || flow.saving || held;
  const [picked, setPicked] = useState<string | null>(null);
  if (!busy && picked !== null) setPicked(null);
  const checked = picked ?? (view.mine ? (view.head?.form ?? null) : null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.hasFocus() && document.activeElement === document.body) panel.current?.focus({ preventScroll: true });
  }, [busy, view.showing]);
  const forms = canAsk ? REMIX_FORMS : [];
  if (!forms.length && !view.ready) return null;
  const choices = (
    <div ref={panel} tabIndex={-1} className="flex flex-col gap-2 outline-none">
      <p className="text-[12px] text-chrome-muted">{view.mine && view.ready ? DRAFT_PICK_FORMAT_REPLACES_MESSAGE : DRAFT_PICK_FORMAT_MESSAGE}</p>
      {forms.length > 0 ? (
        <div className="grid grid-cols-2 gap-2">
          {forms.map(({ key, name }) => {
            const marked = busy && key === checked;
            const Icon = pictures[key] ?? LayoutDashboard;
            return (
              <button
                key={key}
                type="button"
                data-remix={key}
                disabled={busy}
                aria-pressed={marked || undefined}
                onClick={() => {
                  setPicked(key);
                  pick(key);
                }}
                className={cn(
                  'flex min-h-14 min-w-0 items-center gap-2 rounded-lg border border-chrome-line bg-chrome px-2.5 py-2 text-start text-[13px] text-chrome-fg outline-none transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-chrome-focus',
                  !busy && 'hover:border-chrome-accent/60 hover:text-chrome-fg',
                  marked && 'border-chrome-accent font-medium text-chrome-fg ring-2 ring-chrome-accent/40',
                  busy && !marked && 'opacity-50',
                )}
              >
                <Icon className="size-4 shrink-0 text-chrome-muted" aria-hidden />
                <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{uiText(name)}</span>
                {flow.asked && marked ? <LoaderCircle className="size-3 shrink-0 animate-spin" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {held && forms.length > 0 ? <p className="text-[13px] text-chrome-fg">{styleHeld ? REMIX_STYLE_HELD_MESSAGE : REMIX_SHARED_HELD_MESSAGE}</p> : null}
      {!view.mine && view.ready && !busy ? (
        <div className="flex flex-col gap-2 text-[13px] text-chrome-fg">
          <p>{draftWaitingMessage(owner)}</p>
          {!view.showing ? (
            <Button className="self-start" onClick={redoDraft}>
              {VIEW_DRAFT_LABEL}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
  if (!titled) return choices;
  return (
    <div className="-mx-3">
      <Section title={REMIX_FORMAT_TITLE}>{choices}</Section>
    </div>
  );
}
