import { Menu } from '../kit/menu.tsx';
import { Avatar } from '../kit/avatar.tsx';
import { PERSON_AVATAR_LOOK } from '../chips/person-avatar-look.ts';
import { Skeleton, SkeletonGroup } from '../kit/skeleton.tsx';
import { likelyHasKeyboard } from '../kit/platform.ts';
import { Button } from '../kit/button.tsx';
import { Icon } from '../kit/icon.tsx';
import * as React from 'react';
import { flushSync } from 'react-dom';
import { TextInput } from '../kit/text-input.tsx';
import { LiveAnnouncer } from '../ui/live-announcer.tsx';
import {
  versionAuthorName,
  versionTimeText,
  versionHistoryMessages,
  versionAuthorsText,
  versionHistoryFailureText,
  formatShortDate,
} from './version-text.ts';
import { showTitleIfTextOverflows } from '../ui/card-rows.tsx';
import { blockRepeatedEnterOrSpace, useLayerFocusContext, Layers } from '../ui/repeated-key-guards.tsx';
import { wasFocusDroppedWith } from '../ui/focus-rescue.ts';
import { revealInSidePane, useSidePaneCaret, focusPaneStart, useKeepCaretInView, SidePane, PaneEmptyState } from '../ui/side-pane/side-pane.tsx';
import { LOOK_AGAIN_MAX_DELAY_MS, useStartOfToday, blankWhileAwaited } from './cell-history-popover.tsx';
import type { VersionHistoryAct } from '../state/event-reducer.ts';
import { MOST_VERSION_NAME_LENGTH, versionKey, type ShownAuthor, type ShownVersion, type ShownVersionHistory } from './version-history.ts';
import type { VersionSummaries, VersionSummary } from './history-reader.ts';
import { ContentsBox } from '../ui/contents-box.tsx';
import { TooltipGroup } from '../kit/tooltip.tsx';
import { InfoTip } from '../kit/info-tip.tsx';
import { keepFocusOrBlur } from '../grid/zoom-gestures.ts';
import { isAddressComposing } from '../ui/address-field.tsx';

