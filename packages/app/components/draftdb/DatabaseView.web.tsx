// One open database: header (back, name, view tabs), the table, and the row
// page laid over it. The table stays mounted under the row page so going
// back keeps the scroll position and the page cache.
import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";

import {
  deleteDraftDatabase,
  getDraftDatabase,
  updateDraftDatabase,
} from "@/lib/api";
import type { DraftDatabase, DraftDbColumnInput, DraftDbView, DraftDbViewInput } from "@/lib/api";
import {
  boardGroupColumn,
  columnsWithStatus,
  hasIncompleteFilters,
  hubErrorMessage,
  sanitizeViewsForSave,
  viewsWithAdded,
  viewsWithRemoved,
  viewsWithUpdated,
} from "@/lib/draftDatabases";
import {
  ActionChip,
  Button,
  ConfirmDeleteDialog,
  DetailBar,
  DetailBarMenu,
  DetailMessage,
  DetailTitle,
  IconButton,
  Input,
  MenuItem,
  MenuSeparator,
  NavRow,
  UnstyledAction,
  useConfirmDelete,
} from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { DatabaseBoard } from "./DatabaseBoard.web";
import { DatabaseTable } from "./DatabaseTable.web";
import { REFRESH_MS } from "./usePoll";
import { RowPage } from "./RowPage.web";
import { ShareControl } from "./ShareControl.web";
import {
  ArtifactExportMenuItems,
  useArtifactExport,
} from "../ArtifactExportMenu.web";
import { showNotice } from "@/lib/workspaceToast";
import { MONO, Popover } from "./ui.web";

const VIEW_SAVE_DEBOUNCE_MS = 500;

