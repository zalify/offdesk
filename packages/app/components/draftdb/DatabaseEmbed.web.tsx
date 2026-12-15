// Inline editable embedded database inside a Note (```database or ![[db:...]]).
// Reuses the real DatabaseTable, DatabaseBoard, and RowPage so users can edit
// cells, add rows, switch Table/Board views, or expand full-width right inside
// the Note without leaving it.
import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Maximize2, Minimize2, Table2 } from "lucide-react";

import { getDraftDatabase, listDraftDatabases, updateDraftDatabase } from "@/lib/api";
import type {
  DraftDatabase,
  DraftDbColumnInput,
  DraftDbView,
  DraftDbViewInput,
} from "@/lib/api";
import {
  hasIncompleteFilters,
  hubErrorMessage,
  resolveDatabaseRef,
  resolveViewRef,
  sanitizeViewsForSave,
  viewsWithUpdated,
} from "@/lib/draftDatabases";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { DatabaseBoard } from "./DatabaseBoard.web";
import { DatabaseTable } from "./DatabaseTable.web";
import { RowPage } from "./RowPage.web";
import { MONO, smallBtn } from "./ui.web";

const COMPACT_HEIGHT = 360;
const EXPANDED_HEIGHT = 560;
const VIEW_SAVE_DEBOUNCE_MS = 500;

type Resolved =
  | { status: "loading" }
  | { status: "note"; message: string }
  | { status: "ready"; db: DraftDatabase };

