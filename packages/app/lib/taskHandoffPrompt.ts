/**
 * The first message an Agent gets when a task is handed to it from the app (OFF-193).
 *
 * The run is linked to the task by its `external_ref`: a Cloud task's ref, or `todo:<id>`
 * for a local task. The Agent reports only to the Hub (`offdesk run …`); the Hub keeps a
 * local task up with that itself and Offdesk Cloud does for its tasks (in progress when the
 * run starts, checklist ticked with `run check`, review with `run done`). This mirrors
 * Cloud's own `taskPrompt` (offdesk-cloud src/bridge.ts).
 */

import type { CloudTaskStatus } from "@offdesk/shared";

/** A run's `external_ref` for a local task (a Hub todo); its ODK-n is only a list position. */
export const localTodoExternalRef = (todoId: string) => `todo:${todoId}`;

/** How a task is handed to a Bot: from「交给 Bot」, or by `@`-mentioning it in a comment. */
export interface AssignTaskToBotOptions {
  /** The comment that mentioned the Bot, which the hand-off passes on. */
  comment?: string;
  /**
   * Stay on the task (OFF-224): the Bot starts in the background, the open conversation
   * doesn't change, and a start that fails rejects so the task can say so.
   */
  stay?: boolean;
}

/**
 * Whether handing a task to an Agent puts it in progress, the way its own side does once
 * the run starts: Cloud from any other status (`startWork`), the Hub only a local task
 * that isn't started yet (`todo_runs::on_started`). A canceled one is reopened first. The
 * app shows it without waiting.
 */
export function handoffStartsTask(status: CloudTaskStatus, cloud: boolean): boolean {
  if (status === "canceled") return false;
  return cloud ? status !== "in-progress" : status === "not-started";
}

/** About as much of the description as Cloud's own task prompt sends. */
export const TASK_HANDOFF_DESCRIPTION_MAX_CHARS = 6000;

export interface TaskHandoffPromptInput {
  ref: string;
  title: string;
  /** The task's Markdown body (Cloud description, or a local todo's notes). */
  description?: string | null;
  /** Whether the run is linked to the task (it has an `external_ref`), so reports reach it. */
  linked: boolean;
  /** A task comment that `@`-mentioned the Agent (OFF-198): what it is asked to do now. */
  comment?: string | null;
  isZh: boolean;
}

/** Whether a Markdown body has a task-list checkbox outside code fences. */
export function hasChecklist(markdown: string): boolean {
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced && /^\s*[-*+]\s+\[[ xX]\]\s/.test(line)) return true;
  }
  return false;
}

const quote = (text: string) =>
  text
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");

export function buildTaskHandoffPrompt(input: TaskHandoffPromptInput): string {
  const { ref, title, isZh } = input;
  const description = (input.description ?? "")
    .trim()
    .slice(0, TASK_HANDOFF_DESCRIPTION_MAX_CHARS)
    .trim();
  const head = isZh
    ? `请处理任务 ${ref}：${title}`
    : `Please work on task ${ref}: ${title}`;
  const comment = (input.comment ?? "").trim();
  const asked = comment
    ? isZh
      ? `任务评论里 @ 了你：\n\n${quote(comment)}`
      : `A comment on the task mentioned you:\n\n${quote(comment)}`
    : null;
  if (!input.linked) {
    return [head, asked, description].filter(Boolean).join("\n\n");
  }

  const parts = [head];
  if (asked) parts.push(asked);
  if (description) {
    parts.push(isZh ? `任务描述：\n\n${description}` : `From the task:\n\n${description}`);
  }
  const checklist = description ? hasChecklist(description) : false;
  const lines = isZh
    ? [
        `这个任务在 Offdesk 里，按下面的方式回报，${ref} 上会同步显示：`,
        '- 有值得说的进展：offdesk run note "…"',
        '- 卡住需要帮助：offdesk run blocked "…"',
        ...(checklist
          ? [
              "- 做完描述里的一条待办：offdesk run check <序号或条目文字>（序号按待办在描述里的顺序从 1 数；只勾选那一条，不改描述其他内容）",
            ]
          : []),
        '- 全部做完：offdesk run done "改了什么、怎么验证" --link <PR 链接>（任务转为待审核）',
      ]
    : [
        `This task is in Offdesk. Report from this terminal as you go; it shows on ${ref}:`,
        '- offdesk run note "…" for progress worth telling',
        '- offdesk run blocked "…" when you are stuck and need help',
        ...(checklist
          ? [
              "- offdesk run check <number or text> when you finish an item of the task's checklist (numbered in order from 1; ticks only that box)",
            ]
          : []),
        '- offdesk run done "what changed and how to check it" --link <pull request URL> when the work is finished (the task goes to review)',
      ];
  parts.push(lines.join("\n"));
  return parts.join("\n\n");
}