export function DatabaseView({
  dbId,
  compact,
  initialViewId,
  onChanged,
  onDeleted,
}: {
  dbId: string;
  /** Opens on this view instead of the first one (from a database embed). */
  initialViewId?: string;
  compact: boolean;
  /** The database list is stale (renamed, row count changed). */
  onChanged: () => void;
  /** Offers deleting the table, and is told once it is gone. */
  onDeleted?: () => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [db, setDb] = useState<DraftDatabase | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewId, setViewId] = useState<string | null>(initialViewId ?? null);
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null);
  const [rowId, setRowId] = useState<string | null>(null);
  const [tabMenu, setTabMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);

  const dbRef = useRef<DraftDatabase | null>(null);
  dbRef.current = db;
  const saveTimer = useRef<number | null>(null);
  const saving = useRef(0);

  const refreshDb = useCallback(async () => {
    if (saveTimer.current !== null || saving.current > 0) return;
    try {
      const fresh = await getDraftDatabase(dbId);
      if (saveTimer.current !== null || saving.current > 0) return;
      const local = dbRef.current;
      // Keep half-typed filter rows that the hub never saw.
      const views = local && hasIncompleteFilters(local.views) ? local.views : fresh.views;
      setDb({ ...fresh, views });
      setLoadError(null);
    } catch (err) {
      if (!dbRef.current) setLoadError(hubErrorMessage(err));
    }
  }, [dbId]);

  useEffect(() => {
    setDb(null);
    setViewId(initialViewId ?? null);
    setRowId(null);
    void refreshDb();
    // initialViewId only seeds the first view when a database is opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbId, refreshDb]);

  const activeView: DraftDbView | null = db ? (db.views.find((v) => v.id === viewId) ?? db.views[0] ?? null) : null;

  /** Save immediately; pending debounced view edits ride along. */
  const saveDb = useCallback(
    async (patch: { name?: string; columns?: DraftDbColumnInput[]; views?: DraftDbViewInput[] }) => {
      const local = dbRef.current;
      if (!local) return null;
      const pending = saveTimer.current !== null;
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      const payload = { ...patch };
      if (!payload.views && pending) payload.views = sanitizeViewsForSave(local.views);
      saving.current += 1;
      try {
        const resp = await updateDraftDatabase(dbId, payload);
        const cur = dbRef.current;
        const views = cur && hasIncompleteFilters(cur.views) && !patch.views ? cur.views : resp.views;
        setDb({ ...resp, views });
        onChanged();
        return resp;
      } finally {
        saving.current -= 1;
      }
    },
    [dbId, onChanged],
  );

  const onViewChange = useCallback(
    (patch: Partial<Omit<DraftDbView, "id">>) => {
      const local = dbRef.current;
      const view = local?.views.find((v) => v.id === viewId) ?? local?.views[0];
      if (!local || !view) return;
      setDb({ ...local, views: viewsWithUpdated(local.views, view.id, patch) });
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        const latest = dbRef.current;
        if (!latest) return;
        saving.current += 1;
        updateDraftDatabase(dbId, { views: sanitizeViewsForSave(latest.views) })
          .then((resp) => {
            const cur = dbRef.current;
            const views = cur && hasIncompleteFilters(cur.views) ? cur.views : resp.views;
            setDb({ ...resp, views });
            setError(null);
          })
          .catch((err) => setError(hubErrorMessage(err)))
          .finally(() => {
            saving.current -= 1;
          });
      }, VIEW_SAVE_DEBOUNCE_MS);
    },
    [dbId, viewId],
  );

  // Flush a pending view save when leaving.
  useEffect(
    () => () => {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
        const latest = dbRef.current;
        if (latest) void updateDraftDatabase(dbId, { views: sanitizeViewsForSave(latest.views) }).catch(() => undefined);
      }
    },
    [dbId],
  );

  const refreshDbQuiet = useCallback(() => {
    void refreshDb();
  }, [refreshDb]);

  const guarded = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
    } catch (err) {
      setError(hubErrorMessage(err));
    }
  };

  const addView = (type: "table" | "board") =>
    guarded(async () => {
      const local = dbRef.current;
      if (!local) return;
      let columns = local.columns;
      let group = boardGroupColumn(columns, {});
      if (type === "board" && !group) {
        // Nothing to group by yet: create the Status column first so the view can point at it.
        const withStatus = await saveDb({ columns: columnsWithStatus(columns) });
        columns = withStatus?.columns ?? columns;
        group = columns.find((c) => c.name === "Status") ?? null;
      }
      const latest = dbRef.current ?? local;
      const label = type === "board" ? "Board" : "Table";
      const taken = latest.views.filter((v) => v.name.toLowerCase().startsWith(label.toLowerCase())).length;
      const name = taken === 0 ? label : `${label} ${taken + 1}`;
      const resp = await saveDb({ views: viewsWithAdded(latest.views, name, type, group?.id) });
      const created = resp?.views[resp.views.length - 1];
      if (created) setViewId(created.id);
    });

  const renameView = (id: string, name: string) =>
    guarded(async () => {
      const local = dbRef.current;
      if (local) await saveDb({ views: viewsWithUpdated(local.views, id, { name }) });
    });

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const deleteView = (id: string) =>
    guarded(async () => {
      const local = dbRef.current;
      if (!local) return;
      const next = viewsWithRemoved(local.views, id);
      if (next === local.views) return;
      await saveDb({ views: next });
      if (viewId === id) setViewId(null);
    });

  // Keep the freshness poll for the database record itself when the table is hidden by a row page.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible" && rowId === null) void refreshDb();
    }, REFRESH_MS * 3);
    return () => window.clearInterval(t);
  }, [refreshDb, rowId]);

  const tableExport = useArtifactExport({
    kind: "table",
    dbId,
    title: db?.name ?? "",
    db,
    isZh,
  });
  const [deleting, setDeleting] = useState(false);

  const header: React.CSSProperties = { fontFamily: MONO, color: colors.fg0 };

  if (!db || !activeView) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DetailBar />
        <DetailMessage loading={!loadError} tone={loadError ? "danger" : "default"}>
          {loadError}
        </DetailMessage>
      </div>
    );
  }

  const tabMenuView = tabMenu ? db.views.find((v) => v.id === tabMenu.id) : undefined;

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", position: "relative", ...header }}>
      <DetailBar
        actions={
          <ShareControl
            kind="database"
            targetId={db.id}
            viewId={activeView.id}
            compact={compact}
            size={compact ? "icon-lg" : "icon-sm"}
          />
        }
        menu={
          <DetailBarMenu testId="draftdb-more">
            <ArtifactExportMenuItems
              kind="table"
              isZh={isZh}
              busy={tableExport.busy}
              runExport={tableExport.runExport}
            />
            {onDeleted ? (
              <>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={() => setDeleting(true)}
                  data-testid="draftdb-delete"
                >
                  <Trash2 />
                  <span>{isZh ? "删除" : "Delete"}</span>
                </MenuItem>
              </>
            ) : null}
          </DetailBarMenu>
        }
      >
        <DetailTitle
          value={db.name}
          testId="draftdb-name"
          onRename={(name) => void guarded(() => saveDb({ name }))}
        />
      </DetailBar>
      <ConfirmDeleteDialog
        open={deleting}
        name={db.name}
        onClose={() => setDeleting(false)}
        onDelete={async () => {
          try {
            await deleteDraftDatabase(db.id);
            onDeleted?.();
          } catch (err) {
            showNotice(hubErrorMessage(err), { tone: "error" });
          }
        }}
      />

      <div className="scrollbar-hidden flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border/70 px-3 py-1.5">
        {db.views.map((v) => {
          const on = v.id === activeView.id;
          return (
            <ActionChip
              key={v.id}
              active={on}
              data-testid={`draftdb-view-tab-${v.id}`}
              onClick={(e) => {
                if (on) setTabMenu({ id: v.id, anchor: e.currentTarget });
                else setViewId(v.id);
              }}
              className={compact ? "h-8 shrink-0 items-center px-3 leading-none" : "h-7 shrink-0 items-center px-2.5 leading-none"}
            >
              {v.name}
            </ActionChip>
          );
        })}
        <IconButton
          type="button"
          size={compact ? "icon-sm" : "icon-xs"}
          variant="outline"
          data-testid="draftdb-add-view"
          aria-label={isZh ? "新建视图" : "Add view"}
          onClick={(e) => setAddAnchor(e.currentTarget)}
        >
          <Plus size={13} />
        </IconButton>
      </div>

      {error && (
        <div role="alert" data-testid="draftdb-view-error" style={{ padding: "6px 12px", background: colorAlpha.dangerSoft, fontSize: rem(12) }}>
          {error}
        </div>
      )}

      {activeView.type === "board" ? (
        <DatabaseBoard
          key={activeView.id}
          db={db}
          view={activeView}
          compact={compact}
          active={rowId === null}
          onViewChange={onViewChange}
          onSchemaChange={saveDb}
          onRefreshDb={refreshDbQuiet}
          onOpenRow={setRowId}
        />
      ) : (
        <DatabaseTable
          key={activeView.id}
          db={db}
          view={activeView}
          compact={compact}
          active={rowId === null}
          onViewChange={onViewChange}
          onSchemaChange={async (patch) => {
            await saveDb(patch);
          }}
          onRefreshDb={refreshDbQuiet}
          onOpenRow={setRowId}
        />
      )}

      {rowId && (
        <div style={{ position: "absolute", inset: 0, zIndex: 10, background: colors.bg1, display: "flex", flexDirection: "column" }}>
          <RowPage
            db={db}
            rowId={rowId}
            compact={compact}
            onBack={() => setRowId(null)}
            onDbChanged={() => {
              void refreshDb();
              onChanged();
            }}
          />
        </div>
      )}

      {addAnchor && (
        <Popover anchor={addAnchor} onClose={() => setAddAnchor(null)} width={220} testId="draftdb-add-view-menu">
          {(["table", "board"] as const).map((t) => (
            <NavRow
              key={t}
              density={compact ? "comfortable" : "compact"}
              data-testid={`draftdb-add-view-${t}`}
              onClick={() => {
                setAddAnchor(null);
                void addView(t);
              }}
            >
              {t === "table" ? (isZh ? "表格视图" : "Table view") : isZh ? "看板视图" : "Board view"}
            </NavRow>
          ))}
        </Popover>
      )}

      {tabMenu && tabMenuView && (
        <ViewTabMenu
          name={tabMenuView.name}
          canDelete={db.views.length > 1}
          anchor={tabMenu.anchor}
          compact={compact}
          onClose={() => setTabMenu(null)}
          onRename={(n) => void renameView(tabMenuView.id, n)}
          onDelete={() =>
            confirmDelete({
              title: isZh ? `删除视图「${tabMenuView.name}」？` : `Delete the view “${tabMenuView.name}”?`,
              description: isZh
                ? "表里的内容不受影响，视图删除后无法恢复。"
                : "The rows stay. The view can't be brought back.",
              onDelete: () => deleteView(tabMenuView.id),
            })
          }
        />
      )}
      {confirmDeleteDialog}
    </div>
  );
}

function ViewTabMenu({
  name,
  canDelete,
  anchor,
  compact,
  onClose,
  onRename,
  onDelete,
}: {
  name: string;
  canDelete: boolean;
  anchor: HTMLElement;
  compact: boolean;
  onClose: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const rename = () => {
    const n = draft.trim();
    if (n && n !== name) onRename(n);
    onClose();
  };
  return (
    <Popover anchor={anchor} onClose={onClose} width={240} testId="draftdb-view-menu">
      <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
        <Input
          autoFocus
          size={compact ? "default" : "sm"}
          value={draft}
          aria-label="View name"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") rename();
          }}
          className="flex-1"
        />
        <Button type="button" size={compact ? "sm" : "xs"} variant="outline" onClick={rename}>
          rename
        </Button>
      </div>
      {canDelete ? (
        <Button
          type="button"
          size={compact ? "sm" : "xs"}
          variant="destructive-outline"
          data-testid="draftdb-view-delete"
          onClick={() => {
            onDelete();
            onClose();
          }}
        >
          delete view
        </Button>
      ) : (
        <div style={{ color: colors.fg2, fontSize: rem(11.5), padding: 2 }}>The last view cannot be deleted.</div>
      )}
    </Popover>
  );
}
