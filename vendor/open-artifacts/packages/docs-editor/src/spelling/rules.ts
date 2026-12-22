/** Pure client-side spelling and mechanical quick-fix rules. */
import type { Node as PMNode } from 'prosemirror-model';
import { isSuggestionMark } from '../editor/schema.ts';
import { COMMON_JOINED, COMMON_TYPOS, preserveCase } from './dictionary.ts';

export type IssueKind = 'spelling' | 'grammar';

export interface SpellingIssue {
  id: string;
  kind: IssueKind;
  rule: string;
  label: string;
  from: number;
  to: number;
  word: string;
  suggestions: string[];
  canAddToDictionary: boolean;
}

const URL_RE = /\b(?:https?:\/\/|www\.|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\S*/gi;
const VOWEL_SOUND_CONSONANTS = /^(?:hour|hours|hourly|honest|honestly|honesty|honor|honors|honorable|honour|honourable|heir|heirs|heiress|herb|herbs)\b/i;
const CONSONANT_SOUND_VOWELS = /^(?:uni(?:t|ts|ted|form|verse|versity|que|on|ons|lateral|corn)|use(?:d|r|rs|ful|less|s)?|usual|usually|euro(?:pe|pean|s)?|one|once|utensil|utility|utilities|eulogy|euphemism|ukulele)\b/i;
const KNOWN_ABBREV = /(?:^|[\s(])(?:e\.g|i\.e|vs|etc|Mr|Mrs|Ms|Dr|Prof|Jr|Sr|St|Inc|Ltd|No|Fig|Vol|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|U\.S|U\.K)$/i;

interface Span {
  start: number;
  end: number;
}

function excludedSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (const match of text.matchAll(URL_RE)) {
    if (match.index !== undefined) spans.push({ start: match.index, end: match.index + match[0].length });
  }
  return spans;
}

function overlaps(spans: readonly Span[], start: number, end: number): boolean {
  return spans.some(s => start < s.end && end > s.start);
}

/** Analyzes a single text segment at `baseOffset` for spelling and mechanical issues. */
export function analyzeText(
  text: string,
  baseOffset: number,
  ignored: ReadonlySet<string> = new Set(),
  dictionary: ReadonlySet<string> = new Set(),
): SpellingIssue[] {
  if (!text.trim()) return [];
  const skip = excludedSpans(text);
  const issues: SpellingIssue[] = [];
  const taken: Span[] = [];

  const push = (
    rule: string,
    kind: IssueKind,
    label: string,
    start: number,
    end: number,
    suggestions: string[],
    canAddToDictionary = false,
  ) => {
    if (start < 0 || end <= start || overlaps(skip, start, end) || overlaps(taken, start, end)) return;
    const word = text.slice(start, end);
    if (canAddToDictionary) {
      const lower = word.toLowerCase();
      if (ignored.has(lower) || dictionary.has(lower)) return;
    } else if (ignored.has(`${rule}:${word.toLowerCase()}`)) {
      return;
    }
    taken.push({ start, end });
    issues.push({
      id: `${baseOffset + start}-${baseOffset + end}-${rule}`,
      kind,
      rule,
      label,
      from: baseOffset + start,
      to: baseOffset + end,
      word,
      suggestions,
      canAddToDictionary,
    });
  };

  // 1. Double period (not ellipsis "...")
  for (const match of text.matchAll(/(?<!\.)\.\.(?!\.)/g)) {
    const start = match.index!;
    push('double-period', 'grammar', 'Double period', start, start + 2, ['.']);
  }

  // 2. Double comma
  for (const match of text.matchAll(/,{2,}/g)) {
    const start = match.index!;
    push('double-comma', 'grammar', 'Double comma', start, start + match[0].length, [',']);
  }

  // 3. Extra punctuation (repeated ?? / !! / ;; or mixed ., / ,.)
  for (const match of text.matchAll(/(?:[!?]{2,}|;{2,}|\.,|,\.)/g)) {
    const start = match.index!;
    const raw = match[0];
    const fix = raw[0] === ',' && raw[1] === '.' ? '.' : raw[0]!;
    push('extra-punctuation', 'grammar', 'Extra punctuation', start, start + raw.length, [fix]);
  }

  // 4. Double space between words
  for (const match of text.matchAll(/(?<=\S) {2,}(?=\S)/g)) {
    const start = match.index!;
    push('double-space', 'grammar', 'Double space', start, start + match[0].length, [' ']);
  }

  // 5. Extra space before punctuation
  for (const match of text.matchAll(/(?<=\S) +([,.;:?!])(?=\s|$)/g)) {
    const start = match.index!;
    push('extra-space', 'grammar', 'Extra space', start, start + match[0].length, [match[1]!]);
  }

  // 6. Missing space after punctuation (skipping decimals, file extensions, abbreviations, initials)
  for (const match of text.matchAll(/([,;:?!.])([A-Za-z])/g)) {
    const start = match.index!;
    const punct = match[1]!;
    const nextChar = match[2]!;
    if (punct === '.') {
      const before = text.slice(0, start);
      const after = text.slice(start + 1);
      // Skip abbreviations like e.g., i.e., U.S., file extensions like .ts/.json, or domain-like foo.bar
      if (KNOWN_ABBREV.test(before)) continue;
      if (/^[a-z0-9]{1,5}\b/i.test(after) && /[A-Za-z0-9_-]$/.test(before) && nextChar === nextChar.toLowerCase()) continue;
      // Only flag `.` followed by an uppercase letter starting a sentence (e.g., "end.Next")
      if (nextChar !== nextChar.toUpperCase()) continue;
    }
    if (punct === ':' && /^\d/.test(text.slice(start + 1))) continue;
    if (punct === ',' && /\d$/.test(text.slice(0, start)) && /^\d/.test(text.slice(start + 1))) continue;
    push('missing-space', 'grammar', 'Missing space', start, start + 2, [`${punct} ${nextChar}`]);
  }

  // 7. Repeated word ("the the")
  for (const match of text.matchAll(/\b([A-Za-z]{2,})\s+\1\b/gi)) {
    const start = match.index!;
    const first = match[1]!;
    push('repeated-word', 'grammar', 'Repeated word', start, start + match[0].length, [first]);
  }

  // 8. "A" or "an" article mismatch
  for (const match of text.matchAll(/\b(a|an)\s+([A-Za-z][a-z]{1,})\b/gi)) {
    const start = match.index!;
    const article = match[1]!;
    const next = match[2]!;
    const lowerArticle = article.toLowerCase();
    const startsVowel = /^[aeiou]/i.test(next);
    const wantsAn = (startsVowel && !CONSONANT_SOUND_VOWELS.test(next)) || VOWEL_SOUND_CONSONANTS.test(next);
    if (lowerArticle === 'a' && wantsAn) {
      push('article', 'grammar', '\u201cA\u201d or \u201can\u201d', start, start + article.length, [preserveCase(article, 'an')]);
    } else if (lowerArticle === 'an' && !wantsAn) {
      push('article', 'grammar', '\u201cA\u201d or \u201can\u201d', start, start + article.length, [preserveCase(article, 'a')]);
    }
  }

  // 9. Needs a capital after sentence end (". hello" -> ". Hello")
  for (const match of text.matchAll(/([.!?])\s+([a-z])([a-z]{1,})\b/g)) {
    const punctIdx = match.index!;
    if (match[1] === '.' && KNOWN_ABBREV.test(text.slice(0, punctIdx))) continue;
    const wordStart = punctIdx + match[0].length - (1 + match[3]!.length);
    const wordEnd = punctIdx + match[0].length;
    const rawWord = match[2]! + match[3]!;
    push('needs-capital', 'grammar', 'Needs a capital', wordStart, wordEnd, [rawWord[0]!.toUpperCase() + rawWord.slice(1)]);
  }

  // 10. Joined words & common misspellings
  for (const match of text.matchAll(/\b[A-Za-z]{2,}\b/g)) {
    const start = match.index!;
    const raw = match[0];
    const end = start + raw.length;
    const lower = raw.toLowerCase();
    if (Object.hasOwn(COMMON_JOINED, lower)) {
      const joined = COMMON_JOINED[lower]!;
      push('joined-words', 'grammar', 'Joined words', start, end, [preserveCase(raw, joined)], true);
      continue;
    }
    if (Object.hasOwn(COMMON_TYPOS, lower)) {
      const fixes = COMMON_TYPOS[lower]!.map(s => preserveCase(raw, s));
      push('misspelling', 'spelling', 'Spelling', start, end, fixes, true);
    }
  }

  issues.sort((a, b) => a.from - b.from);
  return issues;
}

/** Collects all spelling and mechanical issues across editable textblocks in a ProseMirror document. */
export function analyzeDoc(
  doc: PMNode,
  ignored: ReadonlySet<string>,
  dictionary: ReadonlySet<string>,
): SpellingIssue[] {
  const out: SpellingIssue[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code || node.attrs.suggestId) return false;
    if (!node.isTextblock) return true;
    // Build plain text for the textblock while masking code/link/suggestion runs with U+FFFC
    // so character indices align 1:1 with ProseMirror offsets (`pos + 1 + offset`).
    let text = '';
    const blockStart = pos + 1;
    node.forEach(child => {
      if (!child.isText) {
        text += '\ufffc'.repeat(child.nodeSize);
        return;
      }
      const skipMarks = child.marks.some(m => isSuggestionMark(m) || m.type.name === 'code' || m.type.name === 'link');
      const chunk = child.text ?? '';
      text += skipMarks ? '\ufffc'.repeat(chunk.length) : chunk;
    });
    const found = analyzeText(text, blockStart, ignored, dictionary);
    for (const issue of found) out.push(issue);
    return false;
  });
  return out;
}
