import type {
  AgentRunInfo,
  BrowserStateSnapshot,
  LocalAgentTaskRecord,
  TerminalInfo,
} from "@offdesk/shared";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";

export type ThreadLiveActivityState = "working" | "waiting" | "error";

export interface ThreadLiveActivity {
  state: ThreadLiveActivityState;
  /** Concise single-line human-readable description of what the AI is doing now. */
  summary: string;
  /** Best timestamp (epoch ms) for when this active turn/activity started or refreshed. */
  startedAtMs?: number | null;
  /** True when the live signal points to active tool execution. */
  isTooling?: boolean;
}

/**
 * Maximum age of a Hub `working` / `starting` run without any fresh signal
 * (`updated_at_ms`, `terminal.last_activity_ms`, `progress.current`, or recent
 * transcript turn) before we treat it as stale/idle rather than spinning forever.
 */
const STALE_WORKING_RUN_MS = 3 * 60_000;

const GENERIC_TITLES = new Set([
  "claude",
  "claude code",
  "codex",
  "antigravity",
  "agy",
  "zsh",
  "bash",
  "fish",
  "sh",
  "terminal",
  "offdesk",
]);

function cleanSingleLine(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function stripLeadingSpinnerGlyphs(raw: string): string {
  return raw
    .replace(/^[\u2800-\u28ff✳✦✱✴✻✽⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏●○•·⏳🔄✨\s]+/u, "")
    .trim();
}

function summarizeToolMessage(
  msg: TerminalTranscriptMessage,
  isZh: boolean,
): string {
  const toolName = cleanSingleLine(msg.tool_name);
  const body = cleanSingleLine(msg.text);
  if (toolName && body && body.toLowerCase() !== toolName.toLowerCase()) {
    const compactBody = body.length > 72 ? `${body.slice(0, 72)}…` : body;
    return `${toolName}: ${compactBody}`;
  }
  if (toolName) {
    return isZh ? `正在调用 ${toolName}` : `Running ${toolName}`;
  }
  if (body) {
    return body.length > 72 ? `${body.slice(0, 72)}…` : body;
  }
  return isZh ? "正在执行工具…" : "Running tool…";
}

function extractDynamicRunTitle(
  run: AgentRunInfo | null,
  term: TerminalInfo | undefined,
  thread: LocalAgentTaskRecord,
): string {
  const candidates = [run?.title, term?.title];
  const threadTitleNorm = stripLeadingSpinnerGlyphs(
    cleanSingleLine(thread.title),
  ).toLowerCase();
  const cwdBase = (thread.cwd || "").split("/").filter(Boolean).pop()?.toLowerCase() ?? "";

  for (const raw of candidates) {
    const cleaned = stripLeadingSpinnerGlyphs(cleanSingleLine(raw));
    if (!cleaned || cleaned.length < 2) continue;
    const lower = cleaned.toLowerCase();
    if (GENERIC_TITLES.has(lower)) continue;
    if (lower === threadTitleNorm) continue;
    if (cwdBase && lower === cwdBase) continue;
    if (cleaned.startsWith("/") || cleaned.startsWith("~/")) continue;
    return cleaned.length > 72 ? `${cleaned.slice(0, 72)}…` : cleaned;
  }
  return "";
}

function extractRecentToolMessage(
  msgs: readonly TerminalTranscriptMessage[],
  nowMs: number,
  maxAgeMs = 120_000,
): TerminalTranscriptMessage | null {
  for (let i = msgs.length - 1; i >= Math.max(0, msgs.length - 4); i -= 1) {
    const m = msgs[i];
    if (m.role === "user") break;
    if (m.role === "tool" && !m.questions?.length) {
      if (typeof m.at_ms !== "number" || nowMs - m.at_ms <= maxAgeMs) {
        return m;
      }
    }
  }
  return null;
}

function extractFirstSentence(raw?: string | null): string {
  const cleaned = cleanSingleLine(raw);
  if (!cleaned) return "";
  const first = cleaned.split(/(?<=[。！？.!?])\s+/)[0] ?? cleaned;
  return first.length > 68 ? `${first.slice(0, 68)}…` : first;
}

export function pickBestOpenRun(
  runs: readonly AgentRunInfo[] | undefined,
  terminalId: string,
): AgentRunInfo | null {
  if (!runs || runs.length === 0) return null;
  let best: AgentRunInfo | null = null;
  for (const run of runs) {
    if (run.terminal_id !== terminalId) continue;
    if (run.ended_at_ms) continue;
    if (!best || run.updated_at_ms > best.updated_at_ms) {
      best = run;
    }
  }
  return best;
}

export interface BuildThreadLiveActivityOptions {
  threads: readonly LocalAgentTaskRecord[];
  hubSnapshot: BrowserStateSnapshot | null;
  transcriptsByThread?: Readonly<
    Record<string, readonly TerminalTranscriptMessage[]>
  >;
  /** Lightweight background tail messages polled for working non-active threads. */
  backgroundTailByThread?: Readonly<
    Record<string, readonly TerminalTranscriptMessage[]>
  >;
  pendingTurnSinceByThread?: Readonly<Record<string, number>>;
  sendingByThread?: Readonly<Record<string, boolean>>;
  interruptedAtByThread?: Readonly<Record<string, number>>;
  isZh: boolean;
  nowMs?: number;
}

/**
 * Single source of truth for per-thread live activity (`working` / `waiting` / `error`).
 * Shared by BOTH the sidebar (wave loader + marquee ticker) AND the chat pane
 * (`resolveThreadAgentActivity`) so sidebar and conversation views never disagree.
 */
export function buildThreadLiveActivityMap({
  threads,
  hubSnapshot,
  transcriptsByThread = {},
  backgroundTailByThread = {},
  pendingTurnSinceByThread = {},
  sendingByThread = {},
  interruptedAtByThread = {},
  isZh,
  nowMs = Date.now(),
}: BuildThreadLiveActivityOptions): Map<string, ThreadLiveActivity> {
  const map = new Map<string, ThreadLiveActivity>();
  const terminalsById = new Map(
    (hubSnapshot?.terminals ?? []).map((t) => [t.id, t]),
  );

  for (const thread of threads) {
    const id = thread.id;
    const run = pickBestOpenRun(hubSnapshot?.agent_runs, id);
    const term = terminalsById.get(id);
    const fullMsgs = transcriptsByThread[id];
    const msgs =
      fullMsgs && fullMsgs.length > 0
        ? fullMsgs
        : (backgroundTailByThread[id] ?? []);
    const lastMsg = msgs[msgs.length - 1];
    const pendingSince = pendingTurnSinceByThread[id] ?? null;
    const isSending = Boolean(sendingByThread[id]);
    const interruptedAt = interruptedAtByThread[id] ?? null;

    const lastMsgAt = typeof lastMsg?.at_ms === "number" ? lastMsg.at_ms : 0;
    const recentlyInterrupted =
      interruptedAt !== null &&
      (pendingSince === null || pendingSince < interruptedAt) &&
      !(lastMsg?.role === "agent" && lastMsgAt >= interruptedAt - 1000) &&
      !(run && run.updated_at_ms > interruptedAt + 3000);

    // 1. Waiting for user decision / confirmation
    const openRequest =
      run?.request && !run.request.answer_sent_at_ms ? run.request : null;
    const termNeedsAttention =
      term?.attention === "confirmation" || term?.attention === "folder_trust";
    if (openRequest || termNeedsAttention || run?.status === "waiting") {
      const prompt = cleanSingleLine(openRequest?.prompt);
      const fallback =
        openRequest?.kind === "approval" || term?.attention === "confirmation"
          ? isZh
            ? "等待审批执行命令"
            : "Waiting for approval"
          : openRequest?.kind === "question"
            ? isZh
              ? "等你回复问题"
              : "Waiting for your answer"
            : term?.attention === "folder_trust"
              ? isZh
                ? "等待信任工作目录"
                : "Trust folder confirmation"
              : isZh
                ? "等待你的确认"
                : "Needs your input";
      map.set(id, {
        state: "waiting",
        summary: prompt || fallback,
        startedAtMs: openRequest?.created_at_ms ?? run?.updated_at_ms ?? null,
      });
      continue;
    }

    // 2. Run error
    if (run?.status === "error") {
      const text = cleanSingleLine(run.report?.text);
      map.set(id, {
        state: "error",
        summary: text || (isZh ? "执行异常" : "Run error"),
        startedAtMs: run.updated_at_ms,
      });
      continue;
    }

    if (recentlyInterrupted && !isSending) {
      continue;
    }

    // 3. Actively working (filtering out stale Hub `working` runs)
    const lastAgentAfterPending =
      pendingSince !== null &&
      lastMsg?.role === "agent" &&
      lastMsgAt > 0 &&
      lastMsgAt >= pendingSince - 1000;
    const hasFreshPending =
      pendingSince !== null &&
      !lastAgentAfterPending &&
      nowMs - pendingSince < 180_000;
    const hasRecentTool =
      lastMsg?.role === "tool" &&
      !lastMsg.questions?.length &&
      lastMsgAt > 0 &&
      nowMs - lastMsgAt < 90_000;
    const hasRecentUserTurn =
      lastMsg?.role === "user" &&
      lastMsgAt > 0 &&
      nowMs - lastMsgAt < 90_000;

    const runStatusWorking =
      run?.status === "working" || run?.status === "starting";
    const threadIsStale =
      thread.updatedAt > 0 && nowMs - thread.updatedAt > 5 * 60_000;
    // Ignore raw PTY heartbeats (`term.last_activity_ms`) on conversations whose
    // actual last chat message is >5 minutes old so idle shells don't spin falsely.
    const latestRunSignalMs = threadIsStale
      ? (run?.updated_at_ms ?? 0)
      : Math.max(run?.updated_at_ms ?? 0, term?.last_activity_ms ?? 0);
    const hasProgressCurrent = Boolean(cleanSingleLine(run?.progress?.current));
    const hasFreshRunSignal =
      latestRunSignalMs > 0 && nowMs - latestRunSignalMs < STALE_WORKING_RUN_MS;

    let runGenuinelyWorking = false;
    if (runStatusWorking) {
      if (hasProgressCurrent) {
        runGenuinelyWorking = true;
      } else if (lastMsg?.role === "agent" && lastMsgAt > 0) {
        // After an agent reply, only treat as still actively working if the Hub
        // recorded fresh working progress AFTER that reply.
        runGenuinelyWorking =
          hasFreshRunSignal &&
          !threadIsStale &&
          latestRunSignalMs > lastMsgAt + 3_000;
      } else {
        // No final agent reply contradicting it — trust the Hub run only while
        // the conversation itself isn't long-idle with a stale `working` row.
        runGenuinelyWorking = hasFreshRunSignal && !threadIsStale;
      }
    }

    if (
      isSending ||
      runGenuinelyWorking ||
      hasFreshPending ||
      hasRecentTool ||
      hasRecentUserTurn
    ) {
      let summary = "";
      let isTooling = false;

      // Signal 1: structured progress.current from hooks
      const progressCurrent = cleanSingleLine(run?.progress?.current);
      if (progressCurrent) {
        const prefix =
          run?.progress && run.progress.total > 0
            ? `${run.progress.done}/${run.progress.total} `
            : "";
        summary = `${prefix}${progressCurrent}`;
        isTooling = true;
      }

      // Signal 2: live tool call from transcript or background tail
      if (!summary) {
        const recentTool =
          lastMsg?.role === "tool"
            ? lastMsg
            : extractRecentToolMessage(msgs, nowMs, 120_000);
        if (recentTool) {
          summary = summarizeToolMessage(recentTool, isZh);
          isTooling = true;
        }
      }

      // Signal 3: latest live agent report note (within last 10 min)
      if (
        !summary &&
        run?.report?.text &&
        run.report.kind !== "finished" &&
        nowMs - run.report.at_ms < 600_000
      ) {
        summary = cleanSingleLine(run.report.text);
      }

      // Signal 4: live CLI terminal/run title (e.g. Claude Code live task status)
      if (!summary) {
        const dynamicTitle = extractDynamicRunTitle(run, term, thread);
        if (dynamicTitle) {
          summary = dynamicTitle;
        }
      }

      // Signal 5: interim agent progress sentence when work continues after reply
      if (!summary && lastMsg?.role === "agent" && runGenuinelyWorking) {
        const interim = extractFirstSentence(lastMsg.text);
        if (interim) {
          summary = interim;
        }
      }

      // Signal 6: explicit sending / starting / thinking fallback
      if (!summary) {
        if (isSending) {
          summary = isZh ? "正在发送消息…" : "Sending message…";
        } else if (run?.status === "starting") {
          summary = isZh ? "正在启动智能体…" : "Starting agent…";
        } else {
          summary = isZh ? "正在思考与执行…" : "Thinking & working…";
        }
      }

      map.set(id, {
        state: "working",
        summary,
        isTooling,
        startedAtMs:
          pendingSince ??
          (lastMsgAt > 0 && lastMsg?.role !== "agent" ? lastMsgAt : null) ??
          run?.updated_at_ms ??
          null,
      });
    }
  }

  return map;
}
