/**
 * Files the page generates on save, for agents that use the system:
 *
 * - `api/README.md` and cards under `api/`: tokens, each component, assets.
 *   Short, factual and in one place, so an agent designing with the system
 *   reads a few small files instead of the whole project.
 * - A "How to use this system" block at the end of `README.md`, between
 *   markers, rewritten when what it lists changes and hidden in the page.
 *
 * Agents never write these; a write by an agent is replaced on the next save.
 */

import { componentProps } from './props.ts';
import { parseTokensFile } from './edit.ts';
import { buildManifest, listAssets, listComponents, listSections, parseCardMarker, normalizeSystemIndex, parseBundleHeader, type SystemIndex, type SystemManifest } from './system.ts';
import { compileTokensCss, normalizeTokens, type NormalizedTokens } from './tokens.ts';

/** Markers around the generated block of `README.md`. */
export const USAGE_START = '<!-- open-artifacts:usage (generated, do not edit) -->';
export const USAGE_END = '<!-- /open-artifacts:usage -->';
/**
 * The markers before the rename: a README generated then has its block found by these, and the next generate writes it
 * again between the new ones.
 */
const LEGACY_USAGE = { start: '<!-- open-artifact:usage (generated, do not edit) -->', end: '<!-- /open-artifact:usage -->' } as const;

/** The README without its generated block. */
export function stripUsageBlock(readme: string): string {
  if (!readme.includes(':usage') && !readme.includes('## Consuming this system')) return readme;
  // Only paired markers on lines of their own delimit a block. An unfinished
  // marker must never eat the author's notes or the next generated section.
  const last = readme.trimEnd().length;
  let open: { start: number; close: string; quoted: boolean } | undefined;
  let fence: string | undefined;
  let from = 0;
  const parts: string[] = [];
  for (const line of readme.matchAll(/^.*$/gm)) {
    const text = line[0];
    if (text === USAGE_START || text === LEGACY_USAGE.start) {
      open = { start: line.index, close: text === USAGE_START ? USAGE_END : LEGACY_USAGE.end, quoted: !!fence };
    } else if (open && text === open.close) {
      // A block in a code sample is quoted. A closing marker at the very
      // end is ours even when the person was halfway through a code fence.
      const end = line.index + text.length;
      if (!open.quoted || end === last) {
        parts.push(readme.slice(from, open.start));
        from = end;
      }
      open = undefined;
    } else if (!open) {
      const delimiter = /^ {0,3}(~{3,}|\x60{3,})/.exec(text)?.[1];
      if (fence) {
        if (delimiter?.startsWith(fence) && text.trim() === delimiter) fence = undefined;
        continue;
      }
      if (delimiter) fence = delimiter;
    }
    if (!fence && !open && text === '---' && /^\s*## Consuming this system \(generated \u2014 do not edit\)\s*(?:\r?\n|$)/.test(readme.slice(line.index + 3))) {
      // A published project can also have an unmarked generated tail, even
      // after a complete marked section left by a previous save.
      parts.push(readme.slice(from, line.index));
      from = readme.length;
      break;
    }
  }
  if (!parts.length) return readme;
  parts.push(readme.slice(from));
  return parts.map((part, i) => i ? part.trim() : part.trimEnd()).filter(Boolean).join('\n\n') + '\n';
}

/** The README with `block` as its generated block (replacing any previous one). */
export function withUsageBlock(readme: string, block: string): string {
  const body = stripUsageBlock(readme).trimEnd();
  return `${body ? `${body}\n\n` : ''}${USAGE_START}\n${block.trim()}\n${USAGE_END}\n`;
}

/** What the generators read. */
export interface GenerateInput {
  index: SystemIndex;
  tokens: NormalizedTokens;
  /** Text files by project path (binary files may be present with any content). */
  files: ReadonlyMap<string, string>;
}

