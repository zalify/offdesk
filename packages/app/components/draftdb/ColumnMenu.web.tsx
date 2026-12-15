// Column header menu (rename / hide / options / delete) and the "+" add-column popover.
import { useState } from "react";

import type { DraftDbColumn, DraftDbColumnType } from "@/lib/api";
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/odk-ui";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { Popover } from "./ui.web";

export const COLUMN_TYPES: DraftDbColumnType[] = ["text", "number", "select", "multi_select", "date", "checkbox", "url"];
const COLUMN_TYPE_LABELS: Record<DraftDbColumnType, string> = {
  text: "text",
  number: "number",
  select: "select",
  multi_select: "multi_select",
  date: "date",
  checkbox: "checkbox",
  url: "url",
};

export function ColumnMenu({
  column,
  anchor,
  compact,
  onClose,
  onRename,
  onHide,
  onDelete,
  onOptions,
}: {
  column: DraftDbColumn;
  anchor: HTMLElement | null;
  compact: boolean;
  onClose: () => void;
  onRename: (name: string) => void;
  onHide: () => void;
  onDelete: () => void;
  onOptions: (options: NonNullable<DraftDbColumn["options"]>) => void;
}) {
  const [name, setName] = useState(column.name);
  const [confirm, setConfirm] = useState(false);
  const [newOption, setNewOption] = useState("");
  const options = column.options ?? [];
  const hasOptions = column.type === "select" || column.type === "multi_select";

  return (
    <Popover anchor={anchor} onClose={onClose} width={260} testId={`draftdb-column-menu-${column.id}`}>
      <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
        <Input
          size={compact ? "default" : "sm"}
          value={name}
          aria-label="Column name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim() && name.trim() !== column.name) {
              onRename(name.trim());
              onClose();
            }
          }}
          className="flex-1"
        />
        <Button
          type="button"
          size={compact ? "sm" : "xs"}
          variant="outline"
          disabled={!name.trim() || name.trim() === column.name}
          onClick={() => {
            onRename(name.trim());
            onClose();
          }}
        >
          rename
        </Button>
      </div>
      <div style={{ color: colors.fg2, fontSize: rem(11), padding: "0 2px 6px" }}>type: {column.type}</div>
      {hasOptions && (
        <div style={{ marginBottom: 6 }}>
          <div style={{ color: colors.fg2, fontSize: rem(11), padding: "2px" }}>options</div>
          {options.map((o) => (
            <div key={o.name} style={{ display: "flex", alignItems: "center", padding: "0 2px", minHeight: compact ? 36 : 24 }}>
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{o.name}</span>
              <IconButton
                type="button"
                size={compact ? "icon-sm" : "icon-xs"}
                variant="ghost"
                aria-label={`Remove option ${o.name}`}
                onClick={() => onOptions(options.filter((x) => x.name !== o.name))}
              >
                ×
              </IconButton>
            </div>
          ))}
          <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
            <Input
              size={compact ? "default" : "sm"}
              value={newOption}
              placeholder="new option"
              onChange={(e) => setNewOption(e.target.value)}
              onKeyDown={(e) => {
                const n = newOption.trim();
                if (e.key === "Enter" && n && !options.some((o) => o.name.toLowerCase() === n.toLowerCase())) {
                  onOptions([...options, { name: n }]);
                  setNewOption("");
                }
              }}
              className="flex-1"
            />
            <Button
              type="button"
              size={compact ? "sm" : "xs"}
              variant="outline"
              disabled={!newOption.trim()}
              onClick={() => {
                const n = newOption.trim();
                if (n && !options.some((o) => o.name.toLowerCase() === n.toLowerCase())) {
                  onOptions([...options, { name: n }]);
                  setNewOption("");
                }
              }}
            >
              add
            </Button>
          </div>
        </div>
      )}
      <div style={{ display: "flex", gap: 6, justifyContent: "space-between" }}>
        <Button
          type="button"
          size={compact ? "sm" : "xs"}
          variant="outline"
          onClick={() => {
            onHide();
            onClose();
          }}
        >
          hide in this view
        </Button>
        {confirm ? (
          <Button
            type="button"
            size={compact ? "sm" : "xs"}
            variant="destructive"
            data-testid={`draftdb-column-delete-confirm-${column.id}`}
            onClick={() => {
              onDelete();
              onClose();
            }}
          >
            confirm delete
          </Button>
        ) : (
          <Button type="button" size={compact ? "sm" : "xs"} variant="destructive-outline" onClick={() => setConfirm(true)}>
            delete
          </Button>
        )}
      </div>
      {confirm && (
        <div style={{ color: colors.warn, fontSize: rem(11), padding: "6px 2px 0" }}>
          Deleting “{column.name}” drops it from every view; stored values are no longer shown.
        </div>
      )}
    </Popover>
  );
}

export function AddColumnPopover({
  anchor,
  compact,
  onClose,
  onCreate,
}: {
  anchor: HTMLElement | null;
  compact: boolean;
  onClose: () => void;
  onCreate: (name: string, type: DraftDbColumnType) => void;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<DraftDbColumnType>("text");
  const submit = () => {
    if (!name.trim()) return;
    onCreate(name.trim(), type);
    onClose();
  };
  return (
    <Popover anchor={anchor} onClose={onClose} width={260} testId="draftdb-add-column-popover">
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <Input
          autoFocus
          size={compact ? "default" : "sm"}
          value={name}
          placeholder="column name"
          data-testid="draftdb-add-column-name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />
        <Select
          value={type}
          items={COLUMN_TYPE_LABELS}
          onValueChange={(v) => {
            if (v) setType(v as DraftDbColumnType);
          }}
        >
          <SelectTrigger
            size={compact ? "default" : "sm"}
            data-testid="draftdb-add-column-type"
            className="w-full min-w-0"
          >
            <SelectValue>{COLUMN_TYPE_LABELS[type]}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {COLUMN_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Button
          type="button"
          size={compact ? "sm" : "xs"}
          variant="primary"
          data-testid="draftdb-add-column-submit"
          disabled={!name.trim()}
          onClick={submit}
        >
          add column
        </Button>
      </div>
    </Popover>
  );
}
