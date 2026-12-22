import { Button } from '../kit/button.tsx';
import { SpinnerOverChildren } from '../agent/ask-agent-menu.tsx';
import type { FollowedValue } from '../state/followed-values.ts';
import type { FixedHere } from '../formulas/fix/errors-at-opening.tsx';
import { useFollowed } from '../state/followed-values.ts';
import { sheetMessages } from '../i18n/sheet-messages.ts';
/** Whether the agent can be asked to fix errors, and whether the page fixes them itself, now or once it can. */
export type AgentFixState = 'notOffered' | 'inUse' | 'outOfUse' | 'fixesHere' | 'fixesHereOutOfUse';
export interface AskAgentToFixButtonProps {
  agent: FollowedValue<AgentFixState>;
  /** The agent is at work on what was asked; the button spins while it is. */
  isBusy: FollowedValue<boolean>;
  onPress: (isFixedHere: boolean) => void;
}
export function AskAgentToFixButton({ agent, isBusy, onPress }: AskAgentToFixButtonProps) {
  let fixState = useFollowed(agent),
    isBusyNow = useFollowed(isBusy);
  if (fixState === 'notOffered') return null;
  let isUsable = fixState === 'inUse' || fixState === 'fixesHere',
    isSpinning = isBusyNow && (fixState === 'inUse' || fixState === 'outOfUse');
  return <Button variant="secondary" size="sm" aria-disabled={!isUsable || isSpinning} aria-busy={isSpinning || void 0} className={isUsable || isSpinning ? '' : 'opacity-disabled'} onClick={() => {
      if (isUsable) onPress(fixState === 'fixesHere');
    }}><SpinnerOverChildren isSpinner={isSpinning}>{fixState === 'fixesHere' || fixState === 'fixesHereOutOfUse' ? sheetMessages.fixErrors() : sheetMessages.askAgentToFix()}</SpinnerOverChildren></Button>;
}
export const agentFixStateOf = (source: string | null, isAvailable: boolean, fixesHere: FixedHere = 'no'): AgentFixState => {
  if (fixesHere !== 'no') return fixesHere === 'now' ? 'fixesHere' : 'fixesHereOutOfUse';
  return source === null ? 'notOffered' : isAvailable ? 'inUse' : 'outOfUse';
};
