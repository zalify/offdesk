/** The mode menu in the page's top right card: Editing or Suggesting, and every open suggestion accepted or rejected at once. */
import { ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuSeparator, ChromeSubmenu } from '@openartifactsai/editor-kit/react';
import { SwitchInput } from '@openartifactsai/ui';
import { Check, ChevronDown, Eye, Pencil, X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { useDocs } from '../app/store.ts';
import { useCommentUi } from '../comments/store.ts';
import { useEditor } from '../editor/format.ts';
import { decide, decideAll } from './decide.ts';
import { allLabel, type DecideChoice, decideChoices, WHOSE_WORDS } from './decide-choices.ts';
import { suggestionsIn } from './positions.ts';
import type { Verdict } from './store.ts';
import { MODE_WORDS, setFinalText, setSuggesting, setViewing, useSuggestMode } from './mode.ts';
import { useOpenSuggestions } from './model.ts';
import { setSuggest, useSuggest } from './store.ts';
import { SuggestGlyph } from './SuggestGlyph.tsx';

const icon = 'size-4';

/** The text outlines the suggestions of the choice the menu is on. */
const lightUp = (ids: readonly string[] | null) => setSuggest({ hoveredChoice: ids?.length ? ids : null });

export function SuggestModeControl(): ReactNode {
  const writable = useDocs(state => state.writable);
  const ready = useDocs(state => state.phase.kind === 'ready');
  const suggesting = useSuggestMode(state => state.suggesting);
  const viewing = useSuggestMode(state => state.viewing);
  const finalText = useSuggestMode(state => state.finalText && !state.viewing);
  const cards = useOpenSuggestions(state => state.cards);
  const tab = useOpenSuggestions(state => state.tab);
  const count = cards.length;
  const selected = useEditor(state => (state.view && !state.view.state.selection.empty ? suggestionsIn(state.view.state.doc, state.view.state.selection.from, state.view.state.selection.to).join(' ') : ''));
  const choices = decideChoices(cards, selected ? selected.split(' ') : []);
  const busy = useSuggest(state => state.busy);
  const restoring = useSuggest(state => state.restoring);
  const agent = useCommentUi(state => (state.agent?.busy ? state.agent.name || 'Agent' : null));
  // Deciding everything waits while the agent may still be writing suggestions, and while an undo puts some back.
  const held = agent ? `Available when ${agent} finishes responding` : restoring ? 'Available when your undo finishes' : undefined;
  // Someone who can't edit has nothing to switch: a commenter's page writes no suggestions.
  if (!writable || !ready) return null;
  const label = viewing ? MODE_WORDS.viewing : suggesting ? MODE_WORDS.suggesting : MODE_WORDS.editing;
  const triggerLabel = finalText ? `${MODE_WORDS.tip}, ${label}, ${MODE_WORDS.finalTextTriggerOn}` : `${MODE_WORDS.tip}, ${label}`;
  const trigger = (
    <ChromeButton data-testid="suggest-indoc-mode" aria-label={triggerLabel} pressed={suggesting || viewing || finalText} className="gap-1 px-2 data-[popup-open]:bg-chrome-hover">
      {viewing ? <Eye className={icon} strokeWidth={1.75} /> : suggesting ? <SuggestGlyph className={icon} /> : <Pencil className={icon} strokeWidth={1.75} />}
      <span>{label}</span>
      <ChevronDown className="size-3.5 opacity-60" strokeWidth={1.75} />
    </ChromeButton>
  );
  return (
    <ChromeMenu trigger={trigger} tip={{ label: `${MODE_WORDS.tip}: ${label}` }} align="end">
      <div role="group" aria-label={MODE_WORDS.tip}>
        <ChromeMenuItem
          checked={!suggesting && !viewing}
          icon={<Pencil className={icon} strokeWidth={1.75} />}
          description={MODE_WORDS.editingHint}
          onSelect={() => setSuggesting(false)}
        >
          {MODE_WORDS.editing}
        </ChromeMenuItem>
        <ChromeMenuItem
          checked={suggesting && !viewing}
          icon={<SuggestGlyph className={icon} />}
          description={MODE_WORDS.suggestingHint}
          onSelect={() => setSuggesting(true)}
        >
          {MODE_WORDS.suggesting}
        </ChromeMenuItem>
        <ChromeMenuItem checked={viewing} icon={<Eye className={icon} strokeWidth={1.75} />} description={MODE_WORDS.viewingHint} onSelect={() => setViewing(true)}>
          {MODE_WORDS.viewing}
        </ChromeMenuItem>
      </div>
      {!viewing ? (
        <>
          <ChromeMenuSeparator />
          <ChromeMenuItem
            closeOnClick={false}
            description={MODE_WORDS.previewFinalTextTip}
            onSelect={() => setFinalText(!finalText)}
          >
            <span data-testid="final-text" data-checked={finalText ? 'true' : 'false'} className="flex w-full items-center justify-between gap-3">
              <span>{MODE_WORDS.previewFinalText}</span>
              <span aria-hidden="true" className="pointer-events-none flex">
                <SwitchInput checked={finalText} onChange={() => undefined} />
              </span>
            </span>
          </ChromeMenuItem>
        </>
      ) : null}
      {count > 1 && !viewing ? (
        <>
          <ChromeMenuSeparator />
          {(['accept', 'reject'] as const).map(verdict => (
            <DecideMany key={verdict} verdict={verdict} count={count} choices={choices} busy={busy} held={held} onPick={ids => tab && void decide(tab, ids, verdict)} />
          ))}
        </>
      ) : null}
    </ChromeMenu>
  );
}

function DecideMany({ verdict, count, choices, busy, held, onPick }: { verdict: Verdict; count: number; choices: DecideChoice[]; busy: boolean; held: string | undefined; onPick(ids: string[]): void }): ReactNode {
  const glyph = verdict === 'accept' ? <Check className={icon} strokeWidth={1.75} /> : <X className={icon} strokeWidth={1.75} />;
  if (held)
    return (
      <ChromeMenuItem icon={glyph} disabled reason={held} title={held}>
        {allLabel(verdict, choices.length ? null : count)}
      </ChromeMenuItem>
    );
  if (!choices.length)
    return (
      <ChromeMenuItem icon={glyph} disabled={busy} onSelect={() => void decideAll(verdict)}>
        {allLabel(verdict, count)}
      </ChromeMenuItem>
    );
  return (
    <ChromeSubmenu label={allLabel(verdict, null)} icon={glyph} disabled={busy}>
      <LightsOutOnClose />
      {choices.map((choice, index) => [
        choice.whose === 'everyone' && index > 0 ? <ChromeMenuSeparator key={`${choice.whose}-line`} /> : null,
        <ChromeMenuItem key={choice.whose} onSelect={() => onPick(choice.ids)} onHighlight={on => lightUp(on ? choice.ids : null)}>
          <span className="flex w-full items-center gap-4">
            <span className="flex-1">{WHOSE_WORDS[choice.whose]}</span>
            <span className="text-chrome-muted tabular-nums">{choice.ids.length}</span>
          </span>
        </ChromeMenuItem>,
      ])}
    </ChromeSubmenu>
  );
}

/** A menu closing with a choice still under the keyboard leaves no blur behind: the text it lit goes back here. */
function LightsOutOnClose(): null {
  useEffect(() => () => lightUp(null), []);
  return null;
}
