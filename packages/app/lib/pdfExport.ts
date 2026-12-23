import { marked, type Token, type Tokens } from "marked";

export interface PdfJpegPage {
  jpeg: Uint8Array;
  widthPx: number;
  heightPx: number;
  pageWidthPt: number;
  pageHeightPt: number;
}

const SANS_FONT =
  "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Helvetica Neue', Arial, sans-serif";
const MONO_FONT =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace";

const PORTRAIT_PX = { width: 1240, height: 1754, ptW: 595.28, ptH: 841.89 };
const LANDSCAPE_PX = { width: 1754, height: 1240, ptW: 841.89, ptH: 595.28 };

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Assemble a standards-compliant PDF 1.4 binary from one or more JPEG-encoded
 * pages (`/Filter /DCTDecode`). Pure TypeScript with zero external dependencies;
 * works identically in macOS/Windows/Linux Tauri WebViews, iOS, Android, and browsers.
 */
export function buildPdfFromJpegPages(pages: readonly PdfJpegPage[]): Uint8Array {
  if (pages.length === 0) {
    throw new Error("Cannot build PDF with zero pages");
  }

  const chunks: Uint8Array[] = [];
  let cursor = 0;
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    cursor += bytes.length;
  };
  const pushAscii = (text: string) => push(asciiBytes(text));

  // Header + binary marker bytes
  pushAscii("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Object numbering:
  // 1: Catalog
  // 2: Pages
  // For page i (0-based):
  //   pageObj = 3 + i * 3
  //   imgObj  = 4 + i * 3
  //   cntObj  = 5 + i * 3
  const totalObjects = 2 + pages.length * 3;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);

  const beginObj = (id: number) => {
    offsets[id] = cursor;
    pushAscii(`${id} 0 obj\n`);
  };
  const endObj = () => {
    pushAscii("\nendobj\n");
  };

  // 1: Catalog
  beginObj(1);
  pushAscii("<< /Type /Catalog /Pages 2 0 R >>");
  endObj();

  // 2: Pages
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  beginObj(2);
  pushAscii(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  endObj();

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageObj = 3 + i * 3;
    const imgObj = 4 + i * 3;
    const cntObj = 5 + i * 3;
    const pw = page.pageWidthPt.toFixed(2);
    const ph = page.pageHeightPt.toFixed(2);

    // Page object
    beginObj(pageObj);
    pushAscii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] ` +
        `/Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${cntObj} 0 R >>`,
    );
    endObj();

    // Image XObject
    beginObj(imgObj);
    pushAscii(
      `<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    );
    push(page.jpeg);
    pushAscii("\nendstream");
    endObj();

    // Page content stream: draw full-bleed image onto MediaBox
    const stream = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;
    const streamBytes = asciiBytes(stream);
    beginObj(cntObj);
    pushAscii(`<< /Length ${streamBytes.length} >>\nstream\n`);
    push(streamBytes);
    pushAscii("endstream");
    endObj();
  }

  // Xref table
  const xrefOffset = cursor;
  pushAscii(`xref\n0 ${totalObjects + 1}\n`);
  pushAscii("0000000000 65535 f \n");
  for (let id = 1; id <= totalObjects; id++) {
    pushAscii(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }

  pushAscii(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return concatUint8Arrays(chunks);
}

// ── High-DPI Canvas A4 Paginator ──────────────────────────────────────

function decodeDataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("Invalid canvas data URL");
  const bin = atob(dataUrl.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function inlineTokensToPlainText(tokens: readonly Token[] | undefined): string {
  if (!tokens || tokens.length === 0) return "";
  let out = "";
  for (const tok of tokens) {
    switch (tok.type) {
      case "text": {
        const t = tok as Tokens.Text;
        out += t.tokens ? inlineTokensToPlainText(t.tokens) : t.text;
        break;
      }
      case "strong":
      case "em":
      case "del": {
        const t = tok as Tokens.Strong;
        out += inlineTokensToPlainText(t.tokens);
        break;
      }
      case "codespan":
        out += (tok as Tokens.Codespan).text;
        break;
      case "link": {
        const t = tok as Tokens.Link;
        out += inlineTokensToPlainText(t.tokens) || t.text || t.href;
        break;
      }
      case "image":
        out += (tok as Tokens.Image).text || "";
        break;
      case "br":
        out += "\n";
        break;
      case "escape":
        out += (tok as Tokens.Escape).text;
        break;
      default:
        if ("text" in tok && typeof tok.text === "string") out += tok.text;
        break;
    }
  }
  return out;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const out: string[] = [];
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
  for (const para of paragraphs) {
    if (!para) {
      out.push("");
      continue;
    }
    let line = "";
    // Split on spaces while preserving them so ASCII words don't break mid-word
    // unless a single word is wider than maxWidth, while CJK characters wrap naturally.
    const units = Array.from(para);
    for (let i = 0; i < units.length; i++) {
      const ch = units[i];
      const next = line + ch;
      if (ctx.measureText(next).width <= maxWidth) {
        line = next;
      } else if (line.length === 0) {
        out.push(ch);
      } else {
        // Try backing up to last ASCII space if breaking inside a Latin word
        const isAsciiLetter = /[A-Za-z0-9_-]/.test(ch);
        const lastSpace = isAsciiLetter ? line.lastIndexOf(" ") : -1;
        if (lastSpace > 0 && lastSpace > line.length - 24) {
          out.push(line.slice(0, lastSpace));
          line = line.slice(lastSpace + 1) + ch;
        } else {
          out.push(line);
          line = ch === " " ? "" : ch;
        }
      }
    }
    if (line.length > 0) out.push(line);
  }
  return out.length > 0 ? out : [""];
}

interface PageCanvas {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

class A4CanvasWriter {
  readonly width: number;
  readonly height: number;
  readonly ptW: number;
  readonly ptH: number;
  readonly marginX = 96;
  readonly marginTop = 92;
  readonly marginBottom = 92;
  readonly contentWidth: number;
  readonly maxY: number;
  readonly title: string;

  pages: PageCanvas[] = [];
  y = 0;

  constructor(title: string, landscape: boolean) {
    const dim = landscape ? LANDSCAPE_PX : PORTRAIT_PX;
    this.width = dim.width;
    this.height = dim.height;
    this.ptW = dim.ptW;
    this.ptH = dim.ptH;
    this.contentWidth = this.width - this.marginX * 2;
    this.maxY = this.height - this.marginBottom;
    this.title = title;
    this.newPage();
  }

  get ctx(): CanvasRenderingContext2D {
    return this.pages[this.pages.length - 1].ctx;
  }

  newPage(): void {
    const canvas = document.createElement("canvas");
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.textBaseline = "top";
    this.pages.push({ canvas, ctx });
    this.y = this.marginTop;
  }

  ensureSpace(neededPx: number): void {
    if (this.y + neededPx > this.maxY && this.y > this.marginTop + 8) {
      this.newPage();
    }
  }

  drawTitleHeader(title: string): void {
    const clean = title.trim();
    if (!clean) return;
    const ctx = this.ctx;
    ctx.font = `700 34px ${SANS_FONT}`;
    ctx.fillStyle = "#0f172a";
    const lines = wrapText(ctx, clean, this.contentWidth);
    const lh = 46;
    for (const line of lines) {
      this.ensureSpace(lh);
      this.ctx.font = `700 34px ${SANS_FONT}`;
      this.ctx.fillStyle = "#0f172a";
      this.ctx.fillText(line, this.marginX, this.y);
      this.y += lh;
    }
    this.y += 10;
    this.ctx.strokeStyle = "#cbd5e1";
    this.ctx.lineWidth = 2;
    this.ctx.beginPath();
    this.ctx.moveTo(this.marginX, this.y);
    this.ctx.lineTo(this.marginX + this.contentWidth, this.y);
    this.ctx.stroke();
    this.y += 24;
  }

  drawHeading(depth: number, text: string): void {
    const sizes = [32, 27, 23, 20, 19, 18];
    const px = sizes[Math.min(Math.max(depth - 1, 0), sizes.length - 1)];
    const lh = Math.round(px * 1.4);
    const spaceBefore = depth <= 2 ? 24 : 18;
    const spaceAfter = 10;
    this.ctx.font = `700 ${px}px ${SANS_FONT}`;
    const lines = wrapText(this.ctx, text, this.contentWidth);
    // Keep heading together with at least 1 following line
    this.ensureSpace(spaceBefore + lines.length * lh + spaceAfter + 34);
    if (this.y > this.marginTop + 4) this.y += spaceBefore;
    for (const line of lines) {
      this.ensureSpace(lh);
      this.ctx.font = `700 ${px}px ${SANS_FONT}`;
      this.ctx.fillStyle = depth === 1 ? "#0f172a" : "#1e293b";
      this.ctx.fillText(line, this.marginX, this.y);
      this.y += lh;
    }
    this.y += spaceAfter;
  }

  drawParagraph(text: string, opts?: { indent?: number; color?: string; font?: string }): void {
    const indent = opts?.indent ?? 0;
    const font = opts?.font ?? `400 20px ${SANS_FONT}`;
    const color = opts?.color ?? "#1e293b";
    const lh = 33;
    this.ctx.font = font;
    const lines = wrapText(this.ctx, text, this.contentWidth - indent);
    for (const line of lines) {
      this.ensureSpace(lh);
      this.ctx.font = font;
      this.ctx.fillStyle = color;
      this.ctx.fillText(line, this.marginX + indent, this.y);
      this.y += lh;
    }
    this.y += 10;
  }

  drawBlockquote(text: string): void {
    const font = `400 19px ${SANS_FONT}`;
    const lh = 31;
    const padLeft = 24;
    this.ctx.font = font;
    const lines = wrapText(this.ctx, text, this.contentWidth - padLeft - 12);
    const startY = this.y;
    for (let i = 0; i < lines.length; i++) {
      if (this.y + lh > this.maxY && this.y > this.marginTop + 8) {
        // Draw bar for portion on previous page
        this.ctx.fillStyle = "#94a3b8";
        this.ctx.fillRect(this.marginX, startY, 5, this.y - startY);
        this.newPage();
      }
      const lineY = this.y;
      this.ctx.fillStyle = "#94a3b8";
      this.ctx.fillRect(this.marginX, lineY, 5, lh);
      this.ctx.font = font;
      this.ctx.fillStyle = "#475569";
      this.ctx.fillText(lines[i], this.marginX + padLeft, lineY + 2);
      this.y += lh;
    }
    this.y += 12;
  }

  drawCodeBlock(code: string): void {
    const font = `400 17px ${MONO_FONT}`;
    const lh = 26;
    const padX = 18;
    const padY = 14;
    this.ctx.font = font;
    const lines = wrapText(this.ctx, code, this.contentWidth - padX * 2);
    let idx = 0;
    while (idx < lines.length) {
      const availLines = Math.max(
        1,
        Math.floor((this.maxY - this.y - padY * 2) / lh),
      );
      if (availLines < 2 && this.y > this.marginTop + 8) {
        this.newPage();
        continue;
      }
      const chunk = lines.slice(idx, idx + availLines);
      const boxH = chunk.length * lh + padY * 2;
      this.ctx.fillStyle = "#f1f5f9";
      this.ctx.fillRect(this.marginX, this.y, this.contentWidth, boxH);
      this.ctx.strokeStyle = "#cbd5e1";
      this.ctx.lineWidth = 1;
      this.ctx.strokeRect(this.marginX, this.y, this.contentWidth, boxH);
      this.ctx.font = font;
      this.ctx.fillStyle = "#0f172a";
      let cy = this.y + padY;
      for (const line of chunk) {
        this.ctx.fillText(line, this.marginX + padX, cy);
        cy += lh;
      }
      this.y += boxH + 14;
      idx += chunk.length;
      if (idx < lines.length) this.newPage();
    }
  }

  drawHr(): void {
    this.ensureSpace(24);
    this.y += 8;
    this.ctx.strokeStyle = "#cbd5e1";
    this.ctx.lineWidth = 1.5;
    this.ctx.beginPath();
    this.ctx.moveTo(this.marginX, this.y);
    this.ctx.lineTo(this.marginX + this.contentWidth, this.y);
    this.ctx.stroke();
    this.y += 18;
  }

  drawList(token: Tokens.List, level = 0): void {
    const startNum = typeof token.start === "number" ? token.start : 1;
    const lh = 31;
    const font = `400 20px ${SANS_FONT}`;
    const indent = level * 28;
    const markerWidth = token.ordered ? 38 : 24;

    token.items.forEach((item, idx) => {
      const marker = item.task
        ? item.checked
          ? "☑"
          : "☐"
        : token.ordered
          ? `${startNum + idx}.`
          : "•";
      const subBlocks = item.tokens ?? [];
      let drewFirstText = false;
      for (const sub of subBlocks) {
        if (sub.type === "list") {
          this.drawList(sub as Tokens.List, level + 1);
          continue;
        }
        const text =
          sub.type === "text" || sub.type === "paragraph"
            ? inlineTokensToPlainText((sub as Tokens.Paragraph).tokens) ||
              (sub as Tokens.Text).text ||
              ""
            : "text" in sub && typeof sub.text === "string"
              ? sub.text
              : "";
        if (!text.trim()) continue;
        this.ctx.font = font;
        const lines = wrapText(
          this.ctx,
          text.trim(),
          this.contentWidth - indent - markerWidth,
        );
        for (let li = 0; li < lines.length; li++) {
          this.ensureSpace(lh);
          this.ctx.font = font;
          this.ctx.fillStyle = "#1e293b";
          if (!drewFirstText && li === 0) {
            this.ctx.fillText(marker, this.marginX + indent, this.y);
            drewFirstText = true;
          }
          this.ctx.fillText(
            lines[li],
            this.marginX + indent + markerWidth,
            this.y,
          );
          this.y += lh;
        }
      }
      this.y += 4;
    });
    if (level === 0) this.y += 8;
  }

  drawTable(headers: readonly string[], rows: readonly (readonly string[])[]): void {
    const colCount = Math.max(1, headers.length);
    const colW = this.contentWidth / colCount;
    const padX = 10;
    const padY = 8;
    const fontSize = colCount >= 6 ? 15 : 17;
    const lh = Math.round(fontSize * 1.4);
    const headerFont = `600 ${fontSize}px ${SANS_FONT}`;
    const bodyFont = `400 ${fontSize}px ${SANS_FONT}`;

    const measureRow = (cells: readonly string[], font: string) => {
      this.ctx.font = font;
      const wrapped = cells.map((cell) =>
        wrapText(this.ctx, cell || "", Math.max(40, colW - padX * 2)),
      );
      const maxLines = Math.max(1, ...wrapped.map((w) => w.length));
      return { wrapped, height: maxLines * lh + padY * 2 };
    };

    const drawRow = (
      wrapped: string[][],
      rowH: number,
      font: string,
      isHeader: boolean,
    ) => {
      const ctx = this.ctx;
      if (isHeader) {
        ctx.fillStyle = "#f1f5f9";
        ctx.fillRect(this.marginX, this.y, this.contentWidth, rowH);
      }
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1;
      for (let c = 0; c < colCount; c++) {
        const x = this.marginX + c * colW;
        ctx.strokeRect(x, this.y, colW, rowH);
        ctx.font = font;
        ctx.fillStyle = isHeader ? "#0f172a" : "#1e293b";
        const cellLines = wrapped[c] ?? [""];
        let cy = this.y + padY;
        for (const line of cellLines) {
          ctx.fillText(line, x + padX, cy);
          cy += lh;
        }
      }
      this.y += rowH;
    };

    const headerMeasured = measureRow(headers, headerFont);
    this.ensureSpace(headerMeasured.height + lh + padY * 2);
    drawRow(headerMeasured.wrapped, headerMeasured.height, headerFont, true);

    for (const row of rows) {
      const padded = headers.map((_, c) => row[c] ?? "");
      const measured = measureRow(padded, bodyFont);
      if (this.y + measured.height > this.maxY && this.y > this.marginTop + 8) {
        this.newPage();
        drawRow(headerMeasured.wrapped, headerMeasured.height, headerFont, true);
      }
      drawRow(measured.wrapped, measured.height, bodyFont, false);
    }
    this.y += 16;
  }

  renderTokens(tokens: readonly Token[]): void {
    for (const tok of tokens) {
      switch (tok.type) {
        case "heading": {
          const t = tok as Tokens.Heading;
          this.drawHeading(t.depth, inlineTokensToPlainText(t.tokens) || t.text);
          break;
        }
        case "paragraph": {
          const t = tok as Tokens.Paragraph;
          this.drawParagraph(inlineTokensToPlainText(t.tokens) || t.text);
          break;
        }
        case "blockquote": {
          const t = tok as Tokens.Blockquote;
          const text =
            t.tokens
              ?.map((sub) =>
                "tokens" in sub && Array.isArray(sub.tokens)
                  ? inlineTokensToPlainText(sub.tokens)
                  : "text" in sub && typeof sub.text === "string"
                    ? sub.text
                    : "",
              )
              .filter(Boolean)
              .join("\n") || t.text;
          this.drawBlockquote(text);
          break;
        }
        case "code": {
          this.drawCodeBlock((tok as Tokens.Code).text);
          break;
        }
        case "list": {
          this.drawList(tok as Tokens.List, 0);
          break;
        }
        case "table": {
          const t = tok as Tokens.Table;
          const headers = t.header.map(
            (cell) => inlineTokensToPlainText(cell.tokens) || cell.text,
          );
          const rows = t.rows.map((r) =>
            r.map((cell) => inlineTokensToPlainText(cell.tokens) || cell.text),
          );
          this.drawTable(headers, rows);
          break;
        }
        case "hr": {
          this.drawHr();
          break;
        }
        case "space":
          break;
        default: {
          if ("text" in tok && typeof tok.text === "string" && tok.text.trim()) {
            this.drawParagraph(tok.text.trim());
          }
          break;
        }
      }
    }
  }

  finish(): Uint8Array {
    const total = this.pages.length;
    const jpegPages: PdfJpegPage[] = this.pages.map((p, idx) => {
      const ctx = p.ctx;
      const footerY = this.height - 54;
      ctx.font = `400 15px ${SANS_FONT}`;
      ctx.fillStyle = "#94a3b8";
      const footerTitle =
        this.title.length > 60 ? `${this.title.slice(0, 60)}…` : this.title;
      ctx.fillText(footerTitle, this.marginX, footerY);
      const pageLabel = `${idx + 1} / ${total}`;
      const labelW = ctx.measureText(pageLabel).width;
      ctx.fillText(pageLabel, this.width - this.marginX - labelW, footerY);

      const dataUrl = p.canvas.toDataURL("image/jpeg", 0.92);
      return {
        jpeg: decodeDataUrlToBytes(dataUrl),
        widthPx: this.width,
        heightPx: this.height,
        pageWidthPt: this.ptW,
        pageHeightPt: this.ptH,
      };
    });
    return buildPdfFromJpegPages(jpegPages);
  }
}

export function renderMarkdownToPdfBytes(
  title: string,
  markdown: string,
): Uint8Array {
  const writer = new A4CanvasWriter(title || "Document", false);
  const tokens = marked.lexer(markdown || "", { gfm: true, breaks: false });
  const firstHeading = tokens.find((t) => t.type === "heading") as
    | Tokens.Heading
    | undefined;
  const cleanTitle = title.trim();
  const skipDuplicateHeader =
    firstHeading &&
    firstHeading.depth === 1 &&
    firstHeading.text.trim().toLowerCase() === cleanTitle.toLowerCase();
  if (cleanTitle && !skipDuplicateHeader) {
    writer.drawTitleHeader(cleanTitle);
  }
  writer.renderTokens(tokens);
  return writer.finish();
}

export function renderTableToPdfBytes(
  title: string,
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): Uint8Array {
  const landscape = headers.length >= 5;
  const writer = new A4CanvasWriter(title || "Table", landscape);
  writer.drawTitleHeader(title || "Table");
  writer.drawTable(headers, rows);
  return writer.finish();
}
