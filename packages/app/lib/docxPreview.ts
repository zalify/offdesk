import { unzipSync, strFromU8 } from "fflate";

export interface DocxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  href?: string;
  imageDataUrl?: string;
}

export type DocxBlock =
  | {
      kind: "paragraph";
      headingLevel?: number; // 1..6, or 0 for Title
      align?: "left" | "center" | "right";
      listLevel?: number;
      isQuote?: boolean;
      runs: DocxRun[];
    }
  | {
      kind: "table";
      rows: Array<{
        isHeader?: boolean;
        cells: Array<{
          colSpan?: number;
          fill?: string;
          blocks: DocxBlock[];
        }>;
      }>;
    };

export interface ParsedDocxDocument {
  blocks: DocxBlock[];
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
    const parent = stack[stack.length - 1];
    if (m[1] !== undefined) {
      parent.children.push(m[1]);
    } else if (m[2] !== undefined) {
      // Closing tag: unwind to matching tag if present
      const closeTag = m[2];
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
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

function findDescendant(node: XmlNode, local: string): XmlNode | undefined {
  for (const c of node.children) {
    if (typeof c === "string") continue;
    if (localName(c.tag) === local) return c;
    const found = findDescendant(c, local);
    if (found) return found;
  }
  return undefined;
}

function attrVal(node: XmlNode | undefined, localKey: string): string | undefined {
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

function isBoolPropEnabled(node: XmlNode | undefined): boolean {
  if (!node) return false;
  const val = attrVal(node, "val");
  if (val === undefined) return true;
  const lower = val.toLowerCase();
  return lower !== "0" && lower !== "false" && lower !== "none";
}

function normalizeHexColor(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean) && clean.toLowerCase() !== "auto") {
    return `#${clean}`;
  }
  return undefined;
}

function inferImageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "image/png";
}

function toBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(i, Math.min(i + chunkSize, bytes.length)),
    );
  }
  return btoa(binary);
}

interface StyleMeta {
  headingLevel?: number;
  name?: string;
}

function parseStylesMap(xml: string): Map<string, StyleMeta> {
  const map = new Map<string, StyleMeta>();
  const root = parseXml(xml);
  const stylesEl = firstChild(root, "styles");
  if (!stylesEl) return map;
  for (const st of childElements(stylesEl, "style")) {
    const id = attrVal(st, "styleId");
    if (!id) continue;
    const name = attrVal(firstChild(st, "name"), "val");
    const pPr = firstChild(st, "pPr");
    const outlineLvlRaw = attrVal(firstChild(pPr ?? st, "outlineLvl"), "val");
    let headingLevel: number | undefined;
    if (outlineLvlRaw !== undefined) {
      const n = parseInt(outlineLvlRaw, 10);
      if (Number.isFinite(n) && n >= 0 && n <= 5) headingLevel = n + 1;
    }
    const candidate = `${id} ${name ?? ""}`;
    if (headingLevel === undefined) {
      const hm = candidate.match(/(?:Heading|标题)\s*([1-6])/i);
      if (hm) headingLevel = parseInt(hm[1], 10);
      else if (/\bTitle\b|标题$/i.test(name ?? id)) headingLevel = 0;
    }
    map.set(id, { headingLevel, name });
  }
  return map;
}

function parseRelsMap(
  xml: string,
  files: Record<string, Uint8Array>,
): { links: Map<string, string>; images: Map<string, string> } {
  const links = new Map<string, string>();
  const images = new Map<string, string>();
  const root = parseXml(xml);
  const relsEl = firstChild(root, "Relationships");
  if (!relsEl) return { links, images };
  for (const rel of childElements(relsEl, "Relationship")) {
    const id = attrVal(rel, "Id");
    const target = attrVal(rel, "Target");
    const type = attrVal(rel, "Type") ?? "";
    if (!id || !target) continue;
    if (type.endsWith("/hyperlink")) {
      links.set(id, target);
    } else if (type.endsWith("/image")) {
      const normalized = target.startsWith("/")
        ? target.slice(1)
        : target.startsWith("word/")
          ? target
          : `word/${target.replace(/^\.\//, "")}`;
      const bytes = files[normalized];
      if (bytes && bytes.length > 0 && bytes.length <= 4 * 1024 * 1024) {
        images.set(
          id,
          `data:${inferImageMime(normalized)};base64,${toBase64(bytes)}`,
        );
      }
    }
  }
  return { links, images };
}

