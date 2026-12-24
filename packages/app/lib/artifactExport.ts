import { zipSync, strToU8 } from "fflate";
import { marked, type Token, type Tokens } from "marked";
import {
  getDraftDatabase,
  queryDraftDbRows,
  type DraftDatabase,
  type DraftDbColumn,
  type DraftDbRow,
  type DraftDbValue,
} from "./api";
import { sanitizeFilename, saveDownloadedFile, type SavedDownload } from "./saveDownload";
import { renderMarkdownToPdfBytes, renderTableToPdfBytes } from "./pdfExport";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_MIME = "application/pdf";
const MD_MIME = "text/markdown;charset=utf-8";
const CSV_MIME = "text/csv;charset=utf-8";

// ── Shared helpers ────────────────────────────────────────────────────

/** Strip XML 1.0 illegal control characters and escape XML entities. */
export function escapeXml(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const safe = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
  return safe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function formatDbCellValue(value: DraftDbValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "✓" : "";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

/** Build flat headers & string matrix for a DraftDatabase + its rows. */
export function buildTableMatrix(
  db: Pick<DraftDatabase, "columns">,
  rows: readonly DraftDbRow[],
  titleHeader = "Title",
): { headers: string[]; data: string[][] } {
  const cols: readonly DraftDbColumn[] = db.columns ?? [];
  const headers = [titleHeader, ...cols.map((c) => c.name)];
  const data = rows.map((row) => [
    row.title ?? "",
    ...cols.map((c) => formatDbCellValue(row.properties?.[c.id])),
  ]);
  return { headers, data };
}

/** Fetch a DraftDatabase and all its rows (paginated in batches of 500, capped at 5000). */
export async function fetchFullDraftDatabase(
  dbId: string,
  existingDb?: DraftDatabase | null,
): Promise<{ db: DraftDatabase; rows: DraftDbRow[] }> {
  const db = existingDb ?? (await getDraftDatabase(dbId));
  const rows: DraftDbRow[] = [];
  const pageSize = 500;
  const maxRows = 5000;
  let offset = 0;
  while (offset < maxRows) {
    const page = await queryDraftDbRows(dbId, { limit: pageSize, offset });
    rows.push(...page.rows);
    if (page.rows.length < pageSize || rows.length >= page.total) break;
    offset += page.rows.length;
  }
  return { db, rows };
}

// ── DOCX (OOXML) generator ────────────────────────────────────────────

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  underline?: boolean;
}

interface DocxBuildContext {
  rels: Array<{ id: string; target: string }>;
  nextRelId: number;
}

function addHyperlinkRel(ctx: DocxBuildContext, target: string): string {
  const trimmed = target.trim();
  const id = `rId${ctx.nextRelId++}`;
  ctx.rels.push({ id, target: trimmed });
  return id;
}

function buildRunXml(text: string, style: RunStyle = {}): string {
  if (!text) return "";
  const rPr: string[] = [];
  if (style.code) {
    rPr.push(
      '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas" w:eastAsia="PingFang SC"/>',
      '<w:sz w:val="19"/><w:szCs w:val="19"/>',
      '<w:color w:val="0F172A"/>',
      '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>',
    );
  } else {
    if (style.bold) rPr.push("<w:b/><w:bCs/>");
    if (style.italic) rPr.push("<w:i/><w:iCs/>");
    if (style.strike) rPr.push("<w:strike/>");
    if (style.color) rPr.push(`<w:color w:val="${style.color}"/>`);
    if (style.underline) rPr.push('<w:u w:val="single"/>');
  }
  const rPrXml = rPr.length > 0 ? `<w:rPr>${rPr.join("")}</w:rPr>` : "";
  const lines = text.split(/\r?\n/);
  const body = lines
    .map((line, idx) => {
      const t = `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`;
      return idx === 0 ? t : `<w:br/>${t}`;
    })
    .join("");
  return `<w:r>${rPrXml}${body}</w:r>`;
}

function renderInlineTokensToDocx(
  tokens: readonly Token[] | undefined,
  ctx: DocxBuildContext,
  inherited: RunStyle = {},
): string {
  if (!tokens || tokens.length === 0) return "";
  let out = "";
  for (const tok of tokens) {
    switch (tok.type) {
      case "text": {
        const t = tok as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) {
          out += renderInlineTokensToDocx(t.tokens, ctx, inherited);
        } else {
          out += buildRunXml(t.text, inherited);
        }
        break;
      }
      case "escape": {
        out += buildRunXml((tok as Tokens.Escape).text, inherited);
        break;
      }
      case "strong": {
        out += renderInlineTokensToDocx((tok as Tokens.Strong).tokens, ctx, {
          ...inherited,
          bold: true,
        });
        break;
      }
      case "em": {
        out += renderInlineTokensToDocx((tok as Tokens.Em).tokens, ctx, {
          ...inherited,
          italic: true,
        });
        break;
      }
      case "del": {
        out += renderInlineTokensToDocx((tok as Tokens.Del).tokens, ctx, {
          ...inherited,
          strike: true,
        });
        break;
      }
      case "codespan": {
        out += buildRunXml((tok as Tokens.Codespan).text, {
          ...inherited,
          code: true,
        });
        break;
      }
      case "br": {
        out += "<w:r><w:br/></w:r>";
        break;
      }
      case "link": {
        const link = tok as Tokens.Link;
        const href = (link.href || "").trim();
        const isExternal = /^https?:\/\//i.test(href) || /^mailto:/i.test(href);
        const linkStyle: RunStyle = {
          ...inherited,
          color: "2563EB",
          underline: true,
        };
        const runs =
          link.tokens && link.tokens.length > 0
            ? renderInlineTokensToDocx(link.tokens, ctx, linkStyle)
            : buildRunXml(link.text || href, linkStyle);
        if (isExternal) {
          const rId = addHyperlinkRel(ctx, href);
          out += `<w:hyperlink r:id="${rId}" w:history="1">${runs}</w:hyperlink>`;
        } else {
          out += runs;
        }
        break;
      }
      case "image": {
        const img = tok as Tokens.Image;
        const label = img.text ? `[Image: ${img.text}]` : `[Image: ${img.href}]`;
        out += buildRunXml(label, { ...inherited, italic: true, color: "64748B" });
        break;
      }
      case "html": {
        const raw = (tok as Tokens.HTML).raw ?? "";
        const plain = raw.replace(/<[^>]+>/g, "").trim();
        if (plain) out += buildRunXml(plain, inherited);
        break;
      }
      default: {
        const fallback = "text" in tok && typeof tok.text === "string" ? tok.text : "";
        if (fallback) out += buildRunXml(fallback, inherited);
        break;
      }
    }
  }
  return out;
}

