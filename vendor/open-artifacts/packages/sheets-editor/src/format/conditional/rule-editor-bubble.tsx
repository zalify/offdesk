import * as React from 'react';
import { InFormatMenuContext } from '../../ui/toolbar-tooltip-values.ts';
import { useWorkingLineIndex, runAgentCursorMotion, AgentWordsCrossfade } from '../../agent/agent-at-work.tsx';
import type { WorkLineShown } from '../../agent/agent-at-work.tsx';
import { agentWaitLabels, agentBubbleTips, agentIsWorkingText } from '../../i18n/agent-turn-labels.ts';
import { useCoarsePointer } from '../../app/media-queries.ts';
import { useReducedMotion } from '../../kit/platform.ts';
import { frameSchedulerOf } from '../../grid/frame-scheduler.ts';
import { WaitOnPersonContext } from '../../kit/wait-on-person.ts';
interface RuleEditorAgentBubbleProps {
  style: React.CSSProperties;
}
export function RuleEditorAgentBubble({ style }: RuleEditorAgentBubbleProps) {
  let roamRef = React.useRef<HTMLDivElement>(null);
  let cursorRef = React.useRef<SVGSVGElement>(null);
  let bubbleRef = React.useRef<HTMLSpanElement>(null);
  let widthBubbleRef = React.useRef<HTMLSpanElement>(null);
  let tips = agentBubbleTips(useCoarsePointer());
  let isReducedMotion = useReducedMotion();
  let waitLabels = React.useContext(InFormatMenuContext) ? agentWaitLabels() : null;
  let waitOnPerson = React.useContext(WaitOnPersonContext);
  let isHeld = React.useSyncExternalStore(waitOnPerson.onChanged, waitOnPerson.now, waitOnPerson.now) && waitLabels !== null;
  let lineIndex = useWorkingLineIndex(isReducedMotion ? 1 : tips.length, waitLabels === null ? null : waitOnPerson, isHeld);
  let shown: WorkLineShown | 'held' = isHeld ? 'held' : lineIndex;
  React.useLayoutEffect(() => {
    let [area, cursor, bubble] = [roamRef.current, cursorRef.current, bubbleRef.current];
    let widthBubble = widthBubbleRef.current;
    let view = area?.ownerDocument.defaultView ?? null;
    let frames = frameSchedulerOf(area);
    if (area === null || cursor === null || bubble === null || widthBubble === null) return;
    if (view === null || frames === null) return;
    return runAgentCursorMotion(view, frames, area, cursor, bubble, widthBubble, isReducedMotion);
  }, [isReducedMotion]);
  return <div aria-hidden className="sheet-agent-at-work" style={style}><div ref={roamRef}><span ref={widthBubbleRef} className="sheet-bubble-of-agent" data-is-for-width>{[...tips, ...Object.values(waitLabels ?? {})].map((tip) =>
          <span key={tip}>{tip}</span>,
        )}</span><span ref={bubbleRef} className="sheet-bubble-of-agent" data-is-held={isHeld || undefined}><AgentWordsCrossfade words={(typeof shown === 'number' ? tips[shown] : waitLabels?.[shown]) ?? agentIsWorkingText()} /></span><svg ref={cursorRef} width="16" height="16" viewBox="0 0 16 16"><path d="M1.64838 2.00811C1.39707 1.20393 2.19198 0.468453 2.97425 0.781363L13.5673 5.01857C14.4224 5.36064 14.3996 6.57901 13.5322 6.88879L9.87018 8.19667C9.33014 8.38954 8.89887 8.80494 8.6859 9.33737L7.06512 13.3893C6.71565 14.263 5.46282 14.2143 5.18216 13.3162L1.64838 2.00811Z" fill="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg></div></div>;
}
