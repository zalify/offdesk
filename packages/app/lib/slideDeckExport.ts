// A deck as a PDF or PowerPoint file that looks the way it is shown: the web view draws each
// slide, and the picture fills its page. The text in these files can't be edited.

import { strToU8, zipSync } from "fflate";
import { bytesToBase64, escapeXml } from "./artifactExport";
import { buildPdfFromJpegPages } from "./pdfExport";
import { sanitizeFilename, saveDownloadedFile, type SavedDownload } from "./saveDownload";
import { replaceAssets, toDataUrl, type DeckSlide } from "./slideDeck";

export type DeckExportFormat = "pdf" | "pptx";

export interface SlidePicture {
  jpeg: Uint8Array;
  /** Pixels */
  widthPx: number;
  heightPx: number;
  /** The slide's own size, which gives the page its shape */
  width: number;
  height: number;
}

export interface DeckExportResult {
  saved: SavedDownload;
  /** Pictures on other websites that wouldn't let the app copy them, so they are blank. */
  missingImages: number;
  /** The deck uses fonts from the web; the file has this device's fonts instead. */
  webFonts: boolean;
}

const LONG_SIDE_PX = 2560;
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** Safari's engine: the macOS and iPhone apps. */
export function drawsLikeWebKit(userAgent: string): boolean {
  return /AppleWebKit/i.test(userAgent) && !/Chrom(?:e|ium)|Android|Edg/i.test(userAgent);
}

