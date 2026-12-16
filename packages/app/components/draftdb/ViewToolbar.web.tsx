// Search box plus the filter/sort builder for the active view. On phones the
// builder lives in a bottom sheet behind one button; on desktop it expands
// inline under the toolbar.
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { ListFilter, Trash2, X } from "lucide-react";

import type { DraftDatabase, DraftDbFilter, DraftDbSort, DraftDbView } from "@/lib/api";
import {
  OP_LABELS,
  columnKind,
  filterValueFor,
  newFilter,
  opNeedsValue,
  opsForColumn,
  retargetFilter,
} from "@/lib/draftDatabases";
import {
  Button,
  IconButton,
  Input,
  SearchInput,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/odk-ui";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { MONO, Sheet } from "./ui.web";

const SORT_DIR_ITEMS: Record<"asc" | "desc", string> = {
  asc: "ascending",
  desc: "descending",
};

const CHECKBOX_FILTER_ITEMS: Record<string, string> = {
  "": "choose…",
  true: "checked",
  false: "unchecked",
};

interface ViewToolbarProps {
  db: DraftDatabase;
  view: DraftDbView;
  compact: boolean;
  onSearch: (text: string) => void;
  onChangeView: (patch: Partial<Omit<DraftDbView, "id">>) => void;
  selectedCount: number;
  onBulkDelete: () => void;
  bulkBusy: boolean;
  /** Extra control placed after the filter button (the board's group-by). */
  extra?: React.ReactNode;
}

export function ViewToolbar({ db, view, compact, onSearch, onChangeView, selectedCount, onBulkDelete, bulkBusy, extra }: ViewToolbarProps) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  useEffect(() => {
    const t = window.setTimeout(() => onSearchRef.current(text), 250);
    return () => window.clearTimeout(t);
  }, [text]);

  useEffect(() => {
    if (selectedCount === 0) setConfirmBulk(false);
  }, [selectedCount]);

  const active = view.filters.length + view.sorts.length;
  const panel = <FilterSortPanel db={db} view={view} compact={compact} onChangeView={onChangeView} />;

  return (
    <div style={{ borderBottom: `1px solid ${colors.lineSoft}`, flexShrink: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 12px" }}>
        <SearchInput
          size={compact ? "default" : "sm"}
          groupClassName="min-w-0 flex-1"
          data-testid="draftdb-search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={isZh ? "搜索标题…" : "Search titles…"}
        />
        <Button
          type="button"
          size={compact ? "sm" : "xs"}
          variant={open || active > 0 ? "secondary" : "outline"}
          data-testid="draftdb-filter-button"
          onClick={() => setOpen((o) => !o)}
        >
          <ListFilter size={13} />
          {isZh ? "筛选 / 排序" : compact ? "Filter / Sort" : "Filter · Sort"}
          {active > 0 ? ` (${active})` : ""}
        </Button>
        {!compact && extra}
        {selectedCount > 0 &&
          (confirmBulk ? (
            <Button
              type="button"
              size={compact ? "sm" : "xs"}
              variant="destructive"
              data-testid="draftdb-bulk-delete-confirm"
              disabled={bulkBusy}
              onClick={() => {
                setConfirmBulk(false);
                onBulkDelete();
              }}
            >
              confirm delete {selectedCount}
            </Button>
          ) : (
            <Button
              type="button"
              size={compact ? "sm" : "xs"}
              variant="destructive-outline"
              data-testid="draftdb-bulk-delete"
              onClick={() => setConfirmBulk(true)}
            >
              <Trash2 size={13} />
              delete {selectedCount}
            </Button>
          ))}
      </div>
      {compact && extra && <div style={{ padding: "0 12px 8px", display: "flex" }}>{extra}</div>}
      {open &&
        (compact ? (
          <Sheet title="filter / sort" onClose={() => setOpen(false)} testId="draftdb-filter-sheet">
            {panel}
          </Sheet>
        ) : (
          <div data-testid="draftdb-filter-panel" style={{ padding: "0 12px 10px" }}>
            {panel}
          </div>
        ))}
    </div>
  );
}

function FilterSortPanel({
  db,
  view,
  compact,
  onChangeView,
}: {
  db: DraftDatabase;
  view: DraftDbView;
  compact: boolean;
  onChangeView: (patch: Partial<Omit<DraftDbView, "id">>) => void;
}) {
  const filterColumns = [{ id: "title", name: "Title" }, ...db.columns.map((c) => ({ id: c.id, name: c.name }))];
  const sortColumns = [
    ...filterColumns,
    { id: "created_at", name: "Created" },
    { id: "updated_at", name: "Updated" },
  ];
  const filterColItems: Record<string, string> = Object.fromEntries(filterColumns.map((c) => [c.id, c.name]));
  const sortColItems: Record<string, string> = Object.fromEntries(sortColumns.map((c) => [c.id, c.name]));
  const setFilter = (i: number, f: DraftDbFilter) =>
    onChangeView({ filters: view.filters.map((x, j) => (j === i ? f : x)) });
  const setSort = (i: number, s: DraftDbSort) =>
    onChangeView({ sorts: view.sorts.map((x, j) => (j === i ? s : x)) });
  const label: React.CSSProperties = { fontFamily: MONO, fontSize: rem(11), color: colors.fg2, margin: "6px 0 4px", textTransform: "uppercase", letterSpacing: "0.04em" };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={label}>filters (all must match)</div>
      {view.filters.length === 0 && <div style={{ color: colors.fg2, fontFamily: MONO, fontSize: rem(12) }}>No filters.</div>}
      {view.filters.map((f, i) => {
        const kind = columnKind(db.columns, f.column) ?? "text";
        const column = db.columns.find((c) => c.id === f.column);
        const ops = opsForColumn(kind);
        const opItems: Record<string, string> = Object.fromEntries(ops.map((op) => [op, OP_LABELS[op]]));
        const optItems: Record<string, string> = {
          "": "choose…",
          ...Object.fromEntries((column?.options ?? []).map((o) => [o.name, o.name])),
        };
        const selVal = typeof f.value === "string" ? f.value : "";
        const boolVal = f.value === undefined ? "" : String(f.value);
        return (
          <div key={i} data-testid={`draftdb-filter-${i}`} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <Select
              value={f.column}
              items={filterColItems}
              onValueChange={(v) => {
                if (v) setFilter(i, retargetFilter(db.columns, f, v));
              }}
            >
              <SelectTrigger size={compact ? "default" : "sm"} className="w-auto min-w-[110px]">
                <SelectValue>{filterColItems[f.column] ?? f.column}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {filterColumns.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Select
              value={f.op}
              items={opItems}
              onValueChange={(v) => {
                if (v) setFilter(i, { ...f, op: v as DraftDbFilter["op"] });
              }}
            >
              <SelectTrigger size={compact ? "default" : "sm"} className="w-auto min-w-[110px]">
                <SelectValue>{opItems[f.op] ?? f.op}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {ops.map((op) => (
                  <SelectItem key={op} value={op}>
                    {OP_LABELS[op]}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {opNeedsValue(f.op) &&
              (kind === "select" || kind === "multi_select" ? (
                <Select
                  value={selVal}
                  items={optItems}
                  onValueChange={(v) => setFilter(i, { ...f, value: filterValueFor(kind, v ?? "") })}
                >
                  <SelectTrigger size={compact ? "default" : "sm"} className="w-auto min-w-[120px]">
                    <SelectValue>{optItems[selVal] ?? (selVal || "choose…")}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">choose…</SelectItem>
                    {(column?.options ?? []).map((o) => (
                      <SelectItem key={o.name} value={o.name}>
                        {o.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : kind === "checkbox" ? (
                <Select
                  value={boolVal}
                  items={CHECKBOX_FILTER_ITEMS}
                  onValueChange={(v) => setFilter(i, { ...f, value: filterValueFor(kind, v ?? "") })}
                >
                  <SelectTrigger size={compact ? "default" : "sm"} className="w-auto min-w-[120px]">
                    <SelectValue>{CHECKBOX_FILTER_ITEMS[boolVal] ?? "choose…"}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">choose…</SelectItem>
                    <SelectItem value="true">checked</SelectItem>
                    <SelectItem value="false">unchecked</SelectItem>
                  </SelectPopup>
                </Select>
              ) : (
                <Input
                  size={compact ? "default" : "sm"}
                  type={kind === "number" ? "number" : kind === "date" || kind === "created_at" || kind === "updated_at" ? "date" : "text"}
                  value={f.value === undefined || f.value === null ? "" : String(f.value)}
                  placeholder="value"
                  onChange={(e) => setFilter(i, { ...f, value: filterValueFor(kind, e.target.value) })}
                  className={compact ? "w-full" : "w-[160px]"}
                />
              ))}
            <IconButton
              type="button"
              size={compact ? "icon-sm" : "icon-xs"}
              variant="outline"
              aria-label="Remove filter"
              onClick={() => onChangeView({ filters: view.filters.filter((_, j) => j !== i) })}
            >
              <X size={13} />
            </IconButton>
          </div>
        );
      })}
      <div>
        <Button
          type="button"
          size={compact ? "sm" : "xs"}
          variant="outline"
          data-testid="draftdb-add-filter"
          onClick={() => onChangeView({ filters: [...view.filters, newFilter(db.columns)] })}
        >
          + filter
        </Button>
      </div>

      {(view.hidden_columns ?? []).length > 0 && (
        <>
          <div style={label}>hidden columns</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {(view.hidden_columns ?? []).map((id) => (
              <Button
                key={id}
                type="button"
                size={compact ? "sm" : "xs"}
                variant="outline"
                data-testid={`draftdb-show-column-${id}`}
                onClick={() => onChangeView({ hidden_columns: (view.hidden_columns ?? []).filter((c) => c !== id) })}
              >
                show {db.columns.find((c) => c.id === id)?.name ?? id}
              </Button>
            ))}
          </div>
        </>
      )}

      <div style={label}>sort</div>
      {view.sorts.length === 0 && <div style={{ color: colors.fg2, fontFamily: MONO, fontSize: rem(12) }}>Oldest first (default).</div>}
      {view.sorts.map((s, i) => (
        <div key={i} data-testid={`draftdb-sort-${i}`} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <Select
            value={s.column}
            items={sortColItems}
            onValueChange={(v) => {
              if (v) setSort(i, { ...s, column: v });
            }}
          >
            <SelectTrigger size={compact ? "default" : "sm"} className="w-auto min-w-[110px]">
              <SelectValue>{sortColItems[s.column] ?? s.column}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {sortColumns.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Select
            value={s.dir}
            items={SORT_DIR_ITEMS}
            onValueChange={(v) => {
              if (v) setSort(i, { ...s, dir: v as "asc" | "desc" });
            }}
          >
            <SelectTrigger size={compact ? "default" : "sm"} className="w-auto min-w-[120px]">
              <SelectValue>{SORT_DIR_ITEMS[s.dir]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="asc">ascending</SelectItem>
              <SelectItem value="desc">descending</SelectItem>
            </SelectPopup>
          </Select>
          <IconButton
            type="button"
            size={compact ? "icon-sm" : "icon-xs"}
            variant="outline"
            aria-label="Remove sort"
            onClick={() => onChangeView({ sorts: view.sorts.filter((_, j) => j !== i) })}
          >
            <X size={13} />
          </IconButton>
        </div>
      ))}
      <div>
        <Button
          type="button"
          size={compact ? "sm" : "xs"}
          variant="outline"
          data-testid="draftdb-add-sort"
          onClick={() => onChangeView({ sorts: [...view.sorts, { column: "title", dir: "asc" }] })}
        >
          + sort
        </Button>
      </div>
    </div>
  );
}
