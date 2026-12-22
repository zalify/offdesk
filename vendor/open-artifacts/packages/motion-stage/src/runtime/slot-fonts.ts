import { REFACED_MODULE, SCENES_MODULE, parseJsonRecord, readRefacedSlotValues, readSlotFontFiles, slotFontWeights } from '@openartifactsai/motion-core';
import type { StageModule } from '../protocol.ts';
import type { SlotFamilyFaces, StackName } from './fonts.ts';

/**
 * The families a film lists its own font files for, in the slots of `fonts` in scenes.json, with only the files it
 * holds (`urlOf` is null for one it lacks). A slot a person picked a typeface for on the page shows that pick instead.
 * `upright`: italic files whose stand-in is upright.
 */
export function slotFamilies(
  modules: readonly StageModule[],
  urlOf: (file: string) => string | null,
  upright: ReadonlySet<string> = new Set(),
): Partial<Record<StackName, SlotFamilyFaces>> {
  const textOf = (name: string): string | undefined => modules.find((module) => module.name === name)?.text;
  const lists = readSlotFontFiles(parseJsonRecord(textOf(SCENES_MODULE))?.fonts);
  const picks = readRefacedSlotValues(textOf(REFACED_MODULE));
  const out: Partial<Record<StackName, SlotFamilyFaces>> = {};
  for (const [slot, family] of Object.entries(lists) as Array<[StackName, NonNullable<(typeof lists)[StackName]>]>) {
    if (picks[slot] !== undefined) continue;
    const held = family.files.flatMap((listed) => {
      const url = urlOf(listed.file);
      // An italic file drawn from an upright stand-in is declared upright, so the browser slants it.
      const file = upright.has(listed.file) ? { ...listed, style: 'normal' as const } : listed;
      return url === null ? [] : [{ file, url }];
    });
    if (held.length === 0) continue;
    const weights = slotFontWeights(held.map(({ file }) => file));
    out[slot] = {
      family: family.family,
      faces: held.map(({ file, url }) => ({ url, style: file.style, weight: weights.get(file.file) ?? `${file.holds[0]} ${file.holds[1]}` })),
    };
  }
  return out;
}
