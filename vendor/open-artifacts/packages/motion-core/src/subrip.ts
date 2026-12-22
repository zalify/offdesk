/**
 * Words said in a film written out as a SubRip (.srt) captions file: each line in time order, a long one shared out
 * into pieces of about {@link SUBRIP_PIECE_CHARS} characters, each piece shown for its share of the line's time.
 */

/** About how many characters one caption of the file holds. */
export const SUBRIP_PIECE_CHARS = 76;

/** A line as said: from `at` for `dur` seconds of the film as played. */
export interface SaidSpan {
  at: number;
  dur: number;
  text: string;
}

const plain = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    // Angle brackets read as markup to some players.
    .replace(/</g, '‹')
    .replace(/>/g, '›');

/** `hh:mm:ss,mmm`. */
export function subripTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`;
}

/** The line's words in pieces of about `size` characters, as even as the words allow. */
function pieces(text: string, size: number): string[] {
  const count = Math.max(1, Math.ceil(text.length / size));
  if (count === 1) return [text];
  const aim = text.length / count;
  const out: string[] = [];
  let piece = '';
  for (const word of text.split(' ')) {
    const longer = piece === '' ? word : `${piece} ${word}`;
    // Breaks before the word when the piece is nearer its aim without it.
    if (piece !== '' && out.length < count - 1 && Math.abs(longer.length - aim) > Math.abs(piece.length - aim)) {
      out.push(piece);
      piece = word;
    } else piece = longer;
  }
  if (piece !== '') out.push(piece);
  return out;
}

/** The lines as a SubRip file; '' when none has words inside the film's `end`. */
export function subripText(lines: readonly SaidSpan[], end: number, size: number = SUBRIP_PIECE_CHARS): string {
  const cues: string[] = [];
  for (const line of [...lines].sort((a, b) => a.at - b.at)) {
    const text = plain(line.text);
    if (text === '') continue;
    const parts = pieces(text, size);
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    let done = 0;
    for (const part of parts) {
      const from = line.at + (line.dur * done) / total;
      done += part.length;
      const to = Math.min(end, line.at + (line.dur * done) / total);
      if (to - from < 0.001) continue;
      cues.push(`${cues.length + 1}\n${subripTime(from)} --> ${subripTime(to)}\n${part}\n`);
    }
  }
  return cues.join('\n');
}
