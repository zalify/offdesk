export type UnifiedViewerTabKind =
  | "file"
  | "draft"
  | "open-artifact"
  | "database";

export type RemoteFileViewerKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "docx"
  | "xlsx"
  | "csv"
  | "markdown"
  | "html"
  | "code"
  | "binary";

export type ChatFileOpenMode =
  | "lightbox"
  | "document-modal"
  | "audio-modal"
  | "split"
  | "download";

export interface UnifiedViewerTab {
  key: string;
  kind: UnifiedViewerTabKind;
  title: string;
  filePath?: string;
  machineId?: string;
  cwd?: string;
  galleryPaths?: readonly string[];
  entityId?: string;
  initialView?: "preview" | "edit";
}

export interface UnifiedViewerTabsState {
  tabs: readonly UnifiedViewerTab[];
  activeKey: string | null;
}

export const EMPTY_UNIFIED_VIEWER_STATE: UnifiedViewerTabsState = {
  tabs: [],
  activeKey: null,
};

export function makeFileTabKey(machineId: string, filePath: string): string {
  return `file:${machineId}:${filePath}`;
}

export function makeDraftTabKey(id: string): string {
  return `draft:${id}`;
}

export function makeOpenArtifactTabKey(id: string): string {
  return `open-artifact:${id}`;
}

export function makeDatabaseTabKey(id: string): string {
  return `database:${id}`;
}

function mergeTabMetadata(
  existing: UnifiedViewerTab,
  incoming: UnifiedViewerTab,
): UnifiedViewerTab {
  return {
    key: incoming.key,
    kind: incoming.kind,
    title: incoming.title,
    filePath: incoming.filePath ?? existing.filePath,
    machineId: incoming.machineId ?? existing.machineId,
    cwd: incoming.cwd ?? existing.cwd,
    galleryPaths: incoming.galleryPaths ?? existing.galleryPaths,
    entityId: incoming.entityId ?? existing.entityId,
    initialView: incoming.initialView ?? existing.initialView,
  };
}

export function openUnifiedViewerTab(
  state: UnifiedViewerTabsState,
  tab: UnifiedViewerTab,
  maxTabs = 12,
): UnifiedViewerTabsState {
  const existingIdx = state.tabs.findIndex((t) => t.key === tab.key);
  if (existingIdx !== -1) {
    const nextTabs = state.tabs.map((existing, idx) =>
      idx === existingIdx ? mergeTabMetadata(existing, tab) : existing,
    );
    return {
      tabs: nextTabs,
      activeKey: tab.key,
    };
  }

  const limit = Math.max(1, Math.floor(maxTabs));
  const nextTabs = [...state.tabs, tab];

  while (nextTabs.length > limit) {
    // Prefer evicting the oldest tab that is neither the previously active tab
    // nor the newly opened tab.
    let evictIdx = nextTabs.findIndex(
      (t) => t.key !== state.activeKey && t.key !== tab.key,
    );
    if (evictIdx === -1) {
      evictIdx = nextTabs.findIndex((t) => t.key !== tab.key);
    }
    if (evictIdx === -1) {
      evictIdx = 0;
    }
    nextTabs.splice(evictIdx, 1);
  }

  return {
    tabs: nextTabs,
    activeKey: tab.key,
  };
}

export function selectUnifiedViewerTab(
  state: UnifiedViewerTabsState,
  key: string,
): UnifiedViewerTabsState {
  if (state.activeKey === key) return state;
  if (!state.tabs.some((t) => t.key === key)) return state;
  return {
    tabs: state.tabs,
    activeKey: key,
  };
}

export function closeUnifiedViewerTab(
  state: UnifiedViewerTabsState,
  key: string,
): UnifiedViewerTabsState {
  const idx = state.tabs.findIndex((t) => t.key === key);
  if (idx === -1) return state;

  const nextTabs = state.tabs.filter((t) => t.key !== key);
  if (state.activeKey !== key) {
    return {
      tabs: nextTabs,
      activeKey: state.activeKey,
    };
  }

  if (nextTabs.length === 0) {
    return EMPTY_UNIFIED_VIEWER_STATE;
  }

  const nextActiveKey =
    idx < nextTabs.length ? nextTabs[idx]!.key : nextTabs[idx - 1]!.key;

  return {
    tabs: nextTabs,
    activeKey: nextActiveKey,
  };
}

