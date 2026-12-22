/** The page can localize built-in control labels. Values, file paths and
 * labels supplied by the caller are never passed through the dictionary. */
import { createContext, useContext } from 'react';

export type { ControlLabels } from './control-text.ts';
import { plainControlLabels, type ControlLabels } from './control-text.ts';

export const ControlLanguage = createContext<ControlLabels>(plainControlLabels);

export function useControlLabels(): ControlLabels {
  return useContext(ControlLanguage);
}
