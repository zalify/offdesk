import { expect, type Download, type Page } from "@playwright/test";

/** Pointer position at the middle of `needle` in the visible terminal rows. */
export async function locate(page: Page, needle: string) {
  const target = await page.evaluate((text) => {
    const screen = document.querySelector("[data-testid='native-terminal-view']") as HTMLElement;
    const rect = screen.getBoundingClientRect();
    const term = (
      window as unknown as {
        __offdeskTerminals?: Map<
          string,
          {
            cols: number;
            rows: number;
            cellMetrics?: { padX: number; padY: number; cellW: number; cellH: number };
            buffer: {
              active: {
                viewportY: number;
                getLine(y: number): { translateToString(trim: boolean): string } | undefined;
              };
            };
          }
        >;
      }
    ).__offdeskTerminals?.values().next().value;
    if (!term) return null;
    const padX = term.cellMetrics?.padX ?? 0;
    const padY = term.cellMetrics?.padY ?? 0;
    const cw = term.cellMetrics?.cellW ?? rect.width / term.cols;
    const ch = term.cellMetrics?.cellH ?? rect.height / term.rows;
    const buf = term.buffer.active;
    // Last match: the shell echoes the startup command, which can contain
    // the same text higher up.
    for (let row = term.rows - 1; row >= 0; row--) {
      const line = buf.getLine(buf.viewportY + row)?.translateToString(true) ?? "";
      const index = line.indexOf(text);
      if (index < 0) continue;
      return {
        x: Math.round(rect.left + padX + cw * (index + text.length / 2)),
        y: Math.round(rect.top + padY + ch * (row + 0.5)),
      };
    }
    return null;
  }, needle);
  expect(target, `"${needle}" not on screen`).not.toBeNull();
  return target!;
}

export async function readDownload(download: Download) {
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

