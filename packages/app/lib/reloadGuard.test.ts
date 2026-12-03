import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getActiveReloadBlockers,
  isEditableElement,
  isReloadBlocked,
  isTerminalInputElement,
  registerReloadBlocker,
  resetReloadGuardForTests,
  subscribeReloadBlocked,
} from "./reloadGuard";

function makeFakeElement(opts: {
  tagName: string;
  attrs?: Record<string, string>;
  classes?: string[];
  disabled?: boolean;
  readOnly?: boolean;
  type?: string;
  isContentEditable?: boolean;
}): Element {
  const attrs = new Map<string, string>(Object.entries(opts.attrs ?? {}));
  const classSet = new Set<string>(opts.classes ?? []);
  return {
    tagName: opts.tagName.toUpperCase(),
    disabled: Boolean(opts.disabled),
    readOnly: Boolean(opts.readOnly),
    type: opts.type ?? "",
    isContentEditable: Boolean(opts.isContentEditable),
    getAttribute: (name: string) => attrs.get(name) ?? null,
    classList: {
      contains: (cls: string) => classSet.has(cls),
    },
  } as unknown as Element;
}

function makeFakeDocument() {
  const handlers = new Map<string, Set<EventListener>>();
  const doc = {
    activeElement: null as Element | null,
    addEventListener(type: string, fn: EventListener) {
      let set = handlers.get(type);
      if (!set) {
        set = new Set();
        handlers.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: EventListener) {
      handlers.get(type)?.delete(fn);
    },
    emit(type: string) {
      handlers.get(type)?.forEach((fn) => fn({ type } as Event));
    },
  };
  return doc;
}

describe("reloadGuard", () => {
  let fakeDoc: ReturnType<typeof makeFakeDocument>;

  beforeEach(() => {
    resetReloadGuardForTests();
    fakeDoc = makeFakeDocument();
    vi.stubGlobal("document", fakeDoc);
  });

  afterEach(() => {
    resetReloadGuardForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("tracks registered dirty blockers with idempotent release", () => {
    expect(isReloadBlocked()).toBe(false);
    const onChange = vi.fn();
    const unsub = subscribeReloadBlocked(onChange);

    const releaseNote = registerReloadBlocker("draft-detail-edit");
    const releaseFile = registerReloadBlocker("file-preview-edit");
    expect(isReloadBlocked()).toBe(true);
    expect(getActiveReloadBlockers()).toEqual(
      expect.arrayContaining(["draft-detail-edit", "file-preview-edit"]),
    );

    releaseNote();
    releaseNote(); // idempotent
    expect(isReloadBlocked()).toBe(true);

    releaseFile();
    expect(isReloadBlocked()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(4);
    unsub();
  });

  it("blocks during IME composition and clears on compositionend", () => {
    const onChange = vi.fn();
    const unsub = subscribeReloadBlocked(onChange);

    expect(isReloadBlocked()).toBe(false);
    fakeDoc.emit("compositionstart");
    expect(isReloadBlocked()).toBe(true);
    expect(getActiveReloadBlockers()).toContain("ime");

    fakeDoc.emit("compositionend");
    expect(isReloadBlocked()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);
    unsub();
  });

  it("blocks when a non-terminal form input, textarea, select, or contenteditable is focused", () => {
    const textInput = makeFakeElement({ tagName: "input", attrs: { type: "text" }, type: "text" });
    const textarea = makeFakeElement({ tagName: "textarea" });
    const select = makeFakeElement({ tagName: "select" });
    const editableDiv = makeFakeElement({
      tagName: "div",
      attrs: { contenteditable: "true" },
      isContentEditable: true,
    });
    const checkbox = makeFakeElement({
      tagName: "input",
      attrs: { type: "checkbox" },
      type: "checkbox",
    });
    const readonlyInput = makeFakeElement({
      tagName: "input",
      attrs: { type: "text" },
      type: "text",
      readOnly: true,
    });

    expect(isEditableElement(textInput)).toBe(true);
    expect(isEditableElement(textarea)).toBe(true);
    expect(isEditableElement(select)).toBe(true);
    expect(isEditableElement(editableDiv)).toBe(true);
    expect(isEditableElement(checkbox)).toBe(false);
    expect(isEditableElement(readonlyInput)).toBe(false);

    fakeDoc.activeElement = textInput;
    expect(isReloadBlocked()).toBe(true);
    expect(getActiveReloadBlockers()).toContain("active-input");

    fakeDoc.activeElement = checkbox;
    expect(isReloadBlocked()).toBe(false);
  });

  it("does NOT block when a terminal input helper textarea is focused", () => {
    const nativeTermInput = makeFakeElement({
      tagName: "textarea",
      attrs: { "data-offdesk-terminal-input": "true", "aria-label": "Terminal input" },
    });
    const xtermInput = makeFakeElement({
      tagName: "textarea",
      classes: ["xterm-helper-textarea"],
    });
    const ariaOnlyTermInput = makeFakeElement({
      tagName: "textarea",
      attrs: { "aria-label": "Terminal input" },
    });

    expect(isTerminalInputElement(nativeTermInput)).toBe(true);
    expect(isTerminalInputElement(xtermInput)).toBe(true);
    expect(isTerminalInputElement(ariaOnlyTermInput)).toBe(true);

    fakeDoc.activeElement = nativeTermInput;
    expect(isReloadBlocked()).toBe(false);

    fakeDoc.activeElement = xtermInput;
    expect(isReloadBlocked()).toBe(false);
  });

  it("notifies subscribers on focusin and after focusout settles", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const unsub = subscribeReloadBlocked(onChange);

    fakeDoc.activeElement = makeFakeElement({ tagName: "textarea" });
    fakeDoc.emit("focusin");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(isReloadBlocked()).toBe(true);

    fakeDoc.activeElement = null;
    fakeDoc.emit("focusout");
    vi.advanceTimersByTime(0);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(isReloadBlocked()).toBe(false);

    unsub();
  });
});
