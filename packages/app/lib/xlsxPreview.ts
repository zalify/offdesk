import { unzipSync, strFromU8 } from "fflate";

export interface XlsxSheet {
  name: string;
  rows: string[][];
  totalRows: number;
  columnCount: number;
  truncated: boolean;
}

export interface ParsedXlsxWorkbook {
  sheets: XlsxSheet[];
}

export interface ParseXlsxOptions {
  maxRows?: number;
  maxCols?: number;
}

// ── Lightweight zero-dep XML parser (works in Browser, WebView & Node) ──

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: Array<XmlNode | string>;
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (_, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default:
          if (entity.startsWith("#x")) {
            const cp = parseInt(entity.slice(2), 16);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
          }
          if (entity.startsWith("#")) {
            const cp = parseInt(entity.slice(1), 10);
            return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
          }
          return "";
      }
    },
  );
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z0-9_.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: "__root__", attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  const tokenRe =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([A-Za-z0-9_.:-]+)\s*>|<([A-Za-z0-9_.:-]+)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    const parent = stack[stack.length - 1]!;
    if (m[1] !== undefined) {
      parent.children.push(m[1]);
    } else if (m[2] !== undefined) {
      const closeTag = m[2];
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]!.tag === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (m[3] !== undefined) {
      const node: XmlNode = {
        tag: m[3],
        attrs: m[4] ? parseAttributes(m[4]) : {},
        children: [],
      };
      parent.children.push(node);
      if (m[5] !== "/") {
        stack.push(node);
      }
    } else if (m[6] !== undefined) {
      parent.children.push(decodeXmlEntities(m[6]));
    }
  }
  return root;
}

function localName(tag: string): string {
  const idx = tag.indexOf(":");
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function childElements(node: XmlNode, local?: string): XmlNode[] {
  const out: XmlNode[] = [];
  for (const c of node.children) {
    if (typeof c === "string") continue;
    if (!local || localName(c.tag) === local) out.push(c);
  }
  return out;
}

function firstChild(node: XmlNode, local: string): XmlNode | undefined {
  for (const c of node.children) {
    if (typeof c !== "string" && localName(c.tag) === local) return c;
  }
  return undefined;
}

function attrVal(
  node: XmlNode | undefined,
  localKey: string,
): string | undefined {
  if (!node) return undefined;
  for (const [k, v] of Object.entries(node.attrs)) {
    if (k === localKey || localName(k) === localKey) return v;
  }
  return undefined;
}

function textOf(node: XmlNode): string {
  let out = "";
  for (const c of node.children) {
    if (typeof c === "string") out += c;
    else out += textOf(c);
  }
  return out;
}

function extractRichText(container: XmlNode): string {
  let out = "";
  for (const child of childElements(container)) {
    const lname = localName(child.tag);
    if (lname === "t") {
      out += textOf(child);
    } else if (lname === "r") {
      for (const rChild of childElements(child, "t")) {
        out += textOf(rChild);
      }
    }
  }
  return out;
}

// ── ZIP entry lookup & OOXML path helpers ──

function buildZipLookup(
  files: Record<string, Uint8Array>,
): (path: string) => Uint8Array | undefined {
  const lowerMap = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(files)) {
    lowerMap.set(k.replace(/^\/+/, "").toLowerCase(), v);
  }
  return (path: string) => {
    const clean = path.replace(/^\/+/, "");
    return files[clean] ?? lowerMap.get(clean.toLowerCase());
  };
}

