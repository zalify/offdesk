import { buildVideoViewContext, playSeconds, type PickedEntry, type VideoViewContext, type VideoViewMode } from '@openartifactsai/motion-core';

export interface ViewInputs {
  panel: string | null;
  time: number;
  playing: boolean;
  /** The scene at the playhead; null when the part there has no id (a film without a list of scenes). */
  sceneKey: string | null;
  /** The part at the playhead as played, from 1, of how many; null before the film has a clock. */
  place: { number: number; count: number } | null;
  /** The playhead in the film's own seconds. */
  filmTime: number | null;
  picks: { entries: PickedEntry[]; box: { x: number; y: number; w: number; h: number } | null; highlight?: { words: string; at: number } | null };
  dirty: boolean;
  handEditRecords: readonly string[];
  versions?: { most: number; list: readonly string[]; version: string | null };
  ratios?: boolean;
  ratio?: string | null;
  /** The timeline has its Music row, where a variation of the music is picked. */
  music?: boolean;
  pages?: boolean;
  /** Editing surfaces the current viewer can use. */
  editing?: { record: boolean; controls: boolean; looks?: boolean };
}

/** The mode a panel puts the page in: Export is `export`, any other panel `tweaks`, none `player`. */
export function viewMode(panel: string | null): VideoViewMode {
  if (panel === null) return 'player';
  return panel === 'export' ? 'export' : 'tweaks';
}

/** The context to publish; the playhead's place only while paused (it means little mid-play). */
export function videoViewContext(inputs: ViewInputs): VideoViewContext {
  const context = buildVideoViewContext({
    mode: viewMode(inputs.panel),
    dirty: inputs.dirty,
    selected: inputs.picks.entries.map((entry) => entry.id),
    handEditRecords: inputs.handEditRecords,
    ...(inputs.playing ? {} : { at: playSeconds(inputs.time) }),
    ...(inputs.place !== null ? { scene: inputs.sceneKey, sceneNumber: inputs.place.number, sceneCount: inputs.place.count } : {}),
    ...(inputs.playing ? { playing: true } : inputs.filmTime === null ? {} : { atMs: inputs.filmTime * 1000 }),
    ...(inputs.picks.entries.length > 0 ? { selection: inputs.picks.entries, box: inputs.picks.box, highlight: inputs.picks.highlight ?? null } : {}),
    ...(inputs.versions !== undefined ? { versions: inputs.versions } : {}),
    ...(inputs.ratios === true ? { ratios: true, ratio: inputs.ratio ?? null } : {}),
    ...(inputs.music === true ? { music: true } : {}),
  });
  if (inputs.versions && inputs.pages) context['pages'] = 'on';
  if (inputs.editing) {
    if (inputs.editing.controls) context['controls'] = 'on';
    if (inputs.editing.record) context['record'] = 'on';
    if (inputs.editing.looks) context['looks'] = 'on';
  }
  return context;
}