type ActInVersionHistory = (act: VersionHistoryAct) => void;
/** The restore offered for a version: whether it is under way, whether it is off for now, and how to start it. */
export interface VersionRestore {
  isBusy: boolean;
  isOff: boolean;
  go: () => void;
}
/** What it takes to offer the restore of a version. */
interface RestoreOfVersionAsked {
  version: Pick<ShownVersion, 'revision' | 'isCurrent' | 'isBeingRestored'>;
  isTakingBack: boolean;
  wasPointerPressedLast?: () => boolean;
  onAct: ActInVersionHistory;
}
interface VersionAuthorAvatarsProps {
  authors: ShownAuthor[];
}
export function VersionAuthorAvatars({ authors }: VersionAuthorAvatarsProps) {
  let agentAuthors = authors.filter(({ kind }) => kind === 'agent');
  let otherAuthors = authors.filter(({ kind }) => kind !== 'agent');
  return <span aria-hidden className="flex shrink-0 items-center gap-0.5 [--ui-avatar-xs:1rem]">{[...otherAuthors.slice(0, VERSION_AUTHOR_AVATAR_LIMIT - agentAuthors.length), ...agentAuthors].map(
      (author) =>
        author.kind === 'agent'
          ? <Avatar key="agent" size="xs" variant="agent" name={versionAuthorName(author)} />
          : <Avatar key={author.userId} {...PERSON_AVATAR_LOOK} size="xs" name={versionAuthorName(author)} src={author.avatarUrl} />,
    )}</span>;
}
export function restoreOfVersion({
  version: { revision, isCurrent, isBeingRestored },
  isTakingBack,
  wasPointerPressedLast,
  onAct,
}: RestoreOfVersionAsked): VersionRestore | null {
  if (isCurrent) return null;
  return {
    isBusy: isBeingRestored,
    isOff: isTakingBack && !isBeingRestored,
    go: () =>
      onAct({
        kind: 'restore',
        revision,
        ...(wasPointerUsedWithKeyboard(wasPointerPressedLast) && {
          isByPointer: true,
        }),
      }),
  };
}
interface VersionRowProps {
  version: ShownVersion;
  /** The summary of a version without a name, once asked for. */
  summary: VersionSummary | null;
  nowMs: number;
  isFirst: boolean;
  isBeingNamed: boolean;
  canBeNamed: boolean;
  isPicked: boolean;
  isAnotherPicked: boolean;
  isRestoreInBar: boolean;
  isTakingBack: boolean;
  onPicked: (isPicked: boolean) => void;
  onMenuOpenChange: (firstRevision: number, isOpen: boolean) => void;
  onAct: ActInVersionHistory;
}
export function VersionRow(props: VersionRowProps) {
  let { version, nowMs, isFirst, isBeingNamed, onPicked, onMenuOpenChange, onAct } = props;
  let { summary } = props;
  let { atMs, authors, firstRevision, isCurrent, name } = version;
  let { wasPointerPressedLast } = useLayerFocusContext();
  const restore = restoreOfVersion({
    ...props,
    wasPointerPressedLast,
  });
  const isExpanded = props.isPicked && restore !== null;
  let menuTriggerId = React.useId();
  const isRestoreInRow = isExpanded && !props.isRestoreInBar;
  let [isMenuOpen, setMenuOpen] = React.useState(false);
  let changeMenuOpen = (isOpen: boolean) => {
    setMenuOpen(isOpen);
    onMenuOpenChange(firstRevision, isOpen);
  };
  let rowRef = React.useRef<HTMLLIElement | null>(null);
  let isNameFieldNextRef = React.useRef(false);
  React.useEffect(() => {
    if (!isBeingNamed) isNameFieldNextRef.current = false;
  }, [isBeingNamed]);
  let onNameAsked = () => {
    isNameFieldNextRef.current = true;
    changeMenuOpen(false);
    onAct({
      kind: 'beginName',
      of: firstRevision,
    });
  };
  // Typing a name ends with the name typed (null: left as it was); after Enter or Escape the caret goes back to the row's menu button.
  let endName = (typed: string | null, isByKey: boolean): void => {
    let action: VersionHistoryAct =
      typed === null || typed === (name ?? '')
        ? {
            kind: 'leaveName',
          }
        : {
            kind: 'setName',
            of: firstRevision,
            typed,
          };
    if (!isByKey) return onAct(action);
    flushSync(() => onAct(action));
    rowRef.current?.querySelector('button')?.focus({
      preventScroll: true,
    });
    return;
  };
  let unpickIfCurrent = React.useEffectEvent(() => {
    if (props.isPicked)
      props.onAct({
        kind: 'endLook',
      });
  });
  React.useEffect(() => {
    if (isCurrent) unpickIfCurrent();
  }, [isCurrent]);
  let rowContents = <>{name !== null &&
        !isBeingNamed &&
        <span className="relative block pe-12 text-body-semibold wrap-anywhere text-primary">{name}{' '}</span>}<span className={`relative block tabular-nums ${name !== null || isBeingNamed ? 'mt-1 text-caption text-secondary' : 'pe-12 text-body text-primary'}`}>{versionTimeText(atMs, nowMs)}{isCurrent && ' '}{isCurrent &&
            <span className="ms-xs text-caption text-secondary">{versionHistoryMessages.currentVersion()}</span>}</span>{summary?.kind === 'awaited' &&
        !isBeingNamed &&
        <span className="mt-1 flex min-h-[1lh] items-center text-caption"><Skeleton as="span" decorative width="70%" /></span>}{summary?.kind === 'written' &&
        !isBeingNamed &&
        <span className={`relative mt-1 block text-caption text-primary ${isExpanded || isCurrent ? 'wrap-anywhere' : 'truncate'}`} onPointerEnter={showTitleIfTextOverflows}><span className="sr-only">{versionHistoryMessages.summaryByAgent()}{' '}</span><bdi>{summary.text}</bdi>{' '}</span>}<span className="relative mt-1 flex min-h-4 min-w-0 items-start gap-1.5 text-caption leading-4 text-secondary"><VersionAuthorAvatars authors={authors} /><span className={isExpanded || isCurrent ? 'min-w-0 wrap-anywhere' : 'truncate'} onPointerEnter={showTitleIfTextOverflows}>{versionAuthorsText(authors)}</span></span></>;
  return <li ref={rowRef} onKeyDownCapture={(event) => event.key === 'Enter' && blockRepeatedEnterOrSpace(event)} {...{
      [VERSION_ROW_ATTRIBUTE]: firstRevision,
    }} className={`group/version relative px-sm py-0.5 focus-visible:outline-hidden ${isFirst || isExpanded ? '' : 'before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-alpha-1 hover:before:hidden has-focus-visible:before:hidden'}`}><div className={isExpanded ? 'rounded-lg bg-fill-ghost-hover outline-1 -outline-offset-1 outline-transparent' : undefined}><div role="presentation" onContextMenu={(event) => {
            if (isBeingNamed) return;
            event.preventDefault();
            changeMenuOpen(true);
          }} className={`relative flex rounded-lg py-2.5 ps-sm pe-sm -outline-offset-2 outline-transparent group-focus-visible/version:shadow-focus group-focus-visible/version:outline-2 has-[>[data-picks-version]:focus-visible]:shadow-focus has-[>[data-picks-version]:focus-visible]:outline-2 ${isExpanded || isCurrent ? '' : 'group-hover/version:bg-fill-ghost-hover'}`}>{isBeingNamed
              ? <div className="min-w-0 flex-1"><VersionNameInput name={name} offered={summary?.kind === 'written' ? summary.text : null} onEnd={endName} />{rowContents}</div>
              : restore === null && props.isAnotherPicked
                ? (<button type="button" {...{
                      [PICKS_VERSION_ATTRIBUTE]: true,
                    }} className="min-w-0 flex-1 cursor-(--ui-cursor-interactive) text-start outline-none before:absolute before:inset-0" onKeyDown={blockRepeatedEnterOrSpace} onClick={() => onPicked(false)}>{rowContents}</button>)
                : restore === null
                  ? <div className="min-w-0 flex-1">{rowContents}</div>
                  : (<button type="button" {...{
                        [PICKS_VERSION_ATTRIBUTE]: true,
                      }} aria-expanded={isExpanded} aria-controls={isExpanded ? menuTriggerId : undefined} className="min-w-0 flex-1 cursor-(--ui-cursor-interactive) text-start outline-none before:absolute before:inset-0" onKeyDown={blockRepeatedEnterOrSpace} onClick={() => {
                        onPicked(!isExpanded);
                      }}>{rowContents}</button>)}{!isBeingNamed &&
              (<VersionRowMenu id={isRestoreInRow ? undefined : menuTriggerId} restore={isRestoreInRow ? null : restore} isNamed={name !== null} canBeNamed={props.canBeNamed} onNameAsked={onNameAsked} isCaretForField={() => isNameFieldNextRef.current} onNameRemoved={() =>
                  onAct({
                    kind: 'setName',
                    of: firstRevision,
                    typed: '',
                  })} isAlwaysShown={isExpanded || isCurrent} isOpen={isMenuOpen} onOpenChange={changeMenuOpen} />)}{!isBeingNamed &&
              (<Button variant="ghost" size="xs" iconOnly icon={<Icon name={name === null ? 'Bookmark' : 'BookmarkFilled'} size="sm" />} aria-label={name === null ? versionHistoryMessages.nameVersion() : versionHistoryMessages.renameVersion()} disabled={!props.canBeNamed} tabIndex={-1} className={`absolute end-2 top-2 ${name === null ? 'text-secondary' : 'text-accent'} ${name !== null || isExpanded || isCurrent || isMenuOpen ? '' : 'invisible group-hover/version:visible'}`} onClick={(event) => {
                  event.stopPropagation();
                  onNameAsked();
                }} />)}</div>{isRestoreInRow &&
          <div id={menuTriggerId} className="flex px-sm pb-2"><Button variant="secondary" size="xs" busy={restore.isBusy} disabled={restore.isOff} onClick={restore.go}>{versionHistoryMessages.restore()}</Button></div>}</div></li>;
}
interface VersionNameInputProps {
  name: string | null;
  /** The summary on offer as a name, if any. */
  offered: string | null;
  onEnd: (typed: string | null, isByKey: boolean) => void;
}
// The field a version's name is typed in; it starts with the name, else the summary on offer, and ends once (Enter, Escape or leaving it).
export function VersionNameInput({ name, offered, onEnd }: VersionNameInputProps) {
  let inputRef = React.useRef<HTMLInputElement | null>(null);
  let [startingText] = React.useState(name ?? offered ?? '');
  let hasEnded = React.useRef(false);
  let end = (...ended: Parameters<VersionNameInputProps['onEnd']>) => {
    if (hasEnded.current) return;
    hasEnded.current = true;
    onEnd(...ended);
  };
  React.useEffect(() => {
    inputRef.current?.focus({
      preventScroll: true,
    });
    inputRef.current?.select();
  }, []);
  return <TextInput ref={inputRef} fullWidth size="sm" aria-label={versionHistoryMessages.versionName()} placeholder={versionHistoryMessages.versionName()} autoComplete="off" maxLength={MOST_VERSION_NAME_LENGTH} defaultValue={startingText} onBlur={({ currentTarget: input, relatedTarget }) => {
      if (input.ownerDocument.activeElement === input) return;
      let endTyping = () => end(input.value === startingText ? null : input.value, false);
      // With the caret gone nowhere (the window left), the field keeps it if it comes back.
      if (relatedTarget === null) keepFocusOrBlur(input, endTyping);
      else endTyping();
    }} onKeyDown={(event) => {
      if (isAddressComposing(event.nativeEvent)) return;
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      end(event.key === 'Enter' ? event.currentTarget.value : null, true);
    }} />;
}
interface VersionRowMenuProps {
  id: string | undefined;
  restore: VersionRestore | null;
  isNamed: boolean;
  canBeNamed: boolean;
  onNameAsked: () => void;
  /** Whether the name field takes the caret as the menu closes, so the menu gives none back. */
  isCaretForField: () => boolean;
  onNameRemoved: () => void;
  /** Whether the menu's button shows without the row being hovered. */
  isAlwaysShown: boolean;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}
