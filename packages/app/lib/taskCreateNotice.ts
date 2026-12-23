// Creating a task keeps the user on the page they are on (OFF-213): a toast says it is
// being created, then how it went, with the task one tap away.

import { hubErrorMessage } from "./draftDatabases";
import { showNotice, type NoticeAction } from "./workspaceToast";

const TITLE_MAX = 40;

function shortTitle(title: string): string {
  const chars = Array.from(title.trim());
  return chars.length > TITLE_MAX
    ? `${chars.slice(0, TITLE_MAX).join("")}…`
    : chars.join("");
}

let nextNotice = 1;

/** Runs `create` under the toast. A failure is told there and rethrown, so the form can keep what was typed. */
export async function createTaskWithNotice<T extends { ref?: string | null }>({
  title,
  isZh,
  aiEnrich = false,
  create,
  onView,
  failureAction,
}: {
  title: string;
  isZh: boolean;
  /** The local PM AI goes on filling the task in after it is created. */
  aiEnrich?: boolean;
  create: () => Promise<T>;
  onView: (created: T) => void;
  /** In place of the default "report a problem" button. */
  failureAction?: NoticeAction;
}): Promise<T> {
  const id = `task-create-${nextNotice++}`;
  showNotice(isZh ? "正在创建任务…" : "Creating task…", {
    id,
    timeoutMs: 0,
    progress: true,
  });
  let created: T;
  try {
    created = await create();
  } catch (err) {
    const reason = hubErrorMessage(err);
    showNotice(
      isZh
        ? `没能创建「${shortTitle(title)}」：${reason}`
        : `Couldn't create "${shortTitle(title)}": ${reason}`,
      { id, tone: "error", timeoutMs: 10000, action: failureAction },
    );
    throw err;
  }
  const name = created.ref || (isZh ? "任务" : "the task");
  showNotice(
    aiEnrich
      ? isZh
        ? `已创建${created.ref ? ` ${name}` : name}，PM AI 正在完善内容`
        : `Created ${name}, PM AI is filling it in`
      : isZh
        ? `已创建${created.ref ? ` ${name}` : name}：${shortTitle(title)}`
        : `Created ${name}: ${shortTitle(title)}`,
    {
      id,
      timeoutMs: 7000,
      action: {
        label: isZh ? "查看任务" : "View task",
        run: () => onView(created),
      },
    },
  );
  return created;
}