function resolveWorkbookTarget(target: string): string {
  const normalized = target.replace(/\\/g, "/").trim();
  if (normalized.startsWith("/")) {
    return normalized.slice(1);
  }
  const baseParts = ["xl"];
  for (const part of normalized.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (baseParts.length > 0) baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join("/");
}

// ── Shared strings ──

function parseSharedStrings(xml: string): string[] {
  const root = parseXml(xml);
  const sst = firstChild(root, "sst");
  if (!sst) return [];
  const strings: string[] = [];
  for (const si of childElements(sst, "si")) {
    strings.push(extractRichText(si));
  }
  return strings;
}

// ── Styles & Excel serial date formatting ──

interface DateStyleInfo {
  isDate: boolean;
  includeTime: boolean;
}

function isBuiltinDateFmtId(id: number): DateStyleInfo | null {
  if (id >= 14 && id <= 17) {
    return { isDate: true, includeTime: false };
  }
  if ((id >= 18 && id <= 22) || (id >= 45 && id <= 47)) {
    return { isDate: true, includeTime: true };
  }
  return null;
}

function inspectCustomDateFormat(formatCode: string): DateStyleInfo {
  // Excel format strings can have up to 4 semicolon-separated sections; inspect the first.
  const firstSection = formatCode.split(";")[0] ?? formatCode;
  // Detect elapsed time tokens like [h], [m], [s] before stripping bracketed locale/color tokens.
  const hasElapsedTime = /\[[hms]+\]/i.test(firstSection);
  // Strip quoted literals, backslash-escaped characters, underscore spacing, and [...] modifiers.
  const cleaned = firstSection
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/_./g, "")
    .replace(/\[[^\]]*\]/g, "");

  // Per OOXML conventions, custom date formats do not contain numeric placeholders `#` or `0`.
  if (/[#0]/.test(cleaned)) {
    return { isDate: false, includeTime: false };
  }

  const hasDateTokens = /[yd]/i.test(cleaned);
  const hasTimeTokens = hasElapsedTime || /[hs]/i.test(cleaned);
  const hasMonthToken = /m/i.test(cleaned);

  if (!hasDateTokens && !hasTimeTokens && !hasMonthToken) {
    return { isDate: false, includeTime: false };
  }

  return {
    isDate: true,
    includeTime: hasTimeTokens,
  };
}

function parseCellDateStyles(xml: string): DateStyleInfo[] {
  const root = parseXml(xml);
  const styleSheet = firstChild(root, "styleSheet");
  if (!styleSheet) return [];

  const customFormats = new Map<number, string>();
  const numFmts = firstChild(styleSheet, "numFmts");
  if (numFmts) {
    for (const nf of childElements(numFmts, "numFmt")) {
      const idRaw = attrVal(nf, "numFmtId");
      const code = attrVal(nf, "formatCode");
      if (idRaw !== undefined && code !== undefined) {
        const id = parseInt(idRaw, 10);
        if (Number.isFinite(id)) {
          customFormats.set(id, code);
        }
      }
    }
  }

  const cellXfs = firstChild(styleSheet, "cellXfs");
  if (!cellXfs) return [];

  const styles: DateStyleInfo[] = [];
  for (const xf of childElements(cellXfs, "xf")) {
    const idRaw = attrVal(xf, "numFmtId");
    const numFmtId = idRaw !== undefined ? parseInt(idRaw, 10) : NaN;
    if (!Number.isFinite(numFmtId)) {
      styles.push({ isDate: false, includeTime: false });
      continue;
    }

    const builtin = isBuiltinDateFmtId(numFmtId);
    if (builtin) {
      styles.push(builtin);
      continue;
    }

    const customCode = customFormats.get(numFmtId);
    if (customCode) {
      styles.push(inspectCustomDateFormat(customCode));
      continue;
    }

    styles.push({ isDate: false, includeTime: false });
  }

  return styles;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatExcelSerialDate(
  serial: number,
  includeTime: boolean,
  date1904: boolean,
): string {
  if (!Number.isFinite(serial)) return "";

  const totalSeconds = Math.round(serial * 86400);
  const dayOffset = Math.floor(totalSeconds / 86400);
  const secOfDay = ((totalSeconds % 86400) + 86400) % 86400;

  const hours = Math.floor(secOfDay / 3600);
  const minutes = Math.floor((secOfDay % 3600) / 60);

  // Pure time values (0 <= serial < 1) without a date component.
  if (!date1904 && serial >= 0 && serial < 1) {
    return `${pad2(hours)}:${pad2(minutes)}`;
  }

  // 1900 date system: serial 60 is the Lotus 1-2-3 leap bug (1900-02-29);
  // serial 1 = 1900-01-01, serial 61 = 1900-03-01 (which is 1899-12-30 + 61 days).
  let epochMs: number;
  let effectiveDays = dayOffset;
  if (date1904) {
    epochMs = Date.UTC(1904, 0, 1);
  } else {
    epochMs = Date.UTC(1899, 11, 30);
    if (serial > 0 && serial < 60) {
      effectiveDays += 1;
    }
  }

  const dt = new Date(epochMs + effectiveDays * 86400000);
  const year = dt.getUTCFullYear();
  const month = pad2(dt.getUTCMonth() + 1);
  const day = pad2(dt.getUTCDate());
  const dateStr = `${year}-${month}-${day}`;

  if (includeTime || secOfDay > 0) {
    return `${dateStr} ${pad2(hours)}:${pad2(minutes)}`;
  }
  return dateStr;
}

// ── Workbook & relationships ──

interface WorkbookSheetRef {
  name: string;
  relId?: string;
}

function parseWorkbookMeta(xml: string): {
  sheets: WorkbookSheetRef[];
  date1904: boolean;
} {
  const root = parseXml(xml);
  const workbook = firstChild(root, "workbook");
  if (!workbook) {
    throw new Error("Invalid Excel workbook: missing <workbook> element");
  }

  const wbPr = firstChild(workbook, "workbookPr");
  const date1904Raw = attrVal(wbPr, "date1904")?.toLowerCase();
  const date1904 = date1904Raw === "1" || date1904Raw === "true";

  const sheetsEl = firstChild(workbook, "sheets");
  const sheets: WorkbookSheetRef[] = [];
  if (sheetsEl) {
    for (const sh of childElements(sheetsEl, "sheet")) {
      const name = attrVal(sh, "name") || `Sheet${sheets.length + 1}`;
      const relId = attrVal(sh, "id");
      sheets.push({ name, relId });
    }
  }

  return { sheets, date1904 };
}

function parseWorkbookRels(xml: string): Map<string, string> {
  const rels = new Map<string, string>();
  const root = parseXml(xml);
  const relsEl = firstChild(root, "Relationships");
  if (!relsEl) return rels;

  for (const rel of childElements(relsEl, "Relationship")) {
    const id = attrVal(rel, "Id");
    const target = attrVal(rel, "Target");
    if (id && target) {
      rels.set(id, resolveWorkbookTarget(target));
    }
  }
  return rels;
}

// ── Worksheet parsing ──

function parseColIndexFromRef(ref: string | undefined): number {
  if (!ref) return -1;
  let col = 0;
  let hasLetters = false;
  for (let i = 0; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i);
    const upper = code >= 97 && code <= 122 ? code - 32 : code;
    if (upper >= 65 && upper <= 90) {
      hasLetters = true;
      col = col * 26 + (upper - 64);
    } else {
      break;
    }
  }
  return hasLetters ? col - 1 : -1;
}