export function VersionRowMenu({
  id,
  restore,
  isNamed,
  canBeNamed,
  onNameAsked,
  isCaretForField,
  onNameRemoved,
  isAlwaysShown,
  isOpen,
  onOpenChange,
}: VersionRowMenuProps) {
  let { afterClose: whatHasCaretAfter, wasPointerPressedLast } = useLayerFocusContext();
  let triggerRef = React.useRef<HTMLElement | null>(null);
  let isOpenRef = React.useRef(isOpen);
  let [isTriggerShown, setTriggerShown] = React.useState(false);
  if (isOpen && !isTriggerShown) setTriggerShown(true);
  let closeOnUnmount = React.useEffectEvent(() => onOpenChange(false));
  React.useEffect(() => () => closeOnUnmount(), []);
  return <Menu.Root modal={false} open={isOpen} onOpenChange={(nextOpen) => {
      isOpenRef.current = nextOpen;
      onOpenChange(nextOpen);
    }} onOpenChangeComplete={(nextOpen) => {
      if (nextOpen) return;
      setTimeout(() => {
        if (triggerRef.current?.ownerDocument.activeElement !== triggerRef.current) setTriggerShown(false);
      });
    }}><Menu.Trigger render={<Button ref={triggerRef} id={id} variant="ghost" size="xs" iconOnly icon={<Icon name="DotsHorizontal" size="sm" />} aria-label={versionHistoryMessages.moreActions()} busy={restore?.isBusy === true} className={`absolute end-8 top-2 text-secondary ${isTriggerShown || isAlwaysShown || restore?.isBusy === true ? '' : 'invisible group-hover/version:visible'}`} onFocus={() => setTriggerShown(true)} onBlur={() => {
            if (!isOpenRef.current) setTriggerShown(false);
          }} />} /><Layers.Menu align="end" finalFocus={() => (isCaretForField() ? false : wasPointerPressedLast() ? whatHasCaretAfter() : true)}>{restore !== null &&
            (<Menu.Item disabled={restore.isOff || restore.isBusy} onClick={() => {
                restore.go();
              }}>{versionHistoryMessages.restore()}</Menu.Item>)}<Menu.Item disabled={!canBeNamed} onClick={() => {
              onNameAsked();
            }}>{isNamed ? versionHistoryMessages.renameVersion() : versionHistoryMessages.nameVersion()}</Menu.Item>{isNamed &&
            (<Menu.Item disabled={!canBeNamed} onClick={() => {
                onNameRemoved();
              }}>{versionHistoryMessages.removeName()}</Menu.Item>)}</Layers.Menu></Menu.Root>;
}
export function VersionListSkeleton() {
  return <SkeletonGroup label={versionHistoryMessages.loading()} className="flex flex-col gap-5 py-5 ps-lg pe-md">{VERSION_SKELETON_ROWS.map(
      (rowIndex) =>
        <div key={rowIndex} className="flex flex-col gap-1"><Skeleton width="45%" className="text-body" /><div className="flex items-center gap-1.5"><Skeleton className="size-4 shrink-0 rounded-full" /><Skeleton width="40%" className="text-caption" /></div></div>,
    )}</SkeletonGroup>;
}
/** Keeps the caret on the version list as versions come in, and returns the props that note which row has it. */
export function useVersionListFocusKeeping({ history: versionHistory, paneRef }: Pick<VersionHistoryPaneProps, 'history' | 'paneRef'>) {
  let { wasPointerPressedLast } = useLayerFocusContext();
  let focusedRowRef = React.useRef<HTMLElement | null>(null);
  let awaited = versionHistory?.awaited ?? null;
  let lastAwaitedRef = React.useRef(awaited);
  let lastRevisionBeforeOlderRef = React.useRef<number | undefined>(undefined);
  React.useLayoutEffect(() => {
    let lastAwaited = lastAwaitedRef.current;
    if (lastAwaited === awaited) return;
    lastAwaitedRef.current = awaited;
    let versions = versionHistory?.versions ?? [];
    if (awaited !== null) {
      lastRevisionBeforeOlderRef.current = versions.at(-1)?.firstRevision;
      return;
    }
    let focusedRow = focusedRowRef.current;
    if (focusedRow === null) return;
    if (!focusedRow.isConnected) focusedRowRef.current = null;
    let ownerDocument = focusedRow.ownerDocument;
    let lastRowIndex = versions.findIndex((version) => version.firstRevision === lastRevisionBeforeOlderRef.current);
    let movesToNextRow =
      lastAwaited === 'older' &&
      !wasPointerPressedLast() &&
      ownerDocument.activeElement === focusedRow &&
      lastRowIndex !== -1 &&
      versions[lastRowIndex + 1] !== undefined;
    if ((!wasFocusDroppedWith(focusedRow, ownerDocument) && !movesToNextRow) || !ownerDocument.hasFocus()) return;
    const rowToFocus =
      paneRef.current?.querySelector<HTMLElement>(`[${VERSION_ROW_ATTRIBUTE}="${(versions[lastRowIndex + 1] ?? versions[lastRowIndex])?.firstRevision}"]`) ?? null;
    if (rowToFocus === null) return;
    rowToFocus.tabIndex = -1;
    rowToFocus.addEventListener('blur', function dropTabIndex() {
      if (rowToFocus.ownerDocument.activeElement === rowToFocus) return;
      rowToFocus.removeAttribute('tabindex');
      rowToFocus.removeEventListener('blur', dropTabIndex);
    });
    rowToFocus.focus({
      preventScroll: true,
      focusVisible: !wasPointerPressedLast(),
    });
    revealInSidePane(paneRef.current, rowToFocus);
  });
  return React.useMemo(
    () => ({
      onFocus: ({ currentTarget }: React.FocusEvent<HTMLElement>) => void (focusedRowRef.current = currentTarget),
      onBlur: () => void (focusedRowRef.current = null),
    }),
    [],
  );
}
interface NamedVersionRowProps {
  version: ShownVersion;
  nowMs: number;
  isPicked: boolean;
  isAnotherPicked: boolean;
  isRestoreInBar: boolean;
  isTakingBack: boolean;
  onPicked: (isPicked: boolean) => void;
  onAct: ActInVersionHistory;
}
/** A row of the named versions: its name and date; picking it looks at it and offers its restore. */
export function NamedVersionRow(props: NamedVersionRowProps) {
  let { version, nowMs, onPicked } = props;
  let { wasPointerPressedLast } = useLayerFocusContext();
  const restore = restoreOfVersion({
    ...props,
    wasPointerPressedLast,
  });
  const isExpanded = props.isPicked && restore !== null;
  let children = <><Icon name="BookmarkFilled" size="sm" className="mt-0.5 shrink-0 text-accent" /><span className={`min-w-0 flex-1 text-body-semibold text-primary ${isExpanded ? 'wrap-anywhere' : 'truncate'}`} onPointerEnter={showTitleIfTextOverflows}><bdi>{version.name}</bdi>{' '}</span><span className="shrink-0 text-caption leading-5 text-secondary tabular-nums">{version.isCurrent ? versionHistoryMessages.currentVersion() : formatShortDate(version.atMs, nowMs)}</span></>;
  return <li {...{
      [NAMED_VERSION_ROW_ATTRIBUTE]: version.firstRevision,
    }} className="px-sm"><div className={isExpanded ? 'rounded-lg bg-fill-ghost-hover outline-1 -outline-offset-1 outline-transparent' : undefined}>{restore === null && !props.isAnotherPicked
          ? <div {...NAMED_VERSION_ROW_PROPS}>{children}</div>
          : (<button type="button" aria-pressed={isExpanded} className={`${NAMED_VERSION_ROW_PROPS.className} cursor-(--ui-cursor-interactive) -outline-offset-2 outline-transparent focus-visible:shadow-focus focus-visible:outline-2 ${isExpanded ? '' : 'hover:bg-fill-ghost-hover'}`} onKeyDown={blockRepeatedEnterOrSpace} onClick={() => {
                onPicked(restore !== null && !isExpanded);
              }}>{children}</button>)}{isExpanded &&
          !props.isRestoreInBar &&
          <div className="flex px-sm pb-2"><Button variant="secondary" size="xs" busy={restore.isBusy} disabled={restore.isOff} onClick={restore.go}>{versionHistoryMessages.restore()}</Button></div>}</div></li>;
}
/** The summaries asked for since the last were said, and how they ended: still coming, some written, or none. */
export interface SummariesAwaited {
  awaited: string[];
  end: 'notYet' | 'someWritten' | 'noneWritten';
}
/** Follows the summaries the shown versions wait for, to say once when they have all come. */
export function collectAwaitedSummaries(
  before: SummariesAwaited | null,
  keysShown: readonly string[],
  summaries: ReadonlyMap<string, VersionSummary>,
): SummariesAwaited | null {
  let awaited = before?.end === 'notYet' ? before.awaited : [];
  let awaitedNow = keysShown.filter((key) => summaries.get(key)?.kind === 'awaited');
  let newlyAwaited = awaitedNow.filter((key) => !awaited.includes(key));
  if (newlyAwaited.length > 0) return { awaited: [...awaited, ...newlyAwaited], end: 'notYet' };
  if (awaitedNow.length > 0 || awaited.length === 0) return before;
  let isAnyWritten = awaited.some((key) => summaries.get(key)?.kind === 'written');
  return { awaited, end: isAnyWritten ? 'someWritten' : 'noneWritten' };
}
export const VERSION_AUTHOR_AVATAR_LIMIT = 3;
export const VERSION_SKELETON_ROWS = [0, 1, 2, 3];
export const VERSION_ROW_ATTRIBUTE = 'data-row-of-version';
export const PICKS_VERSION_ATTRIBUTE = 'data-picks-version';
export const NAMED_VERSION_ROW_ATTRIBUTE = 'data-row-of-named-version';
export const INITIAL_NAMED_VERSION_COUNT = 5;
export const NAMED_VERSION_ROW_PROPS = {
  className: 'flex w-full min-w-0 items-start gap-2 rounded-lg px-sm py-1.5 text-start',
};
export const VERSION_SECTION_HEADING_PROPS = {
  className: 'text-caption font-semibold text-secondary',
};
export const EMPTY_VERSION_SUMMARIES: ReadonlyMap<string, VersionSummary> = new Map();
export const NO_VERSION_SUMMARIES: SummariesOfPane = {
  now: () => EMPTY_VERSION_SUMMARIES,
  onChanged: () => () => {},
};
export const wasPointerUsedWithKeyboard = (wasPointerPressedLast?: () => boolean): boolean =>
  wasPointerPressedLast?.() === true && likelyHasKeyboard();
