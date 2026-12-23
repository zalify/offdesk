// Short messages about workspace actions: a refused split (pane cap), a
// failed "move pane to tab", a saved download, or Web UI OTA progress. On the
// desktop workspace they go to the status line (components/WorkspaceStatusLine.web.tsx),
// which subscribes while it is mounted; anywhere else (the phone, a settings page)
// they float above the bottom edge. A keyboard shortcut that silently does
// nothing is indistinguishable from one that never registered.

export interface NoticeAction {
  label: string;
  run: () => void;
}

export interface WorkspaceMessage {
  id: number;
  /** Optional stable key for in-place updates and targeted dismissal (e.g. "ui-ota"). */
  key?: string;
  kind: "toast" | "notice";
  text: string;
  tone: "info" | "error";
  action?: NoticeAction;
  /** 0 keeps it until dismissed or replaced. */
  timeoutMs: number;
  /** Default true. Set false for live progress/countdown notices so body clicks do not hide an active timer. */
  dismissOnClick?: boolean;
  /** Work still going on: shows a spinner. */
  progress?: boolean;
}

import { recordFeedbackLog } from "./feedbackLog";

type Listener = (message: WorkspaceMessage) => void;
type DismissListener = (key?: string) => void;

function reportErrorAction(message: string): NoticeAction {
  const lang = (typeof document !== "undefined" && document.documentElement.lang) || "zh";
  const zh = /^zh/i.test(lang);
  return {
    label: zh ? "反馈问题" : "Report",
    run: () => {
      void import("./feedbackOpen").then((m) => m.openFeedback("error", { errorText: message }));
    },
  };
}

const listeners = new Set<Listener>();
const dismissListeners = new Set<DismissListener>();
let nextId = 1;

