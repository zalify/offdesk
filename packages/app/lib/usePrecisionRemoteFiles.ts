import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DirEntry } from "@offdesk/shared";
import { listDirectory, readFile, type RemoteFile } from "./api";
import { odkQueryClient, odkQueryKeys } from "./queryClient";
import type {
  GitFileMarker,
  PrecisionFileNode,
} from "../components/PrecisionFilesView.web";

export interface PrecisionRemoteFilesApi {
  listDirectory?: (
    machineId: string,
    path: string,
    opts?: { showHidden?: boolean },
  ) => Promise<DirEntry[]>;
  readFile?: (
    machineId: string,
    path: string,
    cwd?: string,
  ) => Promise<RemoteFile>;
}

export interface UsePrecisionRemoteFilesOptions {
  machineId: string | null;
  initialPath?: string;
  enabled?: boolean;
  showHidden?: boolean;
  api?: PrecisionRemoteFilesApi;
}

export interface RemoteFilePreview {
  path: string;
  name: string;
  mime: string;
  size: number;
  content: string;
  isBinary: boolean;
  sha256?: string;
  /** Preserves original UTF-8 BOM when saving edited text back to disk. */
  hasBom?: boolean;
  /** Preserves original CRLF vs LF line endings when saving edited text back to disk. */
  lineEnding?: "lf" | "crlf";
  /** True when the file had invalid UTF-8 byte sequences (cannot safely round-trip via editor). */
  isLossyUtf8?: boolean;
}

export interface UsePrecisionRemoteFilesResult {
  path: string;
  setPath: (nextPath: string) => void;
  entries: PrecisionFileNode[];
  loading: boolean;
  error: string | null;
  isLive: boolean;
  refresh: () => Promise<void>;
  loadPreview: (filePath: string) => Promise<RemoteFilePreview | null>;
}

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ts: "ts",
  tsx: "tsx",
  js: "js",
  jsx: "jsx",
  mjs: "js",
  cjs: "js",
  rs: "rust",
  css: "css",
  scss: "css",
  html: "html",
  htm: "html",
  json: "json",
  md: "markdown",
  mdx: "markdown",
  py: "python",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  toml: "toml",
  yaml: "yaml",
  yml: "yaml",
  sql: "sql",
  go: "go",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  txt: "text",
};

/**
 * Maps a Hub/git short status code (`"M"`, `"A"`, `"?"`, `"D"`, `"R"`, `"U"`)
 * to `PrecisionFilesView`'s `GitFileMarker` union (`"M" | "A" | "D" | "U"`).
 */
export function mapGitStatusToMarker(
  status?: string | null,
): GitFileMarker | undefined {
  if (!status) return undefined;
  switch (status.trim().toUpperCase()) {
    case "M":
    case "R":
      return "M";
    case "A":
      return "A";
    case "D":
      return "D";
    case "?":
    case "??":
    case "U":
      return "U";
    default:
      return undefined;
  }
}

/**
 * Joins a remote directory `parentPath` and child `name` cleanly without
 * duplicating slashes.
 */
export function joinRemotePath(parentPath: string, name: string): string {
  const cleanName = name.replace(/^\/+/, "");
  const trimmedParent = parentPath.trim();
  if (!trimmedParent) return cleanName;
  if (trimmedParent === "/") return `/${cleanName}`;
  const withoutTrailing = trimmedParent.replace(/\/+$/, "");
  return cleanName ? `${withoutTrailing}/${cleanName}` : withoutTrailing;
}

function resolveEntryPath(entry: DirEntry, parentPath: string): string {
  const raw = entry.path?.trim();
  if (raw && (raw.includes("/") || raw.startsWith("~"))) {
    return raw;
  }
  return joinRemotePath(parentPath, entry.name);
}

function formatByteSize(bytes?: number): string | undefined {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) {
    return undefined;
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

function formatUpdatedLabel(
  modifiedMs?: number,
  nowMs: number = Date.now(),
): string | undefined {
  if (
    typeof modifiedMs !== "number" ||
    !Number.isFinite(modifiedMs) ||
    modifiedMs <= 0
  ) {
    return undefined;
  }
  const diffMs = Math.max(0, nowMs - modifiedMs);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(modifiedMs).toISOString().slice(0, 10);
}

function inferLanguage(name: string): string | undefined {
  const lower = name.toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === lower.length - 1) return undefined;
  const ext = lower.slice(dotIdx + 1);
  return EXTENSION_LANGUAGE_MAP[ext];
}

