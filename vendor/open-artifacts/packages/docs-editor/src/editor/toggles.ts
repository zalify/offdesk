/**
 * Toggles: bullets that show their first line and fold the rest away. Which ones are open is the reader's own, kept by
 * the item's id for the page's life; a toggle the reader makes starts open, every other one closed.
 */
import { announce } from '@openartifactsai/editor-kit';
import type { Node as PMNode } from 'prosemirror-model';
import { type Command, type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state';
import { NodeRange } from 'prosemirror-model';
import { splitListItem } from 'prosemirror-schema-list';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { inTable, listAround, outdent, selectedListItems, splitKeepingStyles, toggleList } from './commands.ts';
import { schema } from './schema.ts';
import { suggesting } from './style-keys.ts';

const { nodes } = schema;

type ToggleMeta = { flip: string } | { open: string[] };

export const toggleKey = new PluginKey<ReadonlySet<string>>('docToggles');

export const isToggle = (node: PMNode) => node.type === nodes.listItem && node.attrs.toggle === true;

export function openToggles(state: EditorState): ReadonlySet<string> {
  return toggleKey.getState(state) ?? new Set();
}

export const TOGGLE_WORDS = {
  open: (title: string) => `Open toggle, ${title}`,
  close: (title: string) => `Close toggle, ${title}`,
  opened: 'Toggle opened',
  closed: 'Toggle closed',
  untitled: 'Toggle',
  empty: 'Empty toggle. Click to add something.',
  inserted: 'Inserted Toggle list',
} as const;

/** Opens toggles by id, on a transaction that is going out anyway. */
export const openTogglesOn = (tr: Transaction, ids: string[]) => (ids.length ? tr.setMeta(toggleKey, { open: ids } satisfies ToggleMeta) : tr);

/** A toggle without an id yet is one this reader just made, so it shows open. */
const shownOpen = (node: PMNode, open: ReadonlySet<string>) => !node.attrs.bid || open.has(node.attrs.bid as string);

function decorations(doc: PMNode, open: ReadonlySet<string>, editable: boolean, flip: (id: string) => void, fill: (pos: number) => void): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!isToggle(node)) return true;
    const id = node.attrs.bid as string | null;
    const isOpen = shownOpen(node, open);
    const title = node.firstChild;
    const words = title?.textContent || 'Untitled';
    decos.push(
      Decoration.node(pos, pos + node.nodeSize, {
        'data-toggle-state': isOpen ? 'open' : 'closed',
        class: node.childCount > 1 ? 'doc-toggle' : 'doc-toggle doc-toggle-empty',
      }),
    );
    decos.push(
      Decoration.widget(
        pos + 1,
        view => {
          const button = view.dom.ownerDocument.createElement('button');
          button.type = 'button';
          button.className = 'doc-toggle-face';
          button.contentEditable = 'false';
          button.setAttribute('aria-expanded', String(isOpen));
          button.setAttribute('aria-label', isOpen ? TOGGLE_WORDS.close(words) : TOGGLE_WORDS.open(words));
          button.disabled = !id;
          button.onmousedown = event => event.preventDefault();
          button.onclick = event => {
            event.stopPropagation();
            if (id) flip(id);
          };
          return button;
        },
        { side: -1, key: `face:${id}:${isOpen}:${words}`, stopEvent: () => true, ignoreSelection: true },
      ),
    );
    if (title && title.content.size === 0) {
      decos.push(Decoration.node(pos + 1, pos + 1 + title.nodeSize, { class: 'doc-toggle-untitled', 'data-placeholder': TOGGLE_WORDS.untitled }));
    }
    const offset = pos + 1;
    node.forEach((child, childOffset, index) => {
      if (index > 0 && !isOpen) decos.push(Decoration.node(offset + childOffset, offset + childOffset + child.nodeSize, { class: 'doc-toggle-hidden' }));
    });
    if (isOpen && node.childCount === 1 && editable) {
      decos.push(
        Decoration.widget(
          pos + node.nodeSize - 1,
          (view, getPos) => {
            const hint = view.dom.ownerDocument.createElement('button');
            hint.type = 'button';
            hint.className = 'doc-toggle-hint';
            hint.contentEditable = 'false';
            hint.tabIndex = -1;
            hint.setAttribute('aria-label', TOGGLE_WORDS.empty);
            hint.onmousedown = event => event.preventDefault();
            hint.onclick = event => {
              event.stopPropagation();
              const at = getPos();
              if (at !== undefined) fill(at);
            };
            return hint;
          },
          { side: 1, key: `hint:${id}`, stopEvent: () => true, ignoreSelection: true },
        ),
      );
    }
    return true;
  });
  return DecorationSet.create(doc, decos);
}

/** The toggle whose hidden part holds `pos`, if one does: the outermost closed one. */
export function toggleHiding(state: EditorState, pos: number): string | null {
  const open = openToggles(state);
  const $pos = state.doc.resolve(pos);
  for (let depth = 1; depth <= $pos.depth; depth++) {
    const node = $pos.node(depth);
    if (isToggle(node) && !shownOpen(node, open) && $pos.index(depth) > 0) return node.attrs.bid as string;
  }
  return null;
}

