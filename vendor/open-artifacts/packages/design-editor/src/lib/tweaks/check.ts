/**
 * Element tweaks: reading a tweak in full. Its structure is shaped
 * (lib/tweaks/recipe.ts), then every formula is tried with its defaults and
 * with each preset, so a tweak that would fail never reaches the canvas.
 */

import { budget } from './formula.ts';
import { drawLayer, layerBleed } from './draw.ts';
import { DEFAULT_BOX, evaluateStyles, toolScope } from './styles.ts';
import { MAX_TOOLS, RecipeError, settleValues, shapeRecipe, type AppliedTool, type Recipe } from './recipe.ts';

/** Tries a tweak's formulas; throws when any fails. */
function tryRecipe(recipe: Recipe): void {
  const work = budget(240_000);
  const sets = [settleValues(recipe.controls, {}), ...recipe.presets.map((preset) => preset.values)];
  for (const values of sets) {
    const tool: AppliedTool = { recipe, values };
    evaluateStyles(recipe.self, toolScope(tool, { i: 0, n: 1 }, DEFAULT_BOX, work, true), work, true);
    evaluateStyles(recipe.each, toolScope(tool, { i: 1, n: 3 }, DEFAULT_BOX, work, true), work, true);
    evaluateStyles(recipe.letter, toolScope(tool, { i: 1, n: 3, word: 0 }, DEFAULT_BOX, work, true), work, true);
    for (const layer of recipe.layers) {
      const scope = toolScope(tool, { i: 0, n: 1 }, DEFAULT_BOX, work, true);
      evaluateStyles(layer.style, scope, work, true);
      drawLayer(layer, scope, DEFAULT_BOX, layerBleed(layer, false), work);
    }
  }
}

/** A tweak as written, or `null` when it can't be used. */
export function readRecipe(input: unknown): Recipe | null {
  try {
    const recipe = shapeRecipe(input);
    tryRecipe(recipe);
    return recipe;
  } catch (error) {
    if (error instanceof RecipeError || error instanceof Error) return null;
    throw error;
  }
}

/** Why a tweak can't be used, or `null` when it can (for messages and tests). */
export function recipeProblem(input: unknown): string | null {
  try {
    tryRecipe(shapeRecipe(input));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Read lists, by their text: the same attribute is read once. */
const toolLists = new Map<string, { tools: AppliedTool[]; whole: boolean }>();

/**
 * The tweaks on an element (`data-tools`): the first four that can be used,
 * with their values settled. `whole` when every entry could be used.
 */
export function readTools(text: string | undefined): { tools: AppliedTool[]; whole: boolean } {
  if (!text) return { tools: [], whole: true };
  const known = toolLists.get(text);
  if (known) return known;
  let read: { tools: AppliedTool[]; whole: boolean } = { tools: [], whole: false };
  if (text.length <= 96_000) {
    try {
      const raw = JSON.parse(text) as unknown;
      if (Array.isArray(raw)) {
        const tools: AppliedTool[] = [];
        for (const entry of raw.slice(0, MAX_TOOLS)) {
          const recipe = readRecipe((entry as { recipe?: unknown } | null)?.recipe);
          if (recipe) tools.push({ recipe, values: settleValues(recipe.controls, (entry as { values?: unknown }).values) });
        }
        read = { tools, whole: tools.length === raw.length };
      }
    } catch {
      // Not JSON: no tweaks.
    }
  }
  if (toolLists.size > 200) toolLists.clear();
  toolLists.set(text, read);
  return read;
}

/** A list of tweaks (the agent's answer, the kept ones): up to `limit` that can be used. A single tweak counts as a list of one. */
export function readOffers(text: string | undefined | null, limit: number): Recipe[] {
  if (!text) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  return list
    .slice(0, limit)
    .map(readRecipe)
    .filter((recipe): recipe is Recipe => recipe !== null);
}
