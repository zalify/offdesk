import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentRunInfo, InstalledAgent, MachineInfo, SpaceInfo, TerminalInfo, WorkspaceGroupInfo } from "@offdesk/shared";

import { colors, colorAlpha } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import {
  closeBotDialog,
  openBotDialog,
  refreshBots,
  setDispatchContext,
  useBotDialogRequest,
  useTerminalBots,
  type BotDialogRequest,
} from "@/lib/botsStore";
import {
  adoptTerminalBot,
  archiveTerminalBot,
  listMachineAgents,
  patchTerminalBot,
  sendToBot,
  switchBotRuntime,
  type BotRuntimeAgent,
  type TerminalBot,
} from "@/lib/terminalBotsApi";
import {
  botEngineLabel,
  defaultSwitchTarget,
  isBusySwitchError,
  runtimeOptionsForBot,
} from "@/lib/botRuntime";
import {
  buildAutoSoulBootstrapPrompt,
  eligibleTerminalsForImport,
  findExistingManager,
  resolveTerminalSpaceId,
  type ImportTerminalCandidate,
} from "@/lib/terminalToBot";
import { rem } from "@/lib/rem";
import { ConfirmDialog } from "./ConfirmDialog";
import { BotDossierDialog } from "./BotDossierDialog.web";
import { BotCreateDialog, type BotCreateContext } from "./BotCreateDialog.web";
import "./Primitives.css";

/** Mounts once; shows the adopt / import / edit / archive dialog requested through botsStore. */
export function BotDialogHost({
  spaces,
  terminals = [],
  workspaceGroups = [],
  agentRuns = [],
  create,
}: {
  spaces: SpaceInfo[];
  terminals?: TerminalInfo[];
  workspaceGroups?: WorkspaceGroupInfo[];
  agentRuns?: AgentRunInfo[];
  /** What the create dialog needs from the workbench (machines, control lease, tabs). */
  create: Omit<BotCreateContext, "spaces">;
}) {
  const request = useBotDialogRequest();
  const { bots } = useTerminalBots();
  // Publish the workbench context for the dispatcher card (it sends the first message).
  const {
    activeSpaceId,
    machines,
    machineOnline,
    activeMachineId,
    deviceId,
    ensureControl,
    onTerminalStarted,
    onOpenTerminal,
  } = create;
  useEffect(() => {
    setDispatchContext({
      spaces,
      activeSpaceId,
      machines,
      machineOnline,
      activeMachineId,
      deviceId,
      ensureControl,
      onTerminalStarted,
      onOpenTerminal,
    });
  }, [
    spaces,
    activeSpaceId,
    machines,
    machineOnline,
    activeMachineId,
    deviceId,
    ensureControl,
    onTerminalStarted,
    onOpenTerminal,
  ]);
  useEffect(() => () => setDispatchContext(null), []);
  if (!request) return null;
  if (request.kind === "create") {
    return <BotCreateDialog key="create" isManager={request.isManager} ctx={{ ...create, spaces }} />;
  }
  if (request.kind === "import") {
    return (
      <BotImportDialog
        key="import"
        spaces={spaces}
        defaultSpaceId={request.defaultSpaceId ?? activeSpaceId}
        terminals={terminals}
        bots={bots}
        machines={machines}
        machineOnline={machineOnline}
        workspaceGroups={workspaceGroups}
        agentRuns={agentRuns}
      />
    );
  }
  if (request.kind === "dossier") return <BotDossierDialog key={`dossier-${request.bot.id}-${request.tab ?? ""}`} bot={request.bot} initialTab={request.tab} />;
  if (request.kind === "switch_runtime") {
    return <BotSwitchRuntimeDialog key={`switch-${request.bot.id}`} bot={request.bot} />;
  }
  if (request.kind === "archive") return <ArchiveBotConfirm request={request} />;
  const resolvedDefaultSpace =
    request.kind === "adopt" && request.defaultSpaceId === undefined
      ? resolveTerminalSpaceId(
          terminals.find((t) => t.id === request.terminalId) ?? { workspace_group_id: null },
          workspaceGroups,
        )
      : request.kind === "adopt"
        ? (request.defaultSpaceId ?? null)
        : null;
  return (
    <BotFormDialog
      key={request.kind === "edit" ? request.bot.id : request.terminalId}
      request={request.kind === "adopt" ? { ...request, defaultSpaceId: resolvedDefaultSpace } : request}
      spaces={spaces}
      bots={bots}
    />
  );
}

