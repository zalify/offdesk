import { isCoarsePointerNow } from '../app/media-queries.ts';
import { doesSelectionShowError, askAgentChannelOf, type AskAgentChannel, type AskAgentFlags } from './ask-agent-menu.tsx';
import type { ChatWithAgent } from './chat-with-agent.ts';
import type { SheetController } from '../state/controller.ts';
import type { PageView } from '../view/page-view.ts';
/** What of the host bears on where the agent is asked. */
export interface HostToAskAgent {
  isInStaffTrials: () => boolean;
  chatWithAgent: Pick<ChatWithAgent, 'isBesidePage' | 'isToBeHad' | 'isKeptFromLeaving'>;
  comments: { couldSendToAgentWhenLastAnswered(): boolean };
}
/** What of the view bears on where the agent is asked. */
type ViewToAskAgent = Pick<PageView, 'isCommentOffered' | 'errorOfActiveCell' | 'calculating'>;
export function isChatBesidePage(
  viewOf: () => ViewToAskAgent | null,
  host: HostToAskAgent,
  isPointerCoarse: boolean = isCoarsePointerNow(),
): boolean {
  if (host.chatWithAgent.isBesidePage()) return true;
  if (!host.isInStaffTrials() || isPointerCoarse) return false;
  let { isToBeHad: isChatToBeHad, isKeptFromLeaving: isChatKeptFromLeaving } = host.chatWithAgent;
  if (isChatToBeHad() === true && !isChatKeptFromLeaving()) return true;
  let view = viewOf();
  return view !== null && askAgentViaForView(view, host, isPointerCoarse) === 'comment';
}
export const askAgentViaForView = (
  view: ViewToAskAgent,
  { isInStaffTrials, chatWithAgent, comments }: HostToAskAgent,
  isPointerCoarse: boolean = isCoarsePointerNow(),
): AskAgentChannel => {
  let isChatKeptFromLeaving = chatWithAgent.isKeptFromLeaving();
  let where: AskAgentFlags = {
    isOfRightClick: isInStaffTrials() && !isPointerCoarse,
    isChatToBeHad: chatWithAgent.isToBeHad() ?? (isChatKeptFromLeaving || null),
    isCommentOffered: view.isCommentOffered,
    doCellsShowError: doesSelectionShowError({
      ...view,
      selectedRange: null,
    }),
    couldCommentGoToAgent: comments.couldSendToAgentWhenLastAnswered(),
  };
  return askAgentChannelOf(where, isChatKeptFromLeaving ? 'comment' : 'chat');
};
export const watchAgentAskedUnderAt = (
  controller: Pick<SheetController, 'onAgentAskedUnderAt' | 'getView' | 'dispatch'>,
  host: HostToAskAgent,
  askInChat: () => void,
  isPointerCoarse?: boolean,
): (() => void) =>
  controller.onAgentAskedUnderAt((isAlreadyAnswered) => {
    if (askAgentViaForView(controller.getView(), host, isPointerCoarse) !== 'comment') return askInChat();
    if (!isAlreadyAnswered)
      controller.dispatch({
        kind: 'commentChosen',
        isForAgent: true,
      });
    return;
  });