/** The selector of the picked version's row: among the named versions, or in the list of all. */
export const versionRowPickSelector = ({ isPickAmongNamed }: Pick<ShownVersionHistory, 'isPickAmongNamed'>, firstRevision: number | null): string =>
  `[${isPickAmongNamed ? NAMED_VERSION_ROW_ATTRIBUTE : VERSION_ROW_ATTRIBUTE}="${firstRevision}"]`;
export const VERSION_SUMMARY_STATUS: Record<SummariesAwaited['end'], () => string> = {
  notYet: versionHistoryMessages.loadingSummaries,
  someWritten: versionHistoryMessages.summariesLoaded,
  noneWritten: versionHistoryMessages.noSummariesLoaded,
};
export const isHoveredByMouse = (element: Element | null): boolean =>
  element?.matches(':hover') === true && element.ownerDocument.defaultView?.matchMedia('(hover:hover)').matches === true;
/** The summaries the pane shows, and word when they change. */
type SummariesOfPane = Pick<VersionSummaries, 'now' | 'onChanged'>;
interface VersionHistoryPaneProps {
  history: ShownVersionHistory | null;
  /** The summaries of unnamed versions, when the agent may write them. */
  summaries?: SummariesOfPane;
  timesAsked: number;
  paneRef: React.RefObject<HTMLElement | null>;
  paneWidth: number;
  onPaneWidthChange: (width: number) => void;
  onKeyDownInPane: (event: React.KeyboardEvent) => void;
  onAct: ActInVersionHistory;
  /** Whether the restore of the version looked at is in the bar over the cells, and so not in its row. */
  isRestoreInBar: boolean;
  onPressed: () => void;
  /** Asked when the history has been behind the sheet long enough to be read again. */
  onLookAgain: () => void;
  onShut: () => void;
}
export const VersionHistoryPane = React.memo(function (props: VersionHistoryPaneProps) {
  let { history: versionHistory, timesAsked, paneRef, onAct, onLookAgain } = props;
  let { wasPointerPressedLast } = useLayerFocusContext();
  useSidePaneCaret({
    isOpen: versionHistory !== null,
    isCaretLeftAsItOpens: versionHistory?.isCaretForCells === true,
    timesAsked,
    paneRef,
    putCaretWhereToStart() {
      let pickedButton =
        versionHistory === null
          ? null
          : paneRef.current?.querySelector<HTMLElement>(
              `${versionRowPickSelector(versionHistory, versionHistory.picked ?? versionHistory.pickedLast)} button`,
            );
      if (pickedButton !== null && pickedButton !== undefined) {
        pickedButton.focus({
          preventScroll: true,
          focusVisible: !wasPointerPressedLast(),
        });
        return revealInSidePane(paneRef.current, pickedButton);
      }
      return void focusPaneStart(paneRef.current, 'start', {
        isByPointer: wasPointerPressedLast(),
      });
    },
  });
  let openMenuRowRef = React.useRef<number | null>(null);
  let onRowMenuOpenChange = React.useCallback((revision: number, isOpen: boolean) => {
    if (isOpen) openMenuRowRef.current = revision;
    else if (openMenuRowRef.current === revision) openMenuRowRef.current = null;
  }, []);
  let isNameBeingTyped = (versionHistory?.nameTypedFor ?? null) !== null;
  let behindAtChangeCount = versionHistory?.behindAtChangeCount ?? null;
  React.useEffect(() => {
    if (behindAtChangeCount === null) return;
    let timer = setTimeout(function checkAgain() {
      if (!isHoveredByMouse(paneRef.current) && openMenuRowRef.current === null) return onLookAgain();
      timer = setTimeout(checkAgain, LOOK_AGAIN_MAX_DELAY_MS);
      return;
    }, LOOK_AGAIN_MAX_DELAY_MS);
    return () => clearTimeout(timer);
  }, [behindAtChangeCount, onLookAgain, paneRef]);
  let focusKeepingProps = useVersionListFocusKeeping({
    history: versionHistory,
    paneRef,
  });
  useKeepCaretInView(paneRef, versionHistory !== null);
  let isAwaitingOlder = versionHistory?.awaited === 'older';
  let todayMs = useStartOfToday();
  let pickedRevision = versionHistory?.picked ?? null;
  let pickedRowSelector =
    versionHistory === null || pickedRevision === null ? null : versionRowPickSelector(versionHistory, pickedRevision);
  React.useLayoutEffect(() => {
    let pickedRow = pickedRowSelector === null ? null : paneRef.current?.querySelector<HTMLElement>(pickedRowSelector);
    if (pickedRow !== null && pickedRow !== undefined) revealInSidePane(paneRef.current, pickedRow);
  }, [pickedRowSelector, paneRef]);
  let namedHeadingId = React.useId();
  let summariesNoteRef = React.useRef<HTMLDivElement>(null);
  let { now: summariesNow, onChanged: onSummariesChanged } = props.summaries ?? NO_VERSION_SUMMARIES;
  let summaries = React.useSyncExternalStore(onSummariesChanged, summariesNow, summariesNow);
  let [summariesAwaited, setSummariesAwaited] = React.useState<SummariesAwaited | null>(null);
  let summariesAwaitedNow =
    versionHistory === null
      ? null
      : collectAwaitedSummaries(summariesAwaited, versionHistory.versions?.map(versionKey) ?? [], summaries);
  if (summariesAwaitedNow !== summariesAwaited) setSummariesAwaited(summariesAwaitedNow);
  if (versionHistory === null) return null;
  let { versions, whyNotRead, isTakingBack } = versionHistory;
  let { named, areAllNamedShown, isPickAmongNamed } = versionHistory;
  let summaryOf = (version: ShownVersion): VersionSummary | null =>summaries.get(versionKey(version)) ?? null;
  let summaryKinds = new Set(versions?.map((version) => summaryOf(version)?.kind));
  let hasSummaries = summaryKinds.has('written') || summaryKinds.has('awaited');
  let namedShown = named.filter(
    ({ firstRevision }, at) =>
      areAllNamedShown ||
      at < INITIAL_NAMED_VERSION_COUNT ||
      (isPickAmongNamed && firstRevision === (pickedRevision ?? versionHistory.pickedLast)),
  );
  let pickVersion = (version: ShownVersion, isPicked: boolean, isAmongNamed: boolean) =>
    onAct(
      isPicked
        ? {
            kind: 'look',
            revision: version.revision,
            ...(isAmongNamed && {
              isAmongNamed,
            }),
          }
        : {
            kind: 'endLook',
            ...(wasPointerUsedWithKeyboard(wasPointerPressedLast) && {
              isByPointer: true,
            }),
          },
    );
  let whyNotWords = whyNotRead === null ? null : versionHistoryFailureText(whyNotRead);
  return <SidePane ref={paneRef} title={versionHistoryMessages.title()} width={props.paneWidth} onWidthChange={props.onPaneWidthChange} onClose={props.onShut} onKeyDown={(event: React.KeyboardEvent) => {
      if (event.key === 'Escape' && pickedRevision !== null) {
        event.preventDefault();
        return onAct({
          kind: 'endLook',
        });
      }
      return props.onKeyDownInPane(event);
    }} onPressed={() => {
      if (openMenuRowRef.current === null && !isNameBeingTyped) props.onPressed();
    }}>{versions === null && whyNotWords === null && <VersionListSkeleton />}{versions === null &&
        (<PaneEmptyState isSaid title={versionHistory.awaited === null ? (whyNotWords?.title ?? '') : blankWhileAwaited(whyNotWords?.title)} hint={versionHistory.awaited === null ? (whyNotWords?.hint ?? '') : blankWhileAwaited(whyNotWords?.hint)} action={whyNotWords?.canTryAgain === true &&
            (<Button {...focusKeepingProps} variant="secondary" size="sm" busy={versionHistory.awaited !== null} busyLabel={versionHistoryMessages.loading()} onClick={() =>
                onAct({
                  kind: 'tryAgain',
                })}>{versionHistoryMessages.tryAgain()}</Button>)} />)}{named.length > 0 &&(<section aria-labelledby={namedHeadingId} className="flex shrink-0 flex-col border-b border-alpha-2 bg-alpha-1 py-3"><h3 id={namedHeadingId} className={`ps-lg pe-md pb-1 ${VERSION_SECTION_HEADING_PROPS.className}`}>{versionHistoryMessages.namedVersions()}</h3><ul className="flex min-w-0 flex-col">{namedShown.map((namedVersion) =>
                <NamedVersionRow key={namedVersion.firstRevision} version={namedVersion} nowMs={todayMs} isPicked={isPickAmongNamed && pickedRevision === namedVersion.firstRevision} isAnotherPicked={pickedRevision !== null && pickedRevision !== namedVersion.firstRevision} isRestoreInBar={props.isRestoreInBar} isTakingBack={isTakingBack} onPicked={(isPicked) => pickVersion(namedVersion, isPicked, true)} onAct={onAct} />,
              )}</ul>{named.length > INITIAL_NAMED_VERSION_COUNT &&
              (<div className="flex ps-lg pe-md pt-1"><Button variant="ghost" size="xs" flush aria-expanded={areAllNamedShown} onClick={() => {
                    onAct({
                      kind: 'toggleAllNamed',
                    });
                  }}>{areAllNamedShown
                    ? versionHistoryMessages.showFewerNamedVersions()
                    : versionHistoryMessages.showAllNamedVersions()}</Button></div>)}</section>)}{(named.length > 0 || hasSummaries) &&
        (
        <div className="flex min-h-4 shrink-0 items-center gap-1 ps-lg pe-md pt-md"><h3 {...VERSION_SECTION_HEADING_PROPS}>{versionHistoryMessages.allVersions()}</h3>{hasSummaries &&
              (<ContentsBox ref={summariesNoteRef} onClick={(event) => event.stopPropagation()}><InfoTip side="bottom" size="xs" aria-label={versionHistoryMessages.aboutSummaries()} content={versionHistoryMessages.noteOnSummaries()} onOpenChange={(isOpen) => {
                    let note = summariesNoteRef.current;
                    if (!isOpen && note?.contains(note.ownerDocument.activeElement) === true) props.onPressed();
                  }} /></ContentsBox>)}</div>)}<LiveAnnouncer words={summariesAwaitedNow !== null && VERSION_SUMMARY_STATUS[summariesAwaitedNow.end]()} />{versions !== null &&
        (<TooltipGroup><ul className="flex min-w-0 shrink-0 flex-col py-3">{versions.map(
            (version, at) =><VersionRow key={version.firstRevision} version={version} summary={summaryOf(version)} nowMs={todayMs} isFirst={at === 0} isPicked={!isPickAmongNamed && pickedRevision === version.firstRevision} isAnotherPicked={pickedRevision !== null && pickedRevision !== version.firstRevision} isRestoreInBar={props.isRestoreInBar} isTakingBack={isTakingBack} onPicked={(isPicked) => pickVersion(version, isPicked, false)} isBeingNamed={versionHistory.nameTypedFor === version.firstRevision} canBeNamed={versionHistory.canBeNamed} onMenuOpenChange={onRowMenuOpenChange} onAct={onAct} />,
          )}</ul></TooltipGroup>)}{versions !== null &&
        (whyNotWords !== null || versionHistory.hasOlder) &&
        (<div className={`flex shrink-0 flex-col items-start border-t border-alpha-2 py-md ps-lg pe-md ${whyNotWords?.canTryAgain === true ? 'gap-sm' : ''}`}><output className={`text-footnote text-secondary ${whyNotWords?.canTryAgain === true ? 'min-h-[1lh]' : ''}`}>{whyNotWords !== null && !isAwaitingOlder && versionHistoryMessages.olderVersionsNotLoaded()}</output>{whyNotWords?.canTryAgain !== false &&
              (<Button {...focusKeepingProps} variant={whyNotWords === null ? 'ghost' : 'secondary'} size="sm" flush={whyNotWords === null} busy={isAwaitingOlder} onClick={() =>
                  onAct({
                    kind: whyNotWords === null ? 'showOlder' : 'tryAgain',
                  })}>{whyNotWords === null ? versionHistoryMessages.showOlderVersions() : versionHistoryMessages.tryAgain()}</Button>)}</div>)}</SidePane>;
});