/** Toggles that had no id before this transaction and have one now: open ones that keep showing open. */
function newlyNamed(tr: Transaction): string[] {
  const ids: string[] = [];
  tr.before.descendants((node, pos) => {
    if (!isToggle(node) || node.attrs.bid) return true;
    const mapped = tr.mapping.mapResult(pos, 1);
    if (mapped.deleted) return true;
    const now = tr.doc.nodeAt(mapped.pos);
    if (now && isToggle(now) && now.attrs.bid) ids.push(now.attrs.bid as string);
    return true;
  });
  return ids;
}

export function togglesPlugin(): Plugin<ReadonlySet<string>> {
  let cachedDoc: PMNode | undefined;
  let cachedIds: ReadonlySet<string> | undefined;
  let cachedEditable: boolean | undefined;
  let cached = DecorationSet.empty;
  let viewRef: EditorView | null = null;
  const flip = (id: string) => {
    const view = viewRef;
    if (!view) return;
    const wasOpen = openToggles(view.state).has(id);
    view.dispatch(view.state.tr.setMeta(toggleKey, { flip: id } satisfies ToggleMeta));
    announce(wasOpen ? TOGGLE_WORDS.closed : TOGGLE_WORDS.opened);
  };
  const fill = (end: number) => {
    const view = viewRef;
    if (!view || !view.editable) return;
    const tr = view.state.tr.insert(end, nodes.paragraph!.create());
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView());
    view.focus();
  };
  return new Plugin<ReadonlySet<string>>({
    key: toggleKey,
    state: {
      init: () => new Set(),
      apply: (tr, value) => {
        const meta = tr.getMeta(toggleKey) as ToggleMeta | undefined;
        const named = tr.docChanged ? newlyNamed(tr) : [];
        if (!meta && !named.length) return value;
        const next = new Set(value);
        for (const id of named) next.add(id);
        if (!meta) return next;
        if ('flip' in meta) {
          if (next.has(meta.flip)) next.delete(meta.flip);
          else next.add(meta.flip);
        } else for (const id of meta.open) next.add(id);
        return next;
      },
    },
    view(view) {
      viewRef = view;
      return { destroy: () => void (viewRef = null) };
    },
    // The cursor never rests in a closed toggle's hidden part: it opens.
    appendTransaction(trs, _old, state) {
      if (!trs.some(tr => tr.selectionSet)) return null;
      const ids: string[] = [];
      for (let tries = 0; tries < 8; tries++) {
        const id = toggleHiding(state.apply(openTogglesOn(state.tr, ids)), state.selection.from);
        if (!id || ids.includes(id)) break;
        ids.push(id);
      }
      return ids.length ? openTogglesOn(state.tr, ids) : null;
    },
    props: {
      decorations(state) {
        const ids = openToggles(state);
        const editable = viewRef?.editable ?? true;
        if (state.doc !== cachedDoc || ids !== cachedIds || editable !== cachedEditable) {
          cachedDoc = state.doc;
          cachedIds = ids;
          cachedEditable = editable;
          cached = decorations(state.doc, ids, editable, flip, fill);
        }
        return cached;
      },
    },
  });
}

/** The toggle the cursor is in the first line of. */
function toggleAtCursor(state: EditorState): { node: PMNode; pos: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type !== nodes.listItem) continue;
    if (isToggle(node) && $from.index(depth) === 0) return { node, pos: $from.before(depth) };
    return null;
  }
  return null;
}

/** ⌘⌥Enter in a toggle's first line: opens or closes it. */
export const flipToggleHere: Command = (state, dispatch) => {
  const found = toggleAtCursor(state);
  const id = found?.node.attrs.bid as string | undefined;
  if (!id) return false;
  if (dispatch) {
    const wasOpen = openToggles(state).has(id);
    dispatch(state.tr.setMeta(toggleKey, { flip: id } satisfies ToggleMeta));
    announce(wasOpen ? TOGGLE_WORDS.closed : TOGGLE_WORDS.opened);
  }
  return true;
};

/**
 * Toggle list: an empty line becomes a new toggle, open, where it stands (in a toggle's body too); other lines become
 * toggles in a bulleted list; when they are all toggles already, they go back to plain lines. Not in a table.
 */
