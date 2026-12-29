import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { CloudTaskItem } from "@offdesk/shared";
import { I18nProvider } from "@/lib/i18n";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import type { WorkItem } from "@/lib/terminalBotsApi";
import { PrecisionWorkItemDetail } from "./PrecisionWorkItemDetail.web";

const item = (ref: string, bot: string, status: WorkItem["status"], at: number): WorkItem =>
  ({
    id: `id-${ref}`,
    number: at,
    ref,
    space_id: null,
    bot_id: bot,
    title: `任务 ${ref}`,
    body: "",
    done_means: "",
    status,
    waiting_on: "",
    close_note: "",
    canceled_by_owner: false,
    created_at: at,
    updated_at: at,
    stale: false,
    waited_days: 0,
  }) as WorkItem;

const cloud = [
  { id: "c-387", ref: "ZAL-387", title: "Offers 中心", status: "in-progress", listKey: "ZAL" },
  { id: "c-494", ref: "ME-494", title: "做成案例，放到官网", status: "not-started", listKey: "ME" },
] as CloudTaskItem[];

describe("the tasks of a conversation, beside it", () => {
  afterEach(() => odkQueryClient.clear());
  const render = (props: Partial<Parameters<typeof PrecisionWorkItemDetail>[0]>) => {
    odkQueryClient.setQueryData(odkQueryKeys.hubWorkItems(), [
      item("ODK-277", "bot-1", "waiting", 5),
      item("ME-450", "bot-1", "done", 4),
      item("ODK-9", "bot-2", "working", 3),
    ]);
    return renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionWorkItemDetail, {
          botId: "bot-1",
          threadRef: "ZAL-387",
          conversationTask: cloud[0],
          cloudTasks: cloud,
          agentName: "Acme Dev",
          ...props,
        }),
      }),
    );
  };

  it("in a chat for one task: that task, what the chat names, and the agent's others put away", () => {
    const html = render({ ownChat: false, chatTaskKeys: ["ME-494", "ZAL-387", "UTF-8"] });
    expect(html).toContain("关联任务 (2)");
    expect(html).toContain('data-testid="conversation-task"');
    // Made in the chat for the person: no agent has it, and it is here
    expect(html).toContain('data-testid="work-item-row-ME-494"');
    expect(html).toContain("未开始");
    // What else the agent has is not this chat's
    expect(html).not.toContain('data-testid="work-item-row-ODK-277"');
    expect(html).toContain('data-testid="chat-tasks-others"');
    expect(html).toContain("Acme Dev的其他任务");
    expect(html).not.toContain('data-testid="chat-tasks-closed"');
    expect(html).not.toContain("ODK-9");
  });

  it("in the agent's own chat: all it has open, the finished put away", () => {
    const html = render({ ownChat: true, conversationTask: null, chatTaskKeys: [] });
    expect(html).toContain("关联任务 (1)");
    expect(html).toContain('data-testid="work-item-row-ODK-277"');
    expect(html).not.toContain('data-testid="work-item-row-ME-450"');
    expect(html).toContain('data-testid="chat-tasks-closed"');
    expect(html).not.toContain('data-testid="chat-tasks-others"');
  });

  it("says so where a chat has none", () => {
    const html = render({ botId: "bot-3", ownChat: false, conversationTask: null, chatTaskKeys: [] });
    expect(html).toContain("暂无关联任务");
  });
});
