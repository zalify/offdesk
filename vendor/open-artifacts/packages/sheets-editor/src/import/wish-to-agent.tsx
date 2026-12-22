import { WorkingMark } from '../kit/agent-mark.tsx';
import { ShimmerText } from '../kit/shimmer-text.tsx';
import type { ChatComposerEditorHandle } from '../kit/chat-composer.tsx';
import * as React from 'react';
import { useFunctionWords } from '../shell/bottom-insets.ts';
import type { ImportOfAFile, ImportPlan } from '../state/initial-state.ts';
import { isImportPlanComing, importPlanSoFar } from './import-review.ts';
import { isAddressComposing } from '../ui/address-field.tsx';
import { importReviewMessages, agentReasonWords, csvFileMessages, IMPORT_STAGE_WORDS } from './csv-file.tsx';
import { namesOfStoodSettings } from './settings-aside.tsx';
import { namesListedWithMore, ImportCannotShow } from './destination.tsx';
import { isImportWithoutRoom } from '../chips/calendar-under-cell.tsx';
import type { ImportOnGrid } from './import-on-grid.tsx';
/** What is typed in the box for a wish to the agent, and the plan it was typed for. */
export interface WishDraft {
  wish: string;
  ofPlan: ImportPlan;
  /** The wish put back into the box: '' once it is asked, the wish when it failed. */
  put: string | null;
}
/** Keeps the last draft typed, so that a box drawn again starts from it. */
export interface TypedKeeper {
  last(): WishDraft | null;
  keep(typed: WishDraft): void;
}
interface WishToAgentComposerProps {
  open: ImportOfAFile;
  typedKept: TypedKeeper;
  fieldRef: React.Ref<ChatComposerEditorHandle>;
  buttonsRef: React.Ref<HTMLDivElement>;
  onWished: (wish: string) => void;
  onAwaitedNoLonger: () => void;
}
interface AgentReadingMarkProps {
  children: React.ReactNode;
}
interface ImportProposalOrErrorProps {
  form: Pick<ImportOnGrid, 'cannotBeDrawn' | 'proposal'>;
}
interface WishOutcomeLineProps {
  open: ImportOfAFile;
  leftUndoneRef: React.Ref<HTMLOutputElement>;
}
export function wishToPutBack({ agent }: Pick<ImportOfAFile, 'agent'>) {
  if (agent.kind === 'isAsked') return '';
  return agent.kind === 'hasFailed' ? agent.wish : null;
}
export function wishDraftFor(draft: WishDraft | null, open: ImportOfAFile): WishDraft {
  let putBack = wishToPutBack(open);
  if (draft !== null && draft.ofPlan === open.plan && draft.put === putBack) return draft;
  let keptWish = draft !== null && draft.ofPlan === open.plan ? draft.wish : '';
  return {
    wish: putBack ?? keptWish,
    ofPlan: open.plan,
    put: putBack,
  };
}
export function createTypedKeeper(): TypedKeeper {
  let lastTyped: WishDraft | null = null;
  return {
    last: () => lastTyped,
    keep: (typed) => void (lastTyped = typed),
  };
}
export function WishToAgentComposer({ open, typedKept, fieldRef, buttonsRef, onWished, onAwaitedNoLonger }: WishToAgentComposerProps) {
  let [draft, setDraft] = React.useState(() => wishDraftFor(typedKept.last(), open)),
    draftNow = wishDraftFor(draft, open);
  if (draftNow !== draft) setDraft(draftNow);
  React.useEffect(() => typedKept.keep(draftNow));
  let functionWords = useFunctionWords();
  if (functionWords === null) return null;
  let { PlainChatComposer: Composer } = functionWords,
    { wish } = draftNow,
    isOff = open.agent.kind === 'isAsked' || isImportPlanComing(open),
    sendWish = () => {
      if (!isOff && wish.trim() !== '') onWished(wish);
    },
    onWishKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key !== 'Escape' || isAddressComposing(event.nativeEvent)) return;
      if (!isOff && wish === '') return;
      if ((event.stopPropagation(), event.preventDefault(), isOff)) onAwaitedNoLonger();
      else
        setDraft({
          ...draftNow,
          wish: '',
        });
    };
  return <Composer aria-label={importReviewMessages.wish()} busy={isOff} form="reply" cardClassName="[--cmp-font-size:var(--ui-font-size-body)] has-[textarea:read-only:focus-visible]:shadow-focus" editorRef={fieldRef} editor={{
      value: wish,
      onChange: (typedWish: string) =>
        setDraft({
          ...draftNow,
          wish: typedWish,
        }),
      placeholder: importReviewMessages.wish(),
      minLines: 1,
      maxHeight: '5.5rem',
      skipAutofocus: !0,
      readOnly: isOff,
      onSubmit: sendWish,
      onKeyDownCapture: onWishKeyDown,
    }}><Composer.Actions send={(isOff || wish.trim() !== '') &&
        <Composer.PrimaryAction ref={buttonsRef} onKeyDownCapture={onWishKeyDown} state={isOff ? 'busy' : 'idle'} sendLabel={importReviewMessages.sendWish()} stopLabel={importReviewMessages.stop()} onSend={sendWish} onStop={onAwaitedNoLonger} />} /></Composer>;
}
export function AgentReadingMark({ children }: AgentReadingMarkProps) {
  return <span className="flex items-center gap-1.5"><span className="flex w-3 shrink-0 justify-center"><WorkingMark /></span><ShimmerText>{children}</ShimmerText></span>;
}
export function WishOutcomeLine({ open, leftUndoneRef }: WishOutcomeLineProps) {
  let { agent } = open;
  let hasWishInFlight = wishInFlight(open) !== null;
  let isLeftUndone = isWishLeftUndone(open);
  let stoodNames = 'stood' in agent ? namesOfStoodSettings(open, agent) : [];
  let isPlanStood = agent.kind === 'hasPlanned' && stoodNames.length > 0;
  let stoodList = namesListedWithMore(stoodNames);
  return <output className={hasWishInFlight || isLeftUndone || open.isAnAnswerInDoubt || isPlanStood
        ? '-mx-1 flex min-h-5 w-fit max-w-[calc(100%+0.5rem)] items-center rounded px-1 text-footnote [overflow-wrap:anywhere] leading-snug text-secondary focus-visible:shadow-focus focus-visible:outline-hidden'
        : 'sr-only'} {...(isLeftUndone && {
      ref: leftUndoneRef,
      tabIndex: -1,
    })}>{hasWishInFlight &&
        agent.kind === 'isAsked' &&
        <span className="ps-px"><AgentReadingMark>{importReviewMessages.agentChangesThePlan()}</AgentReadingMark></span>}{((hasWishInFlight && agent.kind === 'hasFailed') || isLeftUndone) && importReviewMessages.wishFailed()}{agent.kind === 'hasPlanned' && open.isAnAnswerInDoubt && importReviewMessages.answerStands()}{isPlanStood && importReviewMessages.theirSettingsWereKept(stoodList)}{agent.kind === 'hasChangedNothing' &&
        (agent.why !== null
          ? agentReasonWords(agent.why)
          : stoodNames.length > 0
            ? importReviewMessages.wishMetWhatTheySet(stoodList)
            : importReviewMessages.wishChangedNothing())}</output>;
}
export function ImportProposalOrError({ form }: ImportProposalOrErrorProps) {
  if (!form.cannotBeDrawn && form.proposal !== null) return form.proposal;
  return <div className="sheet-import-error-in-box">{form.cannotBeDrawn
      ? <ImportCannotShow headline={importReviewMessages.previewNotShown()} wayOn={null} />
      : <ImportCannotShow headline={csvFileMessages.noRoom()} wayOn={csvFileMessages.smallerFile()} />}</div>;
}
export const IMPORT_FILE_NAME_MAX_CHARS = 100;
export const wishInFlight = ({ agent }: Pick<ImportOfAFile, 'agent'>) =>
  agent.kind === 'hasPlanned' || agent.kind === 'isNotToBeHad' || agent.kind === 'wasStopped' ? null : agent.wish;
export const isWishLeftUndone = ({ agent }: Pick<ImportOfAFile, 'agent'>) => agent.kind === 'isNotToBeHad' && agent.leftUndone === 'wish';
export const hasFirstPlanFailed = ({ agent, isPlanByAgent }: Pick<ImportOfAFile, 'agent' | 'isPlanByAgent'>) =>
  !isPlanByAgent && (agent.kind === 'hasFailed' || agent.kind === 'wasStopped');
export const isFirstPlanLeftUndone = ({ agent }: Pick<ImportOfAFile, 'agent'>) =>
  agent.kind === 'isNotToBeHad' && agent.leftUndone === 'firstPlan';
export const importStageWords = (importOfAFile: ImportOfAFile): string =>
  importPlanSoFar(importOfAFile).isTableFound ? IMPORT_STAGE_WORDS.columnsBeingRead() : IMPORT_STAGE_WORDS.tableSought();
export const noRoomForImportWords = (importOfAFile: ImportOfAFile): string | null =>
  isImportWithoutRoom(importOfAFile) ? [csvFileMessages.noRoom(), csvFileMessages.smallerFile()].join(' ') : null;
