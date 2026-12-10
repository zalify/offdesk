import React, { useMemo, useState } from "react";
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Laptop,
  Pin,
  Search,
  Server,
  Sparkles,
  Terminal,
  Upload,
  ArrowLeft,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import "./Primitives.css";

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

export interface PrecisionFilesViewProps {
  mode: PrecisionFilesMode;
  machines?: FilesMachineOption[];
  initialMachineId?: string;
  pinnedFolders?: PinnedFolderItem[];
  treesByMachine?: Record<string, PrecisionFileNode[]>;
  initialSelectedPath?: string;
  onSelectFile?: (file: PrecisionFileNode) => void;
  onReferenceInChat?: (filePath: string, machineId: string) => void;
  onOpenInTerminal?: (dirPath: string, machineId: string) => void;
  onStartAgentHere?: (dirPath: string, machineId: string) => void;
  onUpload?: (dirPath: string, machineId: string) => void;
  className?: string;
}

export const DEFAULT_FILES_MACHINES: FilesMachineOption[] = [
  {
    id: "mac-studio-m3",
    label: "Mac Studio",
    host: "mac-studio-m3.local",
    online: true,
    relayMode: "direct",
  },
  {
    id: "linux-dev-01",
    label: "Linux Dev",
    host: "linux-dev-01.zalify.internal",
    online: true,
    relayMode: "encrypted",
  },
];

export const DEFAULT_PINNED_FOLDERS: PinnedFolderItem[] = [
  {
    id: "pin-app",
    label: "packages/app",
    path: "offdesk.dev/packages/app",
    machineId: "mac-studio-m3",
  },
  {
    id: "pin-shared",
    label: "packages/shared",
    path: "offdesk.dev/packages/shared",
    machineId: "mac-studio-m3",
  },
  {
    id: "pin-docs",
    label: "docs/specs",
    path: "offdesk.dev/docs/specs",
    machineId: "mac-studio-m3",
  },
  {
    id: "pin-linux-worker",
    label: "services/relay-worker",
    path: "zalify-infra/services/relay-worker",
    machineId: "linux-dev-01",
  },
];

const MAC_STUDIO_TREE: PrecisionFileNode[] = [
  {
    id: "dir-root",
    name: "offdesk.dev",
    path: "offdesk.dev",
    kind: "dir",
    children: [
      {
        id: "dir-packages",
        name: "packages",
        path: "offdesk.dev/packages",
        kind: "dir",
        children: [
          {
            id: "dir-app",
            name: "app",
            path: "offdesk.dev/packages/app",
            kind: "dir",
            children: [
              {
                id: "dir-components",
                name: "components",
                path: "offdesk.dev/packages/app/components",
                kind: "dir",
                children: [
                  {
                    id: "file-precision-files",
                    name: "PrecisionFilesView.web.tsx",
                    path: "offdesk.dev/packages/app/components/PrecisionFilesView.web.tsx",
                    kind: "file",
                    gitStatus: "A",
                    sizeLabel: "14.2 KB",
                    updatedLabel: "2m ago",
                    language: "tsx",
                    content: `import React, { useMemo, useState } from "react";
import { useI18n } from "../lib/i18n";

export type PrecisionFilesMode = "full" | "inline" | "mobile";

export function PrecisionFilesView({ mode }: { mode: PrecisionFilesMode }) {
  const { t } = useI18n();
  // Cross-machine tree + line-numbered code preview
  return <section data-mode={mode}>{t("nav.files")}</section>;
}`,
                  },
                  {
                    id: "file-foldable-wb",
                    name: "FoldableWorkbench.web.tsx",
                    path: "offdesk.dev/packages/app/components/FoldableWorkbench.web.tsx",
                    kind: "file",
                    gitStatus: "A",
                    sizeLabel: "18.6 KB",
                    updatedLabel: "5m ago",
                    language: "tsx",
                    content: `export type MobileFormFactor = "phone" | "foldable" | "desktop";

export function resolveMobileFormFactor(
  width: number,
  _height: number,
): MobileFormFactor {
  if (!Number.isFinite(width) || width < 680) return "phone";
  if (width <= 1024) return "foldable";
  return "desktop";
}`,
                  },
                  {
                    id: "file-primitives-css",
                    name: "Primitives.css",
                    path: "offdesk.dev/packages/app/components/Primitives.css",
                    kind: "file",
                    gitStatus: "M",
                    sizeLabel: "9.8 KB",
                    updatedLabel: "18m ago",
                    language: "css",
                    content: `.odk-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 9999px;
}
.odk-dot.run { background: var(--color-brand, #4F46E5); }
.odk-dot.ok  { background: #16A34A; }
.odk-dot.wa  { background: #D97706; }`,
                  },
                ],
              },
              {
                id: "dir-lib",
                name: "lib",
                path: "offdesk.dev/packages/app/lib",
                kind: "dir",
                children: [
                  {
                    id: "file-cloud-mock",
                    name: "cloudMockData.ts",
                    path: "offdesk.dev/packages/app/lib/cloudMockData.ts",
                    kind: "file",
                    gitStatus: "M",
                    sizeLabel: "7.4 KB",
                    updatedLabel: "34m ago",
                    language: "ts",
                    content: `export const MOCK_CLOUD_TASK_LISTS = [
  { id: "list-odk-personal", key: "ODK", name: "Personal Local", kind: "personal", openCount: 3 },
  { id: "list-off-team", key: "OFF", name: "OffDesk Core", kind: "team", openCount: 4 },
  { id: "list-zal-team", key: "ZAL", name: "Zalify Platform", kind: "team", openCount: 3 },
  { id: "list-mkt-team", key: "MKT", name: "Growth & Launch", kind: "team", openCount: 2 },
];`,
                  },
                ],
              },
            ],
          },
          {
            id: "dir-shared",
            name: "shared",
            path: "offdesk.dev/packages/shared",
            kind: "dir",
            children: [
              {
                id: "file-contracts",
                name: "offdeskContracts.ts",
                path: "offdesk.dev/packages/shared/src/offdeskContracts.ts",
                kind: "file",
                sizeLabel: "3.1 KB",
                updatedLabel: "1h ago",
                language: "ts",
                content: `export type AccentThemeId =
  | "indigo"
  | "teal"
  | "crimson"
  | "ultramarine"
  | "monochrome";

export type LocalTaskRef = \`ODK-\${number}\`;
export type CloudTaskStatus = "not-started" | "in-progress" | "in-review" | "done";`,
              },
            ],
          },
        ],
      },
      {
        id: "dir-docs",
        name: "docs",
        path: "offdesk.dev/docs",
        kind: "dir",
        children: [
          {
            id: "dir-specs",
            name: "specs",
            path: "offdesk.dev/docs/specs",
            kind: "dir",
            children: [
              {
                id: "file-off159-md",
                name: "OFF-159-precision-v3.md",
                path: "offdesk.dev/docs/specs/OFF-159-precision-v3.md",
                kind: "file",
                gitStatus: "M",
                sizeLabel: "4.6 KB",
                updatedLabel: "12m ago",
                language: "markdown",
                content: `# OFF-159 Precision v3 Workspace Spec

## Layout Principles
- Neutral hairline surfaces without colored left borders.
- 6px status dots (.odk-dot) instead of pastel badge soup.
- Dark high-contrast terminal surface preserved in Light mode.

## Deliverables
- D9 / D10: Cross-machine Files Workspace (full + inline split)
- M1–M6: Phone 390px chat-first layout & bottom sheet
- F1–F3: Foldable 800px unfolded dual-pane with 10px hinge spine`,
              },
            ],
          },
        ],
      },
    ],
  },
];

