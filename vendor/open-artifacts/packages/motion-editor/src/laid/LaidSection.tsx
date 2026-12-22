/**
 * The Properties panel while a laid item is picked and the panel is open: the whole panel is that item. Its head says
 * which row it is on (or that it is a separate sound or a recorded voice) over its name; under it the name (which can
 * be changed) and its fields. A sound, which has no card over its row, shows its actions here too. Back or Escape goes
 * back to the scene.
 */

import { useRef, type ReactElement } from 'react';
import { ArrowLeft } from 'lucide-react';
import { CommitInput } from '@openartifactsai/ui';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { MAX_LAID_NAME_CHARS, cleanLaidName, isLaidTake, type LaidItem } from '@openartifactsai/motion-core';
import { useKeyFocus } from '../panels/key-focus.ts';
import { LaidFields } from './LaidCard.tsx';
import { laidDisplayName, laidRowPlace } from './model.ts';
import { changeItem, laidItem, selectLaid, useLaidRecord, useLaidUi } from './state.ts';
import * as words from './words.ts';

function LaidHead({ item, name }: { item: LaidItem; name: string }): ReactElement {
  const record = useLaidRecord();
  const heading = useRef<HTMLHeadingElement>(null);
  useKeyFocus(() => heading.current, false);
  const place = laidRowPlace(record, item);
  const title = item.kind === 'sound' ? (isLaidTake(item) ? words.RECORDED_VOICE : words.SEPARATE_SOUND) : words.rowOf(place.n, place.total);
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-chrome-line pr-1 pl-4">
      <div className="flex min-w-0 flex-1 flex-col">
        <h2
          ref={heading}
          tabIndex={-1}
          className="truncate rounded-sm text-xs font-medium text-chrome-fg outline-none focus-visible:ring-2 focus-visible:ring-chrome-focus"
          data-video-tweaks-head=""
          data-laid-head=""
        >
          {title}
        </h2>
        <span className="truncate text-[11px] text-chrome-muted">{name}</span>
      </div>
      <ToolButton label={words.BACK} size="md" icon={<ArrowLeft />} data-laid-back-out="" onClick={() => selectLaid(null)} />
    </div>
  );
}

/** The picked item's view of the panel, or nothing when none is picked. */
export function LaidPanel(): ReactElement | null {
  const record = useLaidRecord();
  const selected = useLaidUi((s) => s.selected);
  const item = laidItem(record, selected);
  if (item === undefined) return null;
  const name = laidDisplayName(record.items, item);
  return (
    <div
      data-laid-panel={item.id}
      className="flex shrink-0 flex-col"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        selectLaid(null);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-video-tweaks-head]')?.focus({ preventScroll: true }));
      }}
    >
      <LaidHead item={item} name={name} />
      <div className="flex flex-col gap-3 px-4 py-3" data-laid-section={item.id}>
        <label className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-chrome-muted">{words.NAME}</span>
          <CommitInput
            aria-label={words.NAME}
            className="w-36"
            maxLength={MAX_LAID_NAME_CHARS}
            value={item.name ?? ''}
            placeholder={name}
            onCommit={(text) => {
              const clean = cleanLaidName(text);
              void changeItem(
                item.id,
                words.RENAME,
                (now) => {
                  const next: LaidItem = { ...now };
                  if (clean === undefined) delete next.name;
                  else next.name = clean;
                  return next;
                },
                words.renamedTo(clean ?? laidDisplayName(record.items, { ...item, name: undefined })),
              );
            }}
          />
        </label>
        <LaidFields item={item} show={item.kind === 'sound' ? 'all' : 'fields'} />
      </div>
    </div>
  );
}