function decodeCellValue(
  cell: XmlNode,
  sharedStrings: readonly string[],
  dateStyles: readonly DateStyleInfo[],
  date1904: boolean,
): string {
  const cellType = attrVal(cell, "t");
  const vNode = firstChild(cell, "v");
  const rawVal = vNode ? textOf(vNode) : "";

  switch (cellType) {
    case "s": {
      const idx = parseInt(rawVal, 10);
      return Number.isFinite(idx) && idx >= 0 && idx < sharedStrings.length
        ? sharedStrings[idx]!
        : "";
    }
    case "inlineStr": {
      const isNode = firstChild(cell, "is");
      return isNode ? extractRichText(isNode) : rawVal;
    }
    case "b": {
      const normalized = rawVal.trim().toLowerCase();
      if (normalized === "1" || normalized === "true") return "TRUE";
      if (normalized === "0" || normalized === "false") return "FALSE";
      return rawVal;
    }
    case "e":
    case "str":
    case "d":
      return rawVal;
    case "n":
    default: {
      if (!rawVal) return "";
      const styleRaw = attrVal(cell, "s");
      if (styleRaw !== undefined) {
        const styleIdx = parseInt(styleRaw, 10);
        const dateStyle =
          Number.isFinite(styleIdx) && styleIdx >= 0
            ? dateStyles[styleIdx]
            : undefined;
        if (dateStyle?.isDate) {
          const num = Number(rawVal);
          if (Number.isFinite(num)) {
            return formatExcelSerialDate(num, dateStyle.includeTime, date1904);
          }
        }
      }
      return rawVal;
    }
  }
}