function buildParagraphXml(runsXml: string, pPrInner = ""): string {
  const pPr = pPrInner ? `<w:pPr>${pPrInner}</w:pPr>` : "";
  return `<w:p>${pPr}${runsXml}</w:p>`;
}

function buildCodeBlockXml(code: string): string {
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  const runs = lines
    .map((line, idx) => {
      const t = `<w:t xml:space="preserve">${escapeXml(line || " ")}</w:t>`;
      return idx === 0 ? t : `<w:br/>${t}`;
    })
    .join("");
  return (
    `<w:p><w:pPr>` +
    `<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>` +
    `<w:pBdr>` +
    `<w:top w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/>` +
    `<w:left w:val="single" w:sz="12" w:space="8" w:color="94A3B8"/>` +
    `<w:bottom w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/>` +
    `<w:right w:val="single" w:sz="4" w:space="6" w:color="E2E8F0"/>` +
    `</w:pBdr>` +
    `<w:spacing w:before="100" w:after="140" w:line="260" w:lineRule="auto"/>` +
    `<w:ind w:left="180" w:right="120"/>` +
    `</w:pPr>` +
    `<w:r><w:rPr>` +
    `<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas" w:eastAsia="PingFang SC"/>` +
    `<w:sz w:val="18"/><w:szCs w:val="18"/><w:color w:val="1E293B"/>` +
    `</w:rPr>${runs}</w:r></w:p>`
  );
}

