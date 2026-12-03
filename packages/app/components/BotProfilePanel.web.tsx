import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Brain,
  Check,
  ListTodo,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import {
  BOT_ITEM_STATUSES,
  countNeedsYouItems,
  createBotItem,
  deleteBotItem,
  filterBotItems,
  formatBotHandle,
  getBotProfile,
  listBotItems,
  patchBotProfile,
  putBotMemory,
  putBotSoul,
  updateBotItem,
  type BotItemInfo,
  type BotItemStatus,
  type BotProfileInfo,
} from "@/lib/botsApi";
import { colorAlpha, colors } from "@/lib/colors";

interface BotProfilePanelProps {
  sessionId: string;
  botTitle: string;
  onClose: () => void;
  onProfileUpdated?: (profile: BotProfileInfo) => void;
  onNeedsYouCountChange?: (count: number) => void;
}

type PanelTab = "soul" | "memory" | "items";

const STATUS_STYLE: Record<BotItemStatus, { label: string; color: string; bg: string }> = {
  needs_you: {
    label: "Needs you",
    color: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.14)",
  },
  working: {
    label: "Working",
    color: "#38bdf8",
    bg: "rgba(56, 189, 248, 0.14)",
  },
  open: {
    label: "Open",
    color: colors.fg2,
    bg: colors.bg2,
  },
  done: {
    label: "Done",
    color: "#22c55e",
    bg: "rgba(34, 197, 94, 0.14)",
  },
  failed: {
    label: "Failed",
    color: "#ef4444",
    bg: "rgba(239, 68, 68, 0.14)",
  },
};