export function closeOtherUnifiedViewerTabs(
  state: UnifiedViewerTabsState,
  key: string,
): UnifiedViewerTabsState {
  const target = state.tabs.find((t) => t.key === key);
  if (!target) return state;
  return {
    tabs: [target],
    activeKey: target.key,
  };
}

const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "ico",
  "bmp",
  "avif",
]);

const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);

const AUDIO_EXTS = new Set([
  "mp3",
  "wav",
  "m4a",
  "ogg",
  "flac",
  "aac",
  "opus",
]);

const CSV_EXTS = new Set(["csv", "tsv"]);

const MARKDOWN_EXTS = new Set(["md", "markdown", "mdx"]);

const HTML_EXTS = new Set(["html", "htm"]);

const BINARY_EXTS = new Set([
  "zip",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "7z",
  "rar",
  "dmg",
  "pkg",
  "deb",
  "rpm",
  "apk",
  "aab",
  "ipa",
  "exe",
  "msi",
  "app",
  "wasm",
  "bin",
  "iso",
  "icns",
  "xls",
  "pptx",
  "ppt",
  "doc",
  "sqlite",
  "sqlite3",
  "db",
  "pkl",
  "parq",
  "parquet",
  "mkv",
  "avi",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
  "so",
  "dylib",
  "dll",
]);

function extractFileExtension(filenameOrPath: string): string {
  const trimmed = filenameOrPath.trim();
  if (!trimmed) return "";
  const slashIdx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const base = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  const dotIdx = base.lastIndexOf(".");
  // Leading dot only (e.g. ".gitignore", ".env") has no extension.
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "";
  return base.slice(dotIdx + 1).toLowerCase();
}

export function classifyRemoteFileKind(
  filenameOrPath: string,
): RemoteFileViewerKind {
  const ext = extractFileExtension(filenameOrPath);
  if (!ext) return "code";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "xlsx") return "xlsx";
  if (CSV_EXTS.has(ext)) return "csv";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (HTML_EXTS.has(ext)) return "html";
  if (BINARY_EXTS.has(ext)) return "binary";
  return "code";
}

export function resolveChatFileOpenMode(
  filenameOrPath: string,
): ChatFileOpenMode {
  const kind = classifyRemoteFileKind(filenameOrPath);
  switch (kind) {
    case "image":
    case "video":
      return "lightbox";
    case "audio":
      return "audio-modal";
    case "pdf":
    case "docx":
    case "xlsx":
      return "document-modal";
    case "binary":
      return "download";
    case "markdown":
    case "csv":
    case "html":
    case "code":
      return "split";
  }
}

function detectDelimiter(text: string): "," | "\t" {
  let inQuotes = false;
  let commaCount = 0;
  let tabCount = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          i += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === "\n" || ch === "\r") {
      if (commaCount > 0 || tabCount > 0) break;
    } else if (ch === ",") {
      commaCount += 1;
    } else if (ch === "\t") {
      tabCount += 1;
    }
  }

  return tabCount > commaCount ? "\t" : ",";
}

export interface ParsedDelimitedTable {
  headers: string[];
  rows: string[][];
  truncated: boolean;
}

export function parseDelimitedTable(
  text: string,
  delimiter?: "," | "\t",
  maxRows = 500,
): ParsedDelimitedTable {
  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  if (!input) {
    return { headers: [], rows: [], truncated: false };
  }

  const sep = delimiter ?? detectDelimiter(input);
  const rowLimit = Math.max(0, Math.floor(maxRows));

  let headers: string[] | null = null;
  const rows: string[][] = [];
  let truncated = false;

  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let fieldStart = true;

  const commitRow = (): boolean => {
    currentRow.push(currentField);
    currentField = "";
    fieldStart = true;

    if (headers === null) {
      headers = currentRow;
      currentRow = [];
      return true;
    }

    if (rows.length >= rowLimit) {
      truncated = true;
      currentRow = [];
      return false;
    }

    rows.push(currentRow);
    currentRow = [];
    return true;
  };

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      continue;
    }

    if (ch === sep) {
      currentRow.push(currentField);
      currentField = "";
      fieldStart = true;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") {
        i += 1;
      }
      if (!commitRow()) {
        return { headers: headers ?? [], rows, truncated };
      }
      continue;
    }

    currentField += ch;
    fieldStart = false;
  }

  // Commit final row unless we just terminated with a newline at EOF.
  if (currentRow.length > 0 || currentField.length > 0 || !fieldStart) {
    commitRow();
  }

  return {
    headers: headers ?? [],
    rows,
    truncated,
  };
}
