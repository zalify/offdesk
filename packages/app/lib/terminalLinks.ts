export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** Which sink actually accepted the URL. `null` means nothing did. */
export type ExternalUrlOpenChannel = "opener" | "shell" | "window";

export interface ExternalUrlOpenOutcome {
  url: string;
  channel: ExternalUrlOpenChannel | null;
  /** One entry per failed attempt, in the order they were tried. */
  errors: string[];
}

// A Tauri `invoke` that never settles would swallow the tap silently, so each
// attempt gets a deadline and is treated as failed past it.
const ATTEMPT_TIMEOUT_MS = 2500;

function describeError(err: unknown): string {
  if (err == null) return "unknown error";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || err.name;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/** Runs one attempt; resolves to null on success or a message on failure. */
async function attempt(
  label: string,
  run: (url: string) => Promise<unknown>,
  url: string,
  timeoutMs: number,
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      // Called inside the try so a synchronous throw (plugin missing in an old
      // installed shell) is caught here too.
      Promise.resolve(run(url)),
      new Promise((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`no response in ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
    return null;
  } catch (err) {
    return `${label}: ${describeError(err)}`;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createExternalUrlOpener(deps: {
  isTauri: () => boolean;
  tauriOpenUrl: (url: string) => Promise<unknown>;
  tauriShellOpen: (url: string) => Promise<unknown>;
  windowOpen: (url: string) => void;
  // False where `window.open` is known to be inert — an Android WebView
  // without multi-window support swallows it without opening anything.
  canTrustWindowOpen?: () => boolean;
  onOutcome?: (outcome: ExternalUrlOpenOutcome) => void;
  timeoutMs?: number;
}): (url: string) => void {
  const timeoutMs = deps.timeoutMs ?? ATTEMPT_TIMEOUT_MS;

  const report = (outcome: ExternalUrlOpenOutcome): void => {
    try {
      deps.onOutcome?.(outcome);
    } catch {
      // A broken reporter must never break link opening.
    }
  };

  // `window.open` gives no usable success signal: with `noopener` the spec
  // mandates a null return even when the popup opened, and an Android WebView
  // without multi-window support returns null while doing nothing at all.
  // So trust it in a plain browser (where it is the normal path) and treat it
  // as a failed last resort inside a Tauri shell (where reaching it already
  // means both native openers are broken).
  const openViaWindow = (
    url: string,
    errors: string[],
    trusted: boolean,
  ): void => {
    try {
      deps.windowOpen(url);
    } catch (err) {
      report({
        url,
        channel: null,
        errors: [...errors, `window.open: ${describeError(err)}`],
      });
      return;
    }
    if (trusted) {
      report({ url, channel: "window", errors });
      return;
    }
    report({
      url,
      channel: null,
      errors: [...errors, "window.open: no native opener available"],
    });
  };

  return (url) => {
    if (!isSafeExternalUrl(url)) return;
    if (!deps.isTauri()) {
      openViaWindow(url, [], deps.canTrustWindowOpen?.() ?? true);
      return;
    }
    // The UI is served remotely by the hub, so new JS can run inside old
    // installed Tauri shells that do not have the opener plugin registered
    // (the dynamic import / invoke can throw, reject, or hang).
    void (async () => {
      const errors: string[] = [];

      const openerError = await attempt(
        "opener",
        deps.tauriOpenUrl,
        url,
        timeoutMs,
      );
      if (!openerError) {
        report({ url, channel: "opener", errors });
        return;
      }
      errors.push(openerError);

      const shellError = await attempt(
        "shell",
        deps.tauriShellOpen,
        url,
        timeoutMs,
      );
      if (!shellError) {
        report({ url, channel: "shell", errors });
        return;
      }
      errors.push(shellError);

      openViaWindow(url, errors, false);
    })();
  };
}

/** One terminal row with column mapping (matches `TerminalRow` from `remoteFileLinks.ts`). */
export interface TerminalLinkRow {
  text: string;
  columns: number[];
  /** The last cell on the row is written (runs into the right edge). */
  full: boolean;
  /** The terminal itself soft-wrapped the row above onto this one. */
  wrapped: boolean;
  /** Total terminal columns for this row (defaults to `columns.length`). */
  cols?: number;
}

export interface RowUrlSegment {
  row: number;
  /** 0-based inclusive start column on `row`. */
  start: number;
  /** 0-based inclusive end column on `row`. */
  end: number;
}

export interface RowUrlMatch {
  url: string;
  start: { row: number; column: number };
  end: { row: number; column: number };
  segments: RowUrlSegment[];
}

const MAX_URL_JOIN_ROWS = 8;
const URL_START_RE = /https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/gi;
const URL_CONT_TOKEN_RE = /^[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/;
const STRONG_URL_CONTINUATION_END_RE = /[\/\-_?&=%:#~]$/;
const BOX_BORDER_CHARS = "│┃║";

function isBoxBorderChar(ch: string | undefined): boolean {
  return ch !== undefined && ch.length === 1 && BOX_BORDER_CHARS.includes(ch);
}

/**
 * Strips optional left/right TUI box borders (`│ ... │`) from a row, returning
 * the UTF-16 slice `[contentStart, contentEnd)` and whether the row had a left
 * box border so continuation rows can strip matching borders.
 */
function inspectRowBorders(text: string): {
  contentStart: number;
  contentEnd: number;
  hasLeftBorder: boolean;
} {
  let contentEnd = text.length;
  while (contentEnd > 0 && text[contentEnd - 1] === " ") contentEnd--;

  let leading = 0;
  while (leading < contentEnd && text[leading] === " ") leading++;
  const hasLeftBorder = leading < contentEnd && isBoxBorderChar(text[leading]);

  let contentStart = 0;
  if (hasLeftBorder) {
    contentStart = leading + 1;
    // Only strip a trailing box border when the row also opened with one.
    if (contentEnd > contentStart && isBoxBorderChar(text[contentEnd - 1])) {
      contentEnd--;
      while (contentEnd > contentStart && text[contentEnd - 1] === " ") {
        contentEnd--;
      }
    }
  }
  return { contentStart, contentEnd, hasLeftBorder };
}

/**
 * Trims trailing sentence punctuation from a complete URL while preserving
 * balanced parentheses/brackets (e.g. Wikipedia URLs) and trailing slashes.
 */
export function trimUrlTrailingPunctuation(raw: string): string {
  let out = raw;
  while (out.length > 0) {
    const last = out[out.length - 1];
    if (
      last === "." ||
      last === "," ||
      last === ";" ||
      last === ":" ||
      last === "!" ||
      last === "?" ||
      last === "'" ||
      last === '"'
    ) {
      out = out.slice(0, -1);
      continue;
    }
    if (last === ")") {
      const opens = (out.match(/\(/g) ?? []).length;
      const closes = (out.match(/\)/g) ?? []).length;
      if (closes > opens) {
        out = out.slice(0, -1);
        continue;
      }
    }
    if (last === "]") {
      const opens = (out.match(/\[/g) ?? []).length;
      const closes = (out.match(/\]/g) ?? []).length;
      if (closes > opens) {
        out = out.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return out;
}

/**
 * Decides whether `nextToken` on a hard-wrapped (`wrapped === false`) next row
 * continues `accumulatedUrl` from the previous row, rejecting new URLs, list
 * bullets, and ordinary prose sentences after a trailing period.
 */
function shouldJoinHardWrappedUrl(params: {
  accumulatedUrl: string;
  curEndCol: number;
  curRowFull: boolean;
  curRowCols: number;
  nextRest: string;
  nextToken: string;
  nextIndent: number;
}): boolean {
  const {
    accumulatedUrl,
    curEndCol,
    curRowFull,
    curRowCols,
    nextRest,
    nextToken,
    nextIndent,
  } = params;

  if (!nextToken) return false;
  // Never merge two separate URLs.
  if (/^https?:\/\//i.test(nextToken)) return false;
  // Reject list items (`- item`, `* item`, `+ item`, `1. item`).
  const afterToken = nextRest.slice(nextToken.length);
  const followedBySpace = /^\s+\S/.test(afterToken);
  if (/^[-*+]$/.test(nextToken) && followedBySpace) return false;
  if (/^\d+[.)]$/.test(nextToken) && followedBySpace) return false;

  const lastChar = accumulatedUrl[accumulatedUrl.length - 1] ?? "";
  const isNearRightEdge =
    curRowFull || (curRowCols > 0 && curEndCol >= curRowCols - 12);

  // 1. Unambiguous mid-URL separator at line end (`/`, `-`, `_`, `?`, `&`, `=`, `%`, `:`, `#`, `~`).
  if (STRONG_URL_CONTINUATION_END_RE.test(lastChar)) {
    return true;
  }

  // 2. Trailing dot (e.g. `https://yogasew-catalog.chareice.` + `   workers.dev/`).
  //    Distinguish domain/path continuations from a sentence ending in a URL
  //    followed by ordinary prose (`Visit https://example.com.\nNext sentence here.`).
  if (lastChar === ".") {
    // Contains URL structural punctuation (e.g. `workers.dev/`, `co.uk`, `com/path`, `index.html`).
    // Exclude a capitalized sentence word ending only with a period (`Done.` followed by prose/end).
    const hasUrlStructure = /[/?&=_%:#-]/.test(nextToken) ||
      (nextToken.includes(".") && !/^[A-Z][a-z]+\.$/.test(nextToken));
    if (hasUrlStructure) {
      return true;
    }
    // Plain lowercase/digit label like a TLD (`com`, `dev`, `org`, `io`, `workers`)
    // when it stands alone on the line (or is immediately followed by punctuation/CJK, not English prose).
    if (/^[a-z0-9]{2,16}$/.test(nextToken) && !followedBySpace) {
      return true;
    }
    // Lowercase continuation right at a wrapped edge with hanging indent.
    if (/^[a-z0-9]+$/.test(nextToken) && isNearRightEdge && nextIndent > 0 && !/^[a-z]+\s+[a-z]/i.test(nextRest)) {
      return true;
    }
    return false;
  }

  // 3. Alphanumeric/other char at the wrap margin: join only when the line
  //    wrapped near the right edge AND the next token looks like a URL fragment
  //    (not a new prose sentence).
  if (!isNearRightEdge) return false;
  if (/[/.?&=_%:#-]/.test(nextToken) && !/^[A-Z][a-z]+\.$/.test(nextToken)) {
    return true;
  }
  // Standalone continuation token (e.g. tail of a long hash/slug/ID) with no trailing prose.
  if (!followedBySpace && /^[A-Za-z0-9]+$/.test(nextToken)) {
    // Avoid joining a lone capitalized sentence starter unless previous char was mid-word/slug.
    if (/^[A-Z][a-z]{2,}$/.test(nextToken) && !/[0-9_-]$/.test(lastChar)) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Finds all `http://` and `https://` URLs touching `row`, seamlessly joining
 * BOTH terminal soft-wraps (`wrapped: true`) AND TUI hard-wrapped hanging
 * indents / box borders (`wrapped: false`, e.g. Claude Code / Ink wrapping
 * `   • 网址：https://yogasew-catalog.chareice.\n   workers.dev/`).
 *
 * Works whether the caller queries line 1 OR any continuation line of the URL.
 */
export function findUrlsAcrossRows(
  readRow: (row: number) => TerminalLinkRow | undefined,
  row: number,
): RowUrlMatch[] {
  const cache = new Map<number, TerminalLinkRow | undefined>();
  const getRow = (r: number) => {
    if (r < 0) return undefined;
    if (!cache.has(r)) cache.set(r, readRow(r));
    return cache.get(r);
  };
  if (!getRow(row)) return [];

  const firstCandidateRow = Math.max(0, row - MAX_URL_JOIN_ROWS);
  const out: RowUrlMatch[] = [];
  const seenKeys = new Set<string>();

  for (let startRow = firstCandidateRow; startRow <= row; startRow++) {
    const rowData = getRow(startRow);
    if (!rowData) continue;

    const startBorder = inspectRowBorders(rowData.text);
    const startSlice = rowData.text.slice(startBorder.contentStart, startBorder.contentEnd);

    URL_START_RE.lastIndex = 0;
    for (let m = URL_START_RE.exec(startSlice); m; m = URL_START_RE.exec(startSlice)) {
      const segStartIdx = startBorder.contentStart + m.index;
      const segEndIdx = segStartIdx + m[0].length;
      const pieces: Array<{
        row: number;
        startIdx: number;
        endIdx: number;
        text: string;
      }> = [
        {
          row: startRow,
          startIdx: segStartIdx,
          endIdx: segEndIdx,
          text: m[0],
        },
      ];

      let accumulated = m[0];
      let curRow = startRow;
      let curEndIdx = segEndIdx;
      let curContentEnd = startBorder.contentEnd;
      let curHasLeftBorder = startBorder.hasLeftBorder;
      let curRowData = rowData;

      // Extend across subsequent rows while the URL reaches the end of the current row's content.
      while (curRow - startRow < MAX_URL_JOIN_ROWS) {
        const trailingOnRow = curRowData.text.slice(curEndIdx, curContentEnd);
        if (trailingOnRow.trim().length > 0) break;

        const nextRowIndex = curRow + 1;
        const nextRowData = getRow(nextRowIndex);
        if (!nextRowData) break;

        const nextBorder = inspectRowBorders(nextRowData.text);
        let nextFrom = 0;
        let nextIndent = 0;
        if (nextRowData.wrapped) {
          nextFrom = 0;
        } else {
          // Strip optional matching box border and leading indentation spaces.
          const base = curHasLeftBorder && nextBorder.hasLeftBorder ? nextBorder.contentStart : 0;
          let i = base;
          while (i < nextBorder.contentEnd && nextRowData.text[i] === " ") i++;
          nextFrom = i;
          nextIndent = i - base;
        }

        const nextRest = nextRowData.text.slice(nextFrom, nextBorder.contentEnd);
        const contMatch = URL_CONT_TOKEN_RE.exec(nextRest);
        if (!contMatch) break;
        const nextToken = contMatch[0];

        if (!nextRowData.wrapped) {
          const curEndCol = curRowData.columns[curEndIdx - 1] ?? curEndIdx - 1;
          const curRowCols =
            curRowData.cols ??
            (curRowData.columns.length > 0
              ? curRowData.columns[curRowData.columns.length - 1] + 1
              : curRowData.text.length);
          const ok = shouldJoinHardWrappedUrl({
            accumulatedUrl: accumulated,
            curEndCol,
            curRowFull: curRowData.full,
            curRowCols,
            nextRest,
            nextToken,
            nextIndent,
          });
          if (!ok) break;
        }

        const nextEndIdx = nextFrom + nextToken.length;
        pieces.push({
          row: nextRowIndex,
          startIdx: nextFrom,
          endIdx: nextEndIdx,
          text: nextToken,
        });
        accumulated += nextToken;
        curRow = nextRowIndex;
        curEndIdx = nextEndIdx;
        curContentEnd = nextBorder.contentEnd;
        curHasLeftBorder = curHasLeftBorder || nextBorder.hasLeftBorder;
        curRowData = nextRowData;
      }

      // Trim trailing sentence punctuation ONLY from the final end of the joined URL.
      const trimmedUrl = trimUrlTrailingPunctuation(accumulated);
      if (!isSafeExternalUrl(trimmedUrl)) continue;

      let toTrim = accumulated.length - trimmedUrl.length;
      while (toTrim > 0 && pieces.length > 0) {
        const last = pieces[pieces.length - 1];
        const pieceLen = last.endIdx - last.startIdx;
        if (toTrim >= pieceLen) {
          toTrim -= pieceLen;
          pieces.pop();
        } else {
          last.endIdx -= toTrim;
          toTrim = 0;
        }
      }
      if (pieces.length === 0) continue;

      const firstPiece = pieces[0];
      const lastPiece = pieces[pieces.length - 1];
      if (firstPiece.row > row || lastPiece.row < row) continue;

      const segments: RowUrlSegment[] = [];
      for (const p of pieces) {
        const rData = getRow(p.row)!;
        const sCol = rData.columns[p.startIdx];
        const eCol = rData.columns[p.endIdx - 1];
        if (sCol === undefined || eCol === undefined) continue;
        segments.push({ row: p.row, start: sCol, end: eCol });
      }
      if (segments.length === 0) continue;

      const key = `${segments[0].row}:${segments[0].start}:${trimmedUrl}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      out.push({
        url: trimmedUrl,
        start: { row: segments[0].row, column: segments[0].start },
        end: {
          row: segments[segments.length - 1].row,
          column: segments[segments.length - 1].end,
        },
        segments,
      });
    }
  }

  return out;
}
