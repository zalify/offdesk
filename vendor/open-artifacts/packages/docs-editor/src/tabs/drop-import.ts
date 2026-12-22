/**
 * A Markdown, text, Word or PDF file dropped on the doc becomes a new tab, as "Import file…" makes one (same upload,
 * same toasts). Dropped on the text, the editor's drop goes here first: pictures in the same drop go on to the picture
 * upload, and a drop of pictures alone is left to it. Dropped anywhere else on the page, the window takes it, so the
 * browser does not leave the doc to show the file. Only editors import. Text dragged from another web page is rejected
 * with a hint to copy and paste instead.
 */
import { isComposingKey, toast } from '@openartifactsai/ui';
import { Plugin } from 'prosemirror-state';
import { createElement, type ReactNode, useEffect, useState } from 'react';
import { getDocs } from '../app/store.ts';
import { addImageFiles, filesOf } from '../images/upload.ts';
import { stepOpenTab } from './actions.ts';
import { importFiles, isImportable } from './import-file.ts';

export const WEB_DROP_WORDS = 'Text from a web page can\u2019t be dropped here. Copy and paste it instead.';

const canImport = (): boolean => getDocs().writable;

const hasFiles = (data: DataTransfer | null | undefined): boolean => !!data && [...data.types].includes('Files');

/** Whether a non-file drop carries text dragged in from an external web page (rather than an internal ProseMirror drag). */
export function isWebPageTextDrop(data: DataTransfer | null | undefined): boolean {
  if (!data || hasFiles(data)) return false;
  const types = [...data.types];
  if (types.includes('text/uri-list')) return true;
  if (types.includes('text/html')) {
    const html = data.getData('text/html');
    if (html && !html.includes('data-pm-slice')) return true;
  }
  return false;
}

/** The editor's side: a drop on the text with files to import, or web-page text dropped from outside. */
export function dropImportPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDrop(view, event, _slice, moved) {
        if (moved || view.dragging || !canImport()) return false;
        const files = filesOf(event.dataTransfer);
        const imported = files.filter(isImportable);
        if (imported.length) {
          const rest = files.filter(file => !isImportable(file));
          if (rest.length) {
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            addImageFiles(view, rest, at ? at.pos : view.state.selection.to);
          }
          void importFiles(imported);
          return true;
        }
        if (isWebPageTextDrop(event.dataTransfer)) {
          event.preventDefault();
          toast.add({ title: WEB_DROP_WORDS });
          return true;
        }
        return false;
      },
    },
  });
}

function handleDroppedFiles(event: DragEvent): void {
  if (event.defaultPrevented || !hasFiles(event.dataTransfer)) return;
  event.preventDefault();
  if (!canImport()) return;
  const files = filesOf(event.dataTransfer);
  const imported = files.filter(isImportable);
  if (imported.length) void importFiles(imported);
  else if (files.length)
    toast.add({
      title: files.every(file => file.type.startsWith('image/'))
        ? 'To add a picture, drop it on the text.'
        : 'A doc imports Markdown (.md), text (.txt), Word (.docx) or PDF (.pdf) files.',
    });
}

/**
 * The window's side: a drop of files anywhere but the text (the editor answers its own). Files the doc does not import
 * are kept from opening in place of the page.
 */
export function listenForDroppedFiles(target: Window, onDragActive?: (active: boolean) => void): () => void {
  let depth = 0;
  const enter = (event: DragEvent) => {
    if (!hasFiles(event.dataTransfer) || !canImport()) return;
    depth += 1;
    onDragActive?.(true);
  };
  const leave = () => {
    if (depth <= 0) return;
    depth -= 1;
    if (depth === 0) onDragActive?.(false);
  };
  const over = (event: DragEvent) => {
    if (event.defaultPrevented || !hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = canImport() ? 'copy' : 'none';
  };
  const drop = (event: DragEvent) => {
    depth = 0;
    onDragActive?.(false);
    handleDroppedFiles(event);
  };
  target.addEventListener('dragenter', enter);
  target.addEventListener('dragleave', leave);
  target.addEventListener('dragover', over);
  target.addEventListener('drop', drop);
  return () => {
    target.removeEventListener('dragenter', enter);
    target.removeEventListener('dragleave', leave);
    target.removeEventListener('dragover', over);
    target.removeEventListener('drop', drop);
  };
}

/** Listens for files dropped on the page and Ctrl+Shift+PageUp/PageDown tab switches while the doc is open. */
export function DropImportTarget(): ReactNode {
  const [dragging, setDragging] = useState(false);
  useEffect(() => listenForDroppedFiles(window, setDragging), []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isComposingKey(event)) return;
      if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return;
      if (event.key === 'PageDown' || event.key === 'PageUp') {
        if (stepOpenTab(event.key === 'PageDown' ? 1 : -1)) event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  if (!dragging) return null;
  return createElement(
    'div',
    {
      'data-drop-zone': '',
      role: 'region',
      'aria-label': 'Drop into a document',
      className: 'pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-ground/70 p-6 backdrop-blur-[1px]',
    },
    createElement(
      'div',
      {
        className: 'rounded-2xl border-2 border-dashed border-chrome-accent bg-chrome/95 px-6 py-4 text-sm font-medium text-chrome-fg shadow-chrome',
      },
      'Drop files to import into this document',
    ),
  );
}