/** The global the bundle assigns, if there is a bundle. */
function bundleNamespace({ index, files }: GenerateInput): string | null {
  const bundle = files.get('components/bundle.js');
  if (bundle === undefined) return null;
  return index.namespace || parseBundleHeader(bundle)?.namespace || null;
}

/** The "How to use this system" block. */
export function usageBlock(input: GenerateInput, cards = buildApiCards(input)): string {
  const { tokens } = input;
  const lines = ['## Consuming this system (generated — do not edit)', ''];
  lines.push('Load the compiled tokens; every token is a CSS custom property and every text style a class:', '');
  lines.push('```html', '<link rel="stylesheet" href="tokens.css">', '```', '');
  if (tokens.themes.length > 1) {
    lines.push(
      `Themes: ${tokens.themes.map((theme) => `\`${theme.id}\``).join(', ')}. The first applies by default; set \`data-theme="<id>"\` on any element to switch its subtree.`,
      '',
    );
  }
  const examples = [tokens.colors[0], tokens.spacing[0], tokens.radius[0]].filter(Boolean).map((token) => `\`var(--${token!.name})\``);
  if (examples.length) lines.push(`For example ${examples.join(', ')}.`, '');
  const style = tokens.groups[0]?.styles[0];
  if (style) lines.push(`Text styles are classes: \`<h1 class="${style.name}">\`.`, '');
  const namespace = bundleNamespace(input);
  // The cover is a picture of the system, not a component to use.
  const components = listComponents(input.files).filter((component) => !component.page && component.name !== 'Cover');
  const react = input.index.libraries.some((library) => /^react(-dom)?$/i.test(library.name));
  if (namespace && components.length) {
    lines.push(
      `Components are ${react ? 'React components' : 'exports'} on \`window.${namespace}\` after loading \`components/bundle.js\`${input.files.has('components/bundle.css') ? ' and `components/bundle.css`' : ''}:`,
      '',
      '```js',
      `const { ${components.slice(0, 3).map((component) => component.name).join(', ')} } = window.${namespace};`,
      '```',
      '',
    );
  }
  const imported = importedStylesheets(input.files);
  if (namespace && components.length && imported.sheets.length) {
    lines.push(
      `\`components/bundle.css\` imports ${listPaths(imported.sheets)}; keep ${imported.sheets.length === 1 ? 'it' : 'them'} at the same path${imported.sheets.length === 1 ? '' : 's'} beside it${imported.named.length ? `, with the files they name (${listPaths(imported.named)})` : ''}.`,
      '',
    );
  }
  for (const font of tokens.fonts) lines.push(`- ${font.family} (${font.weight}, ${font.style}): \`${font.file}\`.`);
  lines.push('', '## Index (generated — do not edit)', '');
  const indexLine = (path: string): string => `- \`${path}\` — ${cards[path]!.split('\n', 1)[0]!.replace(/^#\s*/, '')}`;
  const paths = Object.keys(cards);
  const isComponent = (path: string): boolean => path.startsWith('api/components/');
  lines.push(...paths.filter((path) => !isComponent(path) && path !== 'api/README.md').map(indexLine));
  const guidelines = listSections(input.files).sections.map((section) => section.path);
  if (guidelines.length) lines.push(`- Guidelines (the rest of this brand book, a file each): ${guidelinesLine(guidelines)}`);
  lines.push(...paths.filter((path) => isComponent(path) || path === 'api/README.md').map(indexLine));
  return lines.join('\n');
}

/** Longest the Guidelines line of the Index may grow, in characters. */
export const GUIDELINES_LINE_ROOM = 600;

/** The brand book's further pages as one line: as many paths as fit in {@link GUIDELINES_LINE_ROOM}, then a count. */
export function guidelinesLine(paths: readonly string[]): string {
  const shown: string[] = [];
  let used = 0;
  for (const path of paths) {
    const code = `\`${path}\``;
    if (used + code.length > GUIDELINES_LINE_ROOM) continue;
    used += code.length + 3;
    shown.push(code);
  }
  const left = paths.length - shown.length;
  if (left) shown.push(`${left} ${shown.length ? 'more' : left === 1 ? 'page' : 'pages'} not named here`);
  return shown.join(' · ');
}

