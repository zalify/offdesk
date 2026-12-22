/**
 * Whether the board's comment pins show outside comment mode. The Shell's
 * Show / Hide comment pins changes it (`comment_pins`), and this browser
 * remembers it for the board. In comment mode every pin shows.
 */

import { createPinChoice } from '@openartifactsai/editor-kit';
import { boardScope } from '../services/storage-scope.ts';

export const { usePinsChoice, loadPinsChoice, pinsChoiceWord, setPinsHidden } =
  createPinChoice(() => `wb-pins-hidden:${boardScope()}`);