const LINUX_DEV_TREE: PrecisionFileNode[] = [
  {
    id: "linux-root",
    name: "zalify-infra",
    path: "zalify-infra",
    kind: "dir",
    children: [
      {
        id: "linux-services",
        name: "services",
        path: "zalify-infra/services",
        kind: "dir",
        children: [
          {
            id: "linux-relay",
            name: "relay-worker",
            path: "zalify-infra/services/relay-worker",
            kind: "dir",
            children: [
              {
                id: "linux-relay-ts",
                name: "tunnelSession.ts",
                path: "zalify-infra/services/relay-worker/tunnelSession.ts",
                kind: "file",
                gitStatus: "M",
                sizeLabel: "6.2 KB",
                updatedLabel: "9m ago",
                language: "ts",
                content: `export interface RelayTunnelMetrics {
  mode: "direct" | "encrypted";
  rttMs: number;
  activeStreams: number;
}

export function negotiateRelayRoute(directReachable: boolean): RelayTunnelMetrics {
  return {
    mode: directReachable ? "direct" : "encrypted",
    rttMs: directReachable ? 4 : 28,
    activeStreams: 3,
  };
}`,
              },
              {
                id: "linux-readme",
                name: "RUNBOOK.md",
                path: "zalify-infra/services/relay-worker/RUNBOOK.md",
                kind: "file",
                gitStatus: "A",
                sizeLabel: "2.3 KB",
                updatedLabel: "41m ago",
                language: "markdown",
                content: `# Relay Worker Runbook

## Health Checks
- Verify TLS termination on edge gateway
- Confirm automatic direct-to-encrypted failover < 350ms
- Inspect active agent terminal leases via \`offdesk relay status\``,
              },
            ],
          },
        ],
      },
    ],
  },
];

export const DEFAULT_TREES_BY_MACHINE: Record<string, PrecisionFileNode[]> = {
  "mac-studio-m3": MAC_STUDIO_TREE,
  "linux-dev-01": LINUX_DEV_TREE,
};

function flattenFiles(nodes: readonly PrecisionFileNode[]): PrecisionFileNode[] {
  const result: PrecisionFileNode[] = [];
  for (const node of nodes) {
    if (node.kind === "file") {
      result.push(node);
    } else if (node.children) {
      result.push(...flattenFiles(node.children));
    }
  }
  return result;
}

function findNodeByPath(
  nodes: readonly PrecisionFileNode[],
  targetPath: string,
): PrecisionFileNode | undefined {
  for (const node of nodes) {
    if (node.path === targetPath) return node;
    if (node.children) {
      const found = findNodeByPath(node.children, targetPath);
      if (found) return found;
    }
  }
  return undefined;
}

