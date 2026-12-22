/** A token command changes its declaration and its dependents in the same history entry. */
import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  TOKEN_LIMITS, TOKEN_NAME, aliasTarget, cleanName, cssIdent, familyEntries, fileRole, normalizeTokens, removeEntry,
  renameEntry, serializeTokens, tokenNames, updateEntry, updateStyle, type NormalizedTokens, type RawTokens,
} from '@openartifactsai/design-system-core';
import { removeTypeStyle, styleNames } from './type-edit.ts';

export function referenceFile(path: string): boolean {
  if (!path.startsWith('components/') || path.startsWith('components/lib/') || !/\.(?:css|html?|svg|[cm]?[jt]sx?|json|xml|txt)$/i.test(path)) return false;
  return !['types', 'component-types', 'library'].includes(fileRole(path));
}

export type TokenChange = { name: string; rename?: string };

/** Accept pasted CSS properties and class names, counting just the part that will be written. */
export function tokenInputName(text: string): string {
  return text.trim().replace(/^--/, '').replace(/^\./, '').replace(/\s+/g, '-');
}

export function tokenNameProblem(name: string): string | null {
  if (!name) return uiText('A token needs a name.');
  if (name.length > TOKEN_LIMITS.name) return uiFormat`That name is too long. Use up to ${TOKEN_LIMITS.name} characters.`;
  return TOKEN_NAME.test(name) ? null : uiText('Token names use letters, digits, - _ and .');
}

export function checkTokenChanges(raw: RawTokens, family: string, changes: readonly TokenChange[]): string | null {
  const taken = family === 'type' ? styleNames(raw) : tokenNames(raw);
  const list = family === 'type' ? taken : new Set(familyEntries(raw, family).map((entry) => cleanName(entry.name)));
  for (const { name, rename } of changes) {
    if (!list.has(name)) return uiFormat`${name} is no longer available`;
    if (rename === undefined || name === rename) continue;
    const problem = tokenNameProblem(rename);
    if (problem) return problem;
    if (taken.has(rename)) return uiFormat`${rename} already exists`;
    taken.add(rename);
  }
  return null;
}

interface Reference {
  name: string;
  start: number;
  end: number;
  kind: 'name' | 'definition' | 'call' | 'fallback';
  /** Only a call with no fallback may be replaced by a literal. */
  span?: [number, number];
}

