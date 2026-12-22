import type { Paragraph } from './ooxml.ts';

const schemes: Record<string, string> = {
  decimal: 'arabicPeriod',
  'lower-alpha': 'alphaLcPeriod', 'lower-latin': 'alphaLcPeriod',
  'upper-alpha': 'alphaUcPeriod', 'upper-latin': 'alphaUcPeriod',
  'lower-roman': 'romanLcPeriod', 'upper-roman': 'romanUcPeriod',
};

const shapes: Record<string, string> = { disc: '\u2022', circle: '\u25e6', square: '\u25aa' };

function roman(n: number): string {
  if (n > 3999) return String(n);
  const letters = 'IVXLCDM';
  return [...String(n)].map((digit, i, digits) => {
    const at = (digits.length - 1 - i) * 2;
    const one = letters[at]!;
    const value = Number(digit);
    if (value === 4 || value === 9) return one + letters[at + (value === 4 ? 1 : 2)];
    return (value >= 5 ? letters[at + 1] : '') + one.repeat(value % 5);
  }).join('');
}

function counter(type: string, n: number): string {
  if (n < 1 || type === 'decimal') return String(n);
  let text = '';
  if (type.endsWith('-roman')) {
    text = roman(n);
  } else {
    while (n > 0) {
      n--;
      text = String.fromCharCode(65 + n % 26) + text;
      n = Math.floor(n / 26);
    }
  }
  return type.startsWith('lower-') ? text.toLowerCase() : text;
}

interface Marker {
  bullet?: Paragraph['bullet'];
  prefix?: string;
  hanging?: boolean;
}

/**
 * Keep native numbering when it can reproduce the list. A literal marker is
 * its own editable run, so a link or custom color on the first word stays
 * independent. Outside markers get a hanging tab stop at the text edge.
 */
export function listMarker(type: string, inside: boolean, start: number, descending: boolean, index: number): Marker {
  if (type === 'none') return {};
  const symbol = shapes[type];
  if (symbol) return inside ? { prefix: symbol + '\u2003' } : { bullet: { type: 'char', char: symbol } };
  const scheme = schemes[type];
  if (scheme) {
    if (inside || descending || start < 1 || start > 32767) {
      const value = counter(type, start + (descending ? -index : index));
      return { prefix: value + (inside ? '. ' : '.\t'), hanging: !inside };
    }
    return { bullet: { type: 'number', scheme, start: index === 0 ? start : 1 } };
  }
  const literal = /^"(.*)"$/s.exec(type)?.[1];
  if (!literal?.trim()) return {};
  const glyph = literal.trim();
  if (!inside && glyph.length === 1 && !/[\p{C}\p{Z}\p{Emoji_Presentation}]/u.test(glyph)) {
    return { bullet: { type: 'char', char: glyph, ownFont: true } };
  }
  return { prefix: literal, hanging: !inside };
}
