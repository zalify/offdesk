import type { WorkItem } from "@/lib/terminalBotsApi";

/** A task linked in a chat: `[ODK-287 Brand files](odk://task/<its id>)`. */
export interface WorkItemLink {
  /** What the link names it by: its id, or in older links its ref or only a number. */
  key: string;
  /** The words of the link. */
  text?: string;
}

const REF_RE = /^[A-Z][A-Z0-9]{0,9}-\d{1,6}$/i;
const ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** What an explicit `odk://task/…` (or older `odk://item/…`, `odk-item://9`) href names, or null. */
export function parseWorkItemHref(href: string): string | null {
  const m = /^(?:odk:\/\/(?:task|item)\/|odk-item:\/\/)#?([\w-]+)$/i.exec(href.trim());
  const key = m?.[1] ?? "";
  if (/^\d{1,6}$/.test(key)) return Number(key) > 0 ? String(Number(key)) : null;
  if (REF_RE.test(key)) return key.toUpperCase();
  return ID_RE.test(key) ? key.toLowerCase() : null;
}

/** Only letters and digits, without the number in front: "#287 MCP 工具" → "mcp工具". */
const wordsOf = (text: string | undefined) =>
  (text ?? "")
    .trim()
    .replace(/^(?:#\d+|[A-Z][A-Z0-9]{0,9}-\d+)(?=\s|[·:：]|$)/i, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

/** Whether the link's words are the task's name, or the start or a part of it. */
function named(title: string, text: string | undefined): boolean {
  const words = wordsOf(text);
  const name = wordsOf(title);
  if (words.length < 2 || name.length < 2) return false;
  return name.includes(words) || words.includes(name);
}

const refNumber = (ref: string | null | undefined) => /-(\d+)$/.exec(ref ?? "")?.[1] ?? null;

export interface LinkedWorkItem {
  item: WorkItem;
  /** False where only a bare number says so, and it could be another task's. */
  sure: boolean;
}

/**
 * The task a link is about. A bare number can be the number the task had in the Hub (old
 * links) or that of its ref (`#287` for ODK-287, as agents write it, who only see refs):
 * the link's words decide, then the ref.
 */
export function findLinkedWorkItem(
  link: WorkItemLink,
  items: readonly WorkItem[],
): LinkedWorkItem | null {
  const { key, text } = link;
  if (!/^\d+$/.test(key)) {
    const item = items.find(
      (it) =>
        it.id === key ||
        it.cloud_task_id === key ||
        it.todo_id === key ||
        it.ref?.toUpperCase() === key ||
        it.cloud_ref?.toUpperCase() === key,
    );
    return item ? { item, sure: true } : null;
  }
  const byRef = items
    .filter((it) => refNumber(it.ref) === key)
    .sort((a, b) => b.updated_at - a.updated_at);
  const byNumber = items.filter((it) => String(it.number) === key);
  const candidates = [...byRef, ...byNumber];
  const item = candidates.find((it) => named(it.title, text));
  if (item) return { item, sure: true };
  return candidates[0] ? { item: candidates[0], sure: false } : null;
}

/** The Cloud task a link is about, for one no agent keeps: a bare number needs its words too. */
export function findLinkedCloudTask<T extends { id: string; ref: string; title: string }>(
  link: WorkItemLink,
  tasks: readonly T[],
): T | null {
  const { key, text } = link;
  return (
    tasks.find((t) =>
      /^\d+$/.test(key)
        ? refNumber(t.ref) === key && named(t.title, text)
        : t.id === key || t.ref.toUpperCase() === key,
    ) ?? null
  );
}
