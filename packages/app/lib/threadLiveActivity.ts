import type {
  AgentRunInfo,
  BrowserStateSnapshot,
  LocalAgentTaskRecord,
} from "@offdesk/shared";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";

export type ThreadLiveActivityState = "working" | "waiting" | "error";

export interface ThreadLiveActivity {
  state: ThreadLiveActivityState;
  /** Concise single-line human-readable description of what the AI is doing now. */
  summary: string;
}

function cleanSingleLine(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function summarizeToolMessage(msg: TerminalTranscriptMessage, isZh: boolean): string {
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

function pickBestOpenRun(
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
  transcriptsByThread?: Readonly<Record<string, readonly TerminalTranscriptMessage[]>>;
  pendingTurnSinceByThread?: Readonly<Record<string, number>>;
  sendingByThread?: Readonly<Record<string, boolean>>;
  isZh: boolean;
  nowMs?: number;
}

/**
 * Derive a live per-thread activity map (`working` / `waiting` / `error`)
 * from Hub `agent_runs`, `terminals`, and in-memory live transcripts so
 * sidebar rows can display a real-time AI loader + scrolling status ticker.
 */
export function buildThreadLiveActivityMap({
  threads,
  hubSnapshot,
  transcriptsByThread = {},
  pendingTurnSinceByThread = {},
  sendingByThread = {},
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
    const msgs = transcriptsByThread[id] ?? [];
    const lastMsg = msgs[msgs.length - 1];
    const pendingSince = pendingTurnSinceByThread[id] ?? null;
    const isSending = Boolean(sendingByThread[id]);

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
      });
      continue;
    }

    // 2. Run error
    if (run?.status === "error") {
      const text = cleanSingleLine(run.report?.text);
      map.set(id, {
        state: "error",
        summary: text || (isZh ? "执行异常" : "Run error"),
      });
      continue;
    }

    // 3. Actively working
    const lastAgentAfterPending =
      pendingSince !== null &&
      lastMsg?.role === "agent" &&
      typeof lastMsg.at_ms === "number" &&
      lastMsg.at_ms >= pendingSince - 1000;
    const hasFreshPending =
      pendingSince !== null &&
      !lastAgentAfterPending &&
      nowMs - pendingSince < 180_000;
    const hasRecentTool =
      lastMsg?.role === "tool" &&
      !lastMsg.questions?.length &&
      typeof lastMsg.at_ms === "number" &&
      nowMs - lastMsg.at_ms < 60_000;
    const hasRecentUserTurn =
      lastMsg?.role === "user" &&
      typeof lastMsg.at_ms === "number" &&
      nowMs - lastMsg.at_ms < 60_000;
    const runActive =
      run?.status === "working" || run?.status === "starting";

    if (
      isSending ||
      runActive ||
      hasFreshPending ||
      hasRecentTool ||
      hasRecentUserTurn
    ) {
      let summary = "";

      // Richest signal 1: structured progress.current from hooks
      const progressCurrent = cleanSingleLine(run?.progress?.current);
      if (progressCurrent) {
        const prefix =
          run?.progress && run.progress.total > 0
            ? `${run.progress.done}/${run.progress.total} `
            : "";
        summary = `${prefix}${progressCurrent}`;
      }

      // Signal 2: live tool call from transcript
      if (!summary && lastMsg?.role === "tool") {
        summary = summarizeToolMessage(lastMsg, isZh);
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

      // Signal 4: explicit sending / starting / thinking fallback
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
      });
    }
  }

  return map;
}
