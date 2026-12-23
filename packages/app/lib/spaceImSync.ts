import { CloudWebApiError, type CloudRole, type CloudTeamChat } from "./cloudWebApi";

/** The chat platforms a Space's activity can go to, in the order Space settings lists them. */
export type ImPlatformId = "feishu" | "slack";

export interface ImPlatform {
  id: ImPlatformId;
  /** Chinese, English. */
  name: [string, string];
  /**
   * "planned" only holds the platform's place in the list. To ship one: make it "ready"
   * and give it a panel in PLATFORM_PANELS (CloudWebSpaceImSync.web.tsx).
   */
  state: "ready" | "planned";
}

export const IM_PLATFORMS: readonly ImPlatform[] = [
  { id: "feishu", name: ["飞书", "Feishu"], state: "ready" },
  { id: "slack", name: ["Slack", "Slack"], state: "planned" },
];

/**
 * Where a Space's sync with a platform stands: no app connected in the org, an app but no
 * group chosen, posting, or stopped because the platform refused the group.
 */
export type ImSyncState = "no-app" | "no-group" | "syncing" | "stopped";

export function imSyncState(chat: CloudTeamChat): ImSyncState {
  if (!chat.connection) return "no-app";
  if (!chat.channel) return "no-group";
  return chat.channel.disconnected ? "stopped" : "syncing";
}

/** better-auth keeps several roles in one string ("admin,member"). */
export function managesRole(role: CloudRole | string | null | undefined): boolean {
  return (role ?? "").split(",").some((r) => r.trim() === "owner" || r.trim() === "admin");
}

// The server's own refusals (offdesk-cloud src/chat-channels.ts); Feishu's keep their
// words, which name the code to look up.
const REFUSALS_ZH: Record<string, string> = {
  "Enter the App ID from the app's Credentials page": "App ID 不对，请从「凭证与基础信息」里复制。",
  "Enter the App Secret from the app's Credentials page": "App Secret 不对，请从「凭证与基础信息」里复制。",
  "This Feishu app is already connected to another organization": "这个飞书应用已经连接到另一个组织。",
  "The organization has not connected Feishu yet": "还没有连接飞书应用。",
  "The bot is not in that group. Add it to the group in Feishu first.": "机器人不在这个群里，请先在飞书里把它拉进群。",
  "Only owners and admins can connect Feishu": "只有组织的创建者或管理员可以连接飞书。",
  "Only owners and admins can connect a group": "只有 Space 的创建者或管理员可以选择群。",
  "Choose a member of this task list": "请选择这个 Space 的成员。",
  "That person is not in the group": "这个人已经不在群里了。",
};

const REFUSALS_EN: Record<string, string> = {
  "Choose a member of this task list": "Choose a member of this Space",
};

export function imErrorText(err: unknown, isZh: boolean): string {
  const text = err instanceof Error ? err.message : String(err);
  if (!(err instanceof CloudWebApiError)) {
    return isZh ? "连不上 Offdesk Cloud，请稍后再试。" : "Couldn't reach Offdesk Cloud. Try again in a moment.";
  }
  return (isZh ? REFUSALS_ZH : REFUSALS_EN)[text] ?? text;
}