/** The status line takes messages while it is mounted. */
export function subscribeWorkspaceMessages(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Subscribe to explicit `dismissNotice(key?)` calls from non-UI controllers. */
export function subscribeWorkspaceDismiss(listener: DismissListener): () => void {
  dismissListeners.add(listener);
  return () => dismissListeners.delete(listener);
}

function deliver(message: Omit<WorkspaceMessage, "id">): boolean {
  if (listeners.size === 0) return false;
  const full = { ...message, id: nextId++ };
  for (const listener of listeners) listener(full);
  return true;
}

const FLOAT_STYLE =
  "position:fixed;bottom:calc(18px + env(safe-area-inset-bottom, 0px));left:50%;transform:translateX(-50%);" +
  "background:rgb(var(--color-bg-2));color:rgb(var(--color-fg-0));padding:9px 14px;" +
  "z-index:99999;font:12px/1.4 var(--font-display);border-radius:4px;" +
  "max-width:min(520px,88vw);text-align:center;pointer-events:auto;" +
  "box-shadow:0 12px 32px rgb(0 0 0 / .35);";

const ACTION_BTN_STYLE =
  "background:none;border:1px solid rgb(var(--color-line));border-radius:3px;" +
  "color:rgb(var(--color-fg-0));font:inherit;font-weight:500;" +
  "cursor:pointer;padding:4px 10px;min-height:32px;" +
  "white-space:nowrap;flex-shrink:0;";

const TOAST_ID = "offdesk-workspace-toast";

export function showWorkspaceToast(message: string, timeoutMs = 3000): void {
  if (deliver({ kind: "toast", text: message, tone: "info", timeoutMs })) return;
  if (typeof document === "undefined") return;
  document.getElementById(TOAST_ID)?.remove();
  const div = document.createElement("div");
  div.id = TOAST_ID;
  div.dataset.testid = "workspace-toast";
  div.setAttribute("role", "status");
  div.style.cssText = FLOAT_STYLE + "border:1px solid rgb(var(--color-line));cursor:pointer;";
  div.textContent = message;
  div.addEventListener("click", () => div.remove());
  document.body.appendChild(div);
  window.setTimeout(() => {
    if (document.getElementById(TOAST_ID) === div) div.remove();
  }, timeoutMs);
}

const NOTICE_ID = "offdesk-notice";

interface ActiveDomNotice {
  el: HTMLDivElement;
  textEl: HTMLSpanElement;
  buttonEl: HTMLButtonElement | null;
  action: NoticeAction | undefined;
  key?: string;
  dismissOnClick: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

let activeDomNotice: ActiveDomNotice | null = null;

function clearDomNotice(entry: ActiveDomNotice | null) {
  if (!entry) return;
  if (entry.timer !== null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  entry.el.remove();
  if (activeDomNotice === entry) {
    activeDomNotice = null;
  }
}

function syncNoticeButton(entry: ActiveDomNotice, action: NoticeAction | undefined) {
  entry.action = action;
  if (action) {
    if (!entry.buttonEl) {
      const button = document.createElement("button");
      button.type = "button";
      button.style.cssText = ACTION_BTN_STYLE;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const currentAction = entry.action;
        clearDomNotice(entry);
        currentAction?.run();
      });
      entry.buttonEl = button;
      entry.el.appendChild(button);
    }
    entry.buttonEl.textContent = action.label;
  } else if (entry.buttonEl) {
    entry.buttonEl.remove();
    entry.buttonEl = null;
  }
}

/**
 * Notice with an optional action button, for results the user may want to
 * act on (a saved download -> "open") or live progress / countdowns.
 * Reuses the active `#offdesk-notice` DOM node in-place when already mounted
 * so rapid updates (e.g. OTA download progress or 3s countdown) never flicker
 * or drop focus on the action button.
 * `timeoutMs` of 0 keeps it until dismissed (progress notices are replaced).
 */
export function showNotice(
  message: string,
  opts: { id?: string; action?: NoticeAction; timeoutMs?: number; tone?: "info" | "error"; dismissOnClick?: boolean; progress?: boolean } = {},
): void {
  const tone = opts.tone ?? "info";
  if (tone === "error") {
    // OFF-176: an error people didn't expect offers 问题反馈, with the error in it
    recordFeedbackLog("notice", message);
    if (!opts.action) opts = { ...opts, action: reportErrorAction(message) };
  }
  const timeoutMs = opts.timeoutMs ?? (opts.action ? 10000 : 5000);
  const dismissOnClick = opts.dismissOnClick ?? true;
  if (deliver({ kind: "notice", key: opts.id, text: message, tone, action: opts.action, timeoutMs, dismissOnClick, progress: opts.progress })) {
    // If a fallback DOM notice was mounted before WorkspaceStatusLine subscribed, clear it.
    clearDomNotice(activeDomNotice);
    return;
  }
  if (typeof document === "undefined") return;

  const border = tone === "error" ? "rgb(var(--color-err))" : "rgb(var(--color-line))";
  const existing = activeDomNotice;
  if (existing && document.getElementById(NOTICE_ID) === existing.el) {
    if (existing.timer !== null) {
      clearTimeout(existing.timer);
      existing.timer = null;
    }
    existing.key = opts.id;
    existing.dismissOnClick = dismissOnClick;
    existing.el.dataset.noticeId = opts.id ?? "";
    existing.el.style.borderColor = border;
    existing.el.style.cursor = dismissOnClick ? "pointer" : "default";
    existing.textEl.textContent = message;
    syncNoticeButton(existing, opts.action);
    if (timeoutMs > 0) {
      existing.timer = window.setTimeout(() => clearDomNotice(existing), timeoutMs);
    }
    return;
  }

  document.getElementById(NOTICE_ID)?.remove();
  const div = document.createElement("div");
  div.id = NOTICE_ID;
  div.dataset.testid = "offdesk-notice";
  div.dataset.noticeId = opts.id ?? "";
  div.setAttribute("role", "status");
  div.setAttribute("aria-live", "polite");
  div.style.cssText =
    FLOAT_STYLE +
    `border:1px solid ${border};` +
    `cursor:${dismissOnClick ? "pointer" : "default"};` +
    "display:flex;gap:12px;align-items:center;justify-content:center;";
  const text = document.createElement("span");
  text.textContent = message;
  // Long saved paths wrap inside the text, not by squeezing the action.
  text.style.cssText = "min-width:0;overflow-wrap:anywhere;";
  div.appendChild(text);

  const entry: ActiveDomNotice = {
    el: div,
    textEl: text,
    buttonEl: null,
    action: undefined,
    key: opts.id,
    dismissOnClick,
    timer: null,
  };
  syncNoticeButton(entry, opts.action);
  div.addEventListener("click", () => {
    if (entry.dismissOnClick) clearDomNotice(entry);
  });
  document.body.appendChild(div);
  activeDomNotice = entry;

  if (timeoutMs > 0) {
    entry.timer = window.setTimeout(() => clearDomNotice(entry), timeoutMs);
  }
}

/**
 * Dismiss the active notice. When `id` is provided, only dismisses if the
 * active notice matches that `id` (so clearing an OTA progress notice does not
 * wipe an unrelated download toast).
 */
export function dismissNotice(id?: string): void {
  for (const listener of dismissListeners) {
    listener(id);
  }
  if (typeof document === "undefined") return;
  if (activeDomNotice) {
    if (!id || activeDomNotice.key === id) {
      clearDomNotice(activeDomNotice);
    }
    return;
  }
  const stray = document.getElementById(NOTICE_ID);
  if (stray && (!id || stray.dataset.noticeId === id)) {
    stray.remove();
  }
}