export function DatabaseEmbed({
  database,
  view,
  projectGroup,
  compact = false,
  onOpenDatabase,
}: {
  database: string;
  view?: string;
  projectGroup?: string;
  compact?: boolean;
  onOpenDatabase?: (databaseId: string, viewId?: string) => void;
}) {
  const [resolved, setResolved] = useState<Resolved>({ status: "loading" });
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [rowId, setRowId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dbRef = useRef<DraftDatabase | null>(null);
  dbRef.current = resolved.status === "ready" ? resolved.db : null;
  const saveTimer = useRef<number | null>(null);
  const saving = useRef(0);

  const loadDb = useCallback(
    async (quiet: boolean) => {
      if (saveTimer.current !== null || saving.current > 0) return;
      try {
        const list = await listDraftDatabases();
        if (list === null) {
          setResolved({ status: "note", message: "Embedded tables are not available on this hub." });
          return;
        }
        const found = resolveDatabaseRef(list, database, projectGroup);
        if (!found) {
          setResolved({ status: "note", message: `Table "${database}" was not found.` });
          return;
        }
        const full = found.views?.length ? found : await getDraftDatabase(found.id);
        const initialView = resolveViewRef(full.views, view);
        if (view && !initialView) {
          setResolved({ status: "note", message: `View "${view}" was not found in "${full.name}".` });
          return;
        }
        const local = dbRef.current;
        const views = local && hasIncompleteFilters(local.views) ? local.views : full.views;
        setResolved({ status: "ready", db: { ...full, views } });
        setActiveViewId((cur) => {
          if (cur && full.views.some((v) => v.id === cur)) return cur;
          return initialView?.id ?? full.views[0]?.id ?? null;
        });
      } catch (err) {
        if (!quiet) {
          setResolved({ status: "note", message: `Could not load "${database}": ${hubErrorMessage(err)}` });
        }
      }
    },
    [database, view, projectGroup],
  );

  useEffect(() => {
    setResolved({ status: "loading" });
    setActiveViewId(null);
    setRowId(null);
    void loadDb(false);
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadDb(true);
    }, 30_000);
    return () => {
      window.clearInterval(t);
    };
  }, [loadDb]);

  useEffect(
    () => () => {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
    },
    [],
  );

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
        const resp = await updateDraftDatabase(local.id, payload);
        const cur = dbRef.current;
        const views = cur && hasIncompleteFilters(cur.views) && !patch.views ? cur.views : resp.views;
        setResolved({ status: "ready", db: { ...resp, views } });
        setError(null);
        return resp;
      } catch (err) {
        setError(hubErrorMessage(err));
        return null;
      } finally {
        saving.current -= 1;
      }
    },
    [],
  );

  const onViewChange = useCallback(
    (patch: Partial<Omit<DraftDbView, "id">>) => {
      const local = dbRef.current;
      if (!local) return;
      const target = local.views.find((v) => v.id === activeViewId) ?? local.views[0];
      if (!target) return;
      setResolved({ status: "ready", db: { ...local, views: viewsWithUpdated(local.views, target.id, patch) } });
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        const latest = dbRef.current;
        if (!latest) return;
        saving.current += 1;
        updateDraftDatabase(latest.id, { views: sanitizeViewsForSave(latest.views) })
          .then((resp) => {
            const cur = dbRef.current;
            const views = cur && hasIncompleteFilters(cur.views) ? cur.views : resp.views;
            setResolved({ status: "ready", db: { ...resp, views } });
            setError(null);
          })
          .catch((err) => setError(hubErrorMessage(err)))
          .finally(() => {
            saving.current -= 1;
          });
      }, VIEW_SAVE_DEBOUNCE_MS);
    },
    [activeViewId],
  );

  const frame: React.CSSProperties = {
    margin: "10px 0",
    border: `1px solid ${colors.line}`,
    borderRadius: 8,
    background: colors.bg1,
    fontFamily: MONO,
    overflow: "hidden",
  };

  if (resolved.status !== "ready") {
    return (
      <div
        data-testid="draft-artifact-database"
        data-state={resolved.status}
        style={{ ...frame, padding: "8px 10px", fontSize: rem(12), color: colors.fg2 }}
      >
        {resolved.status === "loading" ? "Loading table…" : resolved.message}
      </div>
    );
  }

  const db = resolved.db;
  const activeView = db.views.find((v) => v.id === activeViewId) ?? db.views[0];
  if (!activeView) {
    return (
      <div data-testid="draft-artifact-database" data-state="note" style={{ ...frame, padding: "8px 10px", fontSize: rem(12), color: colors.fg2 }}>
        Table &ldquo;{db.name}&rdquo; has no views.
      </div>
    );
  }

  return (
    <div data-testid="draft-artifact-database" data-state="ready" style={frame}>
      {/* Header: table name, inline view tabs, expand toggle, full-view link */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 10px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          background: colors.bg2,
          flexWrap: "wrap",
        }}
      >
        <Table2 size={13} color={colors.accent} style={{ flexShrink: 0 }} />
        <span
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontSize: rem(12.5),
            fontWeight: 600,
            color: colors.fg0,
            marginRight: 4,
          }}
        >
          {db.name}
        </span>

        {/* Inline view tabs (Table / Board) */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 3, flexWrap: "wrap" }}>
          {db.views.map((v) => {
            const active = v.id === activeView.id;
            return (
              <button
                key={v.id}
                type="button"
                data-testid={`draft-embed-view-${v.id}`}
                onClick={() => {
                  setRowId(null);
                  setActiveViewId(v.id);
                }}
                style={{
                  padding: "2px 7px",
                  borderRadius: 4,
                  border: `1px solid ${active ? colorAlpha.accentLine : colors.lineSoft}`,
                  background: active ? colorAlpha.accentSoft : colors.bg1,
                  color: active ? colors.accent : colors.fg2,
                  fontFamily: MONO,
                  fontSize: rem(11),
                  cursor: "pointer",
                }}
              >
                {v.name}
              </button>
            );
          })}
        </div>

        <div style={{ flex: 1 }} />

        <button
          type="button"
          data-testid="draft-artifact-database-expand"
          title={expanded ? "Compact height" : "Expand height"}
          onClick={() => setExpanded((e) => !e)}
          style={smallBtn({ compact: false })}
        >
          {expanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
        </button>

        {onOpenDatabase && (
          <button
            type="button"
            data-testid="draft-artifact-database-open"
            title="Open full table"
            onClick={() => onOpenDatabase(db.id, activeView.id)}
            style={smallBtn({ compact: false })}
          >
            <ExternalLink size={11} />
            open
          </button>
        )}
      </div>

      {error && (
        <div role="alert" style={{ padding: "5px 10px", background: colorAlpha.dangerSoft, fontSize: rem(11.5), color: colors.err }}>
          {error}
        </div>
      )}

      {/* Interactive embedded Table / Board / Row detail */}
      <div
        style={{
          height: expanded ? EXPANDED_HEIGHT : COMPACT_HEIGHT,
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          position: "relative",
        }}
      >
        {rowId ? (
          <RowPage
            db={db}
            rowId={rowId}
            compact={compact}
            onBack={() => {
              setRowId(null);
              void loadDb(true);
            }}
            onDbChanged={() => void loadDb(true)}
          />
        ) : activeView.type === "board" ? (
          <DatabaseBoard
            key={activeView.id}
            db={db}
            view={activeView}
            compact={compact}
            active
            onViewChange={onViewChange}
            onSchemaChange={saveDb}
            onRefreshDb={() => void loadDb(true)}
            onOpenRow={setRowId}
          />
        ) : (
          <DatabaseTable
            key={activeView.id}
            db={db}
            view={activeView}
            compact={compact}
            active
            onViewChange={onViewChange}
            onSchemaChange={saveDb}
            onRefreshDb={() => void loadDb(true)}
            onOpenRow={setRowId}
          />
        )}
      </div>
    </div>
  );
}
