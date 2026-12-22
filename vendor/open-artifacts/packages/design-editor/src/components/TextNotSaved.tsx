/**
 * What a "change not saved" toast holds when typed words could not be
 * written: the words (cut short, newest first), a button that copies them
 * all, and, while their text is there to edit, one that reopens it with
 * them.
 */

import { uiText } from '../i18n/locale.ts';
import { useState } from 'react';
import { writeClipboardText } from '@openartifactsai/editor-kit';
import { announce } from '../services/announce.ts';
import { session } from '../services/session.ts';
import { EDIT_AGAIN_FAILED } from '../services/text-edit.ts';

/** How much of the words the toast shows. */
const SHOWN_CHARS = 240;

/** The words as the toast shows them: at most {@link SHOWN_CHARS}, not ending inside a character pair. */
export function shownWords(words: string): string {
  if (words.length <= SHOWN_CHARS) return words;
  const last = words.charCodeAt(SHOWN_CHARS - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? SHOWN_CHARS - 1 : SHOWN_CHARS;
  return `${words.slice(0, end)}…`;
}

const BUTTON = 'h-6 rounded-md border border-chrome-line px-2 text-[12px] font-medium text-chrome-fg hover:bg-chrome-hover';

export function TextNotSaved({ words, again }: { words: string[]; again?: () => boolean }) {
  const [status, setStatus] = useState<string | null>(null);
  const tell = (said: string) => {
    setStatus(said);
    announce(said);
  };
  const all = words.join('\n');
  return (
    <span className="flex flex-col gap-2">
      <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{shownWords([...words].reverse().join('\n'))}</span>
      {status !== null ? <span className="text-xs text-chrome-muted">{status}</span> : null}
      <span className="flex flex-wrap gap-2">
        <button
          type="button"
          className={BUTTON}
          onClick={() => {
            writeClipboardText(all, session().shell).then(
              () => tell(uiText('Copied')),
              () => tell(uiText('Couldn\u2019t copy the text.')),
            );
          }}
        >
          {uiText("Copy text")}
        </button>
        {again ? (
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              if (again()) setStatus(null);
              else tell(EDIT_AGAIN_FAILED);
            }}
          >
            {uiText("Edit again")}
          </button>
        ) : null}
      </span>
    </span>
  );
}
