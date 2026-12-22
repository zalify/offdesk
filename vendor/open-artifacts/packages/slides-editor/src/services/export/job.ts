/**
 * What every exporter receives: the slides to write (already filtered),
 * the capture context, the notes collector and progress reporting.
 */

import { isSoundFile, videoThumbnailUrl, type ImageNode, type Slide, type SlideNode } from '@openartifactsai/slides-core';
import type { CaptureContext } from '../capture.ts';
import type { ExportNotes } from './notes.ts';

/** A slide to export, with its number in the deck (1-based, counting every slide). */
export interface ExportSlide {
  slide: Slide;
  number: number;
}

/** One export run. */
export interface ExportJob {
  /** The deck title as shown. */
  title: string;
  slides: ExportSlide[];
  capture: CaptureContext;
  notes: ExportNotes;
  /** Marks the slide being worked on: notes raised by capture callbacks attach to it. */
  begin(number: number): void;
  /** Reports how many slides are finished. */
  progress(done: number): void;
}

/** Calls `visit` for every node of a slide, depth first in source order. */
export function forEachNode(slide: Slide, visit: (node: SlideNode) => void): void {
  const walk = (nodes: readonly SlideNode[]): void => {
    for (const node of nodes) {
      visit(node);
      if (node.kind === 'box') walk(node.children);
    }
  };
  walk(slide.children);
}

/** In-flow reveals and build effects on pinned objects become static. */
export function hasBuilds(slide: Slide): boolean {
  return !!slide.motion?.fragments.length || slide.children.some(child => child.buildIn || child.buildOut || (child.timing && child.timing !== 'none'));
}

/** The video frames of a slide. */
export function videoFrames(slide: Slide): ImageNode[] {
  const out: ImageNode[] = [];
  forEachNode(slide, (node) => {
    if (node.kind === 'image' && node.video) out.push(node);
  });
  return out;
}

/** A soundtrack has no playable content in a still picture or a PowerPoint poster. */
export function noteStill(notes: ExportNotes, number: number, frame: ImageNode, poster: boolean): void {
  notes.add(isSoundFile(frame.video?.src) ? 'sound' : poster ? 'video' : 'videoMissing', number);
}

/** Pictures of a clip use its poster. */
export function noteStills(job: ExportJob, entry: ExportSlide): void {
  for (const frame of videoFrames(entry.slide)) {
    const poster = frame.src || (frame.video?.link ? videoThumbnailUrl(frame.video.link) : null);
    noteStill(job.notes, entry.number, frame, Boolean(poster));
  }
}

/** Gives the page a moment to paint and handle input between slides. */
export function breathe(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
