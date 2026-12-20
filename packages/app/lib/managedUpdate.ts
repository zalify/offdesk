// How the hub and node binaries the desktop app manages last updated
// (crates/protocol/src/managed.rs): the line Settings › versions and the
// desktop update card show under "follows Hub releases".

import type { ManagedUpdateOutcome } from "./api";

export interface ManagedUpdateLine {
  tone: "ok" | "danger" | "muted";
  text: string;
}

function ago(at: number, now: number, zh: boolean): string {
  const minutes = Math.floor(Math.max(0, now - at * 1000) / 60_000);
  if (minutes < 1) return zh ? "刚刚" : "just now";
  if (minutes < 60) return zh ? `${minutes} 分钟前` : `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return zh ? `${hours} 小时前` : `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return zh ? `${days} 天前` : `${days} days ago`;
}

/** One sentence about the last update: when, which versions, and why it
 *  failed. Null when there hasn't been one. */
export function managedUpdateLine(
  last: ManagedUpdateOutcome | null | undefined,
  { zh, now = Date.now(), updating = false }: { zh: boolean; now?: number; updating?: boolean },
): ManagedUpdateLine | null {
  if (updating) return { tone: "muted", text: zh ? "正在更新 Hub / Node…" : "Updating the Hub and Node…" };
  if (!last) return null;
  const when = ago(last.at, now, zh);
  const how =
    last.source === "auto" ? (zh ? "自动更新" : "Automatic update") : last.source === "manual" ? (zh ? "手动更新" : "Update") : zh ? "随 App 更新" : "Update from the app";
  const versions = `v${last.from} → v${last.to}`;
  if (last.result === "ok") {
    return { tone: "ok", text: zh ? `上次${how}：${versions}，${when}` : `${how} ${versions} ${when}` };
  }
  const reason = last.error ? (zh ? `：${last.error}` : `: ${last.error}`) : "";
  if (last.result === "rolled_back") {
    return {
      tone: "danger",
      text: zh ? `${how}到 v${last.to} 没成功，已退回 v${last.from}（${when}）${reason}` : `${how} to v${last.to} didn't come up and went back to v${last.from} (${when})${reason}`,
    };
  }
  return {
    tone: "danger",
    text: zh ? `${how}到 v${last.to} 失败（${when}），下个小时再试${reason}` : `${how} to v${last.to} failed (${when}); it tries again within the hour${reason}`,
  };
}
