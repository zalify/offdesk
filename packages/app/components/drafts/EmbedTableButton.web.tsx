import { useRef, useState } from "react";
import { Plus, Table2 } from "lucide-react";

import { createDraftDatabase } from "@/lib/api";
import type { DraftDatabase } from "@/lib/api";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { MONO, Popover, Sheet, fieldStyle, smallBtn } from "../draftdb/ui.web";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";

interface EmbedTableButtonProps {
  databases: DraftDatabase[];
  defaultProject: string;
  defaultSpaceId?: string | null;
  compact: boolean;
  iconOnly?: boolean;
  onEmbed: (db: DraftDatabase) => Promise<void> | void;
  onDatabaseCreated?: (db: DraftDatabase) => void;
}

export function EmbedTableButton({
  databases,
  defaultProject,
  defaultSpaceId,
  compact,
  iconOnly = false,
  onEmbed,
  onDatabaseCreated,
}: EmbedTableButtonProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const db = await createDraftDatabase({
        name: trimmed,
        project_group: defaultProject || "~",
        ...(defaultSpaceId ? { space_id: defaultSpaceId } : {}),
        columns: [
          {
            name: "Status",
            type: "select",
            options: [{ name: "todo" }, { name: "doing" }, { name: "done" }],
          },
          { name: "Notes", type: "text" },
        ],
      });
      setName("");
      setOpen(false);
      onDatabaseCreated?.(db);
      await onEmbed(db);
    } catch (err) {
      setError(hubErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePickExisting = async (db: DraftDatabase) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setOpen(false);
      await onEmbed(db);
    } catch (err) {
      setError(hubErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, fontFamily: MONO }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ fontSize: rem(11), color: colors.fg2, textTransform: "uppercase", letterSpacing: "0.04em" }}>
          New embedded table
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            autoFocus
            data-testid="note-embed-table-name"
            value={name}
            placeholder="Table name…"
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleCreate();
              }
            }}
            style={{ ...fieldStyle(compact), flex: 1 }}
          />
          <button
            type="button"
            data-testid="note-embed-table-create"
            disabled={!name.trim() || busy}
            onClick={() => void handleCreate()}
            style={{
              ...smallBtn({ compact, active: true }),
              opacity: !name.trim() || busy ? 0.5 : 1,
            }}
          >
            <Plus size={12} />
            {busy ? "…" : "Embed"}
          </button>
        </div>
        {error && (
          <div role="alert" style={{ fontSize: rem(11.5), color: colors.err }}>
            {error}
          </div>
        )}
      </div>

      {databases.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            borderTop: `1px solid ${colors.lineSoft}`,
            paddingTop: 8,
          }}
        >
          <div style={{ fontSize: rem(11), color: colors.fg2, textTransform: "uppercase", letterSpacing: "0.04em" }}>
            Embed existing table
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 180, overflowY: "auto" }}>
            {databases.map((db) => (
              <button
                key={db.id}
                type="button"
                data-testid={`note-embed-existing-${db.id}`}
                disabled={busy}
                onClick={() => void handlePickExisting(db)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: compact ? "8px 8px" : "5px 8px",
                  borderRadius: 5,
                  border: `1px solid ${colors.lineSoft}`,
                  background: colors.bg0,
                  color: colors.fg0,
                  fontFamily: MONO,
                  fontSize: rem(12),
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <Table2 size={12} color={colors.accent} style={{ flexShrink: 0 }} />
                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {db.name}
                </span>
                <span style={{ fontSize: rem(10.5), color: colors.fg2, flexShrink: 0 }}>
                  {db.row_count} {db.row_count === 1 ? "row" : "rows"}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-testid="note-embed-table-btn"
        aria-label="Embed Table"
        title="Embed Table"
        onClick={() => {
          setAnchor(btnRef.current);
          setOpen((o) => !o);
        }}
        style={
          iconOnly
            ? {
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 28,
                height: 28,
                borderRadius: 6,
                border: "none",
                background: open ? colorAlpha.accentSoft : "transparent",
                color: open ? colors.accent : colors.fg2,
                cursor: "pointer",
                flexShrink: 0,
              }
            : {
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 8px",
                borderRadius: 6,
                border: `1px solid ${open ? colorAlpha.accentLine : colors.line}`,
                background: open ? colorAlpha.accentSoft : colors.bg2,
                color: open ? colors.accent : colors.fg1,
                fontSize: rem(12),
                cursor: "pointer",
              }
        }
      >
        <Table2 size={iconOnly ? 14 : 13} />
        {!iconOnly && "Embed Table"}
      </button>
      {open &&
        (compact ? (
          <Sheet title="Embed Table" onClose={() => setOpen(false)} testId="note-embed-table-panel">
            {body}
          </Sheet>
        ) : (
          <Popover anchor={anchor} onClose={() => setOpen(false)} width={320} testId="note-embed-table-panel">
            {body}
          </Popover>
        ))}
    </>
  );
}