function extractRunsFromNode(
  container: XmlNode,
  links: Map<string, string>,
  images: Map<string, string>,
  inheritedHref?: string,
): DocxRun[] {
  const runs: DocxRun[] = [];
  for (const child of childElements(container)) {
    const lname = localName(child.tag);
    if (lname === "hyperlink") {
      const rid = attrVal(child, "id");
      const href = rid ? links.get(rid) : undefined;
      runs.push(...extractRunsFromNode(child, links, images, href ?? inheritedHref));
      continue;
    }
    if (lname === "ins" || lname === "smartTag" || lname === "sdtContent") {
      runs.push(...extractRunsFromNode(child, links, images, inheritedHref));
      continue;
    }
    if (lname === "sdt") {
      const content = firstChild(child, "sdtContent");
      if (content) {
        runs.push(...extractRunsFromNode(content, links, images, inheritedHref));
      }
      continue;
    }
    if (lname !== "r") continue;

    const rPr = firstChild(child, "rPr");
    const bold = isBoolPropEnabled(rPr ? firstChild(rPr, "b") : undefined);
    const italic = isBoolPropEnabled(rPr ? firstChild(rPr, "i") : undefined);
    const underline = isBoolPropEnabled(rPr ? firstChild(rPr, "u") : undefined);
    const strike = isBoolPropEnabled(rPr ? firstChild(rPr, "strike") : undefined);
    const color = normalizeHexColor(
      attrVal(rPr ? firstChild(rPr, "color") : undefined, "val"),
    );
    const rFonts = rPr ? firstChild(rPr, "rFonts") : undefined;
    const asciiFont = attrVal(rFonts, "ascii") ?? "";
    const code = /consolas|menlo|monaco|courier|mono/i.test(asciiFont);

    let text = "";
    for (const part of childElements(child)) {
      const pl = localName(part.tag);
      if (pl === "t") {
        text += textOf(part);
      } else if (pl === "br" || pl === "cr") {
        text += "\n";
      } else if (pl === "tab") {
        text += "    ";
      } else if (pl === "drawing" || pl === "pict") {
        const blip = findDescendant(part, "blip");
        const embedId = attrVal(blip, "embed") ?? attrVal(blip, "link");
        const imageDataUrl = embedId ? images.get(embedId) : undefined;
        if (imageDataUrl) {
          if (text) {
            runs.push({
              text,
              bold: bold || undefined,
              italic: italic || undefined,
              underline: underline || undefined,
              strike: strike || undefined,
              code: code || undefined,
              color,
              href: inheritedHref,
            });
            text = "";
          }
          runs.push({ text: "", imageDataUrl });
        }
      }
    }

    if (text) {
      runs.push({
        text,
        bold: bold || undefined,
        italic: italic || undefined,
        underline: underline || undefined,
        strike: strike || undefined,
        code: code || undefined,
        color,
        href: inheritedHref,
      });
    }
  }
  return runs;
}

