/**
 * Finds the `offdesk vault set …` commands an agent writes in a message, so the
 * chat can show a form for them in place of a command the person has no terminal
 * to run in. Pure text handling: no secret value ever leaves this module.
 */

export interface VaultSetItem {
  /** Stable within one message: the env var when there is one, otherwise the name. */
  key: string;
  name: string;
  envVar: string | null;
  /** Project scope; `*` is every project, which is also what the CLI defaults to. */
  project: string;
  category: string;
  username: string | null;
  notes: string | null;
  /** The command as written, with any `--value` taken out. */
  command: string;
}

export type VaultSetSegment =
  | { kind: "markdown"; content: string }
  | { kind: "vault"; items: VaultSetItem[] };

const VALUE_FLAGS = new Set(["--value"]);
const TEXT_FLAGS: Record<string, "envVar" | "project" | "category" | "username" | "notes"> = {
  "--env": "envVar",
  "--project": "project",
  "--category": "category",
  "--username": "username",
  "--notes": "notes",
};
const BARE_FLAGS = new Set(["--json"]);

/** Splits a shell line into words, honouring quotes and backslashes. Null when a quote is left open. */
function shellWords(line: string): string[] | null {
  const words: string[] = [];
  let current = "";
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < line.length) {
        current += line[++i];
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (ch === "\\" && i + 1 < line.length) {
      current += line[++i];
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) words.push(current);
      current = "";
      started = false;
    } else {
      current += ch;
      started = true;
    }
  }
  if (quote) return null;
  if (started) words.push(current);
  return words;
}

function quoteWord(word: string): string {
  return /^[A-Za-z0-9_@%+=:,./*-]+$/.test(word) && word !== "*"
    ? word
    : `"${word.replace(/(["\\$`])/g, "\\$1")}"`;
}

/**
 * Reads one line as `offdesk vault set "<name>" [--env X] [--project P] …`.
 * Null for anything else, including a line that pipes, chains or redirects: only a
 * line that is the whole command becomes a form row.
 */
export function parseVaultSetLine(line: string): VaultSetItem | null {
  const trimmed = line.trim().replace(/^\$\s+/, "");
  if (!/^offdesk\s+vault\s+set(\s|$)/.test(trimmed)) return null;
  const words = shellWords(trimmed);
  if (!words) return null;
  const args = words.slice(3);
  const fields: {
    envVar?: string;
    project?: string;
    category?: string;
    username?: string;
    notes?: string;
  } = {};
  let name: string | null = null;
  const kept: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    const eq = word.startsWith("--") ? word.indexOf("=") : -1;
    const flag = eq > 0 ? word.slice(0, eq) : word;
    const inline = eq > 0 ? word.slice(eq + 1) : null;
    if (VALUE_FLAGS.has(flag)) {
      // A value written into the chat is never read, shown or carried on.
      if (inline === null) i++;
      continue;
    }
    const field = TEXT_FLAGS[flag];
    if (field) {
      const value = inline ?? args[++i];
      if (value === undefined) return null;
      fields[field] = value;
      kept.push(flag, quoteWord(value));
      continue;
    }
    if (BARE_FLAGS.has(flag)) continue;
    if (word.startsWith("-") || name !== null) return null;
    name = word;
  }
  const cleanName = name?.trim();
  if (!cleanName) return null;
  const envVar = fields.envVar?.trim() || null;
  if (envVar && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envVar)) return null;
  return {
    key: envVar ? `env:${envVar.toUpperCase()}` : `name:${cleanName.toLowerCase()}`,
    name: cleanName,
    envVar,
    project: fields.project?.trim() || "*",
    category: fields.category?.trim() || "api_key",
    username: fields.username?.trim() || null,
    notes: fields.notes?.trim() || null,
    command: ["offdesk vault set", quoteWord(cleanName), ...kept].join(" "),
  };
}

const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})([^`]*)$/;

interface FencedBlock {
  startLine: number;
  endLine: number;
  indent: string;
  fence: string;
  info: string;
  body: string[];
}

function findFencedBlocks(lines: readonly string[]): FencedBlock[] {
  const blocks: FencedBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const open = FENCE_OPEN_RE.exec(lines[i]!);
    if (!open) {
      i++;
      continue;
    }
    const [, indent, fence, info] = open as unknown as [string, string, string, string];
    const closeRe = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`);
    let end = -1;
    for (let j = i + 1; j < lines.length; j++) {
      if (closeRe.test(lines[j]!)) {
        end = j;
        break;
      }
    }
    // Still being written: leave it as text until the block closes.
    if (end < 0) break;
    blocks.push({
      startLine: i,
      endLine: end,
      indent,
      fence,
      info: info.trim(),
      body: lines.slice(i + 1, end),
    });
    i = end + 1;
  }
  return blocks;
}

