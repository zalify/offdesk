import { subtitleSamples, type SubtitleSample } from '@openartifactsai/motion-export';
import type { StageMeta } from '@openartifactsai/motion-stage';
import type { ExportState } from './store.ts';
import type { FrameSelection } from './frame-source.ts';

export type CaptionChoice = 'picture' | 'track' | 'off';
export interface MovieSelection {
  scene: number | null;
  captions: CaptionChoice;
}

export function sceneChoices(meta: Pick<StageMeta, 'parts'>, duration: number) {
  const { parts } = meta;
  if (parts.length < 2) return [];
  return parts.map((part, index) => ({
    number: index + 1,
    label: part.label,
    from: part.p0,
    to: parts[index + 1]?.p0 ?? Math.max(part.p0 + part.dur, duration),
  }));
}

/** Only files made from frames can use a single scene. A different format never silently loses the words. */
export function frameSelection(meta: StageMeta, duration: number, state: Pick<ExportState, 'format' | 'scene' | 'captions'>): FrameSelection {
  const { scene, format, captions } = state;
  if (format === 'html' || format === 'zip') return {};
  const excerpt = scene === null ? undefined : sceneChoices(meta, duration)[scene - 1];
  const on = captions === 'picture' || (captions === 'track' && format !== 'video');
  return { captions: on, ...(excerpt ? { excerpt } : {}) };
}

export function selectedWords(meta: StageMeta, duration: number, selection: FrameSelection): SubtitleSample[] {
  return subtitleSamples(meta.captionCues ?? [], selection.excerpt?.from ?? 0, selection.excerpt?.to ?? duration, meta.speed);
}
