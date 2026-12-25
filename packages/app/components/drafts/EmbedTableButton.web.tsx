import { useRef, useState } from "react";
import { Plus, Table2 } from "lucide-react";

import { Button, IconButton, Input, NavRow } from "@/components/odk-ui";
import { createDraftDatabase } from "@/lib/api";
import type { DraftDatabase } from "@/lib/api";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { MONO, Popover, Sheet } from "../draftdb/ui.web";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { useI18n } from "@/lib/i18n";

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
  const isZh = useI18n().locale === "zh-CN";
  const label = isZh ? "插入表格" : "Insert a table";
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
          {isZh ? "新建表格" : "New table"}
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            size={compact ? "default" : "sm"}
            autoFocus
            data-testid="note-embed-table-name"
            value={name}
            placeholder={isZh ? "表格名称" : "Table name"}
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
            className="flex-1"
          />
          <Button
            variant="primary"
            size={compact ? "default" : "sm"}
            data-testid="note-embed-table-create"
            disabled={!name.trim() || busy}
            onClick={() => void handleCreate()}
          >
            <Plus className="size-3.5" />
            {isZh ? "插入" : "Insert"}
          </Button>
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
            {isZh ? "插入已有的表格" : "Insert an existing table"}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 180, overflowY: "auto" }}>
            {databases.map((db) => (
              <NavRow
                key={db.id}
                density={compact ? "default" : "compact"}
                data-testid={`note-embed-existing-${db.id}`}
                disabled={busy}
                onClick={() => void handlePickExisting(db)}
                leading={<Table2 className="size-3.5 shrink-0 text-primary" />}
                trailing={
                  <span className="shrink-0 text-[10.5px] text-muted-foreground">
                    {isZh ? `${db.row_count} 行` : `${db.row_count} ${db.row_count === 1 ? "row" : "rows"}`}
                  </span>
                }
                className="border-border/60 bg-background font-mono text-xs"
              >
                <span className="truncate">{db.name}</span>
              </NavRow>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {iconOnly ? (
        <IconButton
          ref={btnRef}
          variant="ghost"
          size="icon-sm"
          active={open}
          data-testid="note-embed-table-btn"
          aria-label={label}
          title={label}
          onClick={() => {
            setAnchor(btnRef.current);
            setOpen((o) => !o);
          }}
        >
          <Table2 className="size-3.5" />
        </IconButton>
      ) : (
        <Button
          ref={btnRef}
          variant={open ? "secondary" : "outline"}
          size="xs"
          data-testid="note-embed-table-btn"
          aria-label={label}
          title={label}
          onClick={() => {
            setAnchor(btnRef.current);
            setOpen((o) => !o);
          }}
        >
          <Table2 className="size-3.5" />
          {label}
        </Button>
      )}
      {open &&
        (compact ? (
          <Sheet title={label} onClose={() => setOpen(false)} testId="note-embed-table-panel">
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
