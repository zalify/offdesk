import type { VideoAgentRequest } from './common.ts';

/** Said when the person asks the agent, from the Captions row, to caption every bit of speech in the film. */
export const CAPTION_THE_EDIT_SAY = 'Add captions to all the speech in this edit';

export function captionTheEditRequest(): VideoAgentRequest {
  return { title: 'Caption the edit', text: `${CAPTION_THE_EDIT_SAY}. Read reference/footage.md, "6. Words on top", and follow it.` };
}