export function BotProfilePanel({
  sessionId,
  botTitle,
  onClose,
  onProfileUpdated,
  onNeedsYouCountChange,
}: BotProfilePanelProps) {
  const [tab, setTab] = useState<PanelTab>("soul");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<BotProfileInfo | null>(null);

  const [handleInput, setHandleInput] = useState("");
  const [soulDraft, setSoulDraft] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [savingDoc, setSavingDoc] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const [items, setItems] = useState<BotItemInfo[]>([]);
  const [statusFilter, setStatusFilter] = useState<"all" | BotItemStatus>("all");
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newKind, setNewKind] = useState("task");
  const [newStatus, setNewStatus] = useState<BotItemStatus>("open");
  const [addingItem, setAddingItem] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [prof, itemList] = await Promise.all([
        getBotProfile(sessionId),
        listBotItems(sessionId),
      ]);
      setProfile(prof);
      setHandleInput(prof.handle ?? "");
      setSoulDraft(prof.soul_md);
      setMemoryDraft(prof.memory_md);
      setItems(itemList);
      onNeedsYouCountChange?.(countNeedsYouItems(itemList));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load bot profile");
    } finally {
      setLoading(false);
    }
  }, [sessionId, onNeedsYouCountChange]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const needsYouCount = useMemo(() => countNeedsYouItems(items), [items]);
  const visibleItems = useMemo(
    () => filterBotItems(items, statusFilter),
    [items, statusFilter],
  );

  const flashSaved = (msg: string) => {
    setSavedBanner(msg);
    setTimeout(() => setSavedBanner(null), 2000);
  };

  const handleSaveProfileMeta = async (patch: { handle?: string | null; persistent?: boolean }) => {
    setError(null);
    try {
      const updated = await patchBotProfile(sessionId, patch);
      setProfile(updated);
      setHandleInput(updated.handle ?? "");
      onProfileUpdated?.(updated);
      flashSaved("Profile updated");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update profile");
    }
  };

  const handleSaveSoul = async () => {
    setSavingDoc(true);
    setError(null);
    try {
      const res = await putBotSoul(sessionId, soulDraft);
      setProfile((prev) => (prev ? { ...prev, soul_md: res.content } : prev));
      flashSaved("SOUL.md saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save SOUL.md");
    } finally {
      setSavingDoc(false);
    }
  };

  const handleSaveMemory = async () => {
    setSavingDoc(true);
    setError(null);
    try {
      const res = await putBotMemory(sessionId, memoryDraft, false);
      setProfile((prev) => (prev ? { ...prev, memory_md: res.content } : prev));
      flashSaved("MEMORY.md saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save MEMORY.md");
    } finally {
      setSavingDoc(false);
    }
  };

  const handleAddItem = async () => {
    if (!newTitle.trim()) return;
    setAddingItem(true);
    setError(null);
    try {
      const created = await createBotItem(sessionId, {
        title: newTitle.trim(),
        body: newBody.trim(),
        kind: newKind,
        status: newStatus,
      });
      const next = [created, ...items];
      setItems(next);
      onNeedsYouCountChange?.(countNeedsYouItems(next));
      setNewTitle("");
      setNewBody("");
      setNewStatus("open");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create item");
    } finally {
      setAddingItem(false);
    }
  };

  const handleStatusChange = async (itemId: string, status: BotItemStatus) => {
    setError(null);
    try {
      const updated = await updateBotItem(itemId, { status });
      const next = items.map((i) => (i.id === itemId ? updated : i));
      setItems(next);
      onNeedsYouCountChange?.(countNeedsYouItems(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update item");
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    setError(null);
    try {
      await deleteBotItem(itemId);
      const next = items.filter((i) => i.id !== itemId);
      setItems(next);
      onNeedsYouCountChange?.(countNeedsYouItems(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete item");
    }
  };

  const soulDirty = profile ? soulDraft !== profile.soul_md : false;
  const memoryDirty = profile ? memoryDraft !== profile.memory_md : false;

  return (
    <div
      style={{
        width: 380,
        maxWidth: "100%",
        borderLeft: `1px solid ${colors.border}`,
        background: colors.bg1,
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: "10px 12px",
          borderBottom: `1px solid ${colors.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: colors.fg0 }}>
            {formatBotHandle(profile?.handle, botTitle)}
          </div>
          <div style={{ fontSize: 11, color: colors.fg3 }}>
            Persistent Bot Profile &amp; Items
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            title="Refresh"
            onClick={() => void loadAll()}
            style={{
              border: "none",
              background: "transparent",
              color: colors.fg2,
              cursor: "pointer",
              padding: 4,
              borderRadius: 4,
            }}
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            title="Close panel"
            onClick={onClose}
            style={{
              border: "none",
              background: "transparent",
              color: colors.fg2,
              cursor: "pointer",
              padding: 4,
              borderRadius: 4,
            }}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Handle & Persistent toggle bar */}
      <div
        style={{
          padding: "8px 12px",
          borderBottom: `1px solid ${colors.border}`,
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1, minWidth: 140 }}>
          <span style={{ fontSize: 12, color: colors.fg3 }}>@</span>
          <input
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
            onBlur={() => {
              if (profile && (handleInput.trim() || null) !== (profile.handle ?? null)) {
                void handleSaveProfileMeta({ handle: handleInput.trim() || null });
              }
            }}
            placeholder="bot-handle"
            style={{
              flex: 1,
              minWidth: 0,
              background: colors.bg0,
              border: `1px solid ${colors.border}`,
              borderRadius: 6,
              padding: "3px 7px",
              fontSize: 12,
              color: colors.fg0,
            }}
          />
        </div>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 11,
            color: colors.fg2,
            cursor: "pointer",
            userSelect: "none",
          }}
        >
          <input
            type="checkbox"
            checked={Boolean(profile?.persistent)}
            onChange={(e) => void handleSaveProfileMeta({ persistent: e.target.checked })}
          />
          Auto-resume
        </label>
      </div>

      {/* Tabs */}
      <div
        style={{
          display: "flex",
          borderBottom: `1px solid ${colors.border}`,
          background: colors.bg0,
        }}
      >
        {(
          [
            { id: "soul" as PanelTab, label: "SOUL.md", icon: BookOpen },
            { id: "memory" as PanelTab, label: "MEMORY.md", icon: Brain },
            { id: "items" as PanelTab, label: "Items", icon: ListTodo },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              style={{
                flex: 1,
                border: "none",
                borderBottom: active ? `2px solid ${colors.accent}` : "2px solid transparent",
                background: "transparent",
                color: active ? colors.fg0 : colors.fg3,
                padding: "8px 6px",
                fontSize: 12,
                fontWeight: active ? 600 : 500,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
              }}
            >
              <Icon size={13} />
              <span>{label}</span>
              {id === "items" && needsYouCount > 0 && (
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: "1px 5px",
                    borderRadius: 999,
                    background: "rgba(245, 158, 11, 0.2)",
                    color: "#f59e0b",
                  }}
                >
                  {needsYouCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Feedback / Error */}
      {error && (
        <div
          style={{
            margin: "8px 12px 0",
            padding: "6px 8px",
            borderRadius: 6,
            background: "rgba(239, 68, 68, 0.14)",
            color: "#ef4444",
            fontSize: 11,
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <AlertCircle size={13} />
          <span>{error}</span>
        </div>
      )}
      {savedBanner && (
        <div
          style={{
            margin: "8px 12px 0",
            padding: "5px 8px",
            borderRadius: 6,
            background: "rgba(34, 197, 94, 0.14)",
            color: "#22c55e",
            fontSize: 11,
            display: "flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <Check size={12} />
          <span>{savedBanner}</span>
        </div>
      )}

      {/* Body */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12 }}>
        {loading ? (
          <div style={{ fontSize: 12, color: colors.fg3 }}>Loading bot profile…</div>
        ) : tab === "soul" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, height: "100%" }}>
            <div style={{ fontSize: 11, color: colors.fg3 }}>
              Injected into the Bot&apos;s system prompt on start and auto-resume.
            </div>
            <textarea
              value={soulDraft}
              onChange={(e) => setSoulDraft(e.target.value)}
              placeholder="# Identity&#10;You are the release engineer for this repository..."
              style={{
                flex: 1,
                minHeight: 220,
                resize: "vertical",
                background: colors.bg0,
                border: `1px solid ${colors.border}`,
                borderRadius: 8,
                padding: 10,
                fontSize: 12,
                fontFamily: "monospace",
                color: colors.fg0,
                lineHeight: 1.5,
              }}
            />
            <button
              type="button"
              disabled={savingDoc || !soulDirty}
              onClick={() => void handleSaveSoul()}
              style={{
                alignSelf: "flex-end",
                border: "none",
                borderRadius: 6,
                padding: "6px 12px",
                fontSize: 12,
                fontWeight: 600,
                cursor: savingDoc || !soulDirty ? "not-allowed" : "pointer",
                background: soulDirty ? colors.accent : colors.bg2,
                color: soulDirty ? colors.bg0 : colors.fg3,
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <Save size={13} /> {savingDoc ? "Saving…" : "Save SOUL.md"}
            </button>
          </div>
        ) : tab === "memory" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, height: "100%" }}>
            <div style={{ fontSize: 11, color: colors.fg3 }}>
              Durable learnings persisted across sessions (`offdesk bot memory`).
            </div>
            <textarea
              value={memoryDraft}
              onChange={(e) => setMemoryDraft(e.target.value)}
              placeholder="- Always run `pnpm test` before pushing&#10;- Staging deploys happen on Fridays"
              style={{
                flex: 1,
                minHeight: 220,
                resize: "vertical",
                background: colors.bg0,
                border: `1px solid ${colors.border}`,
                borderRadius: 8,
                padding: 10,
                fontSize: 12,
                fontFamily: "monospace",
                color: colors.fg0,
                lineHeight: 1.5,
              }}
            />
            <button
              type="button"
              disabled={savingDoc || !memoryDirty}
              onClick={() => void handleSaveMemory()}
              style={{
                alignSelf: "flex-end",
                border: "none",
                borderRadius: 6,
                padding: "6px 12px",
                fontSize: 12,
                fontWeight: 600,
                cursor: savingDoc || !memoryDirty ? "not-allowed" : "pointer",
                background: memoryDirty ? colors.accent : colors.bg2,
                color: memoryDirty ? colors.bg0 : colors.fg3,
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <Save size={13} /> {savingDoc ? "Saving…" : "Save MEMORY.md"}
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {/* Status filters */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
              {(["all", ...BOT_ITEM_STATUSES] as const).map((st) => {
                const active = statusFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    style={{
                      border: `1px solid ${active ? colors.accent : colors.border}`,
                      background: active ? colorAlpha.accentSoft : "transparent",
                      color: active ? colors.accent : colors.fg2,
                      borderRadius: 999,
                      padding: "2px 8px",
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    {st === "all" ? `All (${items.length})` : STATUS_STYLE[st].label}
                  </button>
                );
              })}
            </div>

            {/* Add Item Form */}
            <div
              style={{
                border: `1px solid ${colors.border}`,
                borderRadius: 8,
                padding: 8,
                background: colors.bg0,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="New item title…"
                style={{
                  background: colors.bg1,
                  border: `1px solid ${colors.border}`,
                  borderRadius: 6,
                  padding: "5px 8px",
                  fontSize: 12,
                  color: colors.fg0,
                }}
              />
              <textarea
                value={newBody}
                onChange={(e) => setNewBody(e.target.value)}
                placeholder="Optional details…"
                rows={2}
                style={{
                  background: colors.bg1,
                  border: `1px solid ${colors.border}`,
                  borderRadius: 6,
                  padding: "5px 8px",
                  fontSize: 11,
                  color: colors.fg0,
                  resize: "vertical",
                }}
              />
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <select
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value)}
                  style={{
                    background: colors.bg1,
                    border: `1px solid ${colors.border}`,
                    borderRadius: 6,
                    padding: "4px 6px",
                    fontSize: 11,
                    color: colors.fg1,
                  }}
                >
                  <option value="task">task</option>
                  <option value="question">question</option>
                  <option value="pr">pr</option>
                  <option value="draft">draft</option>
                  <option value="handoff">handoff</option>
                </select>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as BotItemStatus)}
                  style={{
                    background: colors.bg1,
                    border: `1px solid ${colors.border}`,
                    borderRadius: 6,
                    padding: "4px 6px",
                    fontSize: 11,
                    color: colors.fg1,
                  }}
                >
                  {BOT_ITEM_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {STATUS_STYLE[st].label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={addingItem || !newTitle.trim()}
                  onClick={() => void handleAddItem()}
                  style={{
                    marginLeft: "auto",
                    border: "none",
                    borderRadius: 6,
                    padding: "5px 10px",
                    fontSize: 11,
                    fontWeight: 600,
                    background: colors.accent,
                    color: colors.bg0,
                    cursor: addingItem || !newTitle.trim() ? "not-allowed" : "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <Plus size={12} /> Add
                </button>
              </div>
            </div>

            {/* Item Cards */}
            {visibleItems.length === 0 ? (
              <div style={{ fontSize: 12, color: colors.fg3, textAlign: "center", padding: 16 }}>
                No items in this view.
              </div>
            ) : (
              visibleItems.map((item) => {
                const st = STATUS_STYLE[item.status] ?? STATUS_STYLE.open;
                const isNeedsYou = item.status === "needs_you";
                return (
                  <div
                    key={item.id}
                    style={{
                      border: `1px solid ${isNeedsYou ? "#f59e0b" : colors.border}`,
                      borderRadius: 8,
                      padding: 10,
                      background: isNeedsYou ? "rgba(245, 158, 11, 0.06)" : colors.bg0,
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: "2px 6px",
                          borderRadius: 999,
                          background: st.bg,
                          color: st.color,
                        }}
                      >
                        {st.label} · {item.kind}
                      </span>
                      <button
                        type="button"
                        title="Delete item"
                        onClick={() => void handleDeleteItem(item.id)}
                        style={{
                          border: "none",
                          background: "transparent",
                          color: colors.fg3,
                          cursor: "pointer",
                          padding: 2,
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: colors.fg0 }}>
                      {item.title}
                    </div>
                    {item.body && (
                      <div
                        style={{
                          fontSize: 11,
                          color: colors.fg2,
                          whiteSpace: "pre-wrap",
                          lineHeight: 1.4,
                        }}
                      >
                        {item.body}
                      </div>
                    )}
                    <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                      {item.status !== "working" && item.status !== "done" && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(item.id, "working")}
                          style={{
                            border: `1px solid ${colors.border}`,
                            background: "transparent",
                            color: colors.fg1,
                            borderRadius: 5,
                            padding: "2px 7px",
                            fontSize: 10,
                            cursor: "pointer",
                          }}
                        >
                          Working
                        </button>
                      )}
                      {item.status !== "done" && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(item.id, "done")}
                          style={{
                            border: `1px solid ${colors.border}`,
                            background: "transparent",
                            color: "#22c55e",
                            borderRadius: 5,
                            padding: "2px 7px",
                            fontSize: 10,
                            cursor: "pointer",
                          }}
                        >
                          Done
                        </button>
                      )}
                      {item.status !== "needs_you" && item.status !== "done" && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(item.id, "needs_you")}
                          style={{
                            border: `1px solid ${colors.border}`,
                            background: "transparent",
                            color: "#f59e0b",
                            borderRadius: 5,
                            padding: "2px 7px",
                            fontSize: 10,
                            cursor: "pointer",
                          }}
                        >
                          Needs you
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}
