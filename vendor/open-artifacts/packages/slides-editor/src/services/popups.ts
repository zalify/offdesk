/**
 * Same-origin pop-ups a show draws into (the speaker notes, the show
 * window): a fresh document with the editor's styles, the slide styles and
 * the page's theme, and one element the show renders into through a portal.
 */

import { installSlideStyles } from '../render/css.ts';

/** Head elements carried over to a pop-up. */
export const COPIED_HEAD = 'style, link[rel="stylesheet"]';

const ROOT_ID = 'open-artifacts-popup-root';

/** A pop-up's look and place. */
export interface PopupSpec {
  /** The window's name (a second open with the same name reuses it). */
  name: string;
  /** `window.open` features (size). */
  features: string;
  title: string;
  /** Classes of the document's body. */
  bodyClass: string;
}

/** Opens (or reuses) a pop-up and prepares its document. Null when the browser blocked it. */
export function openPopup(spec: PopupSpec): Window | null {
  const popup = window.open('', spec.name, spec.features);
  if (!popup) return null;
  const doc = popup.document;
  // Start from a clean document (a reused pop-up keeps its old content).
  doc.head.replaceChildren();
  doc.body.replaceChildren();
  const meta = doc.createElement('meta');
  meta.setAttribute('charset', 'utf-8');
  doc.head.appendChild(meta);
  // After the head is cleared: the title lives in it.
  doc.title = spec.title;
  for (const el of document.head.querySelectorAll(COPIED_HEAD)) doc.head.appendChild(doc.importNode(el, true));
  installSlideStyles(doc);
  const theme = document.documentElement.getAttribute('data-theme');
  if (theme) doc.documentElement.setAttribute('data-theme', theme);
  else doc.documentElement.removeAttribute('data-theme');
  doc.body.className = spec.bodyClass;
  const root = doc.createElement('div');
  root.id = ROOT_ID;
  root.className = 'h-screen';
  doc.body.appendChild(root);
  return popup;
}

/** The element a prepared pop-up's content renders into. */
export function popupRoot(popup: Window): HTMLElement | null {
  return popup.document.getElementById(ROOT_ID);
}
