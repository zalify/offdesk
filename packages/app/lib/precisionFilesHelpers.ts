export type PrecisionFilesMode = "full" | "inline" | "mobile";

export type GitFileMarker = "M" | "A" | "D" | "U";

export interface FilesMachineOption {
  id: string;
  label: string;
  host: string;
  online: boolean;
  relayMode: "direct" | "encrypted";
}

export interface PinnedFolderItem {
  id: string;
  label: string;
  path: string;
  machineId: string;
}

export interface PrecisionFileNode {
  id: string;
  name: string;
  path: string;
  kind: "dir" | "file";
  gitStatus?: GitFileMarker;
  sizeLabel?: string;
  updatedLabel?: string;
  language?: string;
  content?: string;
  children?: PrecisionFileNode[];
}

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

export const DEFAULT_FILES_MACHINES: FilesMachineOption[] = [
  {
    id: "mac-studio-m3",
    label: "Mac Studio",
    host: "mac-studio-m3.local",
    online: true,
    relayMode: "direct",
  },
];

export const DEFAULT_PINNED_FOLDERS: PinnedFolderItem[] = [];

export const DEFAULT_TREES_BY_MACHINE: Record<string, PrecisionFileNode[]> = {};

export function joinRemotePath(dir: string, name: string): string {
  const cleanName = name.replace(/^[/\\]+/, "");
  if (!dir || dir === "/") return `/${cleanName}`;
  return `${dir.replace(/[/\\]+$/, "")}/${cleanName}`;
}

export function getParentRemotePath(path: string): string | null {
  const trimmed = path.trim();
  if (!trimmed || trimmed === "/" || trimmed === "~") return null;
  const normalized = trimmed.replace(/[/\\]+$/, "");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return "~";
  if (idx === 0) return "/";
  return normalized.slice(0, idx);
}

export function buildBreadcrumbSegments(rawPath: string): BreadcrumbSegment[] {
  const trimmed = rawPath.trim() || "~";
  if (trimmed === "~") return [{ label: "~", path: "~" }];
  if (trimmed === "/") return [{ label: "/", path: "/" }];

  const isAbs = trimmed.startsWith("/");
  const isTilde = trimmed.startsWith("~/");
  const stripped = isAbs
    ? trimmed.slice(1)
    : isTilde
      ? trimmed.slice(2)
      : trimmed;
  const parts = stripped.split("/").filter(Boolean);

  const segs: BreadcrumbSegment[] = [];
  if (isTilde) {
    segs.push({ label: "~", path: "~" });
  } else if (isAbs) {
    segs.push({ label: "/", path: "/" });
  }
  let acc = isTilde ? "~" : isAbs ? "" : "";
  for (const part of parts) {
    acc = acc === "" ? (isAbs ? `/${part}` : part) : `${acc}/${part}`;
    segs.push({ label: part, path: acc });
  }
  return segs;
}

export function gitBadgeClass(status: GitFileMarker): string {
  switch (status) {
    case "M":
      return "text-amber-600 dark:text-amber-400";
    case "A":
      return "text-emerald-600 dark:text-emerald-400";
    case "D":
      return "text-danger";
    case "U":
    default:
      return "text-foreground-muted";
  }
}

export function isMarkdownNode(node: PrecisionFileNode): boolean {
  return (
    node.language === "markdown" || node.name.toLowerCase().endsWith(".md")
  );
}

export function cacheKeyOf(
  machineId: string,
  showHidden: boolean,
  path: string,
): string {
  return `${machineId}::${showHidden ? "1" : "0"}::${path}`;
}

export function filterFileNodes(
  nodes: readonly PrecisionFileNode[],
  query: string,
): PrecisionFileNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...nodes];
  return nodes.filter(
    (n) =>
      n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q),
  );
}

export function createInitialSelectedFile(
  initialSelectedPath?: string,
): PrecisionFileNode | null {
  if (!initialSelectedPath) return null;
  return {
    id: `file:${initialSelectedPath}`,
    name: initialSelectedPath.split("/").pop() ?? initialSelectedPath,
    path: initialSelectedPath,
    kind: "file",
  };
}

