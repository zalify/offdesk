import type { CloudCanvasBoard } from "@/lib/cloudClient";
import {
  listOpenArtifactFiles,
  readOpenArtifactFileText,
  type OpenArtifactFileEntry,
} from "@/lib/openArtifactsApi";

/**
 * A design artifact as the app shows it by itself: artboards laid out on a canvas, each one
 * a plain HTML page. `project/canvas.json` says where they go; a canvas without it, or with
 * boards it does not list, shows them in a row. An artboard written as a Design Component
 * (`.dc.html`) needs the editor's runtime, so a canvas with one is left to the editor.
 */
export interface DesignCanvas {
  title: string | null;
  boards: CloudCanvasBoard[];
}

interface IndexBoard {
  x?: unknown;
  y?: unknown;
  w?: unknown;
  h?: unknown;
  title?: unknown;
}

const BOARD_RE = /^project\/(?!ds\/)(.+\.html?)$/i;
const isComponent = (path: string) => /\.dc\.html?$/i.test(path);

/** The artboard files of a canvas, by their path under `project/`. */
export function canvasBoardPaths(files: readonly Pick<OpenArtifactFileEntry, "path">[]): string[] {
  return files
    .map((f) => BOARD_RE.exec(f.path)?.[1])
    .filter((name): name is string => Boolean(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

/** Whether the app can show this canvas itself: it has artboards and none needs the editor. */
export function showsCanvasItself(files: readonly Pick<OpenArtifactFileEntry, "path">[]): boolean {
  const boards = canvasBoardPaths(files);
  return boards.length > 0 && !boards.some(isComponent);
}

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** The boards in the index's order (back to front), then the ones it does not list. */
export function orderCanvasBoards(indexText: string | null, names: readonly string[]) {
  let index: { title?: unknown; boards?: unknown; order?: unknown } = {};
  if (indexText) {
    try {
      index = JSON.parse(indexText) ?? {};
    } catch {
      // Half-written by an agent: the artboards still show, in a row
    }
  }
  const listed = (index.boards && typeof index.boards === "object" ? index.boards : {}) as Record<
    string,
    IndexBoard
  >;
  const order = Array.isArray(index.order)
    ? index.order.filter((name): name is string => names.includes(name as string))
    : [];
  const sorted = [...new Set([...order, ...names.filter((name) => listed[name]), ...names])];
  return {
    title: typeof index.title === "string" && index.title.trim() ? index.title.trim() : null,
    boards: sorted.map((name) => {
      const at = listed[name] ?? {};
      return {
        name,
        title: typeof at.title === "string" ? at.title : null,
        x: num(at.x),
        y: num(at.y),
        w: num(at.w),
        h: num(at.h),
      };
    }),
  };
}

export const canvasFilesKey = (files: readonly OpenArtifactFileEntry[]) =>
  files
    .map((f) => `${f.path}:${f.hash}`)
    .sort()
    .join("|");

export async function listCanvasFiles(id: string): Promise<OpenArtifactFileEntry[]> {
  return (await listOpenArtifactFiles(id)).filter((f) => f.path.startsWith("project/"));
}

export async function loadDesignCanvas(
  id: string,
  files: readonly OpenArtifactFileEntry[],
): Promise<DesignCanvas> {
  const text = async (path: string) => (await readOpenArtifactFileText(id, path))?.text ?? "";
  const hasIndex = files.some((f) => f.path === "project/canvas.json");
  const { title, boards } = orderCanvasBoards(
    hasIndex ? await text("project/canvas.json") : null,
    canvasBoardPaths(files),
  );
  return {
    title,
    boards: await Promise.all(
      boards.map(async (board) => ({ ...board, html: await text(`project/${board.name}`) })),
    ),
  };
}