function filterTree(
  nodes: readonly PrecisionFileNode[],
  query: string,
): PrecisionFileNode[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...nodes];

  const out: PrecisionFileNode[] = [];
  for (const node of nodes) {
    const matchesSelf =
      node.name.toLowerCase().includes(trimmed) ||
      node.path.toLowerCase().includes(trimmed);
    if (node.kind === "file") {
      if (matchesSelf) out.push(node);
    } else {
      const filteredChildren = filterTree(node.children ?? [], trimmed);
      if (matchesSelf || filteredChildren.length > 0) {
        out.push({
          ...node,
          children: filteredChildren.length > 0 ? filteredChildren : node.children,
        });
      }
    }
  }
  return out;
}

function parentDirOf(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : path;
}

function ancestorDirsOf(path: string): string[] {
  const parts = path.split("/").filter(Boolean);
  const dirs: string[] = [];
  let acc = "";
  for (let i = 0; i < parts.length; i += 1) {
    acc = i === 0 ? parts[i] : `${acc}/${parts[i]}`;
    dirs.push(acc);
  }
  return dirs;
}

function gitDotClass(marker?: GitFileMarker): string {
  if (marker === "M") return "odk-dot wa";
  if (marker === "A") return "odk-dot ok";
  if (marker === "D") return "odk-dot err";
  return "odk-dot";
}

function gitMarkerColor(marker?: GitFileMarker): string {
  if (marker === "M") return "#D97706";
  if (marker === "A") return "#16A34A";
  if (marker === "D") return "rgb(var(--color-err))";
  return "rgb(var(--color-fg-3))";
}

function isMarkdownFile(file: PrecisionFileNode | undefined): boolean {
  if (!file) return false;
  return file.language === "markdown" || file.name.toLowerCase().endsWith(".md");
}

function renderCodeWithLineNumbers(content: string): React.ReactNode {
  const lines = content.split("\n");
  return (
    <div
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: "0.75rem",
        lineHeight: 1.6,
        overflowX: "auto",
        padding: "10px 0",
      }}
    >
      {lines.map((line, index) => (
        <div
          key={index}
          style={{
            display: "flex",
            padding: "0 14px",
            minWidth: "max-content",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 36,
              flexShrink: 0,
              paddingRight: 12,
              textAlign: "right",
              userSelect: "none",
              color: "rgb(var(--color-fg-3))",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {index + 1}
          </span>
          <span
            style={{
              color: "rgb(var(--color-fg-0))",
              whiteSpace: "pre",
            }}
          >
            {line || " "}
          </span>
        </div>
      ))}
    </div>
  );
}

