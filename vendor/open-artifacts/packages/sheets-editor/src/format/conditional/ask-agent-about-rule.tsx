import type { SheetController } from '../../state/controller.ts';
import type { ConditionalFormatsOfPane, ListedSheet, PageView } from '../../view/page-view.ts';
import type { RuleDescription } from '../../messages/conditional-format.ts';
import type { ShownRule } from './pane-state.ts';
import * as React from 'react';
import { CONDITIONAL_FORMATTING_WORDS } from '../../messages/conditional-format.ts';
import { CONDITIONAL_FORMATTING_PRESS } from './pane-state.ts';
import { cardRowFrameProps, CARD_ROW_HOVER_CLASSES } from '../../ui/card-rows.tsx';
import { agentRowClassProps, AgentRowContent } from '../../agent/agent-rows.tsx';
import { Icon } from '../../kit/icon.tsx';
import { askAgentInWords, LiveAnnouncer } from '../../ui/live-announcer.tsx';
import { InFormatMenuContext } from '../../ui/toolbar-tooltip.tsx';
import { Surface } from '../../kit/surface.tsx';
import type { SurfaceElevation, SurfaceProps } from '../../kit/surface.tsx';
import { isNonNullObject } from '../../utils/objects.ts';
/** Which rule of the open sheet's list a rule is, counting only the rules that can be used. */
export interface RuleNumber {
  ruleNumber: number;
  ruleCount: number;
}
export interface BarSurfaceProps extends SurfaceProps, React.RefAttributes<HTMLDivElement> {
  /** The bar keeps the plain surface look even in the format menu. */
  isFlat?: boolean;
}
/** Where the bars at the top and foot of the page are, as a finger scrolls the grid. */
export type BarsPlace = 'inPlace' | 'away' | 'comingBack';
/** Which way the bars are pulled, and how far the finger has run that way. */
export interface BarPull {
  areBarsWanted: boolean;
  run: number;
}
/** How tall the tab bar is, and how much the bars take of the page's foot. */
interface HeightsOfBars {
  heightOfTabs: number;
  heightOfAll: number;
}
export interface BarsPulledByFinger extends HeightsOfBars {
  bars: BarsPlace;
  swipedBy: (scrolled: { x: number; y: number }) => void;
  bringBack: () => void;
}
/** What the page needs of its store to take rules to the chat. */
type StoreForRules = Pick<SheetController, 'isEventUnfinished' | 'getView' | 'dispatch'>;
/** The part of the chat with the agent that rules are taken to. */
export interface ChatForRules {
  openAboutRule(label: string, rule: RuleNumber & { sheetNumber: number }): Promise<boolean>;
  openWithWhatWasPressed(
    label: string,
    selectionByAddress: NonNullable<PageView['selectionByAddress']>,
    pressed: string,
    basePayload: { request: string },
  ): Promise<boolean>;
}
/** Whether the words of an ask that failed can be taken to the chat instead. */
export interface AskForChat {
  areWordsAsAsked: boolean;
  isChatToBeHad: boolean;
}
interface AskAgentAboutRuleSectionProps {
  rule: RuleNumber;
  onAskAgent: (rule: RuleNumber) => Promise<boolean>;
  isChatCovered: boolean;
}
/** The rule last added to the message, and whether the chat was covered then. */
interface RuleAdded {
  place: string;
  wasChatCovered: boolean;
}
export function sheetNumberOfOpenSheet(sheets: Pick<ListedSheet, 'holdsOpenEntry' | 'isShown'>[]): number {
  let openIndex = sheets.findIndex(({ holdsOpenEntry }) => holdsOpenEntry);
  return (openIndex === -1 ? sheets.findIndex(({ isShown }) => isShown) : openIndex) + 1;
}
export function ruleNumberOfConditionalFormat(rules: ShownRule[], conditionalFormatId: string): RuleNumber | null {
  let usableRules = rules.filter(({ toSay }) => isRuleUsable(toSay));
  let index = usableRules.findIndex((rule) => rule.conditionalFormatId === conditionalFormatId);
  return index === -1
    ? null
    : {
        ruleNumber: index + 1,
        ruleCount: usableRules.length,
      };
}
export function askAgentAboutRule(store: StoreForRules, chat: Pick<ChatForRules, 'openAboutRule'>, rule: RuleNumber): Promise<boolean> {
  if (store.isEventUnfinished() || store.getView().hasUnsavedEdits) return Promise.resolve(false);
  let selectedPlacedView = () =>
    store.getView().grid.placedViews.find(({ isSelected }) => isSelected);
  let placedView = selectedPlacedView();
  if (placedView !== undefined)
    store.dispatch({
      kind: 'placedViewActedOn',
      placementId: placedView.placementId,
      act: {
        kind: 'leave',
        isForCells: false,
      },
    });
  if (selectedPlacedView() !== undefined) return Promise.resolve(false);
  return chat.openAboutRule(CONDITIONAL_FORMATTING_WORDS.ruleAttached(), {
    ...rule,
    sheetNumber: sheetNumberOfOpenSheet(store.getView().listedSheets),
  });
}
export function AskAgentAboutRuleSection({ rule, onAskAgent, isChatCovered }: AskAgentAboutRuleSectionProps) {
  let ruleKey = `${rule.ruleNumber}/${rule.ruleCount}`;
  let [added, setAdded] = React.useState<RuleAdded | null>(null);
  if (added !== null && added.place !== ruleKey) setAdded(null);
  return <section className="flex min-w-0 shrink-0 flex-col border-t border-alpha-2 py-1.5"><div className={`${cardRowFrameProps.className} ${CARD_ROW_HOVER_CLASSES}`}><button type="button" className={agentRowClassProps.className} onClick={() => {
            onAskAgent(rule).then((isAdded) =>
              setAdded((addedBefore) =>
                isAdded
                  ? {
                      place: ruleKey,
                      wasChatCovered: isChatCovered,
                    }
                  : addedBefore,
              ),
            );
          }}><AgentRowContent icon={<Icon name="Chats" size="md" />}>{CONDITIONAL_FORMATTING_WORDS.askAgentForEdits()}</AgentRowContent></button></div><LiveAnnouncer words={added === null ? null : ruleAddedWords(added.wasChatCovered)} /></section>;
}
export function surfacePropsOfBar(isBarLook: boolean, { elevation, className, style }: Pick<SurfaceProps, 'elevation' | 'className' | 'style'>): Pick<SurfaceProps, 'elevation' | 'className' | 'style'> {
  if (!isBarLook)
    return {
      elevation,
      className,
      style,
    };
  return {
    elevation: 'panel',
    className: [
      '[--mc-bar-fill:var(--ui-surface-panel)] [--mc-bar-ring:var(--ui-border)] dark:[--mc-bar-fill:var(--ui-surface-0)] dark:[--mc-bar-ring:var(--ui-alpha-2)]',
      BAR_ELEVATION_SHADOWS[elevation],
      className,
    ]
      .filter(Boolean)
      .join(' '),
    style: {
      ...BAR_SURFACE_STYLE,
      ...style,
    },
  };
}
export function BarSurface({ isFlat = !1, elevation, className, style, ...surfaceProps }: BarSurfaceProps) {
  let isInFormatMenu = React.useContext(InFormatMenuContext);
  return <Surface {...surfaceProps} {...surfacePropsOfBar(isInFormatMenu && !isFlat, {
      elevation,
      className,
      style,
    })} />;
}
export function nextBarPullOfScroll({ areBarsWanted, run }: BarPull, scrolled: { x: number; y: number }): BarPull {
  if (scrolled.y === 0 || Math.abs(scrolled.x) > Math.abs(scrolled.y))
    return {
      areBarsWanted,
      run,
    };
  let runNow = Math.sign(run) === Math.sign(scrolled.y) ? run + scrolled.y : scrolled.y;
  if (Math.abs(runNow) < BAR_PULL_MIN_PX)
    return {
      areBarsWanted,
      run: runNow,
    };
  return {
    areBarsWanted: runNow < 0,
    run: runNow,
  };
}
export function translateYOf(element: Element): number {
  let translate = element.ownerDocument.defaultView?.getComputedStyle(element).translate ?? '';
  return Number.parseFloat(translate.split(' ')[1] ?? '0');
}
export function useBarsPulledByFinger(pageOf: () => HTMLElement | null, canBarsGoAway: () => boolean): BarsPulledByFinger {
  let [bars, setBars] = React.useState<BarsPlace>('inPlace'),
    [heights, setHeights] = React.useState<HeightsOfBars>({
      heightOfTabs: 0,
      heightOfAll: 0,
    }),
    pullRef = React.useRef<BarPull>(BARS_WANTED_AT_START),
    bringBack = React.useCallback(() => setBars(barsComingBackFrom), []);
  React.useLayoutEffect(() => {
    if (bars !== 'away') pullRef.current = BARS_WANTED_AT_START;
  }, [bars]);
  let swipedBy = (scrolled: { x: number; y: number }) => {
      if (((pullRef.current = nextBarPullOfScroll(pullRef.current, scrolled)), pullRef.current.areBarsWanted)) return bringBack();
      if (bars === 'away') return;
      let page = pageOf(),
        tabsBar = page?.querySelector(':scope > .sheet-bar') ?? null;
      if (page === null || tabsBar === null || !canBarsGoAway() || isInBarOrFoot(page.ownerDocument.activeElement)) {
        pullRef.current = BARS_WANTED_AT_START;
        return;
      }
      if (bars === 'inPlace') {
        let foot = page.querySelector('.sheet-foot'),
          { height: heightOfTabs } = tabsBar.getBoundingClientRect(),
          pageBottom = page.getBoundingClientRect().bottom;
        setHeights({
          heightOfTabs,
          heightOfAll: foot === null ? heightOfTabs : pageBottom - foot.getBoundingClientRect().top,
        });
      }
      return setBars('away');
    },
    { heightOfAll } = heights;
  return (
    React.useEffect(() => {
      let ownerDocument = pageOf()?.ownerDocument;
      if (bars === 'inPlace' || ownerDocument === void 0) return;
      let onClick = ({ target, clientY }: MouseEvent) => {
          let { bottom = 0 } = pageOf()?.getBoundingClientRect() ?? {};
          if (isInBarOrFoot(target)) setBars('inPlace');
          else if (clientY < bottom - heightOfAll) bringBack();
        },
        onFocusIn = ({ target }: FocusEvent) => {
          if (isInBarOrFoot(target)) bringBack();
        };
      return (
        ownerDocument.addEventListener('click', onClick, !0),
        ownerDocument.addEventListener('focusin', onFocusIn, !0),
        ownerDocument.addEventListener('keydown', bringBack, !0),
        () => {
          (ownerDocument.removeEventListener('click', onClick, !0),
            ownerDocument.removeEventListener('focusin', onFocusIn, !0),
            ownerDocument.removeEventListener('keydown', bringBack, !0));
        }
      );
    }, [bars, bringBack, pageOf, heightOfAll]),
    React.useLayoutEffect(() => {
      if (bars !== 'comingBack') return;
      let isStill = !0,
        animations = pageOf()?.querySelector(':scope > .sheet-bar')?.getAnimations() ?? [];
      return (
        (async (): Promise<void> => {
          if ((await Promise.allSettled(animations.map(({ finished }) => finished)), isStill)) setBars('inPlace');
        })(),
        () => {
          isStill = !1;
        }
      );
    }, [bars, pageOf]),
    {
      bars,
      ...heights,
      swipedBy,
      bringBack,
    }
  );
}
export const isGoneReference = (reference: unknown): boolean => isNonNullObject(reference) && reference.kind === 'gone';
export const isRuleUsable = ({ cells, does }: Pick<RuleDescription, 'cells' | 'does'>): boolean =>
  cells !== '' &&
  (does.kind === 'colorScale' ||
    does.tests.every(
      ({ column, condition }) =>
        !isGoneReference(column) &&
        Object.values(condition).every((part) => !isNonNullObject(part) || !isGoneReference(part.column)),
    ));
