import { useEffect, useRef, useState } from "react";
import type { SpaceInfo } from "@offdesk/shared";

import { colors, colorAlpha } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import {
  closeBotDialog,
  refreshBots,
  setDispatchContext,
  useBotDialogRequest,
  type BotDialogRequest,
} from "@/lib/botsStore";
import { adoptTerminalBot, archiveTerminalBot, patchTerminalBot } from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import { ConfirmDialog } from "./ConfirmDialog";
import { BotDossierDialog } from "./BotDossierDialog.web";
import { BotCreateDialog, type BotCreateContext } from "./BotCreateDialog.web";
import "./Primitives.css";

/** Mounts once; shows the adopt / edit / archive dialog requested through botsStore. */
export function BotDialogHost({
  spaces,
  create,
}: {
  spaces: SpaceInfo[];
  /** What the create dialog needs from the workbench (machines, control lease, tabs). */
  create: Omit<BotCreateContext, "spaces">;
}) {
  const request = useBotDialogRequest();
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
  if (request.kind === "dossier") return <BotDossierDialog key={`dossier-${request.bot.id}-${request.tab ?? ""}`} bot={request.bot} initialTab={request.tab} />;
  if (request.kind === "archive") return <ArchiveBotConfirm request={request} />;
  return <BotFormDialog key={request.kind === "edit" ? request.bot.id : request.terminalId} request={request} spaces={spaces} />;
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

function BotFormDialog({
  request,
  spaces,
}: {
  request: Extract<BotDialogRequest, { kind: "adopt" | "edit" }>;
  spaces: SpaceInfo[];
}) {
  const editing = request.kind === "edit";
  const [name, setName] = useState(editing ? request.bot.name : request.defaultName);
  const [role, setRole] = useState(editing ? request.bot.role : "");
  const [spaceId, setSpaceId] = useState<string>(
    (editing ? request.bot.space_id : request.defaultSpaceId) ?? "",
  );
  const [isManager, setIsManager] = useState(editing ? Boolean(request.bot.is_manager) : false);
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
        await adoptTerminalBot({
          terminal_id: request.terminalId,
          name: trimmed,
          role: role.trim(),
          space_id: spaceId || null,
          is_manager: isManager,
        });
      }
      await refreshBots();
      closeBotDialog();
    } catch (err) {
      setError(describeBotError(err, editing ? "保存失败" : "设为 Bot 失败").message);
      setBusy(false);
    }
  };

  const label = { fontSize: rem(12), color: colors.fg2 } as const;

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
            终端本身不变；Bot 会在账本里记录它在做的事，并能通过 offdesk 向你提问。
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
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={label}>所属 Space</span>
          <select
            data-testid="bot-adopt-space"
            value={spaceId}
            onChange={(e) => setSpaceId(e.target.value)}
            className="odk-input"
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
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: rem(13), color: colors.fg1 }}>
          <input
            type="checkbox"
            data-testid="bot-adopt-manager"
            checked={isManager}
            onChange={(e) => setIsManager(e.target.checked)}
          />
          设为调度（这个 Space 里只有一个，原来的调度会变成普通 Bot）
        </label>
        {error ? (
          <div role="alert" data-testid="bot-adopt-error" style={{ fontSize: rem(12), color: colors.err }}>
            {error}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button type="button" onClick={closeBotDialog} className="odk-btn odk-btn--secondary odk-btn--sm">
            取消
          </button>
          <button
            type="button"
            data-testid="bot-adopt-submit"
            disabled={!canSubmit}
            onClick={() => void submit()}
            className="odk-btn odk-btn--primary odk-btn--sm"
          >
            {busy ? "…" : editing ? "保存" : "设为 Bot"}
          </button>
        </div>
      </div>
    </div>
  );
}
