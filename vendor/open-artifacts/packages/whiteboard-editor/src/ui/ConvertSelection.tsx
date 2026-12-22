
import { uiText } from '../i18n/locale.ts';
import { useMemo } from 'react';
import { Blocks } from 'lucide-react';
import { useAttachedFiles } from '../collab/attached-files.ts';
import { useComments } from '../collab/comments.ts';
import { conversionRefusal, destinations, selectionBrief, type Format, type SelectionBrief } from '../lib/convert-selection.ts';
import { useAgent } from '../services/agent.ts';
import { refuse } from '../services/announce.ts';
import { maybeSession } from '../services/session.ts';
import { useAsk } from '../state/ask.ts';
import { useBoard } from '../state/board.ts';
import { useMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { SelectionCaret } from './SelectionIcon.tsx';
import { ChromeButton, ChromeMenu, ChromeMenuItem, Tip, type ChromeSide } from './chrome.tsx';

const choices: Record<Format, { title: string; request: string }> = {
  slides: { title: uiText('Slides'), request: uiText('Turn the selection into a slide deck.') },
  docs: { title: uiText('Document'), request: uiText('Turn the selection into a document.') },
  sheets: { title: uiText('Spreadsheet'), request: uiText('Turn the selection into a spreadsheet.') },
  design: { title: uiText('Design'), request: uiText('Turn the selection into an interactive design.') },
  data: { title: uiText('Dashboard'), request: uiText('Turn the selection into a dashboard.') },
  motion: { title: uiText('Video'), request: uiText('Turn the selection into a video.') },
};

export function useSelectionBrief(enabled: boolean): SelectionBrief | undefined {
  const offered = useAgent(s => s.available) && maybeSession()?.canAsk;
  const ids = useSelection(s => s.ids);
  const elements = useBoard(s => s.board.content.elements);
  const measures = useMeasures(s => s.measures);
  return useMemo(() => enabled && offered ? selectionBrief(elements, ids, measures) : undefined, [ids, enabled, offered, elements, measures]);
}

/** Opening a format only prepares a request. The person can revise it or leave without sending it. */
function compose(format: Format, brief: SelectionBrief): void {
  const { available, busy } = useAgent.getState();
  const { active, draft } = useComments.getState();
  const ask = useAsk.getState();
  const actual = selectionBrief(useBoard.getState().board.content.elements, useSelection.getState().ids, useMeasures.getState().measures);
  const current = !!actual && actual.ids.length === brief.ids.length && actual.ids.every((id, index) => id === brief.ids[index]);
  const reason = conversionRefusal(!available || !maybeSession()?.canAsk || busy, !!active || !!draft, !!ask.draft || !!useAttachedFiles.getState().files.length, current);
  if (reason) {
    refuse(reason);
    return;
  }
  ask.setDraft(choices[format].request);
  ask.show({ kind: 'selection', ids: brief.ids });
}

export function ConvertSelection({ brief, side }: { brief: SelectionBrief; side: ChromeSide }) {
  const busy = useAgent(s => s.busy);
  const comment = useComments(s => !!s.active || !!s.draft);
  const draft = useAsk(s => !!s.draft);
  const attached = useAttachedFiles(s => !!s.files.length);
  const reason = conversionRefusal(busy, comment, draft || attached, true);
  const button = (
    <ChromeButton data-testid="wb-turn-into" aria-label={uiText("Turn into")} aria-disabled={reason ? true : undefined}
      aria-description={reason} onClick={reason ? () => { refuse(reason); } : undefined}>
      <Blocks aria-hidden />{uiText("Turn into")}<SelectionCaret />
    </ChromeButton>
  );
  if (reason) return <Tip side={side} label={reason}>{button}</Tip>;
  return (
    <ChromeMenu side={side} trigger={button}>
      {destinations[brief.subject].map(format => (
        <ChromeMenuItem key={format} onSelect={() => requestAnimationFrame(() => compose(format, brief))}>
          {choices[format].title}
        </ChromeMenuItem>
      ))}
    </ChromeMenu>
  );
}