function stripPathDecorations(raw: string): string {
  let s = raw.trim();
  // Strip wrapping quotes or backticks (e.g. from pasting chat snippets)
  while (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) ||
      (s.startsWith("'") && s.endsWith("'")) ||
      (s.startsWith("`") && s.endsWith("`")))
  ) {
    s = s.slice(1, -1).trim();
  }
  if (s.toLowerCase().startsWith("file://")) {
    s = s.slice("file://".length);
    const hashIdx = s.indexOf("#");
    if (hashIdx >= 0) s = s.slice(0, hashIdx);
    try {
      s = decodeURIComponent(s);
    } catch {
      // Keep raw string if percent-encoding is malformed
    }
  } else {
    // Strip #L10 or #L10-L20 fragment if present
    s = s.replace(/#L\d+(?:-L?\d+)?$/i, "");
  }
  // Strip trailing :line or :line:col suffix
  s = s.replace(/:\d+(?::\d+)?$/, "");
  return s.trim();
}

function normalizePosixSegments(rawPath: string): string {
  const isTilde = rawPath === "~" || rawPath.startsWith("~/");
  const isAbs = rawPath.startsWith("/");
  const body = isTilde ? rawPath.slice(2) : isAbs ? rawPath.slice(1) : rawPath;
  const parts = body.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!isAbs && !isTilde) {
        stack.push("..");
      }
      continue;
    }
    stack.push(part);
  }
  if (isTilde) return stack.length > 0 ? `~/${stack.join("/")}` : "~";
  if (isAbs) return `/${stack.join("/")}`;
  return stack.join("/");
}

/**
 * Returns true when a search input looks like a filesystem path rather than
 * a plain filename filter (e.g. `private/tmp/...`, `/Users/...`, `~/...`, `./foo`).
 */
export function looksLikeRemotePathQuery(query: string): boolean {
  const cleaned = stripPathDecorations(query);
  if (!cleaned) return false;
  if (
    cleaned.startsWith("/") ||
    cleaned === "~" ||
    cleaned.startsWith("~/") ||
    cleaned.startsWith("./") ||
    cleaned.startsWith("../")
  ) {
    return true;
  }
  return cleaned.includes("/");
}

/**
 * Build ordered candidate remote paths from a user-typed path query.
 * Handles `file://`, `~/`, `/abs`, `./rel`, and slash-less root paths like
 * `private/tmp/claude-501/...` (tries relative to `currentPath` first, then `/...`).
 */
export function buildRemotePathCandidates(
  rawQuery: string,
  currentPath: string,
): string[] {
  const cleaned = stripPathDecorations(rawQuery).replace(/\\/g, "/");
  if (!cleaned) return [];

  if (cleaned === "~" || cleaned.startsWith("~/") || cleaned.startsWith("/")) {
    return [normalizePosixSegments(cleaned)];
  }

  const base = currentPath.trim() || "~";
  const candidates: string[] = [];
  const pushUnique = (p: string) => {
    const normalized = normalizePosixSegments(p);
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  };

  if (cleaned.startsWith("./") || cleaned.startsWith("../")) {
    pushUnique(joinRemotePath(base, cleaned));
    return candidates;
  }

  // Try relative to current directory first (if currentPath is "/", this already becomes "/private/tmp/...")
  pushUnique(joinRemotePath(base, cleaned));
  // Also try treating it as root-absolute (covers pasting "private/tmp/..." while browsing "~" or a project)
  pushUnique(`/${cleaned}`);
  return candidates;
}

/**
 * Returns true if any segment in `remotePath` is a dotfile/dotdir (excluding `.` and `..`).
 */
export function hasHiddenPathSegment(remotePath: string): boolean {
  return remotePath
    .split("/")
    .some((seg) => seg.length > 1 && seg.startsWith(".") && seg !== "..");
}

/**
 * Recursively find a node by exact path inside a static tree (used in non-live/test mode).
 */
export function findNodeByPathInTree(
  nodes: readonly PrecisionFileNode[],
  targetPath: string,
): PrecisionFileNode | null {
  const normalized = targetPath.replace(/\/+$/, "") || "/";
  for (const node of nodes) {
    const nodePath = node.path.replace(/\/+$/, "") || "/";
    if (nodePath === normalized) return node;
    if (node.children && node.children.length > 0) {
      const found = findNodeByPathInTree(node.children, normalized);
      if (found) return found;
    }
  }
  return null;
}