export const isAskTakenToChat = (
  { agent, isAskBeyondRules }: Pick<ConditionalFormatsOfPane, 'agent' | 'isAskBeyondRules'>,
  offer: AskForChat,
): boolean =>
  agent === 'hasFailed' && isAskBeyondRules && offer.areWordsAsAsked && offer.isChatToBeHad;
/** Takes words asked of the rules pane to the chat, with the selected cells. */
export const askAgentForRulesInChat = (
  store: StoreForRules,
  chat: Pick<ChatForRules, 'openWithWhatWasPressed'>,
  words: string,
): Promise<boolean> =>
  askAgentInWords(store, chat, {
    words,
    cells: store.getView().selectionByAddress,
    pressed: CONDITIONAL_FORMATTING_PRESS,
  });
export const ruleAddedWords = (wasChatCovered: boolean): string =>
  wasChatCovered ? CONDITIONAL_FORMATTING_WORDS.ruleAddedWithChatCovered() : CONDITIONAL_FORMATTING_WORDS.ruleAddedToMessage();
/** The shadow of a bar at each elevation: its ring, a ring of its fill, and a soft shade. */
export const BAR_ELEVATION_SHADOWS: Record<SurfaceElevation, string> = {
  panel:
    'shadow-[inset_0_0_0_var(--ui-ring-inner)_var(--ui-ring-color),0_0_0_var(--ui-ring-outer)_var(--ui-ring-color),0_0_0_var(--ui-ring-inner)_var(--ui-surface-2),0_0_8px_color-mix(in_srgb,var(--ui-shadow-color)_60%,transparent)]',
  popover:
    'shadow-[inset_0_0_0_var(--ui-ring-inner)_var(--ui-ring-color),0_0_0_var(--ui-ring-outer)_var(--ui-ring-color),0_0_0_var(--ui-ring-inner)_var(--ui-surface-2),0_0_16px_var(--ui-shadow-color)]',
};
export const BAR_SURFACE_STYLE: Record<`--${string}`, string> = {
  '--ui-surface-2': 'var(--mc-bar-fill)',
  '--ui-ring-color': 'var(--mc-bar-ring)',
  '--mc-bar-divider': '14px',
};
export const BAR_PULL_MIN_PX = 16;
export const BARS_WANTED_AT_START: BarPull = {
  areBarsWanted: !0,
  run: 0,
};
export const isInBarOrFoot = (target: EventTarget | null): boolean => target instanceof Element && target.closest('.sheet-bar, .sheet-foot') !== null;
export const barsComingBackFrom = (bars: BarsPlace): BarsPlace => (bars === 'away' ? 'comingBack' : bars);
