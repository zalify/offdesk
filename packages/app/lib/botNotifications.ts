export type BotNotifyEventKind = "permission" | "done" | "error";

export interface BotNotificationPreferenceLike {
  notify_muted?: boolean;
  notify_on_permission?: boolean;
  notify_on_done?: boolean;
  notify_on_error?: boolean;
  notifyMuted?: boolean;
  notifyOnPermission?: boolean;
  notifyOnDone?: boolean;
  notifyOnError?: boolean;
}

export interface ResolvedBotNotificationPrefs {
  notifyMuted: boolean;
  notifyOnPermission: boolean;
  notifyOnDone: boolean;
  notifyOnError: boolean;
}

/**
 * Normalize per-Bot notification preferences from either snake_case API rows
 * (`TerminalBot`) or camelCase UI records (`PrecisionAgentMember`), applying
 * backwards-compatible defaults when fields are absent on older Hubs.
 */
export function resolveBotNotificationPrefs(
  bot: BotNotificationPreferenceLike | null | undefined,
): ResolvedBotNotificationPrefs {
  if (!bot) {
    return {
      notifyMuted: false,
      notifyOnPermission: true,
      notifyOnDone: true,
      notifyOnError: true,
    };
  }
  const notifyMuted =
    bot.notifyMuted ?? bot.notify_muted ?? false;
  const notifyOnPermission =
    bot.notifyOnPermission ?? bot.notify_on_permission ?? true;
  const notifyOnDone =
    bot.notifyOnDone ?? bot.notify_on_done ?? true;
  const notifyOnError =
    bot.notifyOnError ?? bot.notify_on_error ?? true;

  return {
    notifyMuted: Boolean(notifyMuted),
    notifyOnPermission: Boolean(notifyOnPermission),
    notifyOnDone: Boolean(notifyOnDone),
    notifyOnError: Boolean(notifyOnError),
  };
}

/**
 * Return whether a system/browser notification should fire for `bot` on `kind`.
 * - `notify_muted` suppresses all system notifications while preserving unread dots.
 * - Individual `notify_on_*` flags default to `true` when omitted (older Hub compatibility).
 */
export function shouldNotifyForBot(
  bot: BotNotificationPreferenceLike | null | undefined,
  kind: BotNotifyEventKind,
): boolean {
  const prefs = resolveBotNotificationPrefs(bot);
  if (prefs.notifyMuted) return false;
  switch (kind) {
    case "permission":
      return prefs.notifyOnPermission;
    case "done":
      return prefs.notifyOnDone;
    case "error":
      return prefs.notifyOnError;
  }
}

export type ThreadNotificationActivityState =
  | "working"
  | "waiting"
  | "idle"
  | "error";

export interface BotNotificationCandidate {
  botId: string;
  botName: string;
  threadId: string;
  kind: BotNotifyEventKind;
  title: string;
  body: string;
}

export interface BotNotificationTarget extends BotNotificationPreferenceLike {
  id: string;
  name: string;
  terminalId: string;
  sessionIds?: readonly string[];
}

/**
 * Detect state transitions on Bot-owned threads that warrant a system notification,
 * filtered through each Bot's per-Bot notification preferences (`shouldNotifyForBot`).
 */
export function detectBotNotificationTransitions(params: {
  prevStates: ReadonlyMap<string, ThreadNotificationActivityState>;
  nextStates: ReadonlyMap<string, ThreadNotificationActivityState>;
  bots: readonly BotNotificationTarget[];
  threadTitles?: ReadonlyMap<string, string>;
  isZh: boolean;
}): BotNotificationCandidate[] {
  const { prevStates, nextStates, bots, threadTitles, isZh } = params;
  if (prevStates.size === 0 || bots.length === 0) return [];

  const botByThreadId = new Map<string, BotNotificationTarget>();
  for (const bot of bots) {
    if (bot.terminalId) botByThreadId.set(bot.terminalId, bot);
    for (const sid of bot.sessionIds ?? []) {
      if (sid) botByThreadId.set(sid, bot);
    }
  }

  const events: BotNotificationCandidate[] = [];
  for (const [threadId, nextState] of nextStates.entries()) {
    const prevState = prevStates.get(threadId);
    if (!prevState || prevState === nextState) continue;

    const bot = botByThreadId.get(threadId);
    if (!bot) continue;

    let kind: BotNotifyEventKind | null = null;
    if (nextState === "waiting") {
      kind = "permission";
    } else if (nextState === "error") {
      kind = "error";
    } else if (prevState === "working" && nextState === "idle") {
      kind = "done";
    }

    if (!kind || !shouldNotifyForBot(bot, kind)) continue;

    const threadLabel = threadTitles?.get(threadId)?.trim();
    const title =
      kind === "permission"
        ? isZh
          ? `${bot.name} 需要你的确认`
          : `${bot.name} needs your permission`
        : kind === "error"
          ? isZh
            ? `${bot.name} 遇到异常`
            : `${bot.name} hit an error`
          : isZh
            ? `${bot.name} 已完成任务`
            : `${bot.name} finished`;
    const body =
      threadLabel ||
      (kind === "permission"
        ? isZh
          ? "请查看并确认下一步操作"
          : "Review and approve to continue"
        : kind === "error"
          ? isZh
            ? "无法完成当前任务，请查看详情"
            : "Could not complete the task; check details"
          : isZh
            ? "点击查看最新回复"
            : "Click to view the latest reply");

    events.push({
      botId: bot.id,
      botName: bot.name,
      threadId,
      kind,
      title,
      body,
    });
  }

  return events;
}

export interface BrowserNotificationConstructor {
  permission: NotificationPermission;
  new (title: string, options?: NotificationOptions): { onclick?: (() => void) | null };
}

/**
 * Fire a browser / WebView system notification when permitted and not gated out by
 * per-Bot notification settings. Only fires when the tab is hidden/unfocused unless
 * `allowWhenFocused` is explicitly enabled.
 */
export function dispatchBotSystemNotification(params: {
  bot: BotNotificationPreferenceLike | null | undefined;
  kind: BotNotifyEventKind;
  title: string;
  body: string;
  tag?: string;
  onClick?: () => void;
  allowWhenFocused?: boolean;
  notificationCtor?: BrowserNotificationConstructor | null;
  documentHidden?: boolean;
}): boolean {
  const {
    bot,
    kind,
    title,
    body,
    tag,
    onClick,
    allowWhenFocused = false,
  } = params;

  if (!shouldNotifyForBot(bot, kind)) return false;

  const isHidden =
    params.documentHidden !== undefined
      ? params.documentHidden
      : typeof document !== "undefined"
        ? document.hidden || !document.hasFocus()
        : false;
  if (!allowWhenFocused && !isHidden) return false;

  const Ctor =
    params.notificationCtor !== undefined
      ? params.notificationCtor
      : typeof window !== "undefined" && "Notification" in window
        ? (window.Notification as unknown as BrowserNotificationConstructor)
        : null;
  if (!Ctor || Ctor.permission !== "granted") return false;

  try {
    const instance = new Ctor(title, { body, tag });
    if (onClick) {
      instance.onclick = () => {
        if (typeof window !== "undefined") window.focus();
        onClick();
      };
    }
    return true;
  } catch {
    return false;
  }
}
