/** When the agent's changes light the cards and are revealed on the stage. Pure. */

/** How many of the scenes the agent changed are lit at once. */
export const MOST_AIMED = 3;
/** `changed` added to `aimed`, latest last, at most {@link MOST_AIMED}. */
export function aimAfter(aimed: readonly string[], changed: readonly string[]): string[] {
  const kept = aimed.filter((id) => !changed.includes(id));
  return [...kept, ...changed].slice(-MOST_AIMED);
}

export interface StageLandInputs {
  /** The scene on show is one the change touched. */
  onShow: boolean;
  playing: boolean;
  ready: boolean;
  hidden: boolean;
  busyHands: boolean;
  lessMotion: boolean;
  /** The GPU canvas can draw. */
  gpu: boolean;
  /** The film lays a video or a face over its scenes, which a still cannot hold. */
  moving: boolean;
}

/** Whether the agent's change is revealed on the stage. */
export const stageMayLand = (inputs: StageLandInputs): boolean =>
  inputs.onShow && !inputs.playing && inputs.ready && !inputs.hidden && !inputs.busyHands && !inputs.lessMotion && inputs.gpu && !inputs.moving;