function parseParagraph(
  pNode: XmlNode,
  styles: Map<string, StyleMeta>,
  links: Map<string, string>,
  images: Map<string, string>,
): DocxBlock | null {
  const pPr = firstChild(pNode, "pPr");
  const styleId = attrVal(pPr ? firstChild(pPr, "pStyle") : undefined, "val");
  let headingLevel: number | undefined;
  if (styleId) {
    headingLevel = styles.get(styleId)?.headingLevel;
    if (headingLevel === undefined) {
      const hm = styleId.match(/(?:Heading|标题)\s*([1-6])/i);
      if (hm) headingLevel = parseInt(hm[1], 10);
      else if (/^Title$/i.test(styleId)) headingLevel = 0;
    }
  }
  if (headingLevel === undefined && pPr) {
    const ol = attrVal(firstChild(pPr, "outlineLvl"), "val");
    if (ol !== undefined) {
      const n = parseInt(ol, 10);
      if (Number.isFinite(n) && n >= 0 && n <= 5) headingLevel = n + 1;
    }
  }

  const jc = attrVal(pPr ? firstChild(pPr, "jc") : undefined, "val");
  const align =
    jc === "center" ? "center" : jc === "right" ? "right" : undefined;

  const numPr = pPr ? firstChild(pPr, "numPr") : undefined;
  let listLevel: number | undefined;
  if (numPr) {
    const ilvl = attrVal(firstChild(numPr, "ilvl"), "val");
    const parsed = ilvl !== undefined ? parseInt(ilvl, 10) : 0;
    listLevel = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  const pBdr = pPr ? firstChild(pPr, "pBdr") : undefined;
  const hasLeftBorder = Boolean(pBdr && firstChild(pBdr, "left"));
  const isQuote =
    hasLeftBorder || Boolean(styleId && /quote/i.test(styleId));

  const runs = extractRunsFromNode(pNode, links, images);
  if (runs.length === 0) return null;

  return {
    kind: "paragraph",
    headingLevel,
    align,
    listLevel,
    isQuote: isQuote || undefined,
    runs,
  };
}

function parseTable(
  tblNode: XmlNode,
  styles: Map<string, StyleMeta>,
  links: Map<string, string>,
  images: Map<string, string>,
): DocxBlock {
  const rows: Extract<DocxBlock, { kind: "table" }>["rows"] = [];
  for (const tr of childElements(tblNode, "tr")) {
    const trPr = firstChild(tr, "trPr");
    const isHeader = Boolean(trPr && firstChild(trPr, "tblHeader"));
    const cells: Extract<DocxBlock, { kind: "table" }>["rows"][number]["cells"] = [];
    for (const tc of childElements(tr, "tc")) {
      const tcPr = firstChild(tc, "tcPr");
      const gridSpanRaw = attrVal(
        tcPr ? firstChild(tcPr, "gridSpan") : undefined,
        "val",
      );
      const colSpan =
        gridSpanRaw && parseInt(gridSpanRaw, 10) > 1
          ? parseInt(gridSpanRaw, 10)
          : undefined;
      const fill = normalizeHexColor(
        attrVal(tcPr ? firstChild(tcPr, "shd") : undefined, "fill"),
      );
      const blocks: DocxBlock[] = [];
      for (const child of childElements(tc)) {
        const lname = localName(child.tag);
        if (lname === "p") {
          const p = parseParagraph(child, styles, links, images);
          if (p) blocks.push(p);
        } else if (lname === "tbl") {
          blocks.push(parseTable(child, styles, links, images));
        }
      }
      cells.push({ colSpan, fill, blocks });
    }
    if (cells.length > 0) {
      rows.push({ isHeader: isHeader || undefined, cells });
    }
  }
  return { kind: "table", rows };
}

/**
 * Parse raw `.docx` ZIP bytes into structured blocks for inline preview.
 */
export function parseDocxBytes(bytes: Uint8Array): ParsedDocxDocument {
  const files = unzipSync(bytes);
  const docBytes = files["word/document.xml"];
  if (!docBytes) {
    throw new Error("Invalid Word document: missing word/document.xml");
  }

  const styles = files["word/styles.xml"]
    ? parseStylesMap(strFromU8(files["word/styles.xml"]))
    : new Map<string, StyleMeta>();
  const { links, images } = files["word/_rels/document.xml.rels"]
    ? parseRelsMap(strFromU8(files["word/_rels/document.xml.rels"]), files)
    : { links: new Map<string, string>(), images: new Map<string, string>() };

  const root = parseXml(strFromU8(docBytes));
  const docEl = firstChild(root, "document");
  const bodyEl = docEl ? firstChild(docEl, "body") : undefined;
  if (!bodyEl) {
    return { blocks: [] };
  }

  const blocks: DocxBlock[] = [];
  const collectBlocks = (container: XmlNode) => {
    for (const child of childElements(container)) {
      const lname = localName(child.tag);
      if (lname === "p") {
        const p = parseParagraph(child, styles, links, images);
        if (p) blocks.push(p);
      } else if (lname === "tbl") {
        blocks.push(parseTable(child, styles, links, images));
      } else if (lname === "sdt") {
        const content = firstChild(child, "sdtContent");
        if (content) collectBlocks(content);
      }
    }
  };
  collectBlocks(bodyEl);

  return { blocks };
}
