/**
 * A video laid on a row has its own captions (its `said` lines in laid.json, keyed `row:<id>`): a list among its
 * fields, and an action on its card that opens that list in the Properties panel.
 */

import { useEffect, useState, type ReactElement } from 'react';
import { announce } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui';
import { PHOTO_DESC_MAX, cleanPhotoDesc, rowCaptionsKey, type LaidItem, type LaidRecord, type LaidPart } from '@openartifactsai/motion-core';
import { pause } from '../engine/actions.ts';
import { changeItem, editInPanel, laidNow, laidParts, selectLaid } from '../laid/state.ts';
import { usePlayback } from '../stores/playback.ts';
import * as clipWords from '../clips/words.ts';
import { SceneCaptionRows } from './CaptionsSection.tsx';
import { focusCaptions, openSceneCaptions, sceneToCaption } from './open.ts';
import { rowCaptionList, type SceneCaptions } from './scene-captions.ts';
import * as words from './words.ts';
import { useKeepOnLeave } from '../clips/keep-on-leave.ts';

/** The laid video's caption list, or nothing for other items and videos not on the timeline. */
export function LaidCaptionRows({ item, off }: { item: LaidItem; off: boolean }): ReactElement | null {
  if (item.kind !== 'video') return null;
  return <SceneCaptionRows sceneId={rowCaptionsKey(item.id)} off={off} />;
}

/** Selects the laid video, shows its fields in the panel and puts the caret in its captions. */
export function openRowCaptions(id: string): void {
  pause();
  selectLaid(id);
  editInPanel();
  focusCaptions(rowCaptionsKey(id));
}

/** A laid video that can be captioned, and whether its captions are worth offering (it sounds, or already has lines). */
function rowList(item: LaidItem, record: LaidRecord, parts: readonly LaidPart[]): SceneCaptions | null {
  return item.kind === 'video' ? rowCaptionList(rowCaptionsKey(item.id), record, parts) : null;
}

/** The card's captions action for a laid video: Add captions or Edit captions; `null` for a silent one with none. */
export function laidCaptionsAction(item: LaidItem): { label: string; go: () => void } | null {
  const list = rowList(item, laidNow(), laidParts());
  if (list === null || (item.level === 0 && item.loud === undefined && item.said === undefined)) return null;
  return { label: list.lines.length > 0 ? words.EDIT_CAPTIONS : words.ADD_CAPTIONS, go: () => openRowCaptions(item.id) };
}

/**
 * The laid video Type captions opens, when there are any that can be captioned: the one playing at the playhead, else
 * `null` so the scene there is opened; `first` is the one to fall back on when no scene can be.
 */
export function laidVideoToCaption(): { here: string | null; first: string | null } {
  const record = laidNow();
  const parts = laidParts();
  const time = usePlayback.getState().time;
  const rows = record.items.flatMap((item) => {
    const list = rowList(item, record, parts);
    return list === null || (item.level === 0 && item.said === undefined) ? [] : [{ id: item.id, list }];
  });
  const here = rows.find(({ list }) => list.clock.clip.start <= time && time < list.clock.clip.start + (list.clock.span.to - list.clock.span.from));
  return { here: here?.id ?? null, first: rows[0]?.id ?? null };
}

/**
 * What Type captions opens, or `null` when nothing can be captioned: a laid video playing at the playhead, else the
 * scene there (or the first scene that can have captions), else the first laid video.
 */
export function captionsToType(): (() => void) | null {
  const laid = laidVideoToCaption();
  if (laid.here !== null) return () => openRowCaptions(laid.here ?? '');
  const scene = sceneToCaption();
  if (scene !== null) return () => openSceneCaptions(scene.id, scene.scene);
  return laid.first === null ? null : () => openRowCaptions(laid.first ?? '');
}

/** What a laid photo or video shows, for screen readers: kept on Enter or when the field is left, put back on Escape. */
export function LaidDescRow({ item }: { item: LaidItem }): ReactElement | null {
  const stored = item.desc ?? '';
  const [draft, setDraft] = useState(stored);
  useEffect(() => setDraft(stored), [stored]);
  const most = Math.max(PHOTO_DESC_MAX, stored.length);
  const keep = (): void => {
    const cleaned = cleanPhotoDesc(draft, most);
    if (cleaned === stored) return;
    void changeItem(
      item.id,
      clipWords.DESCRIPTION,
      (now) => {
        const next: LaidItem = { ...now };
        if (cleaned === '') delete next.desc;
        else next.desc = cleaned;
        return next;
      },
      clipWords.DESCRIPTION_SAVED,
    );
  };
  useKeepOnLeave(keep);
  if (item.kind !== 'video' && item.kind !== 'photo') return null;
  return (
    <label className="flex flex-col gap-1" data-laid-desc="">
      <span className="text-[11px] text-chrome-muted">{clipWords.DESCRIPTION}</span>
      <textarea
        rows={2}
        aria-label={clipWords.DESCRIPTION}
        className="min-h-12 w-full resize-none rounded-md border border-chrome-line bg-chrome px-2 py-1 text-[12px] outline-none focus-visible:border-chrome-accent"
        value={draft}
        maxLength={most}
        placeholder={clipWords.DESCRIPTION_PLACEHOLDER}
        onChange={(event) => {
          const value = event.target.value;
          if (value.length >= most && draft.length < most) announce(clipWords.DESCRIPTION_FULL);
          setDraft(value);
        }}
        onKeyDown={(event) => {
          if (isComposingKey(event.nativeEvent)) {
            event.stopPropagation();
            return;
          }
          if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            keep();
          } else if (event.key === 'Escape' && draft !== stored) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(stored);
          }
        }}
        onBlur={keep}
      />
    </label>
  );
}
