import { describe, expect, it } from "vitest";
import { buildPdfFromJpegPages } from "./pdfExport";

describe("buildPdfFromJpegPages", () => {
  it("produces a valid multi-page PDF 1.4 binary with accurate xref offsets", () => {
    const fakeJpeg1 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const fakeJpeg2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22, 0x33, 0xff, 0xd9]);

    const pdf = buildPdfFromJpegPages([
      {
        jpeg: fakeJpeg1,
        widthPx: 1240,
        heightPx: 1754,
        pageWidthPt: 595.28,
        pageHeightPt: 841.89,
      },
      {
        jpeg: fakeJpeg2,
        widthPx: 1754,
        heightPx: 1240,
        pageWidthPt: 841.89,
        pageHeightPt: 595.28,
      },
    ]);

    const text = new TextDecoder("latin1").decode(pdf);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.endsWith("%%EOF\n")).toBe(true);
    expect(text).toContain("/Type /Catalog /Pages 2 0 R");
    expect(text).toContain("/Type /Pages /Kids [3 0 R 6 0 R] /Count 2");
    expect(text).toContain("/MediaBox [0 0 595.28 841.89]");
    expect(text).toContain("/MediaBox [0 0 841.89 595.28]");
    expect(text).toContain("/Filter /DCTDecode /Length 8");
    expect(text).toContain("/Filter /DCTDecode /Length 9");

    // Verify startxref points directly to "xref\n"
    const m = text.match(/startxref\n(\d+)\n%%EOF\n$/);
    expect(m).not.toBeNull();
    const xrefPos = Number(m![1]);
    expect(text.slice(xrefPos, xrefPos + 5)).toBe("xref\n");

    // Verify every object's xref byte offset points directly to "<id> 0 obj\n"
    const xrefLines = text
      .slice(xrefPos)
      .split("\n")
      .filter((line) => /^\d{10} 00000 n /.test(line));
    expect(xrefLines.length).toBe(8); // 2 + 2*3 objects
    xrefLines.forEach((line, idx) => {
      const off = Number(line.slice(0, 10));
      const objId = idx + 1;
      expect(text.slice(off, off + `${objId} 0 obj\n`.length)).toBe(
        `${objId} 0 obj\n`,
      );
    });
  });

  it("throws on zero pages", () => {
    expect(() => buildPdfFromJpegPages([])).toThrow();
  });
});
