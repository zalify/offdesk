import { useState } from "react";
import { Sparkles } from "lucide-react";
import type { SpaceInfo } from "@offdesk/shared";
import type { BotAgentKind } from "@/lib/api";
import { colors } from "@/lib/colors";

export interface ManagerSetupInput {
  /** Set only when no real Space exists yet and one must be created first. */
  spaceName?: string;
  cwd: string;
  engine: BotAgentKind;
}

interface BotsManagerSetupProps {
  /** The active Space, or null when the user has no real Space yet. */
  space: SpaceInfo | null;
  /** Name of the machine the manager will run on; null when none is online. */
  machineName: string | null;
  /** Placeholder hint for the directory input only; never used as a value. */
  directoryHint?: string;
  busy: boolean;
  onSubmit: (input: ManagerSetupInput) => void;
}

const ENGINE_OPTIONS: Array<{ value: BotAgentKind; label: string }> = [
  { value: "claude", label: "Claude Code" },
  { value: "codex", label: "Codex CLI" },
  { value: "antigravity", label: "Antigravity (agy)" },
];

/**
 * Inline onboarding for the Space manager. Covers the three dead ends a new
 * user can hit: no Space yet, a Space without a default directory, and a Space
 * that is ready but has no manager. The working directory always comes from the
 * Space (or what the user types here), never from a focused terminal or $HOME.
 */
export function BotsManagerSetup({
  space,
  machineName,
  directoryHint,
  busy,
  onSubmit,
}: BotsManagerSetupProps) {
  const [name, setName] = useState("");
  const [cwd, setCwd] = useState(space?.default_cwd ?? "");
  const [engine, setEngine] = useState<BotAgentKind>("claude");

  const spaceCwd = space?.default_cwd?.trim() ?? "";
  const needsSpace = !space;
  const needsCwd = !spaceCwd;
  const effectiveCwd = needsCwd ? cwd.trim() : spaceCwd;

  let blocker: string | null = null;
  if (!machineName) blocker = "没有在线的机器。请先让一台机器上线，再启用经理。";
  else if (needsSpace && !name.trim()) blocker = "请先给 Space 起个名字。";
  else if (!effectiveCwd) blocker = "请填写工作目录。经理只会在这个目录里工作。";

  const title = needsSpace
    ? "创建你的第一个 Space"
    : needsCwd
      ? `给「${space.name}」选一个工作目录`
      : `启用「${space.name}」的经理`;
  const subtitle = needsSpace
    ? "Space 代表一个项目或一类事情。每个 Space 有一位经理 Bot，你只需要跟它说话。"
    : "经理会把你的需求拆开、派活、盯进度、向你汇报。";
  const cta = needsSpace
    ? "创建 Space 并启用经理"
    : needsCwd
      ? "保存目录并启用经理"
      : "启用 Space 经理";

  const submit = () => {
    if (blocker || busy) return;
    onSubmit({
      spaceName: needsSpace ? name.trim() : undefined,
      cwd: effectiveCwd,
      engine,
    });
  };

  return (
    <div
      data-testid="bots-setup"
      style={{
        maxWidth: 460,
        width: "100%",
        margin: "48px auto 0",
        padding: 22,
        borderRadius: 14,
        border: `1px solid ${colors.border}`,
        background: colors.bg1,
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ fontWeight: 600, fontSize: 16, color: colors.fg0 }}>{title}</div>
        <div style={{ fontSize: 12.5, color: colors.fg2, lineHeight: 1.55 }}>{subtitle}</div>
      </div>

      {needsSpace && (
        <label style={fieldLabel}>
          Space 名称
          <input
            data-testid="bots-setup-name"
            value={name}
            placeholder="例如：官网重构"
            onChange={(e) => setName(e.target.value)}
            style={inputBox}
          />
        </label>
      )}

      {needsCwd ? (
        <label style={fieldLabel}>
          默认工作目录
          <input
            data-testid="bots-setup-cwd"
            value={cwd}
            placeholder={directoryHint ?? "/home/me/projects/app"}
            onChange={(e) => setCwd(e.target.value)}
            style={inputBox}
          />
          <span style={{ fontSize: 11.5, color: colors.fg3 }}>
            填写目标机器上的绝对路径，会保存为这个 Space 的默认目录。
          </span>
        </label>
      ) : (
        <div style={fieldLabel}>
          工作目录
          <code
            data-testid="bots-setup-cwd-fixed"
            style={{ ...inputBox, fontFamily: "monospace", color: colors.fg1 }}
          >
            {spaceCwd}
          </code>
        </div>
      )}

      <label style={fieldLabel}>
        引擎
        <select
          data-testid="bots-setup-engine"
          value={engine}
          onChange={(e) => setEngine(e.target.value as BotAgentKind)}
          style={inputBox}
        >
          {ENGINE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>

      <button
        type="button"
        data-testid="bots-setup-submit"
        aria-disabled={Boolean(blocker) || busy}
        onClick={submit}
        style={{
          padding: "10px 14px",
          borderRadius: 10,
          border: "none",
          background: blocker || busy ? colors.bg2 : colors.accent,
          color: blocker || busy ? colors.fg3 : colors.bg0,
          cursor: blocker || busy ? "not-allowed" : "pointer",
          fontSize: 13.5,
          fontWeight: 600,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 7,
        }}
      >
        <Sparkles size={14} />
        {busy ? "正在启用…" : cta}
      </button>
      {blocker && (
        <div data-testid="bots-setup-blocker" style={{ fontSize: 12, color: colors.warn }}>
          {blocker}
        </div>
      )}
      {machineName && !blocker && (
        <div style={{ fontSize: 11.5, color: colors.fg3 }}>将在 {machineName} 上运行。</div>
      )}
    </div>
  );
}

const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 5,
  fontSize: 12,
  fontWeight: 500,
  color: colors.fg2,
};

const inputBox: React.CSSProperties = {
  background: colors.bg0,
  color: colors.fg0,
  border: `1px solid ${colors.border}`,
  borderRadius: 8,
  padding: "8px 10px",
  fontSize: 13,
  outline: "none",
  boxSizing: "border-box",
  width: "100%",
};