/**
 * Pure mapper converting Hub `DirEntry[]` (including optional `git_status`)
 * into `PrecisionFilesView`'s `PrecisionFileNode[]`, sorted directories-first
 * then alphabetically by name.
 */
export function mapDirEntriesToPrecisionNodes(
  entries: readonly DirEntry[],
  parentPath: string,
  nowMs?: number,
): PrecisionFileNode[] {
  const mapped: PrecisionFileNode[] = entries.map((entry) => {
    const resolvedPath = resolveEntryPath(entry, parentPath);
    const kind: "dir" | "file" = entry.is_dir ? "dir" : "file";
    const gitStatus = mapGitStatusToMarker(entry.git_status);
    const node: PrecisionFileNode = {
      id: `${kind}:${resolvedPath}`,
      name: entry.name,
      path: resolvedPath,
      kind,
    };
    if (gitStatus) {
      node.gitStatus = gitStatus;
    }
    if (!entry.is_dir) {
      const sizeLabel = formatByteSize(entry.size);
      if (sizeLabel) node.sizeLabel = sizeLabel;
      const language = inferLanguage(entry.name);
      if (language) node.language = language;
    }
    const updatedLabel = formatUpdatedLabel(entry.modified_ms, nowMs);
    if (updatedLabel) node.updatedLabel = updatedLabel;
    return node;
  });

  mapped.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  return mapped;
}

const KNOWN_TEXT_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "rs",
  "py",
  "pyi",
  "go",
  "rb",
  "java",
  "kt",
  "kts",
  "swift",
  "m",
  "mm",
  "c",
  "cc",
  "cpp",
  "cxx",
  "h",
  "hh",
  "hpp",
  "cs",
  "php",
  "lua",
  "zig",
  "nim",
  "ex",
  "exs",
  "erl",
  "hs",
  "ml",
  "mli",
  "scala",
  "clj",
  "cljs",
  "r",
  "jl",
  "dart",
  "vue",
  "svelte",
  "astro",
  "css",
  "scss",
  "sass",
  "less",
  "styl",
  "html",
  "htm",
  "xhtml",
  "xml",
  "svg",
  "json",
  "jsonc",
  "json5",
  "toml",
  "yaml",
  "yml",
  "md",
  "mdx",
  "markdown",
  "txt",
  "log",
  "csv",
  "tsv",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "bat",
  "cmd",
  "sql",
  "graphql",
  "gql",
  "prisma",
  "proto",
  "tf",
  "tfvars",
  "hcl",
  "nix",
  "env",
  "ini",
  "conf",
  "cfg",
  "properties",
  "lock",
  "plist",
  "xcconfig",
  "gradle",
  "cmake",
]);

const KNOWN_TEXT_BASENAMES = new Set([
  "makefile",
  "dockerfile",
  "vagrantfile",
  "gemfile",
  "podfile",
  "rakefile",
  "justfile",
  "procfile",
  "cmakelists.txt",
  "license",
  "readme",
  "changelog",
  ".gitignore",
  ".gitattributes",
  ".gitmodules",
  ".editorconfig",
  ".npmrc",
  ".nvmrc",
  ".prettierrc",
  ".eslintrc",
  ".babelrc",
  ".dockerignore",
  ".browserslistrc",
  ".env",
  ".env.local",
  ".env.example",
  ".env.development",
  ".env.production",
]);

export function isKnownTextFileName(nameOrPath: string): boolean {
  const base = (nameOrPath.split("/").pop() ?? nameOrPath).trim().toLowerCase();
  if (!base) return false;
  if (KNOWN_TEXT_BASENAMES.has(base)) return true;
  if (base.startsWith(".env.")) return true;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return false;
  const ext = base.slice(dot + 1);
  return KNOWN_TEXT_EXTENSIONS.has(ext);
}

function looksLikeUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true;
  const sampleLen = Math.min(bytes.length, 4096);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i];
    if (b === 0) return false;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12 && b !== 8) {
      suspicious += 1;
    }
  }
  return suspicious / sampleLen < 0.02;
}

function isBinaryMime(mime: string): boolean {
  const normalized = mime.toLowerCase().split(";")[0]?.trim() ?? "";
  if (!normalized) return false;
  if (normalized.startsWith("text/")) return false;
  if (
    normalized === "application/json" ||
    normalized === "application/javascript" ||
    normalized === "application/typescript" ||
    normalized === "application/xml" ||
    normalized === "application/x-sh" ||
    normalized === "application/toml" ||
    normalized === "application/yaml" ||
    normalized === "application/x-yaml" ||
    normalized.endsWith("+json") ||
    normalized.endsWith("+xml")
  ) {
    return false;
  }
  return true;
}

