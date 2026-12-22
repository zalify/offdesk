import { useLayoutEffect, useRef, useState } from 'react';
import { FONT_MARKS } from '../../editor/text-looks.ts';
import type { FormatCommand } from '../../format/format-commands.ts';
import { HORIZONTAL_ALIGNMENTS } from '../../format/toolbar-choices.ts';
import { VERTICAL_ALIGN_CHOICES } from '../../format/toolbar-size-choices.ts';
import { holdFocusLeftChecks } from '../../grid/focus-left.tsx';
import { TEXT_WRAPPING_CHOICES, textWrappingChange } from '../../grid/text-overflow.ts';
import { horizontalAlignmentLabel, numberFormatChoiceLabel, textWrappingLabel, verticalAlignmentLabel } from '../../i18n/format-labels.ts';
import { translateMessage } from '../../i18n/messages.ts';
import { textStyleLabel } from '../../i18n/sheet-messages.ts';
import { Menu } from '../../kit/menu.tsx';
import type { PageView } from '../../view/page-view.ts';
import { MAX_TOOL_SUGGESTIONS, MAX_TOOL_WORDS, type AskForCommands } from '../ask-for-commands.ts';
import type { MenuField } from '../menu-with-field.tsx';
import { TEXT_TOGGLE_ICONS } from '../search-menu/bar-commands.tsx';
import { searchCommands, type MenuCommand } from '../search-menu/matching.ts';
import { numberFormatIconOf } from '../toolbar/number-format-menu.tsx';
import { HORIZONTAL_ALIGN_ICONS, VERTICAL_ALIGN_ICONS } from '../toolbar/text-menus.tsx';

type Selection = NonNullable<PageView['formatOfSelection']>;

/** Only built-in formatting choices, run through the same handler as the Formatting submenu. */
function toolsFor(selection: Selection, choose: (choice: FormatCommand) => void): MenuCommand[] {
  const tool = (id: string, label: string, icon: MenuCommand['icon'], choice: FormatCommand): MenuCommand => ({
    id, label, icon, actsOn: 'cells', whyNot: null, run: () => choose(choice),
  });
  return [
    ...FONT_MARKS.map(mark => tool(mark, textStyleLabel(mark), TEXT_TOGGLE_ICONS[mark].icon, { toggle: mark })),
    ...HORIZONTAL_ALIGNMENTS.map(h => tool(`align.${h}`, horizontalAlignmentLabel(h), HORIZONTAL_ALIGN_ICONS[h], { horizontalAlignment: h })),
    ...VERTICAL_ALIGN_CHOICES.map(v => tool(`vertical.${v}`, verticalAlignmentLabel(v), VERTICAL_ALIGN_ICONS[v], { verticalAlignment: v })),
    ...TEXT_WRAPPING_CHOICES.map(w => tool(`wrap.${w}`, textWrappingLabel(w), 'TextWrap', textWrappingChange(w))),
    ...selection.formatsThatFit.flatMap(f => f === 'checkbox' || f === 'dropdown' ? [] : [
      tool(`format.${f}`, numberFormatChoiceLabel(f), numberFormatIconOf(f).icon, { numberFormatChoice: f }),
    ]),
  ];
}

type Result = { ids: string[]; at: number } | 'asking' | 'failed' | null;
const SETTLE_MS = 540;

/** Typing searches locally. Only the Suggest tools row sends the request. */
export function useToolSuggestions(
  ask: AskForCommands | null,
  selection: Selection | null,
  choose: (choice: FormatCommand) => void,
  close: () => void,
  anchor: NonNullable<PageView['menu']>['at'] | null,
): MenuField | null {
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<Result>(null);
  const pending = useRef<AbortController | null>(null);
  const moved = useRef(false);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    setTyped('');
    setResult(null);
    return () => pending.current?.abort();
  }, [ask, anchor]);

  // The Shell may move focus to its model consent dialog while the request is pending.
  const asking = result === 'asking';
  useLayoutEffect(() => {
    if (result === null) return;
    const release = holdFocusLeftChecks();
    // A fast reply can arrive before the Shell finishes restoring focus after consent.
    const input = fieldRef.current;
    const restore = () => input?.focus({ preventScroll: true });
    const win = input?.ownerDocument.defaultView;
    win?.addEventListener('focus', restore);
    const finish = () => {
      win?.removeEventListener('focus', restore);
      release();
    };
    if (asking) return finish;
    restore();
    const timer = setTimeout(finish, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      finish();
    };
  }, [result, asking]);

  if (ask === null || selection === null) return null;
  const answer = result && typeof result === 'object' ? result : null;
  const tools = typed.trim() ? toolsFor(selection, choose) : [];
  const matches = answer ? answer.ids.flatMap(id => tools.find(t => t.id === id) ?? []) : searchCommands(tools, typed, MAX_TOOL_SUGGESTIONS);
  const suggest = async (row: HTMLElement) => {
    if (asking) return;
    const controller = new AbortController();
    pending.current = controller;
    setResult('asking');
    fieldRef.current = row.closest('[role="menu"]')?.querySelector('input') ?? null;
    try {
      const ids = await ask(typed, tools, controller.signal);
      if (controller.signal.aborted) return;
      moved.current = false;
      setResult({ ids, at: performance.now() });
    } catch {
      if (!controller.signal.aborted) setResult('failed');
    }
  };
  const take = (tool: MenuCommand, byMouse: boolean) => {
    if (answer && (performance.now() - answer.at < SETTLE_MS || (byMouse && !moved.current))) return;
    tool.run();
    close();
  };
  return {
    name: translateMessage({ defaultMessage: 'Find formatting tools' }),
    typed,
    takesCaretAtFirst: true,
    mostUnits: MAX_TOOL_WORDS,
    onTyped(next) {
      pending.current?.abort();
      setTyped(next);
      setResult(null);
    },
    renderRowsFor(words) {
      if (!words.trim()) return null;
      return <>
        {asking ? <Menu.Item disabled><span role="status">{translateMessage({ defaultMessage: 'Finding tools…' })}</span></Menu.Item> : <>
          {result === 'failed' && <Menu.Item disabled>{translateMessage({ defaultMessage: 'Couldn’t suggest tools' })}</Menu.Item>}
          {answer && !matches.length && <Menu.Item disabled>{translateMessage({ defaultMessage: 'No tool for this' })}</Menu.Item>}
          {matches.map((tool, index) => (
            <Menu.Item key={tool.id} icon={tool.icon} keepOpen className={index === 0 ? 'sheet-row-under-enter' : ''}
              onPointerMove={() => { moved.current = true; }}
              onClick={event => take(tool, event.detail !== 0)}>{tool.label}</Menu.Item>
          ))}
          <Menu.Item keepOpen onClick={e => suggest(e.currentTarget)}>{translateMessage({ defaultMessage: 'Suggest tools' })}</Menu.Item>
        </>}
      </>;
    },
    onEntered() {
      if (!asking && matches[0]) take(matches[0], false);
      return 'stay';
    },
    onShutByEnter: close,
  };
}
