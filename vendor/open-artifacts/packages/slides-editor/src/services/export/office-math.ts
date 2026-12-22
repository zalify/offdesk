/**
 * Converts a UnicodeMath expression (`parseUnicodeMath` AST) into Office Math
 * Markup Language (`<m:oMath>`) wrapped inside a DrawingML `<a14:m>` block
 * so mathematical formulas export as editable native equations in PowerPoint.
 */

import { parseUnicodeMath, type MathNode } from '@openartifactsai/slides-core';

const NS_A14 = 'http://schemas.microsoft.com/office/drawing/2010/main';
const NS_M = 'http://schemas.openxmlformats.org/officeDocument/2006/math';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderRun(text: string, plain = false): string {
  const rPr = plain ? '<m:rPr><m:nor/></m:rPr>' : '';
  return `<m:r>${rPr}<m:t>${esc(text)}</m:t></m:r>`;
}

function renderNode(node: MathNode): string {
  switch (node.kind) {
    case 'id':
      return renderRun(node.text, false);
    case 'num':
    case 'op':
    case 'text':
      return renderRun(node.text, true);
    case 'row':
      return node.items.map(renderNode).join('');
    case 'frac':
      return `<m:f><m:num>${renderNode(node.num)}</m:num><m:den>${renderNode(node.den)}</m:den></m:f>`;
    case 'sup':
      return `<m:sSup><m:e>${renderNode(node.base)}</m:e><m:sup>${renderNode(node.sup)}</m:sup></m:sSup>`;
    case 'sub':
      return `<m:sSub><m:e>${renderNode(node.base)}</m:e><m:sub>${renderNode(node.sub)}</m:sub></m:sSub>`;
    case 'subsup':
      return `<m:sSubSup><m:e>${renderNode(node.base)}</m:e><m:sub>${renderNode(node.sub)}</m:sub><m:sup>${renderNode(node.sup)}</m:sup></m:sSubSup>`;
    case 'sqrt':
      return node.degree
        ? `<m:rad><m:deg>${renderNode(node.degree)}</m:deg><m:e>${renderNode(node.body)}</m:e></m:rad>`
        : `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${renderNode(node.body)}</m:e></m:rad>`;
    case 'fence':
      return (
        `<m:d><m:dPr><m:begChr m:val="${esc(node.open)}"/><m:endChr m:val="${esc(node.close)}"/></m:dPr>` +
        `<m:e>${renderNode(node.body)}</m:e></m:d>`
      );
    case 'nary': {
      const subXml = node.sub ? `<m:sub>${renderNode(node.sub)}</m:sub>` : '<m:sub/>';
      const supXml = node.sup ? `<m:sup>${renderNode(node.sup)}</m:sup>` : '<m:sup/>';
      return `<m:nary><m:naryPr><m:chr m:val="${esc(node.op)}"/></m:naryPr>${subXml}${supXml}<m:e>${renderNode(node.body)}</m:e></m:nary>`;
    }
    case 'matrix': {
      const rowsXml = node.rows
        .map((row) => `<m:mr>${row.map((cell) => `<m:e>${renderNode(cell)}</m:e>`).join('')}</m:mr>`)
        .join('');
      return `<m:m>${rowsXml}</m:m>`;
    }
  }
}

/** Converts UnicodeMath source text into a DrawingML `<a14:m>` equation wrapper. */
export function unicodeMathToOmml(source: string): string {
  const ast = parseUnicodeMath(source);
  const body = renderNode(ast);
  return `<a14:m xmlns:a14="${NS_A14}"><m:oMathPara xmlns:m="${NS_M}"><m:oMath>${body}</m:oMath></m:oMathPara></a14:m>`;
}