function ArchiveBotConfirm({ request }: { request: Extract<BotDialogRequest, { kind: "archive" }> }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <ConfirmDialog
        open
        title={`取消 Bot「${request.bot.name}」`}
        message={`只是不再把它当 Bot，终端本身不受影响。${error ? ` ${error}` : ""}`}
        confirmLabel="取消 Bot"
        cancelLabel="返回"
        variant="danger"
        onCancel={closeBotDialog}
        onConfirm={() => {
          archiveTerminalBot(request.bot.id)
            .then(async () => {
              await refreshBots();
              closeBotDialog();
            })
            .catch((err) => setError(describeBotError(err, "取消 Bot 失败").message));
        }}
      />
    </>
  );
}

function managerCheckboxLabel(existingManager: TerminalBot | null): string {
  if (existingManager) {
    return `设为调度（将替换当前调度「${existingManager.name}」，后者会变为普通 Bot）`;
  }
  return "设为调度（这个 Space 里负责统筹其他 Bot）";
}

export function BotFormDialog({
  request,
  spaces,
  bots = [],
}: {
  request: Extract<BotDialogRequest, { kind: "adopt" | "edit" }>;
  spaces: SpaceInfo[];
  bots?: TerminalBot[];
}) {
  const editing = request.kind === "edit";
  const [name, setName] = useState(editing ? request.bot.name : request.defaultName);
  const [role, setRole] = useState(editing ? request.bot.role : "");
  const [spaceId, setSpaceId] = useState<string>(
    (editing ? request.bot.space_id : request.defaultSpaceId) ?? "",
  );
  const [isManager, setIsManager] = useState(editing ? Boolean(request.bot.is_manager) : false);
  const [autoSoul, setAutoSoul] = useState(!editing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeBotDialog();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const existingManager = useMemo(
    () => findExistingManager(bots, spaceId || null, editing ? request.bot.id : undefined),
    [bots, spaceId, editing, request],
  );

  const trimmed = name.trim();
  const canSubmit = trimmed.length > 0 && !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      if (request.kind === "edit") {
        await patchTerminalBot(request.bot.id, {
          name: trimmed,
          role: role.trim(),
          space_id: spaceId || null,
          ...(isManager !== Boolean(request.bot.is_manager) ? { is_manager: isManager } : {}),
        });
      } else {
        const created = await adoptTerminalBot({
          terminal_id: request.terminalId,
          name: trimmed,
          role: role.trim(),
          space_id: spaceId || null,
          is_manager: isManager,
        });
        if (autoSoul && created?.id) {
          await sendToBot(created.id, buildAutoSoulBootstrapPrompt(trimmed, role)).catch(() => undefined);
        }
      }
      await refreshBots();
      closeBotDialog();
    } catch (err) {
      setError(describeBotError(err, editing ? "保存失败" : "设为 Bot 失败").message);
      setBusy(false);
    }
  };

  const label = { fontSize: rem(12), color: colors.fg2 } as const;
  const narrow = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 640px)").matches;
  const inputStyle = narrow ? ({ fontSize: 16, minHeight: 44 } as const) : undefined;
  const buttonStyle = { textTransform: "none", ...(narrow ? { minHeight: 44 } : null) } as const;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bot-dialog-title"
      data-testid="bot-adopt-dialog"
      onClick={closeBotDialog}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: colorAlpha.overlay,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="odk-float"
        style={{
          minWidth: 300,
          maxWidth: 440,
          width: "100%",
          maxHeight: "100%",
          overflowY: "auto",
          boxSizing: "border-box",
          padding: 24,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div
          id="bot-dialog-title"
          style={{ fontSize: rem(17), fontWeight: 600, letterSpacing: "-0.02em", color: colors.fg0 }}
        >
          {editing ? "编辑 Bot" : "设为 Bot"}
        </div>
        {!editing && (
          <div style={{ fontSize: rem(12), color: colors.fg2 }}>
            终端本身不变、不重启；Bot 会在助理页展示完整对话，并能通过 offdesk 向你提问。
          </div>
        )}
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={label}>名称（必填）</span>
          <input
            ref={nameRef}
            type="text"
            data-testid="bot-adopt-name"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
            className="odk-input"
            style={inputStyle}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={label}>角色（一行，可选）</span>
          <input
            type="text"
            data-testid="bot-adopt-role"
            value={role}
            maxLength={120}
            placeholder="例如：负责后端重构"
            onChange={(e) => setRole(e.target.value)}
            className="odk-input"
            style={inputStyle}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={label}>所属 Space</span>
          <select
            data-testid="bot-adopt-space"
            value={spaceId}
            onChange={(e) => setSpaceId(e.target.value)}
            className="odk-input"
            style={inputStyle}
          >
            <option value="">Default</option>
            {spaces.map((space) => (
              <option key={space.id} value={space.id}>
                {space.icon ? `${space.icon} ` : ""}
                {space.name}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: rem(13), color: colors.fg1 }}>
          <input
            type="checkbox"
            data-testid="bot-adopt-manager"
            checked={isManager}
            onChange={(e) => setIsManager(e.target.checked)}
            style={{ marginTop: 2 }}
          />
          <span>{managerCheckboxLabel(existingManager)}</span>
        </label>
        {!editing && (
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: rem(13), color: colors.fg1 }}>
            <input
              type="checkbox"
              data-testid="bot-adopt-auto-soul"
              checked={autoSoul}
              onChange={(e) => setAutoSoul(e.target.checked)}
              style={{ marginTop: 2 }}
            />
            <span>让 Bot 总结当前会话，自动写入初始 SOUL 和记忆</span>
          </label>
        )}
        {error ? (
          <div role="alert" data-testid="bot-adopt-error" style={{ fontSize: rem(12), color: colors.err }}>
            {error}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button type="button" onClick={closeBotDialog} className="odk-btn odk-btn--secondary odk-btn--sm" style={buttonStyle}>
            取消
          </button>
          <button
            type="button"
            data-testid="bot-adopt-submit"
            disabled={!canSubmit}
            onClick={() => void submit()}
            className="odk-btn odk-btn--primary odk-btn--sm"
            style={buttonStyle}
          >
            {busy ? "…" : editing ? "保存" : "设为 Bot"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function BotImportDialog({
  spaces,
  defaultSpaceId,
  terminals,
  bots,
  machines,
  machineOnline,
  workspaceGroups,
  agentRuns,
}: {
  spaces: SpaceInfo[];
  defaultSpaceId: string | null;
  terminals: TerminalInfo[];
  bots: TerminalBot[];
  machines: MachineInfo[];
  machineOnline: Record<string, boolean>;
  workspaceGroups: WorkspaceGroupInfo[];
  agentRuns: AgentRunInfo[];
}) {
  const candidates = useMemo(
    () =>
      eligibleTerminalsForImport({
        terminals,
        bots,
        machines,
        machineOnline,
        workspaceGroups,
        agentRuns,
        activeSpaceId: defaultSpaceId,
      }),
    [terminals, bots, machines, machineOnline, workspaceGroups, agentRuns, defaultSpaceId],
  );
  const firstSelectable = useMemo(
    () => candidates.find((c) => c.selectable) ?? null,
    [candidates],
  );

  const [selectedId, setSelectedId] = useState<string>(firstSelectable?.terminal.id ?? "");
  const chosen: ImportTerminalCandidate | null =
    candidates.find((c) => c.terminal.id === selectedId && c.selectable) ?? firstSelectable;
  const [name, setName] = useState(chosen?.title ?? "");
  const [role, setRole] = useState("");
  const [spaceId, setSpaceId] = useState<string>((chosen?.spaceId ?? defaultSpaceId) ?? "");
  const [isManager, setIsManager] = useState(false);
  const [autoSoul, setAutoSoul] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeBotDialog();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const spaceName = (id: string | null) =>
    id ? spaces.find((s) => s.id === id)?.name ?? "Space" : "Default";

  const pickCandidate = (item: ImportTerminalCandidate) => {
    if (!item.selectable || busy) return;
    setSelectedId(item.terminal.id);
    setName(item.title);
    setSpaceId((item.spaceId ?? defaultSpaceId) ?? "");
    setError(null);
  };

  const existingManager = useMemo(
    () => findExistingManager(bots, spaceId || null),
    [bots, spaceId],
  );

  const trimmed = name.trim();
  const canSubmit = Boolean(chosen) && trimmed.length > 0 && !busy;

  const submit = async () => {
    if (!canSubmit || !chosen) return;
    setBusy(true);
    setError(null);
    try {
      const created = await adoptTerminalBot({
        terminal_id: chosen.terminal.id,
        name: trimmed,
        role: role.trim(),
        space_id: spaceId || null,
        is_manager: isManager,
      });
      if (autoSoul && created?.id) {
        await sendToBot(created.id, buildAutoSoulBootstrapPrompt(trimmed, role)).catch(() => undefined);
      }
      await refreshBots();
      closeBotDialog();
    } catch (err) {
      setError(describeBotError(err, "导入 Bot 失败").message);
      setBusy(false);
    }
  };

  const label = { fontSize: rem(12), color: colors.fg2 } as const;
  const narrow = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 640px)").matches;
  const inputStyle = narrow ? ({ fontSize: 16, minHeight: 44 } as const) : undefined;
  const buttonStyle = { textTransform: "none", ...(narrow ? { minHeight: 44 } : null) } as const;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bot-import-title"
      data-testid="bot-import-dialog"
      onClick={closeBotDialog}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: colorAlpha.overlay,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="odk-float"
        style={{
          minWidth: 300,
          maxWidth: 500,
          width: "100%",
          maxHeight: "100%",
          overflowY: "auto",
          boxSizing: "border-box",
          padding: 24,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div
          id="bot-import-title"
          style={{ fontSize: rem(17), fontWeight: 600, letterSpacing: "-0.02em", color: colors.fg0 }}
        >
          从已有终端转为 Bot
        </div>
        <div style={{ fontSize: rem(12), color: colors.fg2 }}>
          零重启保留当前会话与历史记录，立即加入「助理」列表。
        </div>

        {candidates.length === 0 ? (
          <div
            data-testid="bot-import-empty"
            style={{
              padding: "20px 14px",
              borderRadius: 6,
              border: `1px dashed ${colors.line}`,
              fontSize: rem(13),
              color: colors.fg2,
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
            }}
          >
            <span>当前没有可导入的已有终端。</span>
            <button
              type="button"
              data-testid="bot-import-fallback-create"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={buttonStyle}
              onClick={() => openBotDialog({ kind: "create", isManager: false })}
            >
              新建 Bot
            </button>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={label}>选择终端</span>
              <div
                role="listbox"
                aria-label="可导入的终端"
                data-testid="bot-import-list"
                style={{
                  maxHeight: 200,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  padding: 2,
                }}
              >
                {candidates.map((item) => {
                  const selected = chosen?.terminal.id === item.terminal.id;
                  return (
                    <button
                      key={item.terminal.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-testid={`bot-import-item-${item.terminal.id}`}
                      disabled={!item.selectable || busy}
                      onClick={() => pickCandidate(item)}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                        padding: narrow ? "10px 12px" : "8px 10px",
                        borderRadius: 6,
                        border: `1px solid ${selected ? colors.accent : colors.lineSoft}`,
                        background: selected ? colors.bg3 : colors.bg1,
                        color: item.selectable ? colors.fg0 : colors.fg3,
                        textAlign: "left",
                        cursor: item.selectable ? "pointer" : "default",
                        opacity: item.selectable ? 1 : 0.6,
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                        <span
                          style={{
                            fontSize: rem(13),
                            fontWeight: 600,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            flex: 1,
                          }}
                        >
                          {item.title}
                        </span>
                        {item.agentLabel && (
                          <span
                            data-testid="bot-import-agent"
                            style={{
                              fontSize: rem(11),
                              padding: "1px 6px",
                              borderRadius: 4,
                              border: `1px solid ${colors.line}`,
                              color: colors.fg1,
                              flexShrink: 0,
                            }}
                          >
                            {item.agentLabel}
                          </span>
                        )}
                        {!item.selectable && (
                          <span style={{ fontSize: rem(11), color: colors.fg3, flexShrink: 0 }}>
                            {item.machineOnline ? "离线" : "机器离线"}
                          </span>
                        )}
                      </span>
                      <span
                        style={{
                          fontSize: rem(11),
                          color: colors.fg2,
                          fontFamily: "var(--font-mono)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {item.machineName} · {spaceName(item.spaceId)}
                        {item.terminal.cwd ? ` · ${item.terminal.cwd}` : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {chosen && !chosen.agentLabel && (
              <div
                data-testid="bot-import-no-agent-hint"
                style={{ fontSize: rem(12), color: colors.fg2 }}
              >
                未检测到运行中的 Agent；转为 Bot 后，请在该终端启动 Claude / Agy / Codex 再收发消息。
              </div>
            )}

            <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={label}>名称（必填）</span>
              <input
                type="text"
                data-testid="bot-import-name"
                value={name}
                maxLength={40}
                disabled={busy || !chosen}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                className="odk-input"
                style={inputStyle}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={label}>角色（一行，可选）</span>
              <input
                type="text"
                data-testid="bot-import-role"
                value={role}
                maxLength={120}
                disabled={busy || !chosen}
                placeholder="例如：负责后端重构"
                onChange={(e) => setRole(e.target.value)}
                className="odk-input"
                style={inputStyle}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={label}>所属 Space</span>
              <select
                data-testid="bot-import-space"
                value={spaceId}
                disabled={busy || !chosen}
                onChange={(e) => setSpaceId(e.target.value)}
                className="odk-input"
                style={inputStyle}
              >
                <option value="">Default</option>
                {spaces.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.icon ? `${space.icon} ` : ""}
                    {space.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: rem(13), color: colors.fg1 }}>
              <input
                type="checkbox"
                data-testid="bot-import-manager"
                checked={isManager}
                disabled={busy || !chosen}
                onChange={(e) => setIsManager(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span>{managerCheckboxLabel(existingManager)}</span>
            </label>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: rem(13), color: colors.fg1 }}>
              <input
                type="checkbox"
                data-testid="bot-import-auto-soul"
                checked={autoSoul}
                disabled={busy || !chosen}
                onChange={(e) => setAutoSoul(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span>让 Bot 总结当前会话，自动写入初始 SOUL 和记忆</span>
            </label>
          </>
        )}

        {error ? (
          <div role="alert" data-testid="bot-import-error" style={{ fontSize: rem(12), color: colors.err }}>
            {error}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button type="button" onClick={closeBotDialog} className="odk-btn odk-btn--secondary odk-btn--sm" style={buttonStyle}>
            取消
          </button>
          {candidates.length > 0 && (
            <button
              type="button"
              data-testid="bot-import-submit"
              disabled={!canSubmit}
              onClick={() => void submit()}
              className="odk-btn odk-btn--primary odk-btn--sm"
              style={buttonStyle}
            >
              {busy ? "导入中…" : "转为 Bot"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function BotSwitchRuntimeDialog({
  bot,
  initialInstalled = null,
}: {
  bot: TerminalBot;
  /** Optional pre-seeded agent list (useful in unit tests). */
  initialInstalled?: InstalledAgent[] | null;
}) {
  const [installed, setInstalled] = useState<InstalledAgent[] | null>(initialInstalled);
  const options = useMemo(() => runtimeOptionsForBot(bot.engine, installed), [bot.engine, installed]);
  const [target, setTarget] = useState<BotRuntimeAgent | null>(() => defaultSwitchTarget(bot.engine, initialInstalled));
  const [carryContext, setCarryContext] = useState(true);
  const sleepState = bot.sleep_state ?? "active";
  const isHibernated = sleepState === "hibernated" || sleepState === "wake_failed";
  const [wakeAfter, setWakeAfter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canForce, setCanForce] = useState(
    () => bot.run_status === "working" || bot.run_status === "waiting",
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeBotDialog();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!bot.machine_id || initialInstalled !== null) return;
    const controller = new AbortController();
    listMachineAgents(bot.machine_id, controller.signal)
      .then((agents) => {
        setInstalled(agents);
        setTarget((cur) => {
          const nextOpts = runtimeOptionsForBot(bot.engine, agents);
          if (cur && nextOpts.some((o) => o.id === cur && !o.disabled)) return cur;
          return nextOpts.find((o) => !o.disabled)?.id ?? null;
        });
      })
      .catch(() => setInstalled([]));
    return () => controller.abort();
  }, [bot.machine_id, bot.engine, initialInstalled]);

  const online = bot.machine_online !== false;
  const canSubmit = online && Boolean(target) && !busy;

  const submit = async (force = false) => {
    if (!canSubmit || !target) return;
    setBusy(true);
    setError(null);
    try {
      await switchBotRuntime(bot.id, {
        agent: target,
        carry_context: carryContext,
        wake: isHibernated ? wakeAfter : true,
        ...(force ? { force: true } : {}),
      });
      await refreshBots();
      closeBotDialog();
    } catch (err) {
      if (isBusySwitchError(err)) setCanForce(true);
      setError(describeBotError(err, "切换引擎失败").message);
      setBusy(false);
    }
  };

  const label = { fontSize: rem(12), color: colors.fg2 } as const;
  const narrow =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 640px)").matches;
  const buttonStyle = { textTransform: "none", ...(narrow ? { minHeight: 44 } : null) } as const;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bot-switch-runtime-title"
      data-testid="bot-switch-runtime-dialog"
      onClick={closeBotDialog}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: colorAlpha.overlay,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="odk-float"
        style={{
          minWidth: 300,
          maxWidth: 440,
          width: "100%",
          maxHeight: "100%",
          overflowY: "auto",
          boxSizing: "border-box",
          padding: 24,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div
          id="bot-switch-runtime-title"
          style={{ fontSize: rem(17), fontWeight: 600, letterSpacing: "-0.02em", color: colors.fg0 }}
        >
          切换「{bot.name}」的引擎
        </div>
        <div style={{ fontSize: rem(12), color: colors.fg2 }}>
          保留原终端、SOUL、规则与记忆；切换后会以新引擎重启会话。
        </div>
        <div style={{ fontSize: rem(12), color: colors.fg2 }} data-testid="bot-switch-current-engine">
          当前引擎：<strong style={{ color: colors.fg0 }}>{botEngineLabel(bot.engine)}</strong>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={label}>选择目标引擎</span>
          <div role="radiogroup" aria-label="目标引擎" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {options.map((opt) => {
              const selected = target === opt.id && !opt.disabled;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`bot-switch-engine-${opt.id}`}
                  disabled={opt.disabled || busy}
                  onClick={() => {
                    setTarget(opt.id);
                    setError(null);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: narrow ? "10px 12px" : "8px 12px",
                    borderRadius: 6,
                    border: `1px solid ${selected ? colors.accent : colors.lineSoft}`,
                    background: selected ? colors.bg3 : colors.bg1,
                    color: opt.disabled ? colors.fg3 : colors.fg0,
                    fontSize: rem(13),
                    fontWeight: selected ? 600 : 500,
                    cursor: opt.disabled || busy ? "default" : "pointer",
                    opacity: opt.disabled ? 0.65 : 1,
                    textAlign: "left",
                  }}
                >
                  <span>{opt.label}</span>
                  {opt.badge && (
                    <span style={{ fontSize: rem(11), color: colors.fg3 }}>{opt.badge}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: rem(13), color: colors.fg1 }}>
          <input
            type="checkbox"
            data-testid="bot-switch-carry-context"
            checked={carryContext}
            disabled={busy}
            onChange={(e) => setCarryContext(e.target.checked)}
            style={{ marginTop: 2 }}
          />
          <span>携带最近对话上下文</span>
        </label>

        {isHibernated && (
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: rem(13), color: colors.fg1 }}>
            <input
              type="checkbox"
              data-testid="bot-switch-wake"
              checked={wakeAfter}
              disabled={busy}
              onChange={(e) => setWakeAfter(e.target.checked)}
              style={{ marginTop: 2 }}
            />
            <span>切换后立即唤醒</span>
          </label>
        )}

        {!online && (
          <div role="alert" data-testid="bot-switch-offline" style={{ fontSize: rem(12), color: colors.err }}>
            这台电脑断线了，暂时无法切换引擎。
          </div>
        )}

        {error ? (
          <div role="alert" data-testid="bot-switch-error" style={{ fontSize: rem(12), color: colors.err }}>
            {error}
          </div>
        ) : null}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={closeBotDialog}
            className="odk-btn odk-btn--secondary odk-btn--sm"
            style={buttonStyle}
          >
            取消
          </button>
          {canForce && (
            <button
              type="button"
              data-testid="bot-switch-force"
              disabled={!canSubmit}
              onClick={() => void submit(true)}
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={{ ...buttonStyle, color: colors.warn }}
              title="等待空闲或立即强制切换"
            >
              {busy ? "切换中…" : "强制切换"}
            </button>
          )}
          <button
            type="button"
            data-testid="bot-switch-submit"
            disabled={!canSubmit}
            onClick={() => void submit(false)}
            className="odk-btn odk-btn--primary odk-btn--sm"
            style={buttonStyle}
          >
            {busy ? "切换中…" : "切换引擎"}
          </button>
        </div>
      </div>
    </div>
  );
}
