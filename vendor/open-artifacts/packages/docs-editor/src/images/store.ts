/** What the picture tools have open: crop mode, the alt text and video link dialogs, the picture viewer and the picture's menu. */
import { create } from 'zustand';
import type { CropRect } from './geometry.ts';

/** The picture or video a tool works on: its tab, where it is, and its stored file or its page on YouTube (to tell it is still the same one). */
export interface ImageTarget {
  tab: string;
  pos: number;
  blob: unknown;
}

export interface CropSession extends ImageTarget {
  /** The whole picture's URL and pixel size. */
  src: string;
  natural: { w: number; h: number };
  /** The whole picture's box while cropping, against the page. */
  frame: { left: number; top: number; width: number; height: number };
  /** The crop when crop mode began. */
  entry: CropRect;
  /** The crop being set. */
  rect: CropRect;
  /** The whole picture's file, when the one shown was cut from it by an earlier crop. */
  from?: string;
}

/** A picture shown larger: its address once it is ready (cut to its crop), and how wide it is in the text. */
export interface PictureView extends ImageTarget {
  src: string | null;
  alt: string;
  shownWidth: number;
  /** An address made for the viewer, given back when it closes. */
  made: boolean;
}

interface ImagesState {
  crop: CropSession | null;
  alt: (ImageTarget & { text: string }) | null;
  view: PictureView | null;
  /** The video link dialog: for the video `target`, or for a new one at the caret of `tab`. */
  link: { tab: string; target: ImageTarget | null; url: string } | null;
  /** A right-click asked for this picture's menu at a point of the page; the bar over it opens the menu there and clears this. */
  menuFor: (ImageTarget & { left: number; top: number }) | null;
}

export const useImages = create<ImagesState>(() => ({ crop: null, alt: null, view: null, link: null, menuFor: null }));
export const setImages = useImages.setState;
export const getImages = useImages.getState;
