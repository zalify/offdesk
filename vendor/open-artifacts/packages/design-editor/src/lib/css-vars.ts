import { uiFormat } from '../i18n/locale.ts';
/**
 * Values written with CSS variables, as the properties panel shows them:
 * the value the element ends up with, and the written value as where it
 * comes from.
 */

/** A `var(…)` call in a value: where it starts and ends, its name and its fallback. */
interface VarCall {
  start: number;
  end: number;
  name: string;
  fallback: string | null;
}

/** Where the parenthesis at `open` closes, and the first comma directly inside it (-1 if none); null when it never closes. */
function closingParen(value: string, open: number): { close: number; comma: number } | null {
  let nested = 0;
  let comma = -1;
  for (let i = open + 1; i < value.length; i++) {
    switch (value[i]) {
      case '(':
        nested++;
        break;
      case ')':
        if (nested === 0) return { close: i, comma };
        nested--;
        break;
      case ',':
        if (nested === 0 && comma < 0) comma = i;
        break;
    }
  }
  return null;
}

/** The first `var(…)` call at or after `from`, or null. */
function nextVar(value: string, from: number): VarCall | null {
  const start = value.indexOf('var(', from);
  if (start < 0) return null;
  const open = start + 3;
  const found = closingParen(value, open);
  if (!found) return null;
  const { close, comma } = found;
  return {
    start,
    end: close + 1,
    name: value.slice(open + 1, comma < 0 ? close : comma).trim(),
    fallback: comma < 0 ? null : value.slice(comma + 1, close).trim(),
  };
}

/** The custom properties a value reads, fallbacks included. */
export function varNames(value: string): string[] {
  const names: string[] = [];
  for (let call = nextVar(value, 0); call; call = nextVar(value, call.start + 4)) {
    if (call.name.startsWith('--') && !names.includes(call.name)) names.push(call.name);
  }
  return names;
}

/**
 * The value with each `var(…)` replaced by the custom property's value
 * (`vars`, as the element sees them; empty when unset) or else its
 * fallback; null when one has neither.
 */
export function resolveVars(value: string, vars: Readonly<Record<string, string>>, depth = 0): string | null {
  if (depth > 8) return null;
  let out = '';
  let at = 0;
  for (let call = nextVar(value, 0); call; call = nextVar(value, call.end)) {
    const own = vars[call.name]?.trim();
    const replaced = own ? resolveVars(own, vars, depth + 1) : call.fallback !== null ? resolveVars(call.fallback, vars, depth + 1) : null;
    if (replaced === null) return null;
    out += value.slice(at, call.start) + replaced;
    at = call.end;
  }
  return out + value.slice(at);
}

/** What the panel shows of an element's inline style, and which values come from variables. */
export interface ShownStyle {
  /** Each property's value, variables replaced where they resolve. */
  shown: Record<string, string>;
  /** The written value of each property shown resolved. */
  sources: Record<string, string>;
}

/** Splits an inline style into what the fields show and where those values come from. */
export function shownStyle(inline: Readonly<Record<string, string>>, vars: Readonly<Record<string, string>>): ShownStyle {
  const shown: Record<string, string> = {};
  const sources: Record<string, string> = {};
  for (const [prop, value] of Object.entries(inline)) {
    const resolved = value.includes('var(') ? resolveVars(value, vars) : null;
    if (resolved !== null && resolved !== value) {
      shown[prop] = resolved;
      sources[prop] = value;
    } else shown[prop] = value;
  }
  return { shown, sources };
}

/** What a field says when its value comes from a variable. */
export const setFromVariable = (source: string): string => uiFormat`Set from ${source}. A fixed value you enter replaces it`;