/**
 * Encodes a UTF-8 string into base64 for `writeFile` (`PUT /fs/write`),
 * handling arbitrary Unicode (CJK, emoji) and empty strings safely.
 */
export function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return encodeBytesToBase64(bytes);
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  if (typeof globalThis.btoa === "function") {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...slice);
    }
    return globalThis.btoa(binary);
  }
  const bufCtor = (
    globalThis as {
      Buffer?: {
        from(input: Uint8Array): { toString(encoding: string): string };
      };
    }
  ).Buffer;
  if (bufCtor) {
    return bufCtor.from(bytes).toString("base64");
  }
  throw new Error("Base64 encoder unavailable in this runtime");
}

/**
 * Restores original CRLF line endings and UTF-8 BOM (if present when loaded)
 * before encoding edited text for `PUT /fs/write`.
 */
export function encodeTextForRemoteWrite(
  text: string,
  opts?: { hasBom?: boolean; lineEnding?: "lf" | "crlf" },
): string {
  const normalized =
    opts?.lineEnding === "crlf"
      ? text.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n")
      : text;
  const payloadBytes = new TextEncoder().encode(normalized);
  if (!opts?.hasBom) {
    return encodeBytesToBase64(payloadBytes);
  }
  const withBom = new Uint8Array(3 + payloadBytes.length);
  withBom[0] = 0xef;
  withBom[1] = 0xbb;
  withBom[2] = 0xbf;
  withBom.set(payloadBytes, 3);
  return encodeBytesToBase64(withBom);
}

/**
 * Decodes a base64 payload from `readFile` into bytes and UTF-8 text.
 */
export function decodeBase64ToBytes(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const bufCtor = (
    globalThis as {
      Buffer?: { from(input: string, encoding: string): Uint8Array };
    }
  ).Buffer;
  if (bufCtor) {
    return new Uint8Array(bufCtor.from(base64, "base64"));
  }
  return new Uint8Array(0);
}

export function decodeRemoteFilePreview(
  file: RemoteFile,
  requestedPath: string,
): RemoteFilePreview {
  const bytes = decodeBase64ToBytes(file.data_base64);
  let hasNullByte = false;
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    if (bytes[i] === 0) {
      hasNullByte = true;
      break;
    }
  }
  const normalizedMime = file.mime.toLowerCase().split(";")[0]?.trim() ?? "";
  const isKnownText = isKnownTextFileName(file.name || requestedPath);
  const isGenericOctet =
    !normalizedMime || normalizedMime === "application/octet-stream";
  const isBinary =
    hasNullByte ||
    (!isKnownText &&
      isBinaryMime(file.mime) &&
      !(isGenericOctet && looksLikeUtf8Text(bytes)));
  const hasBom =
    !isBinary &&
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf;
  const textBytes = hasBom ? bytes.subarray(3) : bytes;
  let content = "";
  let isLossyUtf8 = false;
  if (!isBinary) {
    try {
      content = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(textBytes);
    } catch {
      isLossyUtf8 = true;
      content = new TextDecoder("utf-8", {
        fatal: false,
        ignoreBOM: true,
      }).decode(textBytes);
    }
  }
  const lineEnding: "lf" | "crlf" =
    !isBinary && content.includes("\r\n") ? "crlf" : "lf";
  const displayContent =
    lineEnding === "crlf" ? content.replace(/\r\n/g, "\n") : content;
  const result: RemoteFilePreview = {
    path: file.path || requestedPath,
    name: file.name,
    mime: file.mime,
    size: file.size,
    content: displayContent,
    isBinary,
    sha256: file.sha256,
  };
  if (hasBom) result.hasBom = true;
  if (lineEnding === "crlf") result.lineEnding = "crlf";
  if (isLossyUtf8) result.isLossyUtf8 = true;
  return result;
}

export interface FetchPrecisionEntriesParams {
  machineId: string | null;
  path: string;
  enabled?: boolean;
  showHidden?: boolean;
  listDir?: (
    machineId: string,
    path: string,
    opts?: { showHidden?: boolean },
  ) => Promise<DirEntry[]>;
}

export interface FetchPrecisionEntriesResult {
  entries: PrecisionFileNode[];
  isLive: boolean;
  error: string | null;
}

