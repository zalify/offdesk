// OFF-176: the last errors this page saw, for a problem report ("近期错误日志").
// Kept in memory only (never stored): uncaught errors, rejected promises,
// console.error and the error notices people were shown. Each line is masked
// (feedbackRedact.ts) when it is recorded.

import { redactSecrets } from "./feedbackRedact";

export interface FeedbackLogEntry {
  at: number;
  kind: "error" | "rejection" | "console" | "notice";
  text: string;
}

const MAX_ENTRIES = 40;
const MAX_LINE = 600;
const entries: FeedbackLogEntry[] = [];
let installed = false;

function describe(value: unknown): string {
  if (value instanceof Error) {
    const stack = value.stack?.split("\n").slice(0, 4).join("\n");
    return stack && stack.includes(value.message) ? stack : `${value.name}: ${value.message}`;
  }
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Remember one error line (masked, cut to length). */
export function recordFeedbackLog(kind: FeedbackLogEntry["kind"], ...parts: unknown[]): void {
  const text = redactSecrets(parts.map(describe).join(" ")).slice(0, MAX_LINE).trim();
  if (!text) return;
  const last = entries[entries.length - 1];
  if (last && last.text === text && last.kind === kind) {
    last.at = Date.now();
    return;
  }
  entries.push({ at: Date.now(), kind, text });
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
}

/** The recorded lines, oldest first. */
export function feedbackLogEntries(): readonly FeedbackLogEntry[] {
  return entries.slice();
}

/** The recorded lines as text for the report, oldest first. */
export function formatFeedbackLog(list: readonly FeedbackLogEntry[] = entries): string {
  return list
    .map((entry) => `${new Date(entry.at).toISOString()} [${entry.kind}] ${entry.text}`)
    .join("\n");
}

/** For tests. */
export function clearFeedbackLog(): void {
  entries.length = 0;
}

/** Start listening (once per page). */
export function installFeedbackLog(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    recordFeedbackLog("error", event.error ?? event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    recordFeedbackLog("rejection", event.reason);
  });
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      recordFeedbackLog("console", ...args);
    } catch {
      // never let the log break console.error
    }
    original(...args);
  };
}
