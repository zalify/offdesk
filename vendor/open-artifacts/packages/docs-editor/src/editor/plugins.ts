/** The editor's plugins: history, keys, typing rules, tables, cursors, folds and the empty line's hint. */
import { baseKeymap, chainCommands, createParagraphNear, liftEmptyBlock, newlineInCode } from 'prosemirror-commands';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { announce } from '@openartifactsai/editor-kit';
import { showNotice } from '../suggest/store.ts';
import { editHistory, redo, undo } from './edit-history.ts';
import { keymap } from 'prosemirror-keymap';
import { splitListItem } from 'prosemirror-schema-list';
import { type Command, NodeSelection, Plugin, type Transaction } from 'prosemirror-state';
import { columnResizing, goToNextCell, tableEditing } from 'prosemirror-tables';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import {
  exitCodeBlock,
  hardBreak,
  indent,
  outdent,
  outdentListItem,
  setBlockStyle,
  splitCodeBlock,
  toggleBold,
  toggleChecked,
  toggleCode,
  toggleCodeBlock,
  toggleItalic,
  toggleList,
  toggleQuote,
  toggleStrike,
  toggleUnderline,
  bodyToTitle,
  clearFormatting,
  splitKeepingStyles,
  lineBelowPlaceholder,
  titleToBody,
} from './commands.ts';
import { maybeSession } from '../app/session.ts';
import { suggestingNow } from '../suggest/mode.ts';
import { leaveText } from './focus-keys.ts';
import { foldPlugin, toggleFoldHere } from './fold.ts';
import { headingNumbersPlugin } from './heading-numbers.ts';
import { FOOTNOTE_CHORD, footnoteCommand, footnotesPlugin } from './footnotes.ts';
import { backspaceEmptyCaption, captionsPlugin } from '../images/captions.ts';
import { flipToggleHere, keepInToggleBody, outdentInToggle, toggleEnter, togglesPlugin } from './toggles.ts';
import { docInputRules } from './input-rules.ts';
import { schema } from './schema.ts';
import { STYLE_KEYS, paragraphIndentCommand } from './style-keys.ts';
import { fullTableResizePlugin } from '../tables/full-resize.ts';
import { checkSaidPlugin } from './check-said.ts';
import { outsideChangesPlugin } from './outside-plugin.ts';
import { struckTypingPlugin } from '../suggest/struck-typing.ts';
import { typedGonePlugin } from '../suggest/typed-gone.ts';
import { typedOverPlugin } from '../suggest/typed-over-plugin.ts';

const { nodes } = schema;

/** What the keys ask of the page around the editor. Each answers whether it took the key. */
export interface EditorActions {
  find(mode: 'find' | 'replace'): boolean;
  link(): boolean;
  openLink(): boolean;
  openReference(): boolean;
  comment(): boolean;
  toggleComments(): boolean;
  /** Copies a link to the selection, or to the paragraph the cursor is in. */
  copyPlaceLink(): boolean;
  shortcuts(): boolean;
  slash(): boolean;
}

const action =
  (run: () => boolean): Command =>
  () =>
    run();

/** A check list's items have a box, other lists' items none, whatever made them. */
export function checkBoxes(): Plugin {
  return new Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some(tr => tr.docChanged)) return null;
      let tr: Transaction | null = null;
      state.doc.descendants((node, pos) => {
        if (node.type !== nodes.list) return true;
        const check = node.attrs.kind === 'check';
        node.forEach((item, offset) => {
          const want = check ? (item.attrs.checked ?? false) : null;
          if (item.attrs.checked !== want) (tr ??= state.tr).setNodeMarkup(pos + 1 + offset, undefined, { ...item.attrs, checked: want });
        });
        return true;
      });
      return tr;
    },
  });
}

/** A selected placeholder takes no typing: it goes with Backspace, and Enter makes a line below it. */
function placeholderGuard(): Plugin {
  const held = (view: EditorView) => view.state.selection instanceof NodeSelection && view.state.selection.node.type === nodes.pending;
  return new Plugin({
    props: {
      handleTextInput: held,
      handleKeyPress: held,
      handleDOMEvents: {
        beforeinput: (view, event) => {
          if (!held(view) || !event.inputType.startsWith('insert') || event.inputType === 'insertParagraph') return false;
          event.preventDefault();
          return true;
        },
      },
    },
  });
}

function emptyLineHint(text: string): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        const { $from, empty } = state.selection;
        if (!empty || $from.parent.type !== nodes.paragraph || $from.parent.content.size || $from.parent.attrs.heading) return null;
        const doc = state.doc;
        const only = doc.childCount === 1;
        const draft = maybeSession()?.sample && !suggestingNow() && !$from.parent.attrs.suggestId;
        const label = draft ? '/ to insert, Space to draft' : only ? 'Start writing, or type / for more' : text;
        return DecorationSet.create(doc, [Decoration.node($from.before(), $from.after(), { class: 'doc-empty-hint', 'data-hint': label })]);
      },
    },
  });
}

