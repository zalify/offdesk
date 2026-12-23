/**
 * How a Bot work item's activity log (`GET /api/work-items/:id` → `events`) reads in the
 * app: who did it (a name and avatar, never a raw id) and what it says (the item made,
 * the question asked with its options, the progress the agent reported, PR links).
 * Pure, so the rendering rules are unit tested.
 */
import type { BotAskInfo } from "./botAsksApi";
import type { WorkItemEvent } from "./terminalBotsApi";

export type WorkItemActorKind = "bot" | "owner" | "system" | "unknown";

export interface WorkItemActorView {
  kind: WorkItemActorKind;
  /** Display name: the Bot's or person's name, else 「未知」/「系统」. */
  name: string;
  /** The owner's picture, when they have one. */
  avatarUrl: string | null;
  /** Stable seed for the initial-on-color avatar (Bot handle or name). */
  avatarSeed: string;
}

export interface WorkItemEventView {
  id: string;
  kind: string;
  at: number;
  actor: WorkItemActorView;
  /** Short verb shown next to the actor, e.g. 「创建了任务」「提问」「进展」. */
  label: string;
  /** Bold first line: the item title for `made`, the question for `asked`. */
  headline: string | null;
  /** Body text: a summary, the progress text, a comment, a status change. */
  text: string;
  /** Option labels of a question (with the recommended one flagged). */
  options: { label: string; recommended: boolean }[];
  /** The ask to answer in place: only while it is still open. */
  openAsk: BotAskInfo | null;
  /** The answer, once the question was answered or skipped. */
  answer: string | null;
  /** GitHub PR links worth highlighting. */
  prLinks: string[];
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

const PR_LINK_RE = /https?:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pull\/\d+/g;

/** GitHub pull request links in `text`, each once, normalized to `…/pull/N`. */
export function extractPrLinks(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(PR_LINK_RE)) {
    const url = match[0].replace(/^http:/, "https:");
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

/** `zalify/Offdesk#1196` for a PR link (the link itself when it doesn't parse). */
export function prLinkLabel(url: string): string {
  const m = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url);
  return m ? `${m[1]}/${m[2]}#${m[3]}` : url;
}

export function workItemActor(
  event: Pick<WorkItemEvent, "actor_kind" | "actor_ref" | "actor_name" | "actor_handle" | "actor_avatar_url">,
  isZh: boolean,
): WorkItemActorView {
  const name = str(event.actor_name);
  const avatarUrl = str(event.actor_avatar_url) || null;
  if (event.actor_kind === "system") {
    return { kind: "system", name: isZh ? "系统" : "System", avatarUrl: null, avatarSeed: "system" };
  }
  if (!name) {
    // An id we can't resolve (a deleted Bot): never show the raw id.
    return { kind: "unknown", name: isZh ? "未知" : "Unknown", avatarUrl: null, avatarSeed: "?" };
  }
  return {
    kind: event.actor_kind === "owner" ? "owner" : "bot",
    name,
    avatarUrl,
    avatarSeed: str(event.actor_handle) || name,
  };
}

const STATUS_ZH: Record<string, string> = {
  planned: "未开始",
  working: "进行中",
  waiting: "等待中",
  needs_you: "需你处理",
  review: "待审核",
  done: "已完成",
  canceled: "已取消",
};
const STATUS_EN: Record<string, string> = {
  planned: "Not started",
  working: "In progress",
  waiting: "Waiting",
  needs_you: "Needs you",
  review: "In review",
  done: "Done",
  canceled: "Canceled",
};

function statusName(status: string, isZh: boolean): string {
  return (isZh ? STATUS_ZH : STATUS_EN)[status] ?? status;
}

const LABELS: Record<string, [string, string]> = {
  made: ["创建了任务", "created the item"],
  edited: ["修改了任务", "edited the item"],
  status: ["更新了状态", "changed the status"],
  commented: ["评论", "commented"],
  asked: ["提问", "asked"],
  answered: ["回答了提问", "answered"],
  skipped: ["跳过了提问", "skipped a question"],
  linked: ["交接", "handed over"],
  review: ["交回审核", "handed back for review"],
  progress: ["进展", "progress"],
};

export function workItemEventView(event: WorkItemEvent, isZh: boolean): WorkItemEventView {
  const p = (event.payload ?? {}) as Record<string, unknown>;
  const label = LABELS[event.kind]?.[isZh ? 0 : 1] ?? event.kind;
  const view: WorkItemEventView = {
    id: event.id,
    kind: event.kind,
    at: event.at,
    actor: workItemActor(event, isZh),
    label,
    headline: null,
    text: "",
    options: [],
    openAsk: null,
    answer: null,
    prLinks: [],
  };
  switch (event.kind) {
    case "made":
      view.headline = str(p.title) || null;
      view.text = str(p.summary);
      break;
    case "edited": {
      const fields = Array.isArray(p.fields) ? p.fields.map(String).join(isZh ? "、" : ", ") : "";
      view.text = fields ? (isZh ? `修改了 ${fields}` : `Changed ${fields}`) : "";
      break;
    }
    case "status": {
      let text = `${statusName(str(p.from), isZh)} → ${statusName(str(p.to), isZh)}`;
      if (str(p.waiting_on)) text += isZh ? `（等：${str(p.waiting_on)}）` : ` (waiting on ${str(p.waiting_on)})`;
      if (str(p.note)) text += isZh ? `：${str(p.note)}` : `: ${str(p.note)}`;
      view.text = text;
      break;
    }
    case "commented":
      view.text = str(p.text);
      break;
    case "asked": {
      const ask = event.ask ?? null;
      view.headline = (ask?.question || str(p.question)) || null;
      if (ask) {
        view.options = ask.options.map((o) => ({ label: o.label, recommended: ask.recommended === o.id }));
        if (ask.status === "open") {
          view.openAsk = ask;
        } else if (ask.status === "answered") {
          view.answer = ask.answer_text ?? null;
        } else if (ask.status === "skipped") {
          view.answer = isZh ? "已跳过" : "Skipped";
        } else if (ask.status === "superseded") {
          view.answer = isZh ? "已被新的提问取代" : "Replaced by a newer question";
        }
      }
      break;
    }
    case "answered":
      view.headline = str(p.question) || null;
      view.text = str(p.answer);
      break;
    case "skipped":
      view.headline = str(p.question) || null;
      break;
    case "linked":
      view.text = str(p.text);
      break;
    case "review": {
      const pr = str(p.pr);
      view.text = str(p.note) || (pr ? "" : str(p.diff) ? (isZh ? "附了 diff" : "Attached a diff") : "");
      view.prLinks = pr ? (extractPrLinks(pr).length ? extractPrLinks(pr) : [pr]) : [];
      break;
    }
    case "progress": {
      view.text = str(p.text);
      const links = Array.isArray(p.links) ? p.links.filter((l): l is string => typeof l === "string") : [];
      view.prLinks = [...new Set([...links, ...extractPrLinks(view.text)])];
      break;
    }
    default:
      view.text = str(p.text) || str(p.note);
  }
  if (event.kind !== "progress" && event.kind !== "review") {
    view.prLinks = extractPrLinks(`${view.headline ?? ""} ${view.text}`);
  }
  return view;
}
