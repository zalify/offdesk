/** The requests the page itself sends: go on, finalize, delete a scene, fit an added video, make it again in another shape, fix an error. */

import {
  REQUEST_LIMITS,
  addedVideoRequest,
  clipRequestWords,
  continueFaultsText,
  continueRequest,
  partSceneId,
  deleteSceneRequest,
  finalizeRequest,
  shapeRequest,
  wrapUntrusted,
  type FilmShape,
  type VideoAgentRequest,
} from '@openartifactsai/motion-core';
import { useFilm, type StageProblem } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { sendAgentRequest, type RequestOutcome } from './send.ts';
import { ERROR_LABEL, FIX_ERROR_TITLE, SAY_ADDED_VIDEO, SAY_CONTINUE, SAY_FINALIZE, errorWhere, fixErrorText } from './words.ts';

/** Go on with the scenes still to make; `left`: their numbers, from 1. Why those that failed did goes with it. */
export async function askContinue(left: readonly number[]): Promise<RequestOutcome> {
  useWorking.getState().setAsked('continue');
  const film = useFilm.getState();
  const parts = film.clock?.parts ?? null;
  const played = parts === null ? null : new Set(parts.flatMap((part) => partSceneId(part) ?? []));
  const faults = continueFaultsText(film.meta?.scenes ?? null, played, left);
  const outcome = await sendAgentRequest(continueRequest(left.map(String), faults), { say: SAY_CONTINUE });
  if (outcome !== 'sent') useWorking.getState().setAsked(null);
  return outcome;
}

export async function askFinalize(): Promise<RequestOutcome> {
  useWorking.getState().setAsked('finalize');
  const outcome = await sendAgentRequest(finalizeRequest(), { say: SAY_FINALIZE });
  if (outcome !== 'sent') useWorking.getState().setAsked(null);
  return outcome;
}

/** Take scene `scene` (from 1) out of a film of `count` scenes. */
export function askDeleteScene(scene: number, count: number): Promise<RequestOutcome> {
  return sendAgentRequest(deleteSceneRequest(scene, count));
}

/** Work the video just added (scene `scene`, from 1) into the film, or build one around it when it is all there is. */
export function askFitVideo(scene: number, blank: boolean): Promise<RequestOutcome> {
  return sendAgentRequest(addedVideoRequest(scene, blank), { say: SAY_ADDED_VIDEO });
}

export function askShape(shape: FilmShape): Promise<RequestOutcome> {
  return sendAgentRequest(shapeRequest(shape));
}

/** The error's words come from the film's code, so they go fenced as data. */
export function fixErrorRequest(problem: StageProblem): VideoAgentRequest {
  const at = problem.at === null ? null : formatPlaybackTime(problem.at);
  const message = clipRequestWords(problem.message, REQUEST_LIMITS.selection);
  return {
    title: FIX_ERROR_TITLE,
    text: `${fixErrorText(errorWhere(problem.phase), at)}\n\n${wrapUntrusted(ERROR_LABEL, message)}`,
    context: { phase: problem.phase, ...(problem.at !== null ? { at: Math.round(problem.at * 100) / 100 } : {}) },
  };
}

export function askFixError(problem: StageProblem): Promise<RequestOutcome> {
  return sendAgentRequest(fixErrorRequest(problem));
}