export const toggleToggleList: Command = (state, dispatch) => {
  if (inTable(state)) return false;
  const { $from, empty } = state.selection;
  const line = $from.parent;
  if (empty && line.type === nodes.paragraph && line.content.size === 0 && !line.attrs.heading) {
    const inItem = $from.depth > 1 && $from.node(-1).type === nodes.listItem;
    if (!inItem || $from.index(-1) > 0) {
      if (!dispatch) return true;
      const list = nodes.list!.create({ kind: 'bullet' }, nodes.listItem!.create({ toggle: true }, suggesting() ? line : nodes.paragraph!.create()));
      const tr = state.tr.replaceWith($from.before(), $from.after(), list);
      dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.before() + 3)).scrollIntoView());
      return true;
    }
  }
  const items = selectedListItems(state);
  const around = listAround($from);
  if (items.length && around?.node.attrs.kind === 'bullet' && items.every(item => isToggle(item.node))) return outdent(state, dispatch);
  let tr = state.tr;
  const inBullets = around?.node.attrs.kind === 'bullet' && items.length > 0;
  if (!inBullets && !toggleList('bullet')(state, next => (tr = next))) return false;
  if (!dispatch) return true;
  const opened: string[] = [];
  for (const item of selectedListItems(tr)) {
    if (!isToggle(item.node)) tr.setNodeMarkup(item.pos, undefined, { ...item.node.attrs, toggle: true });
    if (item.node.attrs.bid) opened.push(item.node.attrs.bid as string);
  }
  dispatch(openTogglesOn(tr, opened).scrollIntoView());
  return true;
};

/** A list item in a toggle's body, with the toggle two levels up: it lifts out of its list into the body. */
function liftIntoToggleBody(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { $from, $to } = state.selection;
  const depth = $from.depth - 1;
  if (depth < 4 || $from.node(depth).type !== nodes.listItem || !isToggle($from.node(depth - 2)) || $to.pos > $from.end(depth)) return false;
  if (suggesting()) return false;
  if (dispatch) {
    const range = new NodeRange(state.doc.resolve($from.start(depth)), state.doc.resolve($from.end(depth)), depth);
    dispatch(state.tr.lift(range, depth - 2).scrollIntoView());
  }
  return true;
}

/** Outdent in a list inside a toggle's body that has more after it: the item becomes a line of the body, not a bullet beside the toggle. */
export const outdentInToggle: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.depth <= 3 || $from.after(-2) >= $from.end(-3)) return false;
  return liftIntoToggleBody(state, dispatch);
};

/** Tab, ⌘] and ⌘[ in a line of a toggle's body do nothing: the line stays in its toggle. */
export const keepInToggleBody: Command = state => {
  const { $from, $to } = state.selection;
  if (inTable(state) || $from.parent.type.spec.code) return false;
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type !== nodes.listItem) depth--;
  return depth > 0 && isToggle($from.node(depth)) && $from.index(depth) > 0 && $to.pos <= $from.end(depth);
};

/**
 * Enter in a toggle. In its first line: an open toggle (or one with nothing under it yet, open) goes on in its body; a
 * closed one with a body gets a new toggle after it, or opens when the line splits; a closed one with no body splits
 * into two toggles. On the empty last line of its body: that line becomes a new toggle after it. In an empty last bullet
 * of a list in a body: the line leaves the list but stays in the toggle.
 */
export const toggleEnter: Command = (state, dispatch, view) => {
  const { $from, $to, empty } = state.selection;
  if (!$from.sameParent($to) || $from.parent.type !== nodes.paragraph) return false;
  if (
    $from.depth > 3 &&
    $from.node(-1).nodeSize === 4 &&
    $from.index(-2) === $from.node(-2).childCount - 1 &&
    liftIntoToggleBody(state, dispatch)
  )
    return true;
  if ($from.depth < 2) return false;
  const item = $from.node(-1);
  if (!isToggle(item)) return false;
  const itemPos = $from.before(-1);
  const line = $from.parent;
  const blank = line.content.size === 0;
  if ($from.index(-1) > 0) {
    if (!blank) return false;
    if ($from.after() < $from.end(-1) || (suggesting() && !line.attrs.suggestOp)) return splitKeepingStyles(state, dispatch, view);
    if (dispatch) dispatch(state.tr.split($from.before(), 1, [{ type: nodes.listItem!, attrs: { ...item.attrs, bid: null, toggle: true } }]).scrollIntoView());
    return true;
  }
  const hasBody = item.childCount > 1;
  if (blank ? !hasBody : empty && $from.parentOffset === 0) return false;
  const isOpen = shownOpen(item, openToggles(state));
  if (isOpen) return splitKeepingStyles(state, dispatch, view);
  if (!hasBody) return splitListItem(nodes.listItem!, { toggle: true })(state, dispatch);
  if ($to.pos < $to.end()) {
    const id = item.attrs.bid as string | null;
    return splitKeepingStyles(state, dispatch && (tr => dispatch(openTogglesOn(tr, id ? [id] : []))), view);
  }
  if (dispatch) {
    const tr = state.tr.deleteSelection();
    const at = tr.mapping.map(itemPos + item.nodeSize);
    tr.insert(at, nodes.listItem!.create({ toggle: true }, nodes.paragraph!.create(blockStyleOf(line))));
    dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView());
  }
  return true;
};

const blockStyleOf = (line: PMNode) => Object.fromEntries(Object.entries(line.attrs).filter(([key]) => key !== 'bid' && key !== 'heading' && !key.startsWith('suggest')));
