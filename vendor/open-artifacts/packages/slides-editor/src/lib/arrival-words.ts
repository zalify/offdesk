import { uiFormat, uiText } from '../i18n/locale.ts';

/** What the editor says when an outline lists slides that have not arrived. */

/** "3 of 8 slides have been added." and who can ask for the rest. */
export function slidesAddedWords(here: number, total: number, canEdit: boolean): string {
  const added = here === 1
    ? uiFormat`1 of ${total} slides has been added.`
    : uiFormat`${here} of ${total} slides have been added.`;
  return `${added} ${canEdit ? uiText('Ask the agent to add the rest.') : uiText('Someone who can edit this presentation can ask the agent to add the rest.')}`;
}

/** The question before a download that would leave slides out. `adding`: the agent is still writing them. */
export function partialDownloadWords(count: number, total: number, adding: boolean): { title: string; message: string; confirm: string } {
  const title = adding ? uiText('The agent is still adding slides') : uiText('Some slides haven\u2019t been added');
  const message = !adding
    ? uiFormat`The download would include only ${count} of ${total} slides.`
    : count === 1
      ? uiFormat`Downloading now would include only 1 of ${total} slides. Download that one now, or wait for the rest, then download again.`
      : uiFormat`Downloading now would include only ${count} of ${total} slides. Download those now, or wait for the rest, then download again.`;
  return { title, message, confirm: uiText('Download anyway') };
}

/** Said in that question once the missing slides arrive. */
export const ALL_SLIDES_ARRIVED = uiText('All the slides have arrived now, so the download will include every one.');
