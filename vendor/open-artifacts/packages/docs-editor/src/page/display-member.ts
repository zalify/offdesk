/** The call that sets (or clears when null) one key of the doc's display record. */
import type { DocJson, DocMember } from '@openartifactsai/runtime/doc-api';
import type { DocDisplay } from '../app/store.ts';

/** Converts a typed display value into a plain `DocJson` payload. */
export function displayJson(value: DocDisplay[keyof DocDisplay]): DocJson {
  if (value === null || typeof value === 'string') return value;
  const { colors, dark, styles, ...identity } = value;
  return {
    ...identity,
    ...(colors && { colors: { ...colors } }),
    ...(dark && { dark: { ...dark } }),
    ...(styles && { styles: Object.fromEntries(Object.entries(styles).map(([key, spec]) => [key, { ...spec }])) }),
  };
}

export const displayMember = <K extends keyof DocDisplay>(key: K, value: DocDisplay[K]): DocMember => ({
  verb: 'update',
  object: 'project',
  payload: {
    kind: 'patch',
    patch: value === null ? [{ op: 'delete', path: ['display', key] }] : [{ op: 'set', path: ['display', key], value: displayJson(value) }],
  },
});
