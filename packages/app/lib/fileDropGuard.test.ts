import { describe, expect, it } from "vitest";
import {
  extractDroppedFiles,
  installGlobalFileDropGuard,
  isFileDrag,
  isNavigableExternalDrop,
  type DragEventLike,
} from "./fileDropGuard";

describe("fileDropGuard", () => {
  it("detects file drags across arrays, DOMStringList-like types, and items", () => {
    expect(isFileDrag({ types: ["Files"] })).toBe(true);
    expect(isFileDrag({ types: { 0: "public.file-url", length: 1 } })).toBe(true);
    expect(isFileDrag({ items: [{ kind: "file" }] })).toBe(true);
    expect(isFileDrag({ types: ["text/plain"] })).toBe(false);
    expect(isFileDrag(null)).toBe(false);
  });

  it("identifies uri-list drops as navigable external drops", () => {
    expect(isNavigableExternalDrop({ types: ["text/uri-list"] })).toBe(true);
    expect(isNavigableExternalDrop({ types: ["application/x-kanban-card"] })).toBe(false);
  });

  it("extracts dropped files from files or falls back to DataTransfer items", () => {
    const f1 = new File(["a"], "a.txt", { type: "text/plain" });
    const f2 = new File(["b"], "b.png", { type: "image/png" });
    expect(extractDroppedFiles({ files: [f1] })).toEqual([f1]);
    expect(
      extractDroppedFiles({
        files: [],
        items: [
          { kind: "string", getAsFile: () => null },
          { kind: "file", getAsFile: () => f2 },
        ],
      }),
    ).toEqual([f2]);
  });

  it("prevents unhandled external file drops while leaving handled targets and internal drags untouched", () => {
    const handlers: Record<string, ((e: DragEventLike) => void)[]> = {
      dragover: [],
      drop: [],
    };
    const fakeWindow = {
      addEventListener(type: "dragover" | "drop", fn: (e: DragEventLike) => void) {
        handlers[type].push(fn);
      },
      removeEventListener(type: "dragover" | "drop", fn: (e: DragEventLike) => void) {
        handlers[type] = handlers[type].filter((h) => h !== fn);
      },
    };

    const cleanup = installGlobalFileDropGuard(fakeWindow);
    try {
      // Unhandled external file dragover -> prevented with dropEffect = "none"
      const unhandledDragOver: DragEventLike = {
        dataTransfer: { types: ["Files"], dropEffect: "copy" },
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      handlers.dragover.forEach((fn) => fn(unhandledDragOver));
      expect(unhandledDragOver.defaultPrevented).toBe(true);
      expect(unhandledDragOver.dataTransfer?.dropEffect).toBe("none");

      // Already-handled terminal drop zone -> keeps dropEffect = "copy"
      const handledDragOver: DragEventLike = {
        dataTransfer: { types: ["Files"], dropEffect: "copy" },
        defaultPrevented: true,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      handlers.dragover.forEach((fn) => fn(handledDragOver));
      expect(handledDragOver.dataTransfer?.dropEffect).toBe("copy");

      // Unhandled external file drop (e.g. folder with empty files list) -> prevented
      const unhandledDrop: DragEventLike = {
        dataTransfer: { types: ["Files"], files: [] },
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      handlers.drop.forEach((fn) => fn(unhandledDrop));
      expect(unhandledDrop.defaultPrevented).toBe(true);

      // Internal drag (e.g. Kanban board card) -> NOT prevented
      const internalDrop: DragEventLike = {
        dataTransfer: { types: ["text/plain"] },
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      handlers.drop.forEach((fn) => fn(internalDrop));
      expect(internalDrop.defaultPrevented).toBe(false);
    } finally {
      cleanup();
    }
    expect(handlers.dragover).toHaveLength(0);
    expect(handlers.drop).toHaveLength(0);
  });
});
