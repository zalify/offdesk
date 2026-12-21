/**
 * The first message an Agent gets when a task is handed to it from the app (OFF-193).
 *
 * The run is started with the task's ref as `external_ref`, so Offdesk Cloud already moves a
 * Cloud task to in progress when the run starts. What the Agent did not get was the task
 * itself (the list only carries the start of its description) or how to report back, so the
 * task's checklist was never ticked and it never went to review. This mirrors Cloud's own
 * `taskPrompt` (offdesk-cloud src/bridge.ts) and adds the checklist command.
 */

/** About as much of the description as Cloud's own task prompt sends. */
export const TASK_HANDOFF_DESCRIPTION_MAX_CHARS = 6000;

export interface TaskHandoffPromptInput {
  ref: string;
  title: string;
  /** The task's Markdown body (Cloud description, or a local todo's notes). */
  description?: string | null;
  /** Only Cloud tasks are linked to the run and can be ticked with `offdesk cloud check`. */
  cloud: boolean;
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

export function buildTaskHandoffPrompt(input: TaskHandoffPromptInput): string {
  const { ref, title, isZh } = input;
  const description = (input.description ?? "")
    .trim()
    .slice(0, TASK_HANDOFF_DESCRIPTION_MAX_CHARS)
    .trim();
  const head = isZh
    ? `请处理任务 ${ref}：${title}`
    : `Please work on task ${ref}: ${title}`;
  if (!input.cloud) {
    return description ? `${head}\n\n${description}` : head;
  }

  const parts = [head];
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
              `- 做完描述里的一条待办：offdesk cloud check ${ref} <序号或条目文字>（只勾选那一条，不改描述其他内容；不带条目列出全部）`,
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
              `- offdesk cloud check ${ref} <number or text> when you finish an item of the task's checklist (ticks only that box; without items it lists them)`,
            ]
          : []),
        '- offdesk run done "what changed and how to check it" --link <pull request URL> when the work is finished (the task goes to review)',
      ];
  parts.push(lines.join("\n"));
  return parts.join("\n\n");
}