/** Whether a page gets fonts or styles from the web, which a picture of it can't. */
export function usesWebFonts(html: string): boolean {
  return (
    /<link\b(?=[^>]*\brel\s*=\s*["']?stylesheet)[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\//i.test(html) ||
    /@import\s+(?:url\(\s*)?["']?(?:https?:)?\/\//i.test(html)
  );
}

function slideSvg(slide: DeckSlide, zoom: number): string {
  const doc = new DOMParser().parseFromString(slide.html, "text/html");
  doc.querySelectorAll("script,link,iframe,object,embed").forEach((el) => el.remove());
  if (zoom !== 1) doc.documentElement.style.setProperty("zoom", String(zoom));
  const w = slide.width * zoom;
  const h = slide.height * zoom;
  const page = new XMLSerializer().serializeToString(doc.documentElement);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${page}</foreignObject></svg>`;
}

function canvas2d(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");
  return [canvas, ctx];
}

async function drawSlide(slide: DeckSlide): Promise<SlidePicture> {
  const scale = LONG_SIDE_PX / Math.max(slide.width, slide.height);
  const widthPx = Math.round(slide.width * scale);
  const heightPx = Math.round(slide.height * scale);
  const webkit = drawsLikeWebKit(navigator.userAgent);

  const image = new Image();
  // A blob: address would lock the canvas in WebKit; a data: one doesn't
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(slideSvg(slide, webkit ? scale : 1))}`;
  await image.decode();

  const [canvas, ctx] = canvas2d(widthPx, heightPx);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, widthPx, heightPx);
  if (webkit) {
    // WebKit draws box shadows of an SVG picture at the wrong place when the canvas scales it,
    // and upside down when it doesn't. So the page is laid out at full size (zoom), drawn
    // upside down, which puts the shadows right, and turned back as plain pixels.
    const [flipped, flippedCtx] = canvas2d(widthPx, heightPx);
    flippedCtx.setTransform(1, 0, 0, -1, 0, heightPx);
    flippedCtx.drawImage(image, 0, 0, widthPx, heightPx);
    ctx.setTransform(1, 0, 0, -1, 0, heightPx);
    ctx.drawImage(flipped, 0, 0);
    flipped.width = 0;
  } else {
    ctx.drawImage(image, 0, 0, widthPx, heightPx);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  canvas.width = 0;
  if (!blob) throw new Error("Could not draw the slide");
  return {
    jpeg: new Uint8Array(await blob.arrayBuffer()),
    widthPx,
    heightPx,
    width: slide.width,
    height: slide.height,
  };
}

const PDF_LONG_SIDE_PT = 960;

export function picturesToPdf(pictures: readonly SlidePicture[]): Uint8Array {
  return buildPdfFromJpegPages(
    pictures.map((p) => {
      const pt = PDF_LONG_SIDE_PT / Math.max(p.width, p.height);
      return {
        jpeg: p.jpeg,
        widthPx: p.widthPx,
        heightPx: p.heightPx,
        pageWidthPt: p.width * pt,
        pageHeightPt: p.height * pt,
      };
    }),
  );
}

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
const NS =
  `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
  `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
  `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TREE =
  `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;

const rels = (items: [id: string, type: string, target: string][]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join("") +
  `</Relationships>`;

function themeXml(): string {
  const color = (name: string, hex: string) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`;
  const font = (tag: string) => `<a:${tag}><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:${tag}>`;
  const fill = `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`;
  const line = `<a:ln w="9525">${fill}</a:ln>`;
  const effect = `<a:effectStyle><a:effectLst/></a:effectStyle>`;
  return (
    `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Offdesk"><a:themeElements>` +
    `<a:clrScheme name="Offdesk">${color("dk1", "000000")}${color("lt1", "FFFFFF")}${color("dk2", "262626")}${color("lt2", "F5F5F5")}` +
    ["4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47"].map((c, i) => color(`accent${i + 1}`, c)).join("") +
    `${color("hlink", "0563C1")}${color("folHlink", "954F72")}</a:clrScheme>` +
    `<a:fontScheme name="Offdesk">${font("majorFont")}${font("minorFont")}</a:fontScheme>` +
    `<a:fmtScheme name="Offdesk"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst>` +
    `<a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>` +
    `</a:themeElements></a:theme>`
  );
}

const EMU_LONG_SIDE = 12_192_000;

/** A PowerPoint file with one picture per slide, filling it. */
export function picturesToPptx(title: string, pictures: readonly SlidePicture[]): Uint8Array {
  if (pictures.length === 0) throw new Error("Cannot build a presentation with no slides");
  const [first] = pictures;
  const emu = EMU_LONG_SIDE / Math.max(first.width, first.height);
  const deckW = Math.round(first.width * emu);
  const deckH = Math.round(first.height * emu);
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  const add = (path: string, xml: string) => {
    files[path] = strToU8(xml);
  };
  const part = (name: string, type: string) =>
    `<Override PartName="/ppt/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`;

  add(
    "[Content_Types].xml",
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/>` +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
      part("presentation.xml", "presentationml.presentation.main") +
      part("slideMasters/slideMaster1.xml", "presentationml.slideMaster") +
      part("slideLayouts/slideLayout1.xml", "presentationml.slideLayout") +
      part("theme/theme1.xml", "theme") +
      pictures.map((_, i) => part(`slides/slide${i + 1}.xml`, "presentationml.slide")).join("") +
      `</Types>`,
  );
  add(
    "_rels/.rels",
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  );
  add(
    "docProps/core.xml",
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(title)}</dc:title></cp:coreProperties>`,
  );
  add(
    "ppt/presentation.xml",
    `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst>${pictures.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst>` +
      `<p:sldSz cx="${deckW}" cy="${deckH}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  add(
    "ppt/_rels/presentation.xml.rels",
    rels([
      ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"],
      ["rId2", "theme", "theme/theme1.xml"],
      ...pictures.map((_, i): [string, string, string] => [`rId${i + 3}`, "slide", `slides/slide${i + 1}.xml`]),
    ]),
  );
  add("ppt/theme/theme1.xml", themeXml());
  add(
    "ppt/slideMasters/slideMaster1.xml",
    `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}</p:spTree></p:cSld>` +
      `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
      `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  );
  add(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]),
  );
  add(
    "ppt/slideLayouts/slideLayout1.xml",
    `${XML}<p:sldLayout ${NS} type="blank"><p:cSld name="Blank"><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  add("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]));

  pictures.forEach((picture, i) => {
    const n = i + 1;
    // A slide of another shape keeps its proportions, centered
    const fit = Math.min(deckW / picture.width, deckH / picture.height);
    const w = Math.round(picture.width * fit);
    const h = Math.round(picture.height * fit);
    add(
      `ppt/slides/slide${n}.xml`,
      `${XML}<p:sld ${NS}><p:cSld><p:spTree>${TREE}<p:pic><p:nvPicPr><p:cNvPr id="2" name="Slide ${n}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
        `<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr><a:xfrm><a:off x="${Math.round((deckW - w) / 2)}" y="${Math.round((deckH - h) / 2)}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>` +
        `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    );
    add(
      `ppt/slides/_rels/slide${n}.xml.rels`,
      rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "image", `../media/image${n}.jpg`]]),
    );
    files[`ppt/media/image${n}.jpg`] = [picture.jpeg, { level: 0 }];
  });
  return zipSync(files, { level: 6 });
}

export async function exportSlideDeck(
  title: string,
  slides: readonly DeckSlide[],
  format: DeckExportFormat,
): Promise<DeckExportResult> {
  const missing = new Set<string>();
  const remote = new Map<string, Promise<string | null>>();
  const copyRemote = (ref: string) => {
    const url = ref.startsWith("//") ? `https:${ref}` : ref;
    let copy = remote.get(url);
    if (!copy) {
      copy = (async () => {
        if (/^https?:\/\//i.test(url)) {
          try {
            const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
            if (response.ok) {
              const type = response.headers.get("content-type") ?? "image/png";
              return toDataUrl(new Uint8Array(await response.arrayBuffer()), type);
            }
          } catch {
            // The site doesn't let other pages copy it
          }
        }
        missing.add(url);
        return null;
      })();
      remote.set(url, copy);
    }
    return copy;
  };

  const pictures: SlidePicture[] = [];
  // One at a time: a phone has little memory for canvases
  for (const slide of slides) {
    pictures.push(await drawSlide({ ...slide, html: await replaceAssets(slide.html, copyRemote) }));
  }
  const bytes = format === "pdf" ? picturesToPdf(pictures) : picturesToPptx(title, pictures);
  const saved = await saveDownloadedFile({
    exported: true,
    filename: `${sanitizeFilename(title || "slides").replace(/\.(?:pdf|pptx)$/i, "")}.${format}`,
    mime: format === "pdf" ? "application/pdf" : PPTX_MIME,
    dataBase64: bytesToBase64(bytes),
  });
  return { saved, missingImages: missing.size, webFonts: slides.some((s) => usesWebFonts(s.html)) };
}