/** Joins lines that end in a backslash with the line after them. */
function joinContinuations(body: readonly string[]): string[] {
  const out: string[] = [];
  let pending: string | null = null;
  for (const line of body) {
    const text: string = pending === null ? line : `${pending} ${line.trim()}`;
    if (/\\\s*$/.test(text)) {
      pending = text.replace(/\\\s*$/, "").trimEnd();
    } else {
      out.push(text);
      pending = null;
    }
  }
  if (pending !== null) out.push(pending);
  return out;
}

type BlockPart = { kind: "vault"; items: VaultSetItem[] } | { kind: "code"; lines: string[] };

function splitBlock(block: FencedBlock): BlockPart[] | null {
  const lines = joinContinuations(block.body);
  const parsed = lines.map((line) => parseVaultSetLine(line));
  if (!parsed.some(Boolean)) return null;
  const neutral = (line: string) => !line.trim() || line.trim().startsWith("#");
  const parts: BlockPart[] = [];
  let held: string[] = [];
  lines.forEach((line, index) => {
    const item = parsed[index];
    const last = parts[parts.length - 1];
    if (item) {
      // Blank lines and comments between two vault commands go with the card.
      held = [];
      if (last?.kind === "vault") {
        if (!last.items.some((it) => it.key === item.key)) last.items.push(item);
      } else {
        parts.push({ kind: "vault", items: [item] });
      }
      return;
    }
    if (neutral(line)) {
      if (last?.kind === "code") last.lines.push(line);
      else held.push(line);
      return;
    }
    if (last?.kind === "code") {
      last.lines.push(line);
    } else {
      parts.push({ kind: "code", lines: [...(last ? [] : held), line] });
    }
    held = [];
  });
  return parts;
}

/** Cheap test before splitting: most messages name no vault command at all. */
export function mentionsVaultSet(text: string): boolean {
  return /offdesk\s+vault\s+set\b/.test(text);
}

/**
 * Splits a message into prose and the vault forms that stand in for its
 * `offdesk vault set` code blocks. In a block that mixes them with other commands,
 * only the vault lines become a form and the rest stays a code block. One markdown
 * segment holding the whole text comes back when there is nothing to show.
 */
export function splitMarkdownWithVaultSets(text: string): VaultSetSegment[] {
  if (!mentionsVaultSet(text)) return [{ kind: "markdown", content: text }];
  const lines = text.split("\n");
  const segments: VaultSetSegment[] = [];
  let prose: string[] = [];
  const flush = () => {
    const content = prose.join("\n");
    if (content.trim()) segments.push({ kind: "markdown", content });
    prose = [];
  };
  let cursor = 0;
  for (const block of findFencedBlocks(lines)) {
    const parts = splitBlock(block);
    if (!parts) continue;
    prose.push(...lines.slice(cursor, block.startLine));
    for (const part of parts) {
      if (part.kind === "vault") {
        flush();
        segments.push(part);
      } else {
        const code = part.lines.join("\n").replace(/\s+$/, "");
        if (!code.trim()) continue;
        const open = `${block.indent}${block.fence}${block.info}`;
        prose.push(open, code, `${block.indent}${block.fence}`);
      }
    }
    cursor = block.endLine + 1;
  }
  prose.push(...lines.slice(cursor));
  flush();
  if (!segments.some((segment) => segment.kind === "vault")) {
    return [{ kind: "markdown", content: text }];
  }
  return segments;
}

/** Every secret a message asks for, in order, each once. */
export function vaultSetItemsIn(text: string): VaultSetItem[] {
  const seen = new Set<string>();
  const items: VaultSetItem[] = [];
  for (const segment of splitMarkdownWithVaultSets(text)) {
    if (segment.kind !== "vault") continue;
    for (const item of segment.items) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      items.push(item);
    }
  }
  return items;
}

interface StoredSecret {
  name: string;
  env_var: string | null;
  project_group: string;
}

/**
 * The saved secret a command stands for: same env var (or, without one, same name)
 * in the same project. Another project's secret with the same env var is a different
 * secret and is never matched, so saving cannot overwrite it.
 */
export function findStoredVaultSecret<T extends StoredSecret>(
  stored: readonly T[],
  item: Pick<VaultSetItem, "name" | "envVar" | "project">,
): T | null {
  const inProject = stored.filter((s) => (s.project_group || "*") === item.project);
  if (item.envVar) {
    const env = item.envVar.toUpperCase();
    const byEnv = inProject.find((s) => (s.env_var ?? "").trim().toUpperCase() === env);
    if (byEnv) return byEnv;
  }
  const name = item.name.toLowerCase();
  return (
    inProject.find(
      (s) =>
        s.name.trim().toLowerCase() === name &&
        (!item.envVar || !(s.env_var ?? "").trim()),
    ) ?? null
  );
}
