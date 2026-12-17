// Structured tables / databases list inside Artifacts ("Tables" tab).
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Loader2, Plus, Table2 } from "lucide-react";

import { createDraftDatabase } from "@/lib/api";
import type { DraftDatabase } from "@/lib/api";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { useI18n } from "@/lib/i18n";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Input,
  SearchInput,
  UnstyledAction,
} from "@/components/odk-ui";

export function DatabaseList({
  databases,
  loading,
  error,
  defaultProject,
  defaultSpaceId,
  compact,
  createNonce = 0,
  hideCreateButton = false,
  onOpen,
  onCreated,
}: {
  databases: DraftDatabase[];
  loading: boolean;
  error: string | null;
  defaultProject: string;
  defaultSpaceId?: string | null;
  compact: boolean;
  createNonce?: number;
  hideCreateButton?: boolean;
  onOpen: (id: string) => void;
  onCreated: (db: DraftDatabase) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [project, setProject] = useState(defaultProject);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const lastCreateNonceRef = useRef(createNonce);

  useEffect(() => {
    if (createNonce > 0 && createNonce !== lastCreateNonceRef.current) {
      lastCreateNonceRef.current = createNonce;
      setProject(defaultProject);
      setFormError(null);
      setCreating(true);
    }
  }, [createNonce, defaultProject]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return databases;
    return databases.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.project_group ?? "").toLowerCase().includes(q),
    );
  }, [databases, query]);

  const nowMs = Date.now();

  const submit = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      const db = await createDraftDatabase({
        name: n,
        project_group: project.trim() || "~",
        ...(defaultSpaceId ? { space_id: defaultSpaceId } : {}),
      });
      setCreating(false);
      setName("");
      setFormError(null);
      onCreated(db);
    } catch (err) {
      setFormError(hubErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="draftdb-list"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface"
    >
      {/* Clean toolbar matching Tasks & Agents */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-3 py-2 sm:px-4">
        <div className="min-w-0 flex-1">
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isZh
                ? `搜索 ${databases.length} 张表格…`
                : `Search ${databases.length} tables…`
            }
            aria-label={isZh ? "搜索表格" : "Search tables"}
            data-testid="draftdb-search-input"
          />
        </div>
        {!hideCreateButton && !creating ? (
          <Button
            type="button"
            size="xs"
            variant="primary"
            data-testid="draftdb-new"
            className="h-8 shrink-0 gap-1 px-2.5"
            onClick={() => {
              setProject(defaultProject);
              setFormError(null);
              setCreating(true);
            }}
          >
            <Plus size={13.5} strokeWidth={2.1} />
            <span>{isZh ? "新建表格" : "New table"}</span>
          </Button>
        ) : null}
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 overflow-y-auto bg-background-secondary/30 px-3 py-3 sm:px-5 sm:py-4">
        <div className="mx-auto flex w-full max-w-[840px] flex-col gap-3">
          {creating ? (
            <CardFrame>
              <CardPanel className="flex flex-col gap-3 p-4">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
                  <Table2 size={15} className="text-brand" />
                  <span>{isZh ? "新建数据表" : "Create table"}</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Input
                    autoFocus
                    size={compact ? "default" : "sm"}
                    data-testid="draftdb-new-name"
                    value={name}
                    placeholder={isZh ? "表格名称，例如：达人池" : "Table name"}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submit();
                      else if (e.key === "Escape") setCreating(false);
                    }}
                  />
                  <Input
                    size={compact ? "default" : "sm"}
                    data-testid="draftdb-new-project"
                    value={project}
                    placeholder={isZh ? "所属项目（可选）" : "Project (optional)"}
                    onChange={(e) => setProject(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submit();
                      else if (e.key === "Escape") setCreating(false);
                    }}
                  />
                </div>
                {formError ? (
                  <Alert variant="error" className="py-1.5">
                    <AlertDescription className="text-xs">
                      {formError}
                    </AlertDescription>
                  </Alert>
                ) : null}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setCreating(false)}
                  >
                    {isZh ? "取消" : "Cancel"}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="primary"
                    data-testid="draftdb-new-submit"
                    disabled={!name.trim() || busy}
                    onClick={() => void submit()}
                  >
                    {busy
                      ? isZh
                        ? "创建中…"
                        : "Creating…"
                      : isZh
                        ? "创建表格"
                        : "Create"}
                  </Button>
                </div>
              </CardPanel>
            </CardFrame>
          ) : null}

          {error ? (
            <Alert variant="error" className="py-2">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          ) : null}

          {loading && databases.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-foreground-muted">
              <Loader2 size={14} className="animate-spin" />
              <span>{isZh ? "正在加载表格…" : "Loading tables…"}</span>
            </div>
          ) : databases.length === 0 ? (
            <CardFrame>
              <CardPanel className="flex flex-col items-center justify-center gap-2.5 px-6 py-10 text-center">
                <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-background-secondary text-foreground-muted">
                  <Table2 size={18} strokeWidth={1.7} />
                </div>
                <div className="text-[13.5px] font-semibold text-foreground">
                  {isZh ? "还没有结构化表格" : "No tables yet"}
                </div>
                <p className="max-w-sm text-xs leading-relaxed text-foreground-muted">
                  {isZh
                    ? "点击右上角新建数据表，或让 Agent 通过命令行直接沉淀结构化数据："
                    : "Create a table above, or let an Agent create one via CLI:"}
                </p>
                <pre className="mt-1 rounded-lg border border-border/70 bg-background-secondary px-3 py-2 font-mono text-[11.5px] text-foreground-secondary">
                  offdesk db create tasks
                </pre>
                {!creating ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    data-testid="draftdb-new"
                    className="mt-1 gap-1"
                    onClick={() => {
                      setProject(defaultProject);
                      setFormError(null);
                      setCreating(true);
                    }}
                  >
                    <Plus size={13} />
                    <span>{isZh ? "新建表格" : "New table"}</span>
                  </Button>
                ) : null}
              </CardPanel>
            </CardFrame>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-foreground-muted">
              <span>{isZh ? "没有匹配的表格" : "No matching tables"}</span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setQuery("")}
              >
                {isZh ? "清除搜索" : "Clear search"}
              </Button>
            </div>
          ) : (
            <CardFrame>
              <CardPanel className="divide-y divide-border/60 p-0">
                {filtered.map((d) => {
                  const ageLabel =
                    formatThreadActivityAge(d.updated_at, nowMs, isZh) ?? "";
                  const rowText = isZh
                    ? `${d.row_count.toLocaleString()} 行`
                    : `${d.row_count.toLocaleString()} ${d.row_count === 1 ? "row" : "rows"}`;
                  return (
                    <UnstyledAction
                      key={d.id}
                      data-testid={`draftdb-list-item-${d.id}`}
                      onClick={() => onOpen(d.id)}
                      className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-background-secondary/60"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-background-secondary text-foreground-secondary transition-colors group-hover:border-border group-hover:text-foreground">
                        <Table2 size={16} strokeWidth={1.75} />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[14px] font-semibold text-foreground">
                          {d.name}
                        </span>
                        <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-foreground-muted">
                          {d.project_group ? (
                            <>
                              <Badge
                                variant="secondary"
                                size="sm"
                                className="max-w-[120px] truncate font-mono text-[10.5px]"
                              >
                                {d.project_group}
                              </Badge>
                              <span aria-hidden="true" className="opacity-45">
                                ·
                              </span>
                            </>
                          ) : null}
                          <span className="shrink-0 font-mono tabular-nums">
                            {rowText}
                          </span>
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {ageLabel ? (
                          <span className="font-mono text-[11px] tabular-nums text-foreground-muted">
                            {ageLabel}
                          </span>
                        ) : null}
                        <ChevronRight
                          size={14}
                          className="text-foreground-muted/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                        />
                      </span>
                    </UnstyledAction>
                  );
                })}
              </CardPanel>
            </CardFrame>
          )}
        </div>
      </div>
    </div>
  );
}
