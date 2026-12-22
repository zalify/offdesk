/**
 * The editor's side of pictures and videos: upload boxes, files pasted or dropped into the text, Enter into a selected
 * picture's bar or a video's controls, a double-click to show a picture larger and a right-click for its menu.
 */
import { announce } from '@openartifactsai/editor-kit';
import { NodeSelection, Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useEditor } from '../editor/format.ts';
import { canViewLarger, openPictureMenu, pictureTarget, viewLarger } from './actions.ts';
import { pagePoint } from '../tables/store.ts';
import type { ImageTarget } from './store.ts';
import { IMAGE_TYPES, showsVideo, VIDEO_TYPES } from './geometry.ts';
import { pendingPlugin } from './pending.ts';
import { addImageFiles, canAddImages, filesOf } from './upload.ts';
import { videoLinkPlugin } from './video-link.ts';
import { focusPlayer } from './video-player.ts';

/** True when pasted HTML says more than the picture beside it (an office app puts both on the clipboard). */
function htmlHasText(html: string): boolean {
  if (!html.trim()) return false;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent ?? '').replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '') !== '';
}

const isMedia = (file: File) => IMAGE_TYPES.has(file.type.toLowerCase()) || VIDEO_TYPES.has(file.type.toLowerCase());

function filesPlugin(): Plugin {
  return new Plugin({
    props: {
      handlePaste(view, event) {
        const files = filesOf(event.clipboardData);
        if (!files.length || !canAddImages()) return false;
        // Words copied with a picture of them (from a sheet, a slide) paste as words; files alone are added or refused by name.
        if ((files.every(isMedia) || !files.some(isMedia)) && htmlHasText(event.clipboardData?.getData('text/html') ?? '')) return false;
        event.preventDefault();
        return addImageFiles(view, files);
      },
      handleDrop(view, event, _slice, moved) {
        if (moved || view.dragging) return false;
        const files = filesOf(event.dataTransfer);
        if (!files.length || !canAddImages()) return false;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        event.preventDefault();
        return addImageFiles(view, files, at ? at.pos : view.state.selection.to);
      },
    },
  });
}

/** Said when a picture or a video is selected. */
export const MEDIA_SELECTED = { image: 'Image selected', video: 'Video selected, press Enter to move into its controls' };

/** Enter on a selected picture moves into its bar's controls, on a video into the video's own; selecting one says so. */
function enterBarPlugin(): Plugin {
  return new Plugin({
    view: () => ({
      update(view, previous) {
        const { selection } = view.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'media') return;
        if (previous.selection instanceof NodeSelection && previous.selection.from === selection.from) return;
        announce(showsVideo(selection.node.attrs) ? MEDIA_SELECTED.video : MEDIA_SELECTED.image);
      },
    }),
    props: {
      handleKeyDown(view, event) {
        if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
        const { selection } = view.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'media') return false;
        if (showsVideo(selection.node.attrs) && focusPlayer(view.nodeDOM(selection.from) as Element | null)) {
          event.preventDefault();
          return true;
        }
        const control = view.dom.ownerDocument.querySelector<HTMLElement>('[data-image-bar] button:not([disabled])');
        if (!control) return false;
        event.preventDefault();
        control.focus();
        return true;
      },
    },
  });
}

/** The picture an event landed on, in the shown tab. */
function pointedPicture(view: EditorView, event: Event): ImageTarget | null {
  const tab = useEditor.getState().tab;
  const element = event.target instanceof Element ? event.target.closest<HTMLElement>('.doc-media') : null;
  return tab && element && view.dom.contains(element) ? pictureTarget(view, tab, element) : null;
}

/** A double-click shows the picture larger; a right-click on one in editable text selects it and opens its menu there. */
function pictureClicksPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        dblclick(view, event) {
          if (event.button !== 0 || !(event.target instanceof HTMLImageElement)) return false;
          const picture = pointedPicture(view, event);
          if (!picture || !canViewLarger(view.state.doc.nodeAt(picture.pos))) return false;
          event.preventDefault();
          viewLarger(picture);
          return true;
        },
        contextmenu(view, event) {
          const picture = view.editable ? pointedPicture(view, event) : null;
          const at = picture ? pagePoint(view.dom, event.clientX, event.clientY) : null;
          if (!picture || !at) return false;
          event.preventDefault();
          openPictureMenu(view, picture, at);
          return true;
        },
      },
    },
  });
}

export function imagePlugins(): Plugin[] {
  return [pendingPlugin(), filesPlugin(), videoLinkPlugin(), enterBarPlugin(), pictureClicksPlugin()];
}
