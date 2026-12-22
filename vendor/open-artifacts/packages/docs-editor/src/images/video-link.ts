/**
 * YouTube videos by their link: the dialog that adds one or changes its link, and a link pasted on a line of its own,
 * which becomes its video once YouTube has said what it is. Undo brings the pasted link back.
 */
import { hostedVideoAttrs, hostedVideoOf, youtubeLinkOf } from '@openartifactsai/docs-core';
import { announce } from '@openartifactsai/editor-kit';
import { closeHistory } from 'prosemirror-history';
import { NodeSelection, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { currentView, useEditor } from '../editor/format.ts';
import { schema } from '../editor/schema.ts';
import { suggestingNow } from '../suggest/mode.ts';
import { showNotice } from '../suggest/store.ts';
import { REFUSALS, UPLOADED } from '../suggest/typing.ts';
import { findTarget } from './actions.ts';
import { type ImageTarget, setImages } from './store.ts';
import { inlinePlace, insertMediaAt } from './upload.ts';
import { lookUpVideo, type VideoLookup } from './video-title.ts';

const { nodes } = schema;

/** What the dialog says of a link it didn't take. */
export const LINK_WORDS = {
  add: 'No video added. Try again with the share link of a single video on YouTube.',
  change: 'The link wasn’t changed. Try again with the share link of a single video on YouTube.',
  private: 'This video is private, or its owner doesn’t let it play on other sites. Try another one.',
  gone: 'The link wasn’t changed. The video was changed or deleted.',
} as const;

/** Opens the dialog: for the video `target`, or for a new one at the caret. */
export function openVideoLink(target: ImageTarget | null = null): void {
  const tab = useEditor.getState().tab;
  if (!tab) return;
  const found = target ? findTarget(target) : null;
  if (target && !found) return;
  setImages({ link: { tab, target, url: hostedVideoOf(found?.node.attrs)?.url ?? '' } });
}

/** The words for a lookup that says the video can't be shown; null when it may go in. */
export function refusalWords(lookup: VideoLookup | null, changing: boolean): string | null {
  if (!lookup || !('refused' in lookup)) return null;
  return lookup.refused === 'private' ? LINK_WORDS.private : changing ? LINK_WORDS.change : LINK_WORDS.add;
}

/** Puts the video in at the caret of `tab`, as a suggestion in Suggesting; false when it did not go in. */
export function addVideoLink(tab: string, url: string, title: string): boolean {
  const view = currentView();
  const attrs = hostedVideoAttrs(url, title);
  if (!view || view.isDestroyed || !view.editable || !attrs || useEditor.getState().tab !== tab) return false;
  const before = view.state.doc;
  const suggesting = suggestingNow();
  const { $to } = view.state.selection;
  if (suggesting && (!$to.parent.inlineContent || $to.parent.type === nodes.codeBlock)) {
    showNotice(REFUSALS.notYet);
    return false;
  }
  const tr = suggesting ? view.state.tr.setMeta(UPLOADED, true) : view.state.tr;
  insertMediaAt(tr, suggesting ? tr.selection.to : inlinePlace(tr), nodes.media!.create(attrs));
  // The page scrolls to the caret only while it has the keyboard, which the dialog still had.
  view.focus();
  view.dispatch(tr.scrollIntoView());
  if (view.state.doc.eq(before)) return false;
  announce('Video added');
  return true;
}

/** Gives the video `target` another link, keeping its size and place; false when it is gone. */
export function changeVideoLink(target: ImageTarget, url: string, title: string): boolean {
  const found = findTarget(target);
  const attrs = hostedVideoAttrs(url, title);
  if (!found || !attrs) return false;
  const { view, node, pos } = found;
  const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, alt: null, ...attrs });
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  const before = view.state.doc;
  view.dispatch(tr);
  view.focus();
  if (!view.state.doc.eq(before)) announce('Video link changed');
  return true;
}

// ---- a link pasted on a line of its own -------------------------------------------------------------------------

/** The line each pasted link waiting for its title is on, by the link's serial; moved along with every edit. */
const waiting = new PluginKey<ReadonlyMap<number, number>>('video-links');
let serial = 0;

export function videoLinkPlugin(): Plugin {
  /** ⇧ held: ⇧⌘V pastes the words alone. */
  let plain = false;
  return new Plugin<ReadonlyMap<number, number>>({
    key: waiting,
    state: {
      init: () => new Map(),
      apply(tr, before) {
        const change = tr.getMeta(waiting) as { add?: [number, number]; drop?: number } | undefined;
        if (!change && (!tr.docChanged || !before.size)) return before;
        const after = new Map<number, number>();
        for (const [id, pos] of before) {
          const moved = tr.mapping.mapResult(pos);
          if (id !== change?.drop && !moved.deletedAcross) after.set(id, moved.pos);
        }
        if (change?.add) after.set(...change.add);
        return after;
      },
    },
    props: {
      handleDOMEvents: {
        keydown: (_view, event) => {
          plain = event.shiftKey;
          return false;
        },
        keyup: (_view, event) => {
          plain = event.shiftKey;
          return false;
        },
      },
      handlePaste(view, event) {
        const { selection } = view.state;
        const { $from, empty } = selection;
        if (plain || !view.editable || suggestingNow() || !empty || $from.parent.type !== nodes.paragraph || $from.parent.content.size) return false;
        if (event.clipboardData?.files.length) return false;
        const text = event.clipboardData?.getData('text/plain').trim() ?? '';
        // Only a whole address: "youtu.be/…" typed in a sentence stays words.
        const link = /^https?:\/\/\S+$/i.test(text) ? youtubeLinkOf(text) : null;
        if (!link) return false;
        const id = ++serial;
        const { tr } = view.state;
        tr.insertText(text).addMark($from.pos, $from.pos + text.length, schema.marks.link!.create({ href: link.url }));
        tr.setMeta(waiting, { add: [id, $from.pos] });
        view.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
        void lookUpVideo(link.url).then(lookup => showPasted(view, id, text, link.url, lookup));
        return true;
      },
    },
  });
}

/** Puts the video where its pasted link is, when the line still holds just that link. */
function showPasted(view: EditorView, id: number, text: string, url: string, lookup: VideoLookup | null): void {
  if (view.isDestroyed) return;
  const pos = waiting.getState(view.state)?.get(id);
  if (pos === undefined) return;
  const done = view.state.tr.setMeta(waiting, { drop: id });
  const attrs = lookup && 'title' in lookup ? hostedVideoAttrs(url, lookup.title) : null;
  const $pos = view.state.doc.resolve(pos);
  if (!attrs || !view.editable || suggestingNow() || view.composing || $pos.parent.type !== nodes.paragraph || $pos.parent.textContent !== text || $pos.parent.content.size !== text.length) {
    view.dispatch(done);
    return;
  }
  const from = $pos.start();
  const { selection } = view.state;
  const caretHere = selection.from >= from && selection.to <= $pos.end();
  closeHistory(done).replaceWith(from, $pos.end(), nodes.media!.create(attrs));
  if (caretHere) done.setSelection(TextSelection.create(done.doc, from + 1)).scrollIntoView();
  view.dispatch(done);
  announce('Video added');
}