function buildDocxTableXml(
  headerCells: readonly string[],
  bodyRows: readonly (readonly string[])[],
  alignments?: readonly ("left" | "center" | "right" | null)[],
  rawHeaderRuns?: readonly string[],
  rawBodyRuns?: readonly (readonly string[])[],
): string {
  const colCount = Math.max(
    headerCells.length,
    ...bodyRows.map((r) => r.length),
    1,
  );
  const jcOf = (colIdx: number): string => {
    const a = alignments?.[colIdx];
    if (a === "center") return '<w:jc w:val="center"/>';
    if (a === "right") return '<w:jc w:val="right"/>';
    return '<w:jc w:val="left"/>';
  };
  const cellBorders =
    `<w:tcBorders>` +
    `<w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>` +
    `<w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>` +
    `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>` +
    `<w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>` +
    `</w:tcBorders>`;
  const cellMargins =
    `<w:tcMar>` +
    `<w:top w:w="90" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/>` +
    `<w:left w:w="130" w:type="dxa"/><w:right w:w="130" w:type="dxa"/>` +
    `</w:tcMar>`;

  const makeCell = (runsXml: string, colIdx: number, isHeader: boolean): string => {
    const shd = isHeader
      ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>'
      : "";
    return (
      `<w:tc><w:tcPr>${cellBorders}${shd}${cellMargins}<w:vAlign w:val="center"/></w:tcPr>` +
      `<w:p><w:pPr>${jcOf(colIdx)}<w:spacing w:before="0" w:after="0" w:line="250" w:lineRule="auto"/></w:pPr>${runsXml}</w:p>` +
      `</w:tc>`
    );
  };

  const headerRowXml =
    `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>` +
    Array.from({ length: colCount }, (_, idx) => {
      const runs =
        rawHeaderRuns?.[idx] ??
        buildRunXml(headerCells[idx] ?? "", { bold: true, color: "0F172A" });
      return makeCell(runs, idx, true);
    }).join("") +
    `</w:tr>`;

  const bodyRowsXml = bodyRows
    .map((row, rIdx) => {
      const cells = Array.from({ length: colCount }, (_, cIdx) => {
        const runs =
          rawBodyRuns?.[rIdx]?.[cIdx] ??
          buildRunXml(row[cIdx] ?? "", { color: "1E293B" });
        return makeCell(runs, cIdx, false);
      }).join("");
      return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>`;
    })
    .join("");

  return (
    `<w:tbl>` +
    `<w:tblPr>` +
    `<w:tblW w:w="5000" w:type="pct"/>` +
    `<w:tblBorders>` +
    `<w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>` +
    `<w:left w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>` +
    `<w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>` +
    `<w:right w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>` +
    `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>` +
    `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>` +
    `</w:tblBorders>` +
    `<w:tblLayout w:type="autofit"/>` +
    `</w:tblPr>` +
    headerRowXml +
    bodyRowsXml +
    `</w:tbl>` +
    `<w:p><w:pPr><w:spacing w:before="0" w:after="100"/></w:pPr></w:p>`
  );
}

function renderListToDocx(
  list: Tokens.List,
  ctx: DocxBuildContext,
  level = 0,
): string {
  const numId = list.ordered ? 2 : 1;
  const clampedLevel = Math.min(level, 5);
  let out = "";
  for (const item of list.items) {
    const taskPrefix = item.task ? (item.checked ? "☑ " : "☐ ") : "";
    const inlineParts: Token[] = [];
    const nestedLists: Tokens.List[] = [];
    const nestedBlocks: Token[] = [];
    for (const child of item.tokens) {
      if (child.type === "list") {
        nestedLists.push(child as Tokens.List);
      } else if (child.type === "text" || child.type === "paragraph") {
        const sub = (child as Tokens.Text | Tokens.Paragraph).tokens;
        if (sub && sub.length > 0) inlineParts.push(...sub);
        else inlineParts.push(child);
      } else if (child.type === "code" || child.type === "table" || child.type === "blockquote") {
        nestedBlocks.push(child);
      } else {
        inlineParts.push(child);
      }
    }
    const prefixRun = taskPrefix ? buildRunXml(taskPrefix) : "";
    const runs = prefixRun + renderInlineTokensToDocx(inlineParts, ctx);
    out += buildParagraphXml(
      runs,
      `<w:numPr><w:ilvl w:val="${clampedLevel}"/><w:numId w:val="${numId}"/></w:numPr>` +
        `<w:spacing w:before="30" w:after="60" w:line="300" w:lineRule="auto"/>`,
    );
    for (const block of nestedBlocks) {
      out += renderBlockTokensToDocx([block], ctx);
    }
    for (const nested of nestedLists) {
      out += renderListToDocx(nested, ctx, level + 1);
    }
  }
  return out;
}

function renderBlockTokensToDocx(
  tokens: readonly Token[],
  ctx: DocxBuildContext,
): string {
  let out = "";
  for (const tok of tokens) {
    switch (tok.type) {
      case "heading": {
        const h = tok as Tokens.Heading;
        const depth = Math.min(Math.max(h.depth, 1), 6);
        const runs = renderInlineTokensToDocx(h.tokens, ctx);
        out += buildParagraphXml(
          runs,
          `<w:pStyle w:val="Heading${depth}"/><w:keepNext/>`,
        );
        break;
      }
      case "paragraph": {
        const p = tok as Tokens.Paragraph;
        const runs = renderInlineTokensToDocx(p.tokens, ctx);
        out += buildParagraphXml(
          runs,
          `<w:spacing w:before="40" w:after="120" w:line="320" w:lineRule="auto"/>`,
        );
        break;
      }
      case "list": {
        out += renderListToDocx(tok as Tokens.List, ctx, 0);
        break;
      }
      case "code": {
        out += buildCodeBlockXml((tok as Tokens.Code).text);
        break;
      }
      case "blockquote": {
        const bq = tok as Tokens.Blockquote;
        const innerTextTokens: Token[] = [];
        for (const child of bq.tokens) {
          if (child.type === "paragraph" || child.type === "text") {
            const sub = (child as Tokens.Paragraph).tokens;
            if (sub) innerTextTokens.push(...sub);
            else innerTextTokens.push(child);
            innerTextTokens.push({ type: "br", raw: "\n" });
          } else {
            out += renderBlockTokensToDocx([child], ctx);
          }
        }
        while (
          innerTextTokens.length > 0 &&
          innerTextTokens[innerTextTokens.length - 1]?.type === "br"
        ) {
          innerTextTokens.pop();
        }
        if (innerTextTokens.length > 0) {
          const runs = renderInlineTokensToDocx(innerTextTokens, ctx, {
            color: "475569",
          });
          out += buildParagraphXml(
            runs,
            `<w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/>` +
              `<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="94A3B8"/></w:pBdr>` +
              `<w:ind w:left="260" w:right="120"/>` +
              `<w:spacing w:before="80" w:after="120" w:line="300" w:lineRule="auto"/>`,
          );
        }
        break;
      }
      case "table": {
        const tbl = tok as Tokens.Table;
        const headerTexts = tbl.header.map((c) => c.text);
        const headerRuns = tbl.header.map((c) =>
          renderInlineTokensToDocx(c.tokens, ctx, { bold: true, color: "0F172A" }),
        );
        const bodyTexts = tbl.rows.map((r) => r.map((c) => c.text));
        const bodyRuns = tbl.rows.map((r) =>
          r.map((c) => renderInlineTokensToDocx(c.tokens, ctx, { color: "1E293B" })),
        );
        out += buildDocxTableXml(
          headerTexts,
          bodyTexts,
          tbl.align,
          headerRuns,
          bodyRuns,
        );
        break;
      }
      case "hr": {
        out += buildParagraphXml(
          "",
          `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr>` +
            `<w:spacing w:before="120" w:after="120"/>`,
        );
        break;
      }
      case "space":
        break;
      case "html": {
        const plain = ((tok as Tokens.HTML).raw ?? "").replace(/<[^>]+>/g, "").trim();
        if (plain) {
          out += buildParagraphXml(buildRunXml(plain));
        }
        break;
      }
      default: {
        const fallback = "text" in tok && typeof tok.text === "string" ? tok.text : "";
        if (fallback.trim()) {
          out += buildParagraphXml(buildRunXml(fallback));
        }
        break;
      }
    }
  }
  return out;
}

function buildStylesXml(): string {
  const headingStyle = (
    level: number,
    szHalfPt: number,
    before: number,
    after: number,
    color = "0F172A",
  ) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}">` +
    `<w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="${after}" w:line="280" w:lineRule="auto"/></w:pPr>` +
    `<w:rPr><w:b/><w:bCs/><w:color w:val="${color}"/><w:sz w:val="${szHalfPt}"/><w:szCs w:val="${szHalfPt}"/></w:rPr>` +
    `</w:style>`;

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults>` +
    `<w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="PingFang SC" w:cs="Calibri"/>` +
    `<w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="1E293B"/>` +
    `</w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault>` +
    `</w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Title">` +
    `<w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>` +
    `<w:pPr><w:spacing w:before="0" w:after="180"/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="6" w:color="E2E8F0"/></w:pBdr></w:pPr>` +
    `<w:rPr><w:b/><w:bCs/><w:color w:val="0F172A"/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr>` +
    `</w:style>` +
    headingStyle(1, 32, 260, 120) +
    headingStyle(2, 27, 220, 100) +
    headingStyle(3, 24, 180, 80) +
    headingStyle(4, 22, 140, 60, "334155") +
    headingStyle(5, 21, 120, 60, "475569") +
    headingStyle(6, 20, 100, 40, "64748B") +
    `</w:styles>`
  );
}

function buildNumberingXml(): string {
  const bullets = ["•", "◦", "▪", "•", "◦", "▪"];
  const bulletLvls = bullets
    .map(
      (glyph, idx) =>
        `<w:lvl w:ilvl="${idx}">` +
        `<w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${glyph}"/><w:lvlJc w:val="left"/>` +
        `<w:pPr><w:ind w:left="${360 * (idx + 1)}" w:hanging="240"/></w:pPr>` +
        `</w:lvl>`,
    )
    .join("");
  const decimalLvls = Array.from({ length: 6 }, (_, idx) => {
    const levelNum = idx + 1;
    return (
      `<w:lvl w:ilvl="${idx}">` +
      `<w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%${levelNum}."/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${360 * (idx + 1)}" w:hanging="260"/></w:pPr>` +
      `</w:lvl>`
    );
  }).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:abstractNum w:abstractNumId="1">${bulletLvls}</w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="2">${decimalLvls}</w:abstractNum>` +
    `<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>` +
    `<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>` +
    `</w:numbering>`
  );
}

function packDocxZip(
  bodyXml: string,
  ctx: DocxBuildContext,
  landscape = false,
): Uint8Array {
  // A4 portrait: 11906 x 16838 twips; landscape: 16838 x 11906 twips
  const pgSz = landscape
    ? '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>'
    : '<w:pgSz w:w="11906" w:h="16838"/>';
  const pgMar = landscape
    ? '<w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="720" w:footer="720" w:gutter="0"/>'
    : '<w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="720" w:footer="720" w:gutter="0"/>';

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<w:body>${bodyXml}<w:sectPr>${pgSz}${pgMar}</w:sectPr></w:body>` +
    `</w:document>`;

  const docRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` +
    ctx.rels
      .map(
        (rel) =>
          `<Relationship Id="${rel.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(rel.target)}" TargetMode="External"/>`,
      )
      .join("") +
    `</Relationships>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
    `</Types>`;

  return zipSync(
    {
      "[Content_Types].xml": strToU8(contentTypesXml),
      "_rels/.rels": strToU8(rootRelsXml),
      "word/_rels/document.xml.rels": strToU8(docRelsXml),
      "word/styles.xml": strToU8(buildStylesXml()),
      "word/numbering.xml": strToU8(buildNumberingXml()),
      "word/document.xml": strToU8(documentXml),
    },
    { level: 6 },
  );
}

/** Convert a Markdown document into a genuine standards-compliant `.docx` Word file. */
export function markdownToDocxBytes(title: string, markdown: string): Uint8Array {
  const ctx: DocxBuildContext = { rels: [], nextRelId: 3 };
  const tokens = marked.lexer(markdown || "", { gfm: true, breaks: false });
  const trimmedTitle = title.trim();
  const firstNonSpace = tokens.find((t) => t.type !== "space");
  const startsWithSameTitle =
    firstNonSpace?.type === "heading" &&
    (firstNonSpace as Tokens.Heading).depth === 1 &&
    (firstNonSpace as Tokens.Heading).text.trim() === trimmedTitle;

  let bodyXml = "";
  if (trimmedTitle && !startsWithSameTitle) {
    bodyXml += buildParagraphXml(
      buildRunXml(trimmedTitle),
      '<w:pStyle w:val="Title"/>',
    );
  }
  bodyXml += renderBlockTokensToDocx(tokens, ctx);
  if (!bodyXml) {
    bodyXml = buildParagraphXml(buildRunXml(""));
  }
  return packDocxZip(bodyXml, ctx, false);
}

/** Convert a structured Table into a genuine `.docx` Word file (landscape A4 for wide tables). */
export function tableToDocxBytes(
  title: string,
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): Uint8Array {
  const ctx: DocxBuildContext = { rels: [], nextRelId: 3 };
  const trimmedTitle = title.trim() || "Table";
  let bodyXml = buildParagraphXml(
    buildRunXml(trimmedTitle),
    '<w:pStyle w:val="Title"/>',
  );
  bodyXml += buildDocxTableXml(headers, rows);
  return packDocxZip(bodyXml, ctx, headers.length >= 5);
}

// ── CSV (UTF-8 BOM, Excel-friendly) ───────────────────────────────────

function csvCell(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function tableToCsvString(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const lines = [
    headers.map(csvCell).join(","),
    ...rows.map((r) => headers.map((_, idx) => csvCell(r[idx] ?? "")).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

// ── Print / PDF HTML renderer ─────────────────────────────────────────

const PRINT_CONTAINER_ID = "offdesk-artifact-print-root";
const PRINT_STYLE_ID = "offdesk-artifact-print-style";

function stripScriptTags(html: string): string {
  return html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
}

export function markdownToPrintHtml(title: string, markdown: string): string {
  const rendered = stripScriptTags(
    marked.parse(markdown || "", { gfm: true, breaks: false, async: false }) as string,
  );
  const trimmedTitle = title.trim();
  const startsWithH1 = /^\s*<h1[\s>]/i.test(rendered);
  const titleBlock =
    trimmedTitle && !startsWithH1
      ? `<h1 class="odk-export-title">${escapeHtml(trimmedTitle)}</h1>`
      : "";
  return `<article class="odk-export-doc">${titleBlock}${rendered}</article>`;
}

export function tableToPrintHtml(
  title: string,
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const headHtml = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const bodyHtml = rows
    .map(
      (r) =>
        `<tr>${headers
          .map((_, idx) => `<td>${escapeHtml(r[idx] ?? "")}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return (
    `<article class="odk-export-doc odk-export-table-doc">` +
    `<h1 class="odk-export-title">${escapeHtml(title.trim() || "Table")}</h1>` +
    `<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>` +
    `</article>`
  );
}

function buildPrintStylesheet(landscape: boolean): string {
  return `
@media screen {
  #${PRINT_CONTAINER_ID} { display: none !important; }
}
@media print {
  @page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 16mm 16mm; }
  html, body {
    height: auto !important;
    overflow: visible !important;
    background: #ffffff !important;
    color: #111827 !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  body > *:not(#${PRINT_CONTAINER_ID}) { display: none !important; }
  #${PRINT_CONTAINER_ID} {
    display: block !important;
    position: static !important;
    width: 100% !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    color: #111827 !important;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Segoe UI", sans-serif !important;
    font-size: 10.5pt !important;
    line-height: 1.65 !important;
  }
  #${PRINT_CONTAINER_ID} .odk-export-title {
    margin: 0 0 14pt 0;
    padding-bottom: 8pt;
    border-bottom: 1.5pt solid #e2e8f0;
    font-size: 18pt;
    font-weight: 700;
    line-height: 1.3;
    color: #0f172a;
  }
  #${PRINT_CONTAINER_ID} h1 { font-size: 16pt; font-weight: 700; margin: 16pt 0 8pt; color: #0f172a; page-break-after: avoid; break-after: avoid; }
  #${PRINT_CONTAINER_ID} h2 { font-size: 13.5pt; font-weight: 700; margin: 14pt 0 6pt; color: #0f172a; page-break-after: avoid; break-after: avoid; }
  #${PRINT_CONTAINER_ID} h3 { font-size: 11.5pt; font-weight: 600; margin: 12pt 0 5pt; color: #1e293b; page-break-after: avoid; break-after: avoid; }
  #${PRINT_CONTAINER_ID} p { margin: 0 0 8pt; }
  #${PRINT_CONTAINER_ID} ul, #${PRINT_CONTAINER_ID} ol { margin: 0 0 8pt; padding-left: 18pt; }
  #${PRINT_CONTAINER_ID} li { margin: 2pt 0; }
  #${PRINT_CONTAINER_ID} blockquote {
    margin: 8pt 0;
    padding: 6pt 10pt;
    border-left: 3pt solid #94a3b8;
    background: #f8fafc;
    color: #475569;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  #${PRINT_CONTAINER_ID} code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 9pt;
    background: #f1f5f9;
    padding: 1pt 3pt;
    border-radius: 2pt;
    color: #0f172a;
  }
  #${PRINT_CONTAINER_ID} pre {
    margin: 8pt 0;
    padding: 8pt 10pt;
    background: #f1f5f9;
    border: 0.5pt solid #cbd5e1;
    border-radius: 4pt;
    white-space: pre-wrap;
    word-break: break-word;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  #${PRINT_CONTAINER_ID} pre code { background: transparent; padding: 0; font-size: 8.5pt; }
  #${PRINT_CONTAINER_ID} table {
    width: 100%;
    border-collapse: collapse;
    margin: 10pt 0;
    font-size: 9pt;
  }
  #${PRINT_CONTAINER_ID} thead { display: table-header-group; }
  #${PRINT_CONTAINER_ID} tr { page-break-inside: avoid; break-inside: avoid; }
  #${PRINT_CONTAINER_ID} th, #${PRINT_CONTAINER_ID} td {
    border: 0.5pt solid #cbd5e1;
    padding: 5pt 7pt;
    text-align: left;
    vertical-align: top;
    word-break: break-word;
  }
  #${PRINT_CONTAINER_ID} th {
    background: #f1f5f9;
    font-weight: 600;
    color: #0f172a;
  }
  #${PRINT_CONTAINER_ID} hr {
    border: 0;
    border-top: 0.75pt solid #cbd5e1;
    margin: 12pt 0;
  }
  #${PRINT_CONTAINER_ID} a { color: #2563eb; text-decoration: underline; }
  #${PRINT_CONTAINER_ID} img { max-width: 100%; height: auto; page-break-inside: avoid; break-inside: avoid; }
}
`.trim();
}

function triggerPrintHtml(title: string, html: string, landscape = false): void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    throw new Error("Print export requires a browser window");
  }
  document.getElementById(PRINT_CONTAINER_ID)?.remove();
  document.getElementById(PRINT_STYLE_ID)?.remove();

  const style = document.createElement("style");
  style.id = PRINT_STYLE_ID;
  style.textContent = buildPrintStylesheet(landscape);
  document.head.appendChild(style);

  const root = document.createElement("div");
  root.id = PRINT_CONTAINER_ID;
  root.innerHTML = html;
  document.body.appendChild(root);

  const prevTitle = document.title;
  const safeTitle = sanitizeFilename(title || "document");
  document.title = safeTitle;

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.title = prevTitle;
    root.remove();
    style.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup, { once: true });
  window.setTimeout(cleanup, 60_000);

  // Give the browser one frame to lay out the print portal before invoking print
  window.requestAnimationFrame(() => {
    window.print();
  });
}

// ── High-level export actions ─────────────────────────────────────────

export async function exportMarkdownToWord(
  title: string,
  markdown: string,
): Promise<SavedDownload> {
  const bytes = markdownToDocxBytes(title, markdown);
  const base = sanitizeFilename(title || "document");
  const filename = base.toLowerCase().endsWith(".docx") ? base : `${base}.docx`;
  return saveDownloadedFile({
    exported: true,
    filename,
    mime: DOCX_MIME,
    dataBase64: bytesToBase64(bytes),
  });
}

export async function exportMarkdownToPdf(
  title: string,
  markdown: string,
): Promise<SavedDownload> {
  try {
    const bytes = renderMarkdownToPdfBytes(title, markdown);
    const base = sanitizeFilename(title || "document");
    const filename = base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
    return await saveDownloadedFile({
      exported: true,
      filename,
      mime: PDF_MIME,
      dataBase64: bytesToBase64(bytes),
    });
  } catch {
    // Fallback for headless/non-canvas environments
    triggerPrintHtml(title, markdownToPrintHtml(title, markdown), false);
    return { location: "print dialog" };
  }
}

export async function exportMarkdownToMd(
  title: string,
  markdown: string,
): Promise<SavedDownload> {
  const bytes = strToU8(markdown || "");
  const base = sanitizeFilename(title || "document");
  const filename = base.toLowerCase().endsWith(".md") ? base : `${base}.md`;
  return saveDownloadedFile({
    exported: true,
    filename,
    mime: MD_MIME,
    dataBase64: bytesToBase64(bytes),
  });
}

export async function exportDatabaseToWord(
  dbId: string,
  opts?: { db?: DraftDatabase | null; isZh?: boolean },
): Promise<SavedDownload> {
  const { db, rows } = await fetchFullDraftDatabase(dbId, opts?.db);
  const { headers, data } = buildTableMatrix(db, rows, opts?.isZh ? "名称" : "Title");
  const bytes = tableToDocxBytes(db.name, headers, data);
  const base = sanitizeFilename(db.name || "table");
  const filename = base.toLowerCase().endsWith(".docx") ? base : `${base}.docx`;
  return saveDownloadedFile({
    exported: true,
    filename,
    mime: DOCX_MIME,
    dataBase64: bytesToBase64(bytes),
  });
}

export async function exportDatabaseToPdf(
  dbId: string,
  opts?: { db?: DraftDatabase | null; isZh?: boolean },
): Promise<SavedDownload> {
  const { db, rows } = await fetchFullDraftDatabase(dbId, opts?.db);
  const { headers, data } = buildTableMatrix(db, rows, opts?.isZh ? "名称" : "Title");
  try {
    const bytes = renderTableToPdfBytes(db.name, headers, data);
    const base = sanitizeFilename(db.name || "table");
    const filename = base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
    return await saveDownloadedFile({
      exported: true,
      filename,
      mime: PDF_MIME,
      dataBase64: bytesToBase64(bytes),
    });
  } catch {
    triggerPrintHtml(db.name, tableToPrintHtml(db.name, headers, data), headers.length >= 5);
    return { location: "print dialog" };
  }
}

export async function exportDatabaseToCsv(
  dbId: string,
  opts?: { db?: DraftDatabase | null; isZh?: boolean },
): Promise<SavedDownload> {
  const { db, rows } = await fetchFullDraftDatabase(dbId, opts?.db);
  const { headers, data } = buildTableMatrix(db, rows, opts?.isZh ? "名称" : "Title");
  const csv = tableToCsvString(headers, data);
  const base = sanitizeFilename(db.name || "table");
  const filename = base.toLowerCase().endsWith(".csv") ? base : `${base}.csv`;
  return saveDownloadedFile({
    exported: true,
    filename,
    mime: CSV_MIME,
    dataBase64: bytesToBase64(strToU8(csv)),
  });
}
