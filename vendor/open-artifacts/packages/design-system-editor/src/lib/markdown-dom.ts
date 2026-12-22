/** Adjacent pieces of one style are frequently separate DOM nodes after editing.
 * Write one pair of delimiters with any outer whitespace outside the pair. */
function mark(node: Node): string {
  if (!(node instanceof HTMLElement)) return '';
  switch (node.tagName) {
    case 'B': case 'STRONG': return '**';
    case 'I': case 'EM': return '*';
    case 'S': case 'DEL': case 'STRIKE': return '~~';
    case 'SPAN':
      if (/^(bold(er)?|[6-9]00)$/.test(node.style.fontWeight)) return '**';
      if (node.style.fontStyle === 'italic') return '*';
      if (node.style.textDecorationLine.includes('line-through')) return '~~';
  }
  return '';
}

function childrenOf(parent: Node): string {
  let output = '';
  let child = parent.firstChild;
  while (child) {
    const delimiter = mark(child);
    if (!delimiter) {
      output += markdownOf(child);
      child = child.nextSibling;
      continue;
    }
    let run = '';
    do {
      run += childrenOf(child);
      child = child.nextSibling;
    } while (child && mark(child) === delimiter);
    output += run.replace(/\S[\s\S]*\S|\S/, (body) => delimiter + body + delimiter);
  }
  return output;
}

/** An item whose `value` is the one before it: the browser copied it onto an item that Enter split off. */
function copiedNumber(item: Element): boolean {
  const value = item.getAttribute('value');
  return value !== null && item.previousElementSibling?.getAttribute('value') === value;
}

/** Drops the numbers Enter copied onto new list items, so they count on from the item before them. */
export function dropCopiedNumbers(root: Element): void {
  for (const item of root.querySelectorAll('ol > li[value]')) if (copiedNumber(item)) item.removeAttribute('value');
}

/** A list's `start` or an item's `value`, when it is a whole number of up to four digits. */
function wholeNumber(text: string | null): number | undefined {
  return text !== null && /^\d{1,4}$/.test(text) ? Number(text) : undefined;
}

function tickFence(text: string, shortest: number): string {
  let width = shortest;
  for (const run of text.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
  return '`'.repeat(width);
}

/** Serialize edited browser markup back to the Markdown a brand book stores. */
export function markdownOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.nodeValue || '').replace(/\u00a0/g, ' ');
  if (!(node instanceof HTMLElement)) return '';
  const contents = () => childrenOf(node);
  switch (node.tagName) {
    case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6':
      return '#'.repeat(Number(node.dataset.level || node.tagName.slice(1))) + ' ' + contents() + '\n\n';
    case 'P': case 'DIV': return contents().trimEnd() + '\n\n';
    case 'BR': return '  \n';
    case 'CODE': {
      const value = node.textContent ?? '';
      const fence = tickFence(value, 1);
      const pad = /^`|`$|^ .* $/.test(value) && value.trim() ? ' ' : '';
      return fence + pad + value + pad + fence;
    }
    case 'PRE': {
      const clone = node.cloneNode(true) as HTMLElement;
      for (const br of clone.querySelectorAll('br')) br.replaceWith('\n');
      const code = clone.textContent ?? '';
      const fence = tickFence(code, 3);
      return fence + (node.dataset.lang || '') + '\n' + code + '\n' + fence + '\n\n';
    }
    case 'BLOCKQUOTE': return contents().trimEnd().split('\n').map((line) => '> ' + line).join('\n') + '\n\n';
    case 'HR': return '---\n\n';
    case 'A': return '[' + contents() + '](' + (node.dataset.target ?? node.getAttribute('href') ?? '') + ')';
    case 'IMG': return '![' + (node.getAttribute('alt') || '') + '](' + (node.dataset.target ?? node.getAttribute('src') ?? '') + ')';
    case 'INPUT': return node instanceof HTMLInputElement && node.type === 'checkbox' ? (node.checked ? '[x] ' : '[ ] ') : '';
    case 'UL': case 'OL': {
      // Each item is written with the number it shows; what it holds is indented under its marker.
      let shown = wholeNumber(node.getAttribute('start')) ?? 1;
      return (node.parentElement?.tagName === 'LI' ? '\n' : '') + Array.from(node.children, (item, i) => {
        if (i > 0) shown = copiedNumber(item) ? shown + 1 : wholeNumber(item.getAttribute('value')) ?? shown + 1;
        const marker = node.tagName === 'UL' ? '- ' : `${Math.min(shown, 9999)}. `;
        const nested = childrenOf(item).trimEnd().split('\n');
        return marker + nested.join('\n' + ' '.repeat(marker.length));
      }).join('\n') + '\n\n';
    }
    case 'TABLE': {
      const rows = Array.from((node as HTMLTableElement).rows);
      if (!rows[0]) return '';
      const cells = (values: string[]) => '| ' + values.join(' | ') + ' |';
      const row = (tr: HTMLTableRowElement) => cells(Array.from(tr.cells, (cell) => childrenOf(cell).trim().replace(/\|/g, '\\|')));
      const alignment = Array.from(rows[0].cells, (cell) => ({ center: ':---:', left: ':---', right: '---:' })[cell.style.textAlign] ?? '---');
      return [row(rows[0]), cells(alignment), ...rows.slice(1).map(row)].join('\n') + '\n\n';
    }
    default: return contents();
  }
}
