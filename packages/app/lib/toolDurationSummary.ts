export interface ToolDurationSample {
  at_ms?: number | null;
}

/**
 * Compute elapsed wall-clock duration in milliseconds for a consecutive group of
 * tool calls. Uses the first valid tool `at_ms` as the start and the later of the
 * last valid tool `at_ms` and an optional following assistant message `at_ms` as the
 * end. Returns `null` when timestamps are missing or duration is under 1 second.
 */
export function computeToolGroupDurationMs(
  tools: readonly ToolDurationSample[],
  nextAssistantAtMs?: number | null,
): number | null {
  let firstMs: number | null = null;
  let lastMs: number | null = null;

  for (const tool of tools) {
    const at = tool.at_ms;
    if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) continue;
    if (firstMs === null || at < firstMs) firstMs = at;
    if (lastMs === null || at > lastMs) lastMs = at;
  }

  if (firstMs === null) return null;

  let endMs = lastMs ?? firstMs;
  if (
    typeof nextAssistantAtMs === "number" &&
    Number.isFinite(nextAssistantAtMs) &&
    nextAssistantAtMs > endMs
  ) {
    endMs = nextAssistantAtMs;
  }

  const elapsed = endMs - firstMs;
  if (!Number.isFinite(elapsed) || elapsed < 1000) return null;
  return elapsed;
}

/**
 * Format an elapsed tool-group duration into a concise human-readable string:
 * - zh: `"42 秒"`, `"1 分 27 秒"`, `"2 分"`, `"1 小时 5 分"`, `"2 小时"`
 * - en: `"42s"`, `"1m 27s"`, `"2m"`, `"1h 5m"`, `"2h"`
 * Returns `null` when duration is missing or `< 1s`.
 */
export function formatToolGroupDuration(
  durationMs: number | null | undefined,
  isZh: boolean,
): string | null {
  if (
    typeof durationMs !== "number" ||
    !Number.isFinite(durationMs) ||
    durationMs < 1000
  ) {
    return null;
  }

  const totalSec = Math.floor(durationMs / 1000);
  if (totalSec < 60) {
    return isZh ? `${totalSec} 秒` : `${totalSec}s`;
  }

  if (totalSec < 3600) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (secs === 0) {
      return isZh ? `${mins} 分` : `${mins}m`;
    }
    return isZh ? `${mins} 分 ${secs} 秒` : `${mins}m ${secs}s`;
  }

  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (mins === 0) {
    return isZh ? `${hours} 小时` : `${hours}h`;
  }
  return isZh ? `${hours} 小时 ${mins} 分` : `${hours}h ${mins}m`;
}

/**
 * Build the single-line summary label for a collapsible `ToolGroupRow`, e.g.:
 * - zh: `"工作了 1 分 27 秒 · 5 次调用"` (fallback: `"5 次工具调用"`)
 * - en: `"Worked for 1m 27s · 5 calls"` (fallback: `"5 tool calls"`)
 */
export function formatToolGroupSummaryLabel(
  tools: readonly ToolDurationSample[],
  isZh: boolean,
  nextAssistantAtMs?: number | null,
): string {
  const count = tools.length;
  const durationMs = computeToolGroupDurationMs(tools, nextAssistantAtMs);
  const formatted = formatToolGroupDuration(durationMs, isZh);

  if (formatted) {
    if (isZh) {
      return `工作了 ${formatted} · ${count} 次调用`;
    }
    return `Worked for ${formatted} · ${count} ${count === 1 ? "call" : "calls"}`;
  }

  if (isZh) {
    return `${count} 次工具调用`;
  }
  return `${count} ${count === 1 ? "tool call" : "tool calls"}`;
}