/** Paths as a short list: the first eight in code, then how many more. */
function listPaths(paths: readonly string[]): string {
  const shown = paths.slice(0, 8).map((path) => `\`${path}\``);
  if (paths.length > shown.length) shown.push(`${paths.length - shown.length} more`);
  return shown.length < 3 ? shown.join(' and ') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** Most stylesheets followed through `@import` from `components/bundle.css`. */
const MAX_IMPORTED_SHEETS = 200;

/** `@import` and `url()` references of a stylesheet, comments left out. */
function cssReferences(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');
  const out: string[] = [];
  for (const match of text.matchAll(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1/gi)) out.push(match[2]!);
  for (const match of text.matchAll(/url\(\s*(["']?)([^"')]+?)\1\s*\)/gi)) out.push(match[2]!);
  return out;
}

/** A reference made by the stylesheet at `from`, as a project path; `null` when it leaves the project or is absolute. */
function resolveReference(from: string, reference: string): string | null {
  const bare = reference.split(/[?#]/, 1)[0]!.trim();
  if (!bare) return null;
  // Resolved against a made-up site with the project in a marker folder: a URL with its own scheme or host leaves the
  // site, and a path that is absolute or climbs out of the project leaves the folder.
  const site = 'https://files.invalid';
  const root = '/project/';
  let url: URL;
  try {
    url = new URL(bare, `${site}${root}${from}`);
  } catch {
    return null;
  }
  if (url.origin !== site || bare.startsWith('/')) return null;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  return path.startsWith(root) && path.length > root.length ? path.slice(root.length) : null;
}

/**
 * The stylesheets `components/bundle.css` pulls in through `@import` (following theirs too) and the other files they
 * name in `url()` (fonts, images), all of them files the system holds: a consumer who copies the bundle needs them at
 * the same paths.
 */
export function importedStylesheets(files: ReadonlyMap<string, string>): { sheets: string[]; named: string[] } {
  const start = 'components/bundle.css';
  if (!files.has(start)) return { sheets: [], named: [] };
  const seen = new Set([start, 'tokens.css']);
  const queue = [start];
  const named: string[] = [];
  for (let at = 0; at < queue.length && queue.length <= MAX_IMPORTED_SHEETS; at++) {
    const from = queue[at]!;
    for (const reference of cssReferences(files.get(from) ?? '')) {
      const path = resolveReference(from, reference);
      if (!path || seen.has(path) || !files.has(path) || path.startsWith('archived/')) continue;
      seen.add(path);
      if (/\.css$/i.test(path)) queue.push(path);
      else named.push(path);
    }
  }
  return { sheets: queue.slice(1), named };
}

/** Escapes a table cell. */
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\n+/g, ' ');

const TOKEN_INTRO = '# Tokens\n\nEvery token is a CSS custom property defined by `tokens.css`.';
const TOKEN_MARK = '<!-- @generated by Open Artifacts from tokens.json -->\n';

/** The first comment belongs to the generator. Keep its spelling and newline on refresh. */
function tokenHeader(path: string, text: string): string | null {
  const first = text.slice(0, text.indexOf('\n') + 1 || text.length);
  const line = first.trim();
  if (path === 'tokens.css') {
    if (!line.startsWith('/*') || line.indexOf('*/') !== line.length - 2 || !/generated from tokens\.json \*\/$/i.test(line)) return null;
  } else if (path === 'api/tokens.md') {
    // Cards written before the explicit marker have a fixed two-paragraph introduction.
    if (text.replace(/\r\n/g, '\n').startsWith(TOKEN_INTRO + '\n')) return '';
    if (!/^<!--\s*@generated\b/i.test(line) || line.indexOf('-->') !== line.length - 3) return null;
  } else return '';
  return first.endsWith('\n') ? first : first + '\n';
}

/** A project can already have its own CSS or notes where a token output would go. */
export function isAuthoredTokenFile(path: string, text: string | null | undefined): boolean {
  return (path === 'tokens.css' || path === 'api/tokens.md') && text != null && tokenHeader(path, text) === null;
}

function tokenFile(path: string, previous: string | undefined, next: string): string {
  if (previous === undefined) return next;
  const keep = tokenHeader(path, previous);
  if (keep === null) return previous;
  return keep + next.slice(next.indexOf('\n') + 1);
}

/** The token card. */
function tokensCard({ tokens }: GenerateInput): string {
  const lines = [TOKEN_INTRO, ''];
  if (tokens.colors.length) {
    lines.push('## Colors', '');
    if (tokens.themes.length > 1) lines.push(`Themes: ${tokens.themes.map((t) => `\`${t.id}\` (${t.name})`).join(', ')}.`, '');
    lines.push(`| Token | ${tokens.themes.map((t) => t.name).join(' | ')} | Usage |`, `|---|${tokens.themes.map(() => '---|').join('')}---|`);
    for (const color of tokens.colors) {
      lines.push(`| \`--${color.name}\` | ${tokens.themes.map((t) => `\`${cell(color.declared[t.id] ?? color.declared[tokens.themes[0]!.id] ?? '')}\``).join(' | ')} | ${cell(color.usage ?? '')} |`);
    }
    lines.push('');
  }
  if (tokens.groups.length) {
    const includeCase = tokens.groups.some((group) => group.styles.some((style) => style.textTransform));
    const headings = ['Class', 'Family', 'Size / line height', 'Weight', ...(includeCase ? ['Letter case'] : []), 'Usage'];
    lines.push('## Text styles', '', `| ${headings.join(' | ')} |`, `|${'---|'.repeat(headings.length)}`);
    for (const group of tokens.groups) {
      for (const style of group.styles) {
        const row = [
          `\`.${style.name}\``,
          style.familyKey ? `var(--font-${style.familyKey})` : style.family ?? '',
          style.lineHeight ? `${style.fontSize} / ${style.lineHeight}` : style.fontSize,
          style.fontWeight ?? '',
          ...(includeCase ? [style.textTransform ?? ''] : []),
          style.usage ?? '',
        ];
        lines.push(`| ${row.map(cell).join(' | ')} |`);
      }
    }
    lines.push('');
  }
  const families = Object.entries(tokens.families);
  if (families.length) lines.push('## Font families', '', ...families.map(([key, stack]) => `- \`--font-${key}\`: ${stack}`), '');
  if (tokens.fonts.length) {
    lines.push('## Font files', '', '| Family | File | Weight | Style |', '|---|---|---|---|');
    for (const font of tokens.fonts) lines.push(`| ${cell(font.family)} | \`${cell(font.file)}\` | ${font.weight} | ${font.style} |`);
    lines.push('');
  }
  if (tokens.shadows.length) {
    lines.push('## Shadows', '', `| Token | ${tokens.themes.map((t) => cell(t.name)).join(' | ')} | Usage |`,
      `|---|${tokens.themes.map(() => '---|').join('')}---|`);
    for (const shadow of tokens.shadows) {
      const first = tokens.themes[0]!.id;
      lines.push(`| \`--${shadow.name}\` | ${tokens.themes.map((t) => cell(shadow.declared[t.id] ?? shadow.declared[first]!)).join(' | ')} | ${cell(shadow.usage ?? '')} |`);
    }
    lines.push('');
  }
  const plain: [string, { name: string; value: string; usage?: string }[]][] = [
    ['Spacing', tokens.spacing],
    ['Radius', tokens.radius],
    ...tokens.extras.map((family) => [family.title, family.tokens] as [string, { name: string; value: string; usage?: string }[]]),
  ];
  for (const [title, list] of plain) {
    if (!list.length) continue;
    lines.push(`## ${title}`, '', '| Token | Value | Usage |', '|---|---|---|');
    for (const token of list) lines.push(`| \`--${token.name}\` | \`${cell(token.value)}\` | ${cell(token.usage ?? '')} |`);
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** One component card. */
function componentCard(input: GenerateInput, name: string): string {
  const { files } = input;
  const namespace = bundleNamespace(input);
  const readme = files.get(`components/${name}/README.md`)?.trim();
  const declared = componentProps((path) => files.get(path), name);
  const lines = [`# ${name}`, ''];
  const preview = files.get(`components/${name}/preview.html`);
  const page = preview && parseCardMarker(preview)?.page;
  if (namespace && !page) {
    lines.push(`\`const { ${name} } = window.${namespace};\``, '', '~~~jsx', `<${namespace}.${name} />`, '~~~', '',
      '~~~html', `<x-import component-from-global-scope="${namespace}.${name}"></x-import>`, '~~~', '');
  }
  if (!namespace && !page) lines.push('This component has no runtime bundle. Use its documented guidelines to implement it.', '');
  if (declared) {
    const { props, dts } = declared;
    if (props?.length) {
      lines.push('## Props', '', '| Prop | Type | Default | Description |', '|---|---|---|---|');
      for (const prop of props) {
        lines.push(`| \`${prop.name}${prop.optional ? '?' : ''}\` | \`${cell(prop.type)}\` | ${prop.defaultValue ? `\`${cell(prop.defaultValue)}\`` : ''} | ${cell(prop.doc ?? '')} |`);
      }
      lines.push('');
    } else {
      lines.push('## Declaration', '', '```ts', dts.trim(), '```', '');
    }
  }
  if (readme) lines.push('## Notes', '', readme.replace(/^#\s+[^\n]*\n+/, ''), '');
  if (preview !== undefined) lines.push(`Preview: \`components/${name}/preview.html\`.`);
  return `${lines.join('\n').trimEnd()}\n`;
}

/** The assets card. */
function assetsCard({ index, files }: GenerateInput): string {
  const lines = ['# Assets', ''];
  for (const group of listAssets(index, files.keys())) {
    lines.push(`## ${group.name}`, '');
    const note = files.get(`assets/${group.name}/README.md`)?.trim();
    if (note) lines.push(note.replace(/^#\s+[^\n]*\n+/, ''), '');
    for (const item of group.items) lines.push(`- ${item.path ? `\`${item.path}\`` : `\`/_blob/${item.blob}\` (${item.name})`}`);
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Generates every `api/` card, keyed by project path. */
export function buildApiCards(input: GenerateInput): Record<string, string> {
  const cards: Record<string, string> = {};
  const components = listComponents(input.files).filter((component) => component.name !== 'Cover');
  const groups = listAssets(input.index, input.files.keys()).filter((group) => group.items.length);
  const hasAssets = groups.length > 0;
  cards['api/tokens.md'] = tokensCard(input);
  for (const component of components) cards[`api/components/${component.name}.md`] = componentCard(input, component.name);
  if (hasAssets) cards['api/assets.md'] = assetsCard(input);
  const groupPaths = new Set<string>();
  for (const group of groups) {
    const slug = group.name.replace(/[^A-Za-z0-9_.]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'group';
    let path = `api/assets/${slug}.md`;
    for (let n = 2; groupPaths.has(path.toLowerCase()); n++) path = `api/assets/${slug}-${n}.md`;
    groupPaths.add(path.toLowerCase());
    const lines = [`# ${group.name}`, '', input.files.get(`assets/${group.name}/README.md`)?.trim() ?? '', '', '| File | Read |', '| --- | --- |'];
    for (const item of group.items) {
      lines.push(`| ${cell(item.name)} | \`${cell(item.path ?? '/_blob/' + item.blob)}\` |`);
    }
    cards[path] = lines.join('\n') + '\n';
  }
  const iconType = /\btype\s+IconName\s*=\s*((?:\s*\|?\s*["'][^"'\n]+["']\s*)+)/.exec(input.files.get('components/index.d.ts') ?? '');
  if (iconType) {
    const names = [...iconType[1]!.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]!).sort();
    cards['api/icons.md'] = ['# Icons', '', ...names.map((name) => `- \`${name}\``), ''].join('\n');
  }

  const readme = [`# ${input.index.title || 'Design system'} — agent reference`, ''];
  readme.push('Generated by the design system page on save. Read these instead of the whole project.', '');
  readme.push('- `api/tokens.md`: every token and text style with its usage.');
  if (hasAssets) readme.push('- `api/assets.md`: logos, icons and images by group.');
  for (const path of Object.keys(cards).filter((path) => path.startsWith('api/assets/') || path === 'api/icons.md')) {
    readme.push(`- \`${path}\`: ${cards[path]!.split('\n', 1)[0]!.slice(2)}.`);
  }
  if (components.length) {
    readme.push('- Components:');
    for (const component of components) readme.push(`  - \`api/components/${component.name}.md\`${component.summary ? ` — ${component.summary}` : ''}`);
  }
  cards['api/README.md'] = `${readme.join('\n')}\n`;
  return cards;
}

/* -------------------------------------------------------------------------- */
/* All generated files                                                         */
/* -------------------------------------------------------------------------- */

/** What {@link generateSystemFiles} reads. */
export interface GenerateFilesInput {
  /** Project files by path: text files with their text; binary files may map to any string. */
  files: ReadonlyMap<string, string>;
  /** Title used when the index has none (the folder name). */
  fallbackTitle?: string;
}

/**
 * Every generated file as it should be now: `tokens.css`, `manifest.json`,
 * the `api/` cards and the README with its usage block. `null` removes a
 * file (an `api/` card of a component that is gone). Returns nothing when
 * there is no readable index.
 *
 * The page calls this on every save; `open-artifacts generate` calls it for
 * agents that edited files with the page closed. Both write the same bytes.
 */
export function generateSystemFiles({ files, fallbackTitle }: GenerateFilesInput): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const indexText = files.get('design-system.json');
  if (indexText === undefined) return out;
  let index: SystemIndex;
  try {
    index = normalizeSystemIndex(JSON.parse(indexText));
  } catch {
    return out;
  }
  if (!index.title && fallbackTitle) index = { ...index, title: fallbackTitle };

  const { raw, error } = parseTokensFile(files.get('tokens.json'));
  const { tokens } = normalizeTokens(raw);
  const input: GenerateInput = { index, tokens, files };

  if (files.has('tokens.json') && !error) {
    out['tokens.css'] = tokenFile('tokens.css', files.get('tokens.css'), compileTokensCss(tokens, { title: index.title }));
  }

  let previous: Partial<SystemManifest> | undefined;
  try {
    previous = (JSON.parse(files.get('manifest.json') ?? 'null') as Partial<SystemManifest> | null) ?? undefined;
  } catch {
    previous = undefined;
  }
  out['manifest.json'] = `${JSON.stringify(buildManifest(index, files, previous), null, 2)}\n`;

  const cards = buildApiCards(input);
  for (const path of files.keys()) if (path.startsWith('api/') && !(path in cards)) out[path] = null;
  Object.assign(out, cards);
  const previousCard = files.get('api/tokens.md');
  out['api/tokens.md'] = error && previousCard !== undefined
    ? previousCard
    : tokenFile('api/tokens.md', previousCard, TOKEN_MARK + cards['api/tokens.md']);

  const { readme } = listSections(files);
  if (readme) out[readme.path] = withUsageBlock(files.get(readme.path) ?? '', usageBlock(input, cards));
  return out;
}