/**
 * Pure async directory loader used by `usePrecisionRemoteFiles`.
 * Degrades gracefully when no machine is connected or the Hub call fails.
 */
export async function fetchPrecisionRemoteEntries(
  params: FetchPrecisionEntriesParams,
): Promise<FetchPrecisionEntriesResult> {
  const {
    machineId,
    path,
    enabled = true,
    showHidden = false,
    listDir = listDirectory,
  } = params;

  if (!enabled || !machineId) {
    return { entries: [], isLive: false, error: null };
  }

  try {
    const raw = await listDir(machineId, path, { showHidden });
    const entries = mapDirEntriesToPrecisionNodes(raw, path);
    return { entries, isLive: true, error: null };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : String(err || "Failed to list directory");
    return { entries: [], isLive: false, error: message };
  }
}

export interface FetchPrecisionPreviewParams {
  machineId: string | null;
  filePath: string;
  cwd?: string;
  enabled?: boolean;
  readRemoteFile?: (
    machineId: string,
    path: string,
    cwd?: string,
  ) => Promise<RemoteFile>;
}

/**
 * Pure async file preview loader used by `usePrecisionRemoteFiles`.
 */
export async function fetchPrecisionRemotePreview(
  params: FetchPrecisionPreviewParams,
): Promise<{ preview: RemoteFilePreview | null; error: string | null }> {
  const {
    machineId,
    filePath,
    cwd,
    enabled = true,
    readRemoteFile = readFile,
  } = params;

  if (!enabled || !machineId || !filePath.trim()) {
    return { preview: null, error: null };
  }

  try {
    const remote = await readRemoteFile(machineId, filePath, cwd);
    return {
      preview: decodeRemoteFilePreview(remote, filePath),
      error: null,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : String(err || "Failed to read file");
    return { preview: null, error: message };
  }
}

/**
 * React hook bridging real Hub `fs/list` + `fs/read` APIs into
 * `PrecisionFilesView`'s node model. Gracefully degrades to `isLive: false`
 * when no machine is selected, `enabled` is false, or the Hub is unreachable.
 */
const EMPTY_FILE_NODES: PrecisionFileNode[] = [];

export function usePrecisionRemoteFiles(
  options: UsePrecisionRemoteFilesOptions,
): UsePrecisionRemoteFilesResult {
  const {
    machineId,
    initialPath = "~",
    enabled = true,
    showHidden = false,
    api,
  } = options;

  const [path, setPathState] = useState<string>(initialPath);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const listDirImpl = api?.listDirectory ?? listDirectory;
  const readFileImpl = api?.readFile ?? readFile;
  const queryEnabled = Boolean(enabled && machineId);

  const dirQuery = useQuery<FetchPrecisionEntriesResult>(
    {
      queryKey: odkQueryKeys.remoteFilesDir(machineId ?? "", path, showHidden),
      enabled: queryEnabled,
      staleTime: 10_000,
      queryFn: () =>
        fetchPrecisionRemoteEntries({
          machineId,
          path,
          enabled: queryEnabled,
          showHidden,
          listDir: listDirImpl,
        }),
    },
    odkQueryClient,
  );

  const setPath = useCallback((nextPath: string) => {
    setPreviewError(null);
    setPathState(nextPath);
  }, []);

  const refresh = useCallback(async () => {
    setPreviewError(null);
    if (!queryEnabled) return;
    await dirQuery.refetch();
  }, [dirQuery, queryEnabled]);

  const loadPreview = useCallback(
    async (filePath: string): Promise<RemoteFilePreview | null> => {
      const { preview, error: readError } = await fetchPrecisionRemotePreview({
        machineId,
        filePath,
        cwd: path,
        enabled,
        readRemoteFile: readFileImpl,
      });
      if (readError) {
        setPreviewError(readError);
      }
      return preview;
    },
    [machineId, path, enabled, readFileImpl],
  );

  const entries = queryEnabled
    ? (dirQuery.data?.entries ?? EMPTY_FILE_NODES)
    : EMPTY_FILE_NODES;
  const isLive = queryEnabled ? Boolean(dirQuery.data?.isLive) : false;
  const loading = queryEnabled ? dirQuery.isFetching && !dirQuery.data : false;
  const error =
    previewError ?? (queryEnabled ? (dirQuery.data?.error ?? null) : null);

  return {
    path,
    setPath,
    entries,
    loading,
    error,
    isLive,
    refresh,
    loadPreview,
  };
}