/** Recognize CSS, script string literals and CSS embedded in strings. Leave arbitrary class names intact. */
function* references(text: string): Generator<Reference> {
  for (const hit of text.matchAll(/--(?:\\{1,2}3\d |[a-zA-Z0-9])(?:[\w.-]|\\{1,2}\.)*/g)) {
    const start = hit.index;
    const end = start + hit[0].length;
    const name = hit[0].slice(2).replace(/^\\{1,2}3(\d) /, '$1').replace(/\\{1,2}\./g, '.');
    const left = text.slice(Math.max(0, start - 256), start);
    const right = text.slice(end, end + 128);
    const opening = /var\(\s*$/i.exec(left);
    if (opening) {
      if (/\[[^\s\]"'\x60]*$/u.test(left)) continue;
      const closing = /^\s*\)/.exec(right);
      if (closing) yield { name, start, end, kind: 'call', span: [start - opening[0].length, end + closing[0].length] };
      else if (/^\s*,/.test(right)) yield { name, start, end, kind: 'fallback' };
    } else if (left.length && /['"\x60]$/.test(left) && left.at(-1) === right[0]) {
      yield { name, start, end, kind: 'name' };
    } else if ((/(?:^|[;{\s/])$/.test(left) && /^\s*:/.test(right)) || (/@property\s+$/.test(left) && /^(?:\s|{)/.test(right))) {
      yield { name, start, end, kind: 'definition' };
    }
  }
}

/** Resolve inherited aliases against each theme before removing their target, keeping unknown authoring data. */
function detachAliases(raw: RawTokens, tokens: NormalizedTokens, removed: Set<string>): RawTokens {
  const [first] = tokens.themes;
  if (!first) return raw;
  const colors = new Map(tokens.colors.map((token) => [token.name, token]));
  for (const entry of familyEntries(raw, 'color')) {
    const name = cleanName(entry.name);
    if (!name || removed.has(name)) continue;
    const map = entry.value && typeof entry.value === 'object' && !Array.isArray(entry.value)
      ? { ...entry.value } as Record<string, unknown> : { [first.id]: entry.value };
    const values = { ...map };
    const byId = new Map(Object.keys(map).map((key) => [key.toLowerCase(), key]));
    const base = tokens.themes.map((theme) => byId.get(theme.id)).find((key) => key !== undefined) ?? first.id;
    const replace = (key: string, theme: string) => {
      const source = aliasTarget(Object.hasOwn(map, key) ? map[key] : map[base]);
      if (!source || !removed.has(source)) return;
      const target = colors.get(source);
      const literal = target?.resolved[theme] ?? target?.resolved[first.id];
      if (literal) values[key] = literal;
    };
    for (const key of Object.keys(map)) replace(key, key.toLowerCase());
    for (const { id } of tokens.themes) {
      if (!byId.has(id)) replace(id, id);
    }
    if (Object.keys(values).some((key) => values[key] !== map[key])) {
      const single = typeof entry.value === 'string' && new Set(Object.values(values)).size === 1;
      raw = updateEntry(raw, 'color', name, { value: single ? values[first.id] : values });
    }
  }
  return raw;
}

function literalValue(tokens: NormalizedTokens, family: string, name: string): string | undefined {
  if (family === 'type') return;
  if (family === 'color' || family === 'shadow') {
    const entry = (family === 'color' ? tokens.colors : tokens.shadows).find((t) => t.name === name);
    const values = new Set(tokens.themes.map(({ id }) => entry?.resolved[id]));
    return values.size === 1 ? [...values][0] : undefined;
  }
  const scale = family === 'spacing' || family === 'radius' ? tokens[family] : tokens.extras.find((e) => e.key === family)?.tokens;
  return scale?.find((t) => t.name === name)?.value;
}

export interface TokenPlan {
  files: Record<string, string>;
  stillUsed: Set<string>;
}

/** Call after validation and loading the referenced text files. Neither input is mutated. */
export function planTokenChanges(raw: RawTokens, texts: ReadonlyMap<string, string>, family: string, changes: readonly TokenChange[]): TokenPlan {
  const { tokens } = normalizeTokens(raw);
  const files: Record<string, string> = {};
  const stillUsed = new Set<string>();
  const scripts = new Map<string, Reference[]>();
  const defined = new Set<string>();
  for (const [path, text] of texts) {
    if (!referenceFile(path)) continue;
    const refs = [...references(text)];
    for (const ref of refs) if (ref.kind === 'definition' || ref.kind === 'name') defined.add(ref.name);
    if (refs.length) scripts.set(path, refs);
  }
  const removed = new Set(changes.filter((change) => change.rename === undefined).map((change) => change.name));
  let next = family === 'color' && removed.size ? detachAliases(raw, tokens, removed) : raw;
  const literals = new Map<string, string>();
  const renames = new Map<string, string>();
  const taken = tokenNames(raw);
  let intro = texts.get('README.md');
  for (const { name, rename } of changes) {
    if (rename) {
      next = family === 'type' ? updateStyle(next, name, { name: rename }) : renameEntry(next, family, name, rename);
      if (family !== 'type') renames.set(name, rename);
      else if (!taken.has('text-' + name) && !taken.has('text-' + rename)) renames.set('text-' + name, 'text-' + rename);
      for (const prefix of ['', family === 'type' ? '.' : '--']) {
        intro = intro?.replaceAll('`' + prefix + name + '`', '`' + prefix + rename + '`');
      }
    } else {
      next = family === 'type' ? removeTypeStyle(next, name) : removeEntry(next, family, name);
      const literal = literalValue(tokens, family, name);
      if (literal && !defined.has(name)) literals.set(name, literal);
    }
  }
  if (intro !== undefined && intro !== texts.get('README.md')) files['README.md'] = intro;
  for (const [path, refs] of scripts) {
    const source = texts.get(path)!;
    let result = '';
    let cursor = 0;
    for (const { name, start, end, span, kind } of refs) {
      const rename = renames.get(name);
      if (rename) {
        let value = kind === 'name' ? rename : cssIdent(rename);
        if (/\.[cm]?[jt]sx?$|\.json$/i.test(path)) value = value.replaceAll('\\', '\\\\');
        result += source.slice(cursor, start) + '--' + value;
        cursor = end;
      } else if (span && family !== 'type' && removed.has(name)) {
        const literal = literals.get(name);
        if (!literal) {
          stillUsed.add(name);
          continue;
        }
        result += source.slice(cursor, span[0]) + literal;
        cursor = span[1];
        if (/[\w#.%(-]/.test(source[cursor] ?? '')) result += ' ';
      }
    }
    if (cursor) files[path] = result + source.slice(cursor);
  }
  files['tokens.json'] = serializeTokens(next);
  return { files, stillUsed };
}
