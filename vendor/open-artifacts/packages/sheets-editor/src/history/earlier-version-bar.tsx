import { Toolbar } from '../kit/toolbar.tsx';
import { Button } from '../kit/button.tsx';
import * as React from 'react';
import { restoreOfVersion } from './version-history-pane.tsx';
import { versionHistoryMessages, versionTimeText } from './version-text.ts';
import { useStartOfToday } from './cell-history-popover.tsx';
import { LAST_DONE_SETTLE_MS } from '../ui/last-done-announcer.ts';
import { LiveAnnouncer } from '../ui/live-announcer.tsx';
import { STANDS_IN_FOR_INPUT_ATTRIBUTE } from '../dom/grid-role.ts';
import { usesBaseMessageLocale } from '../i18n/messages.ts';
import type { VersionHistoryAct } from '../state/event-reducer.ts';
import type { ShownVersionHistory, ShownVersionLook } from './version-history.ts';
import { Icon } from '../kit/icon.tsx';
import { IS_IOS_BROWSER } from '../grid/cell-drawing-values.ts';

export function earlierVersionBarActions({ history: versionHistory, look, onAct }: Pick<EarlierVersionBarProps, 'history' | 'look' | 'onAct'>) {
  let lookedVersion =
    [...(versionHistory.versions ?? []), ...versionHistory.named].find(({ firstRevision }) => firstRevision === look.firstRevision) ?? null;
  let restore =
    lookedVersion === null
      ? null
      : restoreOfVersion({
          version: lookedVersion,
          isTakingBack: versionHistory.isTakingBack,
          onAct,
        });
  return {
    restore:
      lookedVersion === null || restore === null
        ? null
        : {
            ...restore,
            go: () =>
              onAct({
                kind: 'restore',
                revision: lookedVersion.revision,
                isFromBar: true,
              }),
          },
    goBack: () =>
      onAct({
        kind: 'endLook',
        isFromBar: true,
      }),
    name: lookedVersion?.name ?? null,
  };
}
export function earlierVersionAnnouncement(look: ShownVersionLook | null, nowMs: number, isEarlierVersionLeft: boolean): string | null {
  if (look === null) return isEarlierVersionLeft ? versionHistoryMessages.currentVersionSaid() : null;
  return look.isOpening ? versionHistoryMessages.openingVersion() : versionHistoryMessages.earlierVersionSaid(versionTimeText(look.atMs, nowMs));
}
interface EarlierVersionAnnouncerProps {
  look: ShownVersionLook | null;
  /** Whether the page was just drawn again on leaving an earlier version. */
  isEarlierVersionLeft: boolean;
}
export function EarlierVersionAnnouncer({ look, isEarlierVersionLeft }: EarlierVersionAnnouncerProps) {
  let todayMs = useStartOfToday();
  let [isLeftStill, setIsLeftStill] = React.useState(isEarlierVersionLeft);
  if (look !== null && isLeftStill) setIsLeftStill(false);
  let announcement = earlierVersionAnnouncement(look, todayMs, isLeftStill);
  let [said, setSaid] = React.useState<string | null>(null);
  React.useEffect(() => {
    let timer = setTimeout(() => setSaid(announcement), LAST_DONE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [announcement]);
  return <LiveAnnouncer words={said} />;
}

/** What the field takes, whether it is drawn as an input or as a text area. */
export type VersionNameFieldProps = React.InputHTMLAttributes<HTMLInputElement> &
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: (element: HTMLInputElement | HTMLTextAreaElement | null) => void };
/** A one-line field: an input, or a text area of one row that is marked as standing in for one. */
export function VersionNameField(props: VersionNameFieldProps) {
  return React.useContext(VERSION_NAME_FIELD_KIND) === 'textarea'
    ? <textarea rows={1} {...{
          [STANDS_IN_FOR_INPUT_ATTRIBUTE]: !0,
        }} {...props} />
    : <input {...props} />;
}
export const EARLIER_VERSION_BAR_RESTORE_WIDTH = 340;
export const pressAndFocus =
  (action: () => void) =>
  (event: React.MouseEvent<HTMLElement>) => {
    event.currentTarget.focus({
      preventScroll: true,
    });
    action();
  };
interface EarlierVersionBarProps {
  history: Pick<ShownVersionHistory, 'versions' | 'named' | 'isTakingBack'>;
  look: ShownVersionLook;
  onAct: (act: VersionHistoryAct) => void;
  barRef: React.RefObject<HTMLDivElement | null>;
  /** Told whether the bar is wide enough to hold the restore button. */
  onRoomForRestore: (isRoom: boolean) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  /** Called when the bar goes away while it has the caret. */
  onGoneWithKeyboard: () => void;
}
export const EarlierVersionBar = React.memo(function (props: EarlierVersionBarProps) {
  let { look, barRef, onRoomForRestore } = props;
  let onGoneWithKeyboardEvent = React.useEffectEvent(props.onGoneWithKeyboard);
  let todayMs = useStartOfToday();
  let [barWidthRem, setBarWidthRem] = React.useState(1 / 0);
  React.useLayoutEffect(() => {
    let [bar, defaultView] = [barRef.current, barRef.current?.ownerDocument.defaultView];
    if (bar === null || defaultView === null || defaultView === undefined) return;
    let ownerDocument = bar.ownerDocument;
    let measure = () => {
      let rootFontSize = Number.parseFloat(defaultView.getComputedStyle(ownerDocument.documentElement).fontSize);
      let widthRem = (bar.getBoundingClientRect().width * 16) / rootFontSize;
      setBarWidthRem(widthRem);
      onRoomForRestore(widthRem >= EARLIER_VERSION_BAR_RESTORE_WIDTH);
    };
    measure();
    let resizeObserver = new defaultView.ResizeObserver(measure);
    resizeObserver.observe(bar);
    return () => {
      resizeObserver.disconnect();
      onRoomForRestore(false);
      if (bar.contains(ownerDocument.activeElement)) onGoneWithKeyboardEvent();
    };
  }, [barRef, onRoomForRestore]);
  let { restore, goBack, name: versionName } = earlierVersionBarActions(props);
  // The back button shows its words only in the base locale, where they are known to fit this width.
  let isWide = barWidthRem >= 556 && usesBaseMessageLocale();
  let isMedium = barWidthRem >= 464;
  let atText = look.isOpening ? null : versionTimeText(look.atMs, todayMs);
  let barTitle = look.isOpening ? versionHistoryMessages.openingVersion() : versionHistoryMessages.viewOnly();
  return <Toolbar ref={barRef} flush className="w-140 max-w-full min-w-0 shrink py-0" label={versionHistoryMessages.title()} divider={false} onKeyDownCapture={(event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) goBack();
    }} onKeyDown={props.onKeyDown} actions={<div className="flex items-center gap-1">{isWide
          ? <Button variant="ghost" onClick={pressAndFocus(goBack)}>{versionHistoryMessages.backToEditing()}</Button>
          : <Button variant="ghost" iconOnly icon="X" aria-label={versionHistoryMessages.backToEditing()} onClick={pressAndFocus(goBack)} />}{restore !== null &&
          barWidthRem >= EARLIER_VERSION_BAR_RESTORE_WIDTH &&
          <Button variant="secondary" busy={restore.isBusy} disabled={restore.isOff} onClick={pressAndFocus(restore.go)}>{versionHistoryMessages.restore()}</Button>}</div>}><div aria-hidden className="flex h-control min-w-0 flex-1 items-center gap-2 overflow-hidden ps-2 pe-1 whitespace-nowrap">{isMedium &&
          atText !== null &&
          versionName === null &&
          <span className="text-body text-primary tabular-nums">{atText}</span>}{isMedium &&
          atText !== null &&
          versionName !== null &&
          <><Icon name="BookmarkFilled" size="sm" className="shrink-0 text-accent" /><bdi className="truncate text-body-semibold text-primary">{versionName}</bdi></>}<span className="shrink-0 text-caption text-secondary">{barTitle}</span></div></Toolbar>;
});

/** The element a one-line field is drawn as: a text area on large iOS screens, an input elsewhere. */
export const VERSION_NAME_FIELD_KIND = React.createContext<'textarea' | 'input'>(
  IS_IOS_BROWSER && Math.min(screen.width, screen.height) >= 600 ? 'textarea' : 'input',
);
