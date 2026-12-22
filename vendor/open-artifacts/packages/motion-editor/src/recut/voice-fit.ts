/** Whether the voiceover still fits the scenes after a change of length: a line may run this far past its scene's end. */
export const VOICE_FIT_SLACK = 0.05;

interface PlayedLine {
  at: number;
  dur: number;
}

interface PlayedPart {
  playStart: number;
  playDur: number;
}

/** How many lines run past the end of the film, or past the end of the scene they start in. */
export function voiceLinesPastScenes(lines: readonly PlayedLine[], parts: readonly PlayedPart[]): number {
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (first === undefined || last === undefined) return 0;
  const ends = (line: PlayedLine, part: PlayedPart): boolean => line.at + line.dur > part.playStart + part.playDur + VOICE_FIT_SLACK;
  const pastFilm = lines.filter((line) => ends(line, last)).length;
  const pastScene = lines.filter((line) => {
    const part = parts.findLast((each) => each.playStart <= line.at + VOICE_FIT_SLACK) ?? first;
    return ends(line, part);
  }).length;
  return pastFilm + pastScene;
}

/**
 * The least length the scene `part` may play over and keep its voiceover: each line starting in it keeps its place as a
 * share of the scene and its own length, so it must still end before the scene does. 0 when no line needs more.
 */
export function voiceFloor(lines: readonly PlayedLine[], part: PlayedPart): number {
  let floor = 0;
  for (const line of lines) {
    const share = (line.at - part.playStart) / part.playDur;
    if (share < 0 || share >= 1) continue;
    floor = Math.max(floor, Math.max(0, line.dur - VOICE_FIT_SLACK) / (1 - share));
  }
  return floor;
}
