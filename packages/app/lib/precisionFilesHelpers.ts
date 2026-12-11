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
