import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  CREATABLE_OPEN_ARTIFACT_TYPES,
  createOpenArtifact,
  deleteOpenArtifact,
  getOpenArtifactTypeMeta,
  listOpenArtifacts,
  OPEN_ARTIFACT_TYPES,
  type OpenArtifactInfo,
  type OpenArtifactType,
} from "@/lib/openArtifactsApi";
import { cn } from "@/lib/cn";
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  SearchInput,
} from "@/components/odk-ui";
import {
  OpenArtifactStage,
  OpenArtifactTypeIcon,
} from "./OpenArtifactStage.web";

export interface OpenArtifactsPaneProps {
  isZh: boolean;
  activeSpaceId?: string | null;
  sourceTerminalId?: string | null;
  refreshNonce?: number;
  onSendToAgent?: (text: string) => Promise<void> | void;
}

export function OpenArtifactsPane({
  isZh,
  activeSpaceId = null,
  sourceTerminalId = null,
  refreshNonce = 0,
  onSendToAgent,
}: OpenArtifactsPaneProps) {
  const [artifacts, setArtifacts] = useState<OpenArtifactInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<OpenArtifactType | "all">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newType, setNewType] = useState<OpenArtifactType>("slides");
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const items = await listOpenArtifacts({
        spaceId: activeSpaceId || undefined,
      });
      setArtifacts(items);
    } catch {
      setArtifacts([]);
    } finally {
      setLoading(false);
    }
  }, [activeSpaceId]);

  useEffect(() => {
    void load();
  }, [load, refreshNonce]);

  const hasLegacyRichDocs = useMemo(
    () => artifacts.some((a) => a.artifact_type === "docs"),
    [artifacts],
  );
  const filterTypes = useMemo(
    () => (hasLegacyRichDocs ? OPEN_ARTIFACT_TYPES : CREATABLE_OPEN_ARTIFACT_TYPES),
    [hasLegacyRichDocs],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return artifacts.filter((a) => {
      if (typeFilter !== "all" && a.artifact_type !== typeFilter) return false;
      if (q && !a.title.toLowerCase().includes(q) && !a.artifact_type.includes(q)) {
        return false;
      }
      return true;
    });
  }, [artifacts, search, typeFilter]);

  const handleCreate = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    try {
      const meta = getOpenArtifactTypeMeta(newType);
      const fallbackTitle = isZh ? `未命名${meta.labelZh}` : `Untitled ${meta.labelEn}`;
      const created = await createOpenArtifact({
        artifact_type: newType,
        title: newTitle.trim() || fallbackTitle,
        space_id: activeSpaceId || undefined,
        terminal_id: sourceTerminalId || undefined,
      });
      setArtifacts((prev) => [created, ...prev]);
      setCreateOpen(false);
      setNewTitle("");
      setSelectedId(created.id);
    } finally {
      setCreating(false);
    }
  }, [creating, newType, newTitle, isZh, activeSpaceId, sourceTerminalId]);

  const handleDelete = useCallback(
    async (id: string) => {
      await deleteOpenArtifact(id);
      setArtifacts((prev) => prev.filter((a) => a.id !== id));
      if (selectedId === id) setSelectedId(null);
    },
    [selectedId],
  );

  if (selectedId) {
    return (
      <div
        data-testid="open-artifacts-editor-view"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <OpenArtifactStage
          artifactId={selectedId}
          isZh={isZh}
          onSendToAgent={onSendToAgent}
          onClose={() => setSelectedId(null)}
          onArtifactUpdated={(updated) => {
            setArtifacts((prev) =>
              prev.map((a) => (a.id === updated.id ? updated : a)),
            );
          }}
          onArtifactDeleted={(id) => {
            setArtifacts((prev) => prev.filter((a) => a.id !== id));
            setSelectedId(null);
          }}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="open-artifacts-pane"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface"
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-outline/80 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="w-60 max-w-full">
            <SearchInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isZh
                  ? "搜索 PPT、白板、设计稿、表格…"
                  : "Search slides, boards, designs, sheets…"
              }
            />
          </div>
          <div className="scrollbar-hidden flex items-center gap-1 overflow-x-auto">
            <Button
              variant={typeFilter === "all" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setTypeFilter("all")}
            >
              {isZh ? "全部" : "All"}
            </Button>
            {filterTypes.map((t) => (
              <Button
                key={t.id}
                variant={typeFilter === t.id ? "secondary" : "ghost"}
                size="xs"
                onClick={() => setTypeFilter(t.id)}
              >
                <OpenArtifactTypeIcon type={t.id} size={12} />
                <span>{isZh ? t.labelZh : t.labelEn}</span>
              </Button>
            ))}
          </div>
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={() => setCreateOpen(true)}
          data-testid="new-open-artifact-btn"
        >
          <Plus size={14} />
          <span>{isZh ? "新建画布 / PPT" : "New Studio Artifact"}</span>
        </Button>
      </div>

      {/* Gallery Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {loading ? (
          <div className="flex h-48 items-center justify-center gap-2 text-xs text-foreground-muted">
            <Loader2 size={15} className="animate-spin" />
            <span>{isZh ? "正在加载…" : "Loading…"}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="mx-auto flex max-w-2xl flex-col items-center gap-4 py-10 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <Sparkles size={20} />
            </div>
            <div>
              <div className="text-sm font-semibold text-foreground">
                {isZh
                  ? "在这里创建或编辑 PPT 演示、电子表格、无限白板、UI 设计稿与数据看板"
                  : "Create & edit slides, spreadsheets, whiteboards, UI designs & dashboards"}
              </div>
              <div className="mt-1 text-xs text-foreground-muted">
                {isZh
                  ? "所有交互式画布已原生内置，支持实时编辑、批注并一键发给 Agent 继续迭代。"
                  : "Interactive canvases run natively inside Offdesk — edit, comment, and send straight back to your agent."}
              </div>
            </div>
            <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3">
              {CREATABLE_OPEN_ARTIFACT_TYPES.map((t) => (
                <Button
                  key={t.id}
                  variant="outline"
                  onClick={() => {
                    setNewType(t.id);
                    setNewTitle("");
                    setCreateOpen(true);
                  }}
                  className="justify-start gap-2.5"
                >
                  <OpenArtifactTypeIcon type={t.id} size={15} className="shrink-0 text-brand" />
                  <span className="truncate">{isZh ? t.labelZh : t.labelEn}</span>
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((item) => {
              const meta = getOpenArtifactTypeMeta(item.artifact_type);
              const dateStr = new Date(item.updated_at).toLocaleDateString([], {
                month: "2-digit",
                day: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
              });
              return (
                <div
                  key={item.id}
                  className="group flex flex-col justify-between rounded-xl border border-border-outline bg-surface p-3.5 shadow-xs transition-colors hover:border-brand/50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <Badge variant="outline" size="sm">
                      <OpenArtifactTypeIcon type={item.artifact_type} size={12} />
                      <span>{isZh ? meta.labelZh : meta.labelEn}</span>
                    </Badge>
                    <IconButton
                      variant="ghost"
                      size="icon-sm"
                      aria-label={isZh ? "删除" : "Delete"}
                      onClick={() => void handleDelete(item.id)}
                      className="opacity-0 transition-opacity group-hover:opacity-100 text-foreground-muted hover:text-destructive"
                    >
                      <Trash2 size={13} />
                    </IconButton>
                  </div>

                  <div className="mt-3 mb-4 min-w-0">
                    <div className="truncate text-sm font-semibold text-foreground">
                      {item.title}
                    </div>
                    <div className="mt-1 text-[11px] text-foreground-muted">
                      {dateStr}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[10px] text-foreground-muted">
                      {item.id.slice(0, 12)}
                    </span>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => setSelectedId(item.id)}
                    >
                      <span>{isZh ? "打开编辑" : "Open"}</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogHeader>
          <DialogTitle>
            {isZh ? "新建画布 / PPT" : "New Studio Artifact"}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {CREATABLE_OPEN_ARTIFACT_TYPES.map((t) => {
              const active = newType === t.id;
              return (
                <Button
                  key={t.id}
                  variant={active ? "primary" : "outline"}
                  size="sm"
                  onClick={() => setNewType(t.id)}
                  className={cn("justify-start gap-2", !active && "text-foreground")}
                >
                  <OpenArtifactTypeIcon type={t.id} size={14} />
                  <span className="truncate">{isZh ? t.labelZh : t.labelEn}</span>
                </Button>
              );
            })}
          </div>

          <div className="text-xs text-foreground-muted">
            {isZh
              ? getOpenArtifactTypeMeta(newType).descZh
              : getOpenArtifactTypeMeta(newType).descEn}
          </div>

          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={
              isZh ? "输入标题（留空将使用默认标题）…" : "Enter title (optional)…"
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleCreate();
            }}
            autoFocus
          />

          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={creating}
              onClick={() => void handleCreate()}
            >
              {creating ? <Loader2 size={13} className="animate-spin" /> : <ArrowLeft size={13} className="rotate-180" />}
              <span>{isZh ? "创建并打开" : "Create & Open"}</span>
            </Button>
          </div>
        </DialogBody>
      </Dialog>
    </div>
  );
}
