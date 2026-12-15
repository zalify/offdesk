export interface DragDataTransferLike {
  types?: ArrayLike<string> | Iterable<string> | null;
  files?: ArrayLike<File> | null;
  items?: ArrayLike<{ kind: string; getAsFile?: () => File | null }> | null;
  dropEffect?: string;
}

export interface DragEventLike {
  dataTransfer?: DragDataTransferLike | null;
  defaultPrevented?: boolean;
  preventDefault(): void;
}

const FILE_DRAG_TYPES = new Set([
  "Files",
  "public.file-url",
  "application/x-moz-file",
]);

function readTypes(dt: DragDataTransferLike | null | undefined): string[] {
  if (!dt?.types) return [];
  try {
    return Array.from(dt.types);
  } catch {
    return [];
  }
}

/**
 * Returns true when a drag event carries an OS file/folder payload.
 * Handles WebKit/WKWebView `DOMStringList` types as well as `items`-only drags.
 */
export function isFileDrag(dt: DragDataTransferLike | null | undefined): boolean {
  if (!dt) return false;
  const types = readTypes(dt);
  if (types.some((t) => FILE_DRAG_TYPES.has(t))) return true;
  if (dt.files && dt.files.length > 0) return true;
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i += 1) {
      if (dt.items[i]?.kind === "file") return true;
    }
  }
  return false;
}

/**
 * Returns true for any drag payload that WKWebView / browsers might navigate to
 * if dropped on an unhandled area (`Files`, `file://` URIs, etc.).
 */
export function isNavigableExternalDrop(
  dt: DragDataTransferLike | null | undefined,
): boolean {
  if (isFileDrag(dt)) return true;
  const types = readTypes(dt);
  return types.includes("text/uri-list");
}

/**
 * Extract dropped `File` objects from `dataTransfer.files`, falling back to
 * `dataTransfer.items` when WebView only populates items.
 */
export function extractDroppedFiles(
  dt: DragDataTransferLike | null | undefined,
): File[] {
  if (!dt) return [];
  if (dt.files && dt.files.length > 0) {
    return Array.from(dt.files);
  }
  if (dt.items && dt.items.length > 0) {
    const out: File[] = [];
    for (let i = 0; i < dt.items.length; i += 1) {
      const item = dt.items[i];
      if (item?.kind === "file" && typeof item.getAsFile === "function") {
        const file = item.getAsFile();
        if (file) out.push(file);
      }
    }
    return out;
  }
  return [];
}

interface EventTargetLike {
  addEventListener(
    type: "dragover" | "drop",
    listener: (e: DragEventLike) => void,
    options?: boolean,
  ): void;
  removeEventListener(
    type: "dragover" | "drop",
    listener: (e: DragEventLike) => void,
    options?: boolean,
  ): void;
}

let installedTarget: EventTargetLike | null = null;
let installedCleanup: (() => void) | null = null;

/**
 * Prevent WKWebView / browsers from navigating away from the app when an
 * external file or URI is dropped outside an active drop target (or when a
 * target receives a folder/empty file list). Uses bubble phase so dedicated
 * drop zones (TerminalView, chat composer, file browser) handle drops first.
 */
export function installGlobalFileDropGuard(
  target?: EventTargetLike | null,
): () => void {
  const resolvedTarget: EventTargetLike | null =
    target !== undefined
      ? target
      : typeof window !== "undefined"
        ? (window as unknown as EventTargetLike)
        : null;

  if (!resolvedTarget) return () => {};
  if (installedTarget === resolvedTarget && installedCleanup) {
    return installedCleanup;
  }

  const onDragOver = (e: DragEventLike) => {
    if (!isNavigableExternalDrop(e.dataTransfer)) return;
    if (!e.defaultPrevented) {
      e.preventDefault();
      if (e.dataTransfer) {
        try {
          e.dataTransfer.dropEffect = "none";
        } catch {
          // Some WebViews expose dropEffect as read-only on synthetic events
        }
      }
    }
  };

  const onDrop = (e: DragEventLike) => {
    if (!isNavigableExternalDrop(e.dataTransfer)) return;
    if (!e.defaultPrevented) {
      e.preventDefault();
    }
  };

  resolvedTarget.addEventListener("dragover", onDragOver, false);
  resolvedTarget.addEventListener("drop", onDrop, false);

  const cleanup = () => {
    resolvedTarget.removeEventListener("dragover", onDragOver, false);
    resolvedTarget.removeEventListener("drop", onDrop, false);
    if (installedTarget === resolvedTarget) {
      installedTarget = null;
      installedCleanup = null;
    }
  };

  installedTarget = resolvedTarget;
  installedCleanup = cleanup;
  return cleanup;
}
