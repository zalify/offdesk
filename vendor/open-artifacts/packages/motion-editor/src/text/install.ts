import { createElement } from 'react';
import { registerStageOverlay } from '../player/overlays.ts';
import { TypeOnPicture } from './TypeOnPicture.tsx';
import { watchTypedComments } from './typed-comment.ts';
import { watchTyping } from './typing.ts';
import { watchTypingKeys } from './typing-keys.ts';
import { startTextWatch } from './watch.ts';
import { WordOverlay } from './WordOverlay.tsx';

/** The stage's text reports and the buttons over retypable words. */
export function installText(): () => void {
  const stopOverlay = registerStageOverlay({ id: 'text', order: 20, render: (context) => createElement(WordOverlay, context) });
  const stopTypingOverlay = registerStageOverlay({ id: 'typing', order: 21, render: (context) => createElement(TypeOnPicture, context) });
  const stopWatch = startTextWatch();
  const stopTyping = watchTyping();
  const stopKeys = watchTypingKeys();
  const stopComments = watchTypedComments();
  return () => {
    stopComments();
    stopKeys();
    stopTyping();
    stopWatch();
    stopTypingOverlay();
    stopOverlay();
  };
}