function parseWorksheet(
  name: string,
  xml: string,
  sharedStrings: readonly string[],
  dateStyles: readonly DateStyleInfo[],
  date1904: boolean,
  maxRows: number,
  maxCols: number,
): XlsxSheet {
  const root = parseXml(xml);
  const worksheet = firstChild(root, "worksheet");
  const sheetData = worksheet ? firstChild(worksheet, "sheetData") : undefined;
  if (!sheetData) {
    return {
      name,
      rows: [],
      totalRows: 0,
      columnCount: 0,
      truncated: false,
    };
  }

  const rowNodes = childElements(sheetData, "row");
  const totalRows = rowNodes.length;
  const rowsToParse = Math.min(totalRows, maxRows);
  let truncated = totalRows > maxRows;

  const sparseRows: Array<Map<number, string>> = [];
  let maxColIndex = -1;

  for (let rIdx = 0; rIdx < rowsToParse; rIdx += 1) {
    const rowNode = rowNodes[rIdx]!;
    const rowMap = new Map<number, string>();
    let fallbackCol = 0;

    for (const cell of childElements(rowNode, "c")) {
      const parsedCol = parseColIndexFromRef(attrVal(cell, "r"));
      const colIdx = parsedCol >= 0 ? parsedCol : fallbackCol;
      fallbackCol = colIdx + 1;

      if (colIdx >= maxCols) {
        truncated = true;
        continue;
      }

      const value = decodeCellValue(cell, sharedStrings, dateStyles, date1904);
      if (value !== "" || rowMap.has(colIdx)) {
        rowMap.set(colIdx, value);
        if (colIdx > maxColIndex) {
          maxColIndex = colIdx;
        }
      }
    }

    sparseRows.push(rowMap);
  }

  const columnCount = maxColIndex + 1;
  if (columnCount === 0) {
    return {
      name,
      rows: [],
      totalRows: 0,
      columnCount: 0,
      truncated,
    };
  }

  const rows: string[][] = sparseRows.map((rowMap) => {
    const out = new Array<string>(columnCount).fill("");
    for (const [colIdx, val] of rowMap.entries()) {
      out[colIdx] = val;
    }
    return out;
  });

  return {
    name,
    rows,
    totalRows,
    columnCount,
    truncated,
  };
}

/**
 * Parse raw `.xlsx` OOXML ZIP bytes into structured worksheet tables for inline preview.
 */
export function parseXlsxBytes(
  bytes: Uint8Array,
  options?: ParseXlsxOptions,
): ParsedXlsxWorkbook {
  const maxRows = Math.max(1, Math.floor(options?.maxRows ?? 500));
  const maxCols = Math.max(1, Math.floor(options?.maxCols ?? 100));

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch (err) {
    throw new Error(
      `Invalid Excel file: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const getEntry = buildZipLookup(files);
  const workbookBytes = getEntry("xl/workbook.xml");
  if (!workbookBytes) {
    throw new Error("Invalid Excel workbook: missing xl/workbook.xml");
  }

  const { sheets: sheetRefs, date1904 } = parseWorkbookMeta(
    strFromU8(workbookBytes),
  );

  const relsBytes = getEntry("xl/_rels/workbook.xml.rels");
  const rels = relsBytes
    ? parseWorkbookRels(strFromU8(relsBytes))
    : new Map<string, string>();

  const sharedStringsBytes = getEntry("xl/sharedStrings.xml");
  const sharedStrings = sharedStringsBytes
    ? parseSharedStrings(strFromU8(sharedStringsBytes))
    : [];

  const stylesBytes = getEntry("xl/styles.xml");
  const dateStyles = stylesBytes
    ? parseCellDateStyles(strFromU8(stylesBytes))
    : [];

  const sheets: XlsxSheet[] = [];
  for (let i = 0; i < sheetRefs.length; i += 1) {
    const ref = sheetRefs[i]!;
    const targetPath =
      (ref.relId ? rels.get(ref.relId) : undefined) ??
      `xl/worksheets/sheet${i + 1}.xml`;
    const sheetBytes = getEntry(targetPath);
    if (!sheetBytes) {
      sheets.push({
        name: ref.name,
        rows: [],
        totalRows: 0,
        columnCount: 0,
        truncated: false,
      });
      continue;
    }

    sheets.push(
      parseWorksheet(
        ref.name,
        strFromU8(sheetBytes),
        sharedStrings,
        dateStyles,
        date1904,
        maxRows,
        maxCols,
      ),
    );
  }

  return { sheets };
}
