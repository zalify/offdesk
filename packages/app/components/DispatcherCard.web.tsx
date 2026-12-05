// The dispatcher card at the top of the Team (sidebar section, popover and phone Team home).
// Every Space has one 调度, never created by hand: with none yet the card shows a hint and an
// input, and the first message starts it (hub: POST /api/spaces/{space}/dispatcher/messages).
// With one, the card shows its row (passed in as children) and the same input queues a message
// to its terminal.

import { useState, type ReactNode } from "react";
import { Send } from "lucide-react";

import { colors } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import { refreshBots, useDispatchContext } from "@/lib/botsStore";
import { sendToDispatcher } from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import "./Primitives.css";

const TOUCH_MIN = 44;

export function DispatcherCard({
  activeSpaceId,
  touch,
  hasDispatcher,
  children,
}: {
  activeSpaceId: string | null;
  touch: boolean;
  hasDispatcher: boolean;
  /** The dispatcher's row (avatar, name, status chip, menu); empty while there is none. */
  children: ReactNode;
}) {
  const ctx = useDispatchContext();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Where a first message would start it: the workbench's machine when online, else any online one.
  const onlineMachines = ctx ? ctx.machines.filter((m) => Boolean(ctx.machineOnline[m.id])) : [];
  const target = onlineMachines.find((m) => m.id === ctx?.activeMachineId) ?? onlineMachines[0] ?? null;

  const trimmed = text.trim();
  const canSend = !busy && trimmed.length > 0;

  const send = async () => {
    if (!canSend) return;
    if (!ctx?.deviceId) {
      setError("设备还没准备好，请稍后再试。");
      return;
    }
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      if (hasDispatcher) {
        await sendToDispatcher(activeSpaceId, trimmed, undefined, ctx.deviceId);
        setNote("已送达队列，它空下来就会看到");
      } else {
        if (!target) throw new Error("no online machine");
        // Starting a terminal needs this device to hold the machine's control lease.
        await ctx.ensureControl(target.id);
        await sendToDispatcher(activeSpaceId, trimmed, target.id, ctx.deviceId);
      }
      setText("");
      await refreshBots();
    } catch (err) {
      setError(describeBotError(err, "发送失败").message);
    } finally {
      setBusy(false);
    }
  };

  const inputFont = touch ? 16 : 12;
  return (
    <div
      data-testid="team-dispatcher"
      data-has-dispatcher={hasDispatcher ? "true" : "false"}
      style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 8 }}
    >
      {hasDispatcher ? (
        children
      ) : (
        <div
          data-testid="team-dispatcher-hint"
          style={{ padding: touch ? "12px 16px 0" : "10px 14px 0", fontSize: rem(touch ? 13 : 12), color: colors.fg2 }}
        >
          <span style={{ fontWeight: 600, color: colors.fg1 }}>调度</span>
          {" · "}
          {target
            ? `还没有调度。跟它说第一句话，它就会在 ${target.name} 上启动。`
            : "还没有调度，也没有在线的机器。机器上线后，跟它说第一句话就会启动。"}
        </div>
      )}
      <div style={{ display: "flex", gap: 6, padding: touch ? "0 16px" : "0 14px", alignItems: "center" }}>
        <input
          type="text"
          data-testid="dispatcher-input"
          aria-label="跟调度说"
          className="odk-input"
          placeholder="跟调度说…"
          value={text}
          disabled={busy}
          maxLength={2000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          style={{ flex: 1, minWidth: 0, fontSize: inputFont, ...(touch ? { minHeight: TOUCH_MIN } : null) }}
        />
        <button
          type="button"
          data-testid="dispatcher-send"
          aria-label="发送给调度"
          disabled={!canSend}
          onClick={() => void send()}
          className="odk-btn odk-btn--primary odk-btn--sm"
          style={touch ? { minHeight: TOUCH_MIN, minWidth: TOUCH_MIN, padding: 0 } : { padding: "0 8px" }}
        >
          <Send size={14} aria-hidden />
        </button>
      </div>
      {busy && !hasDispatcher ? (
        <div data-testid="dispatcher-starting" style={noteStyle(touch, colors.fg2)}>
          调度启动中…
        </div>
      ) : null}
      {note ? (
        <div data-testid="dispatcher-note" role="status" style={noteStyle(touch, colors.fg2)}>
          {note}
        </div>
      ) : null}
      {error ? (
        <div data-testid="dispatcher-error" role="alert" style={noteStyle(touch, colors.err)}>
          {error}
        </div>
      ) : null}
    </div>
  );
}

function noteStyle(touch: boolean, color: string) {
  return { padding: touch ? "0 16px" : "0 14px", fontSize: rem(11), color } as const;
}