export function docPlugins(actions: EditorActions, options: { writable: boolean }): Plugin[] {
  const enter = chainCommands(lineBelowPlaceholder, newlineInCode, toggleEnter, splitListItem(nodes.listItem!), createParagraphNear, liftEmptyBlock, splitKeepingStyles);
  const keys: Record<string, Command> = {
    'Mod-z': undo,
    'Shift-Mod-z': redo,
    'Mod-y': redo,
    'Mod-b': toggleBold,
    'Mod-i': toggleItalic,
    'Mod-u': toggleUnderline,
    'Mod-Shift-s': toggleStrike,
    'Mod-\\': clearFormatting,
    'Mod-Shift-x': toggleStrike,
    'Mod-e': toggleCode,
    'Mod-k': action(actions.link),
    'Alt-Enter': chainCommands(action(actions.openReference), action(actions.openLink)),
    'Mod-Alt-0': setBlockStyle('paragraph'),
    'Mod-Alt-1': setBlockStyle('h1'),
    'Mod-Alt-2': setBlockStyle('h2'),
    'Mod-Alt-3': setBlockStyle('h3'),
    'Mod-Alt-4': setBlockStyle('h4'),
    'Mod-Alt-5': setBlockStyle('h5'),
    'Mod-Alt-6': setBlockStyle('h6'),
    'Mod-Alt-Enter': chainCommands(flipToggleHere, toggleFoldHere),
    'Mod-Shift-7': toggleList('ordered'),
    'Mod-Shift-8': toggleList('bullet'),
    'Mod-Shift-9': toggleList('check'),
    'Mod-Enter': chainCommands(toggleChecked, exitCodeBlock),
    'Mod-Shift-b': toggleQuote,
    'Mod-Alt-c': toggleCodeBlock,
    [FOOTNOTE_CHORD]: footnoteCommand,
    'Mod-Shift-Enter': splitCodeBlock,
    'Shift-Enter': hardBreak,
    Enter: enter,
    Backspace: backspaceEmptyCaption,
    Tab: chainCommands(titleToBody, goToNextCell(1), keepInToggleBody, indent, paragraphIndentCommand(1), () => true),
    'Shift-Tab': chainCommands(bodyToTitle, goToNextCell(-1), keepInToggleBody, outdentInToggle, outdentListItem, paragraphIndentCommand(-1), () => true),
    'Mod-]': chainCommands(keepInToggleBody, indent, paragraphIndentCommand(1)),
    'Mod-[': chainCommands(keepInToggleBody, outdentInToggle, outdent, paragraphIndentCommand(-1)),
    ...STYLE_KEYS,
    'Mod-f': action(() => actions.find('find')),
    'Mod-Shift-h': action(() => actions.find('replace')),
    'Mod-/': action(actions.shortcuts),
    'Mod-Alt-m': action(actions.comment),
    'Alt-Shift-c': action(actions.toggleComments),
    'Mod-Alt-l': action(actions.copyPlaceLink),
  };
  const plugins = [
    footnotesPlugin(),
    docInputRules(),
    keymap(keys),
    keymap(baseKeymap),
    keymap({ Escape: (_state, _dispatch, view) => !!view && leaveText(view) }),
    ...editHistory(text => {
      showNotice(text);
      announce(text);
    }),
    dropCursor({ color: 'color-mix(in srgb, var(--doc-accent) 50%, transparent)', width: 4 }),
    gapCursor(),
    foldPlugin(),
    headingNumbersPlugin(),
    togglesPlugin(),
    checkBoxes(),
    checkSaidPlugin(),
    placeholderGuard(),
  ];
  if (options.writable) {
    // How a table is drawn comes with the editor's node views (tables/index.ts), as a text that is only read needs it too.
    plugins.unshift(columnResizing({ cellMinWidth: 48, defaultCellMinWidth: 48, View: null }));
    // Use document pixels when dragging a divider. Full-width tables trade width between neighbours.
    plugins.unshift(fullTableResizePlugin());
    // A change no one typed is refused before any other plugin sees it.
    plugins.unshift(outsideChangesPlugin());
    plugins.push(emptyLineHint('Type / for more'));
    plugins.push(captionsPlugin());
    plugins.push(typedGonePlugin(), struckTypingPlugin());
    plugins.unshift(typedOverPlugin());
  }
  plugins.push(tableEditing({ allowTableNodeSelection: true }));
  return plugins;
}