function renderMarkdownPreview(content: string): React.ReactNode {
  const lines = content.split("\n");
  return (
    <div
      style={{
        padding: "16px 20px",
        fontFamily: "var(--font-sans)",
        fontSize: "0.84rem",
        lineHeight: 1.65,
        color: "rgb(var(--color-fg-1))",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {lines.map((line, idx) => {
        if (line.startsWith("# ")) {
          return (
            <h2
              key={idx}
              style={{
                margin: "4px 0 2px",
                fontFamily: "var(--font-display)",
                fontSize: "1rem",
                fontWeight: 600,
                color: "rgb(var(--color-fg-0))",
              }}
            >
              {line.slice(2)}
            </h2>
          );
        }
        if (line.startsWith("## ")) {
          return (
            <h3
              key={idx}
              style={{
                margin: "8px 0 0",
                fontFamily: "var(--font-display)",
                fontSize: "0.85rem",
                fontWeight: 600,
                color: "rgb(var(--color-fg-0))",
              }}
            >
              {line.slice(3)}
            </h3>
          );
        }
        if (line.startsWith("- ")) {
          return (
            <div key={idx} style={{ display: "flex", gap: 8, paddingLeft: 6 }}>
              <span style={{ color: "rgb(var(--color-fg-3))" }}>•</span>
              <span>{line.slice(2)}</span>
            </div>
          );
        }
        if (!line.trim()) {
          return <div key={idx} style={{ height: 4 }} />;
        }
        return (
          <p key={idx} style={{ margin: 0 }}>
            {line}
          </p>
        );
      })}
    </div>
  );
}

export function PrecisionFilesView({
  mode,
  machines = DEFAULT_FILES_MACHINES,
  initialMachineId,
  pinnedFolders = DEFAULT_PINNED_FOLDERS,
  treesByMachine = DEFAULT_TREES_BY_MACHINE,
  initialSelectedPath,
  onSelectFile,
  onReferenceInChat,
  onOpenInTerminal,
  onStartAgentHere,
  onUpload,
  className,
}: PrecisionFilesViewProps) {
  const { t } = useI18n();

  const [machineId, setMachineId] = useState<string>(
    () => initialMachineId ?? machines[0]?.id ?? "mac-studio-m3",
  );
  const [filterQuery, setFilterQuery] = useState("");
  const [markdownRendered, setMarkdownRendered] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const activeTree = useMemo(
    () => treesByMachine[machineId] ?? MAC_STUDIO_TREE,
    [treesByMachine, machineId],
  );

  const allFiles = useMemo(() => flattenFiles(activeTree), [activeTree]);

  const [selectedPathByMachine, setSelectedPathByMachine] = useState<Record<string, string>>(
    () => (initialSelectedPath ? { [machineId]: initialSelectedPath } : {}),
  );

  const selectedPath =
    selectedPathByMachine[machineId] ?? allFiles[0]?.path ?? activeTree[0]?.path ?? "";

  const selectedFile = useMemo(() => {
    const found = findNodeByPath(activeTree, selectedPath);
    if (found && found.kind === "file") return found;
    return allFiles[0];
  }, [activeTree, selectedPath, allFiles]);

  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const dir of ancestorDirsOf(selectedFile?.path ?? activeTree[0]?.path ?? "")) {
      initial[dir] = true;
    }
    return initial;
  });

  // Mobile current directory drill-down state
  const [mobileDirPath, setMobileDirPath] = useState<string>(
    () => activeTree[0]?.path ?? "offdesk.dev",
  );
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);

  const activeMachine = useMemo(
    () => machines.find((m) => m.id === machineId) ?? machines[0],
    [machines, machineId],
  );

  const filteredTree = useMemo(
    () => filterTree(activeTree, filterQuery),
    [activeTree, filterQuery],
  );

  const currentDirPath =
    mode === "mobile"
      ? mobileDirPath
      : selectedFile
        ? parentDirOf(selectedFile.path)
        : activeTree[0]?.path ?? "";

  const breadcrumbSegments = useMemo(() => {
    const path = mode === "mobile" ? mobileDirPath : selectedFile?.path ?? currentDirPath;
    const parts = path.split("/").filter(Boolean);
    return parts.map((label, idx) => ({
      label,
      path: parts.slice(0, idx + 1).join("/"),
    }));
  }, [mode, mobileDirPath, selectedFile, currentDirPath]);

  const handleSwitchMachine = (nextId: string) => {
    setMachineId(nextId);
    const nextTree = treesByMachine[nextId] ?? MAC_STUDIO_TREE;
    const nextRoot = nextTree[0]?.path ?? "";
    const firstFile = flattenFiles(nextTree)[0];
    setMobileDirPath(nextRoot);
    setMobilePreviewOpen(false);
    setExpandedDirs((prev) => {
      const next = { ...prev };
      for (const dir of ancestorDirsOf(firstFile?.path ?? nextRoot)) {
        next[dir] = true;
      }
      return next;
    });
  };

  const handleSelectFileNode = (file: PrecisionFileNode) => {
    setSelectedPathByMachine((prev) => ({ ...prev, [machineId]: file.path }));
    setMarkdownRendered(false);
    onSelectFile?.(file);
  };

  const handleToggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  };

  const handleSelectPinned = (pin: PinnedFolderItem) => {
    if (pin.machineId !== machineId) {
      handleSwitchMachine(pin.machineId);
    }
    setExpandedDirs((prev) => {
      const next = { ...prev };
      for (const dir of ancestorDirsOf(pin.path)) {
        next[dir] = true;
      }
      return next;
    });
    const targetTree = treesByMachine[pin.machineId] ?? MAC_STUDIO_TREE;
    const folderNode = findNodeByPath(targetTree, pin.path);
    if (folderNode) {
      const firstNested = flattenFiles([folderNode])[0];
      if (firstNested) {
        setSelectedPathByMachine((prev) => ({ ...prev, [pin.machineId]: firstNested.path }));
        onSelectFile?.(firstNested);
      }
    }
  };

  const triggerAction = (label: string, fn?: () => void) => {
    fn?.();
    setStatusNotice(label);
  };

  const renderTreeNodes = (nodes: readonly PrecisionFileNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      const isDir = node.kind === "dir";
      const isExpanded = filterQuery.trim().length > 0 || Boolean(expandedDirs[node.path]);
      const isSelected = !isDir && selectedFile?.path === node.path;

      return (
        <div key={node.id}>
          <button
            type="button"
            onClick={() => {
              if (isDir) {
                handleToggleDir(node.path);
              } else {
                handleSelectFileNode(node);
              }
            }}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: mode === "inline" ? "5px 8px" : "6px 10px",
              paddingLeft: (mode === "inline" ? 8 : 10) + depth * 12,
              border: 0,
              borderRadius: 4,
              background: isSelected ? "rgb(var(--color-bg-3))" : "transparent",
              color: isSelected ? "rgb(var(--color-fg-0))" : "rgb(var(--color-fg-2))",
              fontFamily: "var(--font-display)",
              fontSize: "0.75rem",
              fontWeight: isSelected ? 500 : 400,
              textAlign: "left",
              cursor: "pointer",
              minWidth: 0,
            }}
          >
            {isDir ? (
              <>
                {isExpanded ? (
                  <ChevronDown size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                ) : (
                  <ChevronRight size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                )}
                {isExpanded ? (
                  <FolderOpen size={13} style={{ flexShrink: 0, color: "rgb(var(--color-fg-3))" }} />
                ) : (
                  <Folder size={13} style={{ flexShrink: 0, color: "rgb(var(--color-fg-3))" }} />
                )}
              </>
            ) : (
              <>
                <span style={{ width: 12, flexShrink: 0 }} />
                {isMarkdownFile(node) ? (
                  <FileText size={13} style={{ flexShrink: 0, color: "rgb(var(--color-fg-3))" }} />
                ) : (
                  <FileCode2 size={13} style={{ flexShrink: 0, color: "rgb(var(--color-fg-3))" }} />
                )}
              </>
            )}

            <span
              style={{
                flex: 1,
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {node.name}
            </span>

            {node.gitStatus && (
              <span
                title={`Git ${node.gitStatus}`}
                style={{
                  flexShrink: 0,
                  fontFamily: "var(--font-mono)",
                  fontSize: "0.6875rem",
                  fontWeight: 600,
                  color: gitMarkerColor(node.gitStatus),
                }}
              >
                {node.gitStatus}
              </span>
            )}
          </button>

          {isDir && isExpanded && node.children && node.children.length > 0 && (
            <div>{renderTreeNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  // ── MOBILE MODE (M5) ────────────────────────────────────────────────
  if (mode === "mobile") {
    const activeDirNode = findNodeByPath(activeTree, mobileDirPath) ?? activeTree[0];
    const dirEntries: PrecisionFileNode[] = filterQuery.trim()
      ? allFiles.filter(
          (f) =>
            f.name.toLowerCase().includes(filterQuery.trim().toLowerCase()) ||
            f.path.toLowerCase().includes(filterQuery.trim().toLowerCase()),
        )
      : activeDirNode?.children ?? activeTree;

    return (
      <section
        data-testid="precision-files-mobile"
        className={className}
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          minHeight: 0,
          background: "rgb(var(--color-bg-0))",
          color: "rgb(var(--color-fg-0))",
        }}
      >
        {/* Top machine + relay bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "10px 12px",
            background: "rgb(var(--color-bg-1))",
            borderBottom: "1px solid rgb(var(--color-line-soft))",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, overflowX: "auto" }}>
            {machines.map((machine) => {
              const active = machine.id === machineId;
              return (
                <button
                  key={machine.id}
                  type="button"
                  onClick={() => handleSwitchMachine(machine.id)}
                  className="odk-chip"
                  style={{
                    height: 28,
                    padding: "0 10px",
                    cursor: "pointer",
                    background: active ? "rgb(var(--color-bg-3))" : "transparent",
                    color: active ? "rgb(var(--color-fg-0))" : "rgb(var(--color-fg-2))",
                    borderColor: active ? "rgb(var(--color-line))" : "rgb(var(--color-line-soft))",
                  }}
                >
                  <span className={machine.online ? "odk-dot ok" : "odk-dot"} />
                  <span>{machine.label}</span>
                </button>
              );
            })}
          </div>
          {activeMachine && (
            <span className="odk-chip" style={{ flexShrink: 0 }}>
              <span className="odk-dot ok" />
              {activeMachine.relayMode === "direct" ? t("relay.direct") : t("relay.encrypted")}
            </span>
          )}
        </div>

        {/* Breadcrumb strip */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            padding: "8px 12px",
            background: "rgb(var(--color-bg-1))",
            borderBottom: "1px solid rgb(var(--color-line-soft))",
            overflowX: "auto",
            fontFamily: "var(--font-mono)",
            fontSize: "0.75rem",
            color: "rgb(var(--color-fg-2))",
          }}
        >
          {breadcrumbSegments.map((seg, idx) => (
            <React.Fragment key={seg.path}>
              {idx > 0 && <span style={{ color: "rgb(var(--color-fg-3))" }}>/</span>}
              <button
                type="button"
                onClick={() => {
                  const target = findNodeByPath(activeTree, seg.path);
                  if (target && target.kind === "dir") {
                    setMobileDirPath(target.path);
                    setMobilePreviewOpen(false);
                  }
                }}
                style={{
                  border: 0,
                  background: "transparent",
                  padding: "2px 4px",
                  borderRadius: 3,
                  color:
                    idx === breadcrumbSegments.length - 1
                      ? "rgb(var(--color-fg-0))"
                      : "rgb(var(--color-fg-2))",
                  fontFamily: "inherit",
                  fontSize: "inherit",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {seg.label}
              </button>
            </React.Fragment>
          ))}
        </div>

        {/* Search input */}
        <div
          style={{
            padding: "10px 12px",
            background: "rgb(var(--color-bg-0))",
            borderBottom: "1px solid rgb(var(--color-line-soft))",
          }}
        >
          <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
            <Search
              size={14}
              style={{
                position: "absolute",
                left: 12,
                color: "rgb(var(--color-fg-3))",
                pointerEvents: "none",
              }}
            />
            <input
              type="search"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder={t("files.filterPlaceholder")}
              aria-label={t("files.filterPlaceholder")}
              className="odk-input"
              style={{ paddingLeft: 34, minHeight: 40 }}
            />
          </div>
        </div>

        {/* Folder list OR inline mobile file preview */}
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
          {mobilePreviewOpen && selectedFile ? (
            <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "8px 12px",
                  background: "rgb(var(--color-bg-2))",
                  borderBottom: "1px solid rgb(var(--color-line-soft))",
                }}
              >
                <button
                  type="button"
                  className="odk-btn odk-btn--xs odk-btn--ghost"
                  onClick={() => setMobilePreviewOpen(false)}
                >
                  <ArrowLeft size={13} />
                  <span>{selectedFile.name}</span>
                </button>
                <button
                  type="button"
                  className="odk-btn odk-btn--xs"
                  onClick={() =>
                    triggerAction(`@${selectedFile.path}`, () =>
                      onReferenceInChat?.(selectedFile.path, machineId),
                    )
                  }
                >
                  <AtSign size={12} />
                  <span>{t("files.referenceInChat")}</span>
                </button>
              </div>
              <div style={{ flex: 1, overflow: "auto", background: "rgb(var(--color-bg-1))" }}>
                {renderCodeWithLineNumbers(selectedFile.content ?? "")}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {dirEntries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    if (entry.kind === "dir") {
                      setMobileDirPath(entry.path);
                    } else {
                      handleSelectFileNode(entry);
                      setMobilePreviewOpen(true);
                    }
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    minHeight: 48,
                    padding: "10px 14px",
                    border: 0,
                    borderBottom: "1px solid rgb(var(--color-line-soft))",
                    background: "rgb(var(--color-bg-1))",
                    color: "rgb(var(--color-fg-0))",
                    fontFamily: "var(--font-display)",
                    fontSize: "0.8125rem",
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  {entry.kind === "dir" ? (
                    <Folder size={16} style={{ flexShrink: 0, color: "rgb(var(--color-fg-3))" }} />
                  ) : (
                    <FileCode2 size={16} style={{ flexShrink: 0, color: "rgb(var(--color-fg-3))" }} />
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {entry.name}
                    </div>
                    {entry.sizeLabel && (
                      <div
                        style={{
                          fontSize: "0.6875rem",
                          color: "rgb(var(--color-fg-3))",
                          marginTop: 2,
                        }}
                      >
                        {entry.sizeLabel} · {entry.updatedLabel ?? ""}
                      </div>
                    )}
                  </div>
                  {entry.gitStatus && (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span className={gitDotClass(entry.gitStatus)} />
                      <span
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: "0.75rem",
                          color: gitMarkerColor(entry.gitStatus),
                        }}
                      >
                        {entry.gitStatus}
                      </span>
                    </span>
                  )}
                  {entry.kind === "dir" && (
                    <ChevronRight size={14} style={{ color: "rgb(var(--color-fg-3))" }} />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Sticky bottom Upload + Start Agent in Folder bar */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1.4fr",
            gap: 8,
            padding: "10px 12px",
            background: "rgb(var(--color-bg-2))",
            borderTop: "1px solid rgb(var(--color-line-soft))",
          }}
        >
          <button
            type="button"
            className="odk-btn odk-btn--sm"
            onClick={() =>
              triggerAction(`Upload to ${currentDirPath}`, () =>
                onUpload?.(currentDirPath, machineId),
              )
            }
          >
            <Upload size={14} />
            <span>Upload</span>
          </button>
          <button
            type="button"
            className="odk-btn odk-btn--sm"
            style={{
              background: "var(--color-brand, #4F46E5)",
              color: "var(--color-on-brand, #FFFFFF)",
              borderColor: "transparent",
              fontWeight: 600,
            }}
            onClick={() =>
              triggerAction(`Agent started in ${currentDirPath}`, () =>
                onStartAgentHere?.(currentDirPath, machineId),
              )
            }
          >
            <Sparkles size={14} />
            <span>Start Agent in Folder</span>
          </button>
        </div>
      </section>
    );
  }

  // ── INLINE MODE (D10) ───────────────────────────────────────────────
  if (mode === "inline") {
    return (
      <section
        data-testid="precision-files-inline"
        className={className}
        style={{
          display: "flex",
          height: "100%",
          minHeight: 0,
          background: "rgb(var(--color-bg-1))",
          color: "rgb(var(--color-fg-0))",
          border: "1px solid rgb(var(--color-line-soft))",
          borderRadius: 6,
          overflow: "hidden",
        }}
      >
        {/* Compact 210px folder tree */}
        <aside
          data-testid="precision-files-inline-tree"
          style={{
            width: 210,
            flexShrink: 0,
            display: "flex",
            flexDirection: "column",
            background: "rgb(var(--color-bg-0))",
            borderRight: "1px solid rgb(var(--color-line-soft))",
            minHeight: 0,
          }}
        >
          <div
            style={{
              padding: "8px",
              borderBottom: "1px solid rgb(var(--color-line-soft))",
            }}
          >
            <input
              type="search"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder={t("files.filterPlaceholder")}
              aria-label={t("files.filterPlaceholder")}
              className="odk-input"
              style={{ height: 30, fontSize: "0.75rem", padding: "0 8px" }}
            />
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: "6px 4px" }}>
            {renderTreeNodes(filteredTree)}
          </div>
        </aside>

        {/* Compact code preview */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            background: "rgb(var(--color-bg-1))",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "7px 12px",
              background: "rgb(var(--color-bg-2))",
              borderBottom: "1px solid rgb(var(--color-line-soft))",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                minWidth: 0,
                fontFamily: "var(--font-mono)",
                fontSize: "0.75rem",
                color: "rgb(var(--color-fg-1))",
              }}
            >
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {selectedFile?.name ?? t("nav.files")}
              </span>
              {selectedFile?.gitStatus && (
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    color: gitMarkerColor(selectedFile.gitStatus),
                  }}
                >
                  {selectedFile.gitStatus}
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {selectedFile && (
                <button
                  type="button"
                  className="odk-btn odk-btn--xs"
                  onClick={() =>
                    triggerAction(`@${selectedFile.path}`, () =>
                      onReferenceInChat?.(selectedFile.path, machineId),
                    )
                  }
                >
                  <AtSign size={12} />
                  <span>{t("files.referenceInChat")}</span>
                </button>
              )}
              <button
                type="button"
                className="odk-btn odk-btn--xs odk-btn--ghost"
                title={t("files.openInTerminal")}
                onClick={() =>
                  triggerAction(`Terminal @ ${currentDirPath}`, () =>
                    onOpenInTerminal?.(currentDirPath, machineId),
                  )
                }
              >
                <Terminal size={12} />
              </button>
            </div>
          </div>

          <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
            {selectedFile ? (
              renderCodeWithLineNumbers(selectedFile.content ?? "")
            ) : (
              <div
                style={{
                  padding: 20,
                  fontSize: "0.75rem",
                  color: "rgb(var(--color-fg-3))",
                }}
              >
                {t("files.filterPlaceholder")}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  // ── FULL MODE (D9) ──────────────────────────────────────────────────
  return (
    <section
      data-testid="precision-files-full"
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        background: "rgb(var(--color-bg-0))",
        color: "rgb(var(--color-fg-0))",
      }}
    >
      {/* Top toolbar: cross-machine switcher + breadcrumbs + actions */}
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "10px 14px",
          background: "rgb(var(--color-bg-2))",
          borderBottom: "1px solid rgb(var(--color-line-soft))",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flexWrap: "wrap" }}>
          {/* Cross-machine switcher */}
          <div
            role="tablist"
            aria-label="Machines"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: 2,
              background: "rgb(var(--color-bg-0))",
              border: "1px solid rgb(var(--color-line-soft))",
              borderRadius: 4,
            }}
          >
            {machines.map((machine) => {
              const active = machine.id === machineId;
              return (
                <button
                  key={machine.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSwitchMachine(machine.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    height: 26,
                    padding: "0 10px",
                    border: 0,
                    borderRadius: 3,
                    background: active ? "rgb(var(--color-bg-2))" : "transparent",
                    color: active ? "rgb(var(--color-fg-0))" : "rgb(var(--color-fg-2))",
                    fontFamily: "var(--font-display)",
                    fontSize: "0.75rem",
                    fontWeight: active ? 500 : 400,
                    cursor: "pointer",
                  }}
                >
                  {machine.id.startsWith("mac") ? <Laptop size={12} /> : <Server size={12} />}
                  <span>{machine.label}</span>
                  <span className={machine.online ? "odk-dot ok" : "odk-dot"} />
                </button>
              );
            })}
          </div>

          {/* Breadcrumb path */}
          <nav
            aria-label="Breadcrumb"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              fontFamily: "var(--font-mono)",
              fontSize: "0.75rem",
              color: "rgb(var(--color-fg-2))",
              overflow: "hidden",
            }}
          >
            {breadcrumbSegments.map((seg, idx) => (
              <React.Fragment key={seg.path}>
                {idx > 0 && <span style={{ color: "rgb(var(--color-fg-3))" }}>/</span>}
                <button
                  type="button"
                  onClick={() => {
                    const node = findNodeByPath(activeTree, seg.path);
                    if (node?.kind === "dir") {
                      setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                    }
                  }}
                  style={{
                    border: 0,
                    background: "transparent",
                    padding: "2px 4px",
                    borderRadius: 3,
                    color:
                      idx === breadcrumbSegments.length - 1
                        ? "rgb(var(--color-fg-0))"
                        : "rgb(var(--color-fg-2))",
                    fontFamily: "inherit",
                    fontSize: "inherit",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  {seg.label}
                </button>
              </React.Fragment>
            ))}
          </nav>
        </div>

        {/* Actions */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {selectedFile && (
            <button
              type="button"
              className="odk-btn odk-btn--xs"
              onClick={() =>
                triggerAction(`@${selectedFile.path}`, () =>
                  onReferenceInChat?.(selectedFile.path, machineId),
                )
              }
            >
              <AtSign size={12} />
              <span>{t("files.referenceInChat")}</span>
            </button>
          )}
          <button
            type="button"
            className="odk-btn odk-btn--xs"
            onClick={() =>
              triggerAction(`Terminal @ ${currentDirPath}`, () =>
                onOpenInTerminal?.(currentDirPath, machineId),
              )
            }
          >
            <Terminal size={12} />
            <span>{t("files.openInTerminal")}</span>
          </button>
          <button
            type="button"
            className="odk-btn odk-btn--xs"
            style={{
              background: "var(--color-brand, #4F46E5)",
              color: "var(--color-on-brand, #FFFFFF)",
              borderColor: "transparent",
              fontWeight: 600,
            }}
            onClick={() =>
              triggerAction(`Agent started in ${currentDirPath}`, () =>
                onStartAgentHere?.(currentDirPath, machineId),
              )
            }
          >
            <Sparkles size={12} />
            <span>{t("files.startAgentHere")}</span>
          </button>
        </div>
      </header>

      {/* Main split: Pinned + Tree (left) | Code / Markdown preview (right) */}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <aside
          style={{
            width: 260,
            flexShrink: 0,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            background: "rgb(var(--color-bg-1))",
            borderRight: "1px solid rgb(var(--color-line-soft))",
          }}
        >
          {/* Pinned folders */}
          <div
            style={{
              padding: "10px 10px 8px",
              borderBottom: "1px solid rgb(var(--color-line-soft))",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginBottom: 6,
                fontSize: "0.6875rem",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "rgb(var(--color-fg-3))",
              }}
            >
              <Pin size={11} />
              <span>Pinned</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {pinnedFolders.map((pin) => {
                const isActivePin = currentDirPath.startsWith(pin.path);
                return (
                  <button
                    key={pin.id}
                    type="button"
                    onClick={() => handleSelectPinned(pin)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      padding: "5px 8px",
                      border: 0,
                      borderRadius: 4,
                      background: isActivePin ? "rgb(var(--color-bg-3))" : "transparent",
                      color: isActivePin ? "rgb(var(--color-fg-0))" : "rgb(var(--color-fg-2))",
                      fontFamily: "var(--font-display)",
                      fontSize: "0.75rem",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {pin.label}
                    </span>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: "0.625rem",
                        color: "rgb(var(--color-fg-3))",
                      }}
                    >
                      {pin.machineId === "mac-studio-m3" ? "mac" : "linux"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Filter input */}
          <div
            style={{
              padding: "8px 10px",
              borderBottom: "1px solid rgb(var(--color-line-soft))",
            }}
          >
            <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
              <Search
                size={13}
                style={{
                  position: "absolute",
                  left: 10,
                  color: "rgb(var(--color-fg-3))",
                  pointerEvents: "none",
                }}
              />
              <input
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder={t("files.filterPlaceholder")}
                aria-label={t("files.filterPlaceholder")}
                className="odk-input"
                style={{ height: 32, paddingLeft: 30, fontSize: "0.75rem" }}
              />
            </div>
          </div>

          {/* Filterable file tree */}
          <div style={{ flex: 1, overflowY: "auto", padding: "6px" }}>
            {renderTreeNodes(filteredTree)}
          </div>
        </aside>

        {/* Preview pane */}
        <main
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            background: "rgb(var(--color-bg-1))",
          }}
        >
          {selectedFile && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "8px 14px",
                background: "rgb(var(--color-bg-2))",
                borderBottom: "1px solid rgb(var(--color-line-soft))",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: "0.75rem",
                    fontWeight: 500,
                    color: "rgb(var(--color-fg-0))",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {selectedFile.name}
                </span>
                {selectedFile.language && (
                  <span className="odk-chip">{selectedFile.language}</span>
                )}
                {selectedFile.gitStatus && (
                  <span
                    className="odk-chip"
                    style={{
                      fontFamily: "var(--font-mono)",
                      color: gitMarkerColor(selectedFile.gitStatus),
                    }}
                  >
                    <span className={gitDotClass(selectedFile.gitStatus)} />
                    {selectedFile.gitStatus}
                  </span>
                )}
                {selectedFile.sizeLabel && (
                  <span style={{ fontSize: "0.6875rem", color: "rgb(var(--color-fg-3))" }}>
                    {selectedFile.sizeLabel}
                  </span>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {statusNotice && (
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: "0.6875rem",
                      color: "rgb(var(--color-fg-3))",
                    }}
                  >
                    {statusNotice}
                  </span>
                )}
                {isMarkdownFile(selectedFile) && (
                  <button
                    type="button"
                    className="odk-btn odk-btn--xs odk-btn--ghost"
                    onClick={() => setMarkdownRendered((v) => !v)}
                  >
                    {markdownRendered ? "Source" : "Preview"}
                  </button>
                )}
              </div>
            </div>
          )}

          <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
            {selectedFile ? (
              isMarkdownFile(selectedFile) && markdownRendered ? (
                renderMarkdownPreview(selectedFile.content ?? "")
              ) : (
                renderCodeWithLineNumbers(selectedFile.content ?? "")
              )
            ) : (
              <div
                style={{
                  padding: 24,
                  fontSize: "0.8125rem",
                  color: "rgb(var(--color-fg-3))",
                }}
              >
                {t("files.filterPlaceholder")}
              </div>
            )}
          </div>
        </main>
      </div>
    </section>
  );
}
