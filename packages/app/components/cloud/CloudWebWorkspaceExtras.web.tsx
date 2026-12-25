import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity as ActivityIcon,
  Archive,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileText,
  Plus,
  RotateCcw,
  Tag,
  Trash2,
} from "lucide-react";
import {
  CloudWebApiError,
  type CloudActivity,
  type CloudArchivedTask,
  type CloudReport,
  type CloudTagCount,
  type CloudWebClient,
  type CloudWebTeam,
} from "@/lib/cloudWebApi";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { handleCloudWebMarkdownClick } from "@/lib/cloudDeepLinks";
import { useI18n } from "@/lib/i18n";
import { taskStatusLabel } from "@/lib/taskStatus";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CardFrame,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  Input,
  SearchInput,
  SegmentedControl,
  SegmentedControlItem,
  Skeleton,
  HtmlContent,
  useConfirmDelete,
} from "@/components/odk-ui";

const PROSE_CLASS =
  "odk-md max-w-none space-y-2 text-xs leading-relaxed text-foreground [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:text-sm [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono";

function resolveScope(
  orgSlug: string | null,
  teamHandle: string | null,
  teams: CloudWebTeam[],
): { scope: string; label: string; team: CloudWebTeam | null } {
  if (!orgSlug || !teamHandle) {
    return { scope: "personal", label: "Personal", team: null };
  }
  const found =
    teams.find(
      (t) =>
        (t.org?.slug?.toLowerCase() === orgSlug || !t.org) &&
        (t.handle?.toLowerCase() === teamHandle || t.slug.toLowerCase() === teamHandle),
    ) ?? null;
  return {
    scope: found?.id ?? "personal",
    label: found?.name ?? teamHandle,
    team: found,
  };
}

function formatDate(iso: string | null | undefined, isZh: boolean): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString(isZh ? "zh-CN" : "en-US", { dateStyle: "medium" });
  } catch {
    return iso;
  }
}

function formatDateTime(iso: string | null | undefined, isZh: boolean): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(isZh ? "zh-CN" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

/* -------------------------------------------------------------------------- */
/* /me/reports & /:org/:team/reports                                          */
/* -------------------------------------------------------------------------- */

export function CloudWebReportsView({
  client,
  orgSlug,
  teamHandle,
  teams,
  onNavigate,
}: {
  client: CloudWebClient;
  orgSlug: string | null;
  teamHandle: string | null;
  teams: CloudWebTeam[];
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const resolved = useMemo(() => resolveScope(orgSlug, teamHandle, teams), [orgSlug, teamHandle, teams]);

  const [reports, setReports] = useState<CloudReport[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setReports(null);
    setError(null);
    client
      .listReports(resolved.scope)
      .then((res) => {
        if (cancelled) return;
        setReports(res.reports ?? []);
        setNextCursor(res.next ?? null);
        const firstDay = (res.reports ?? []).find((r) => r.period === "day");
        if (firstDay) setExpanded({ [firstDay.id]: true });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof CloudWebApiError ? err.message : isZh ? "加载简报失败。" : "Could not load reports.");
          setReports([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, isZh, resolved.scope]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await client.listReports(resolved.scope, nextCursor);
      setReports((prev) => [...(prev ?? []), ...(res.reports ?? [])]);
      setNextCursor(res.next ?? null);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!reports ? (
        <CardFrame>
          <CardPanel className="space-y-3 p-5">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </CardPanel>
        </CardFrame>
      ) : reports.length === 0 ? (
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{isZh ? "暂无进展简报" : "No reports yet"}</EmptyTitle>
            <EmptyDescription>
              {isZh
                ? "每天早晨会自动生成前一日的完成汇总，每周一汇总周报文档。"
                : "Daily summaries appear each morning, and weekly digests are saved as docs every Monday."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      ) : (
        <CardFrame>
          <CardFrameHeader>
            <CardFrameTitle>
              {resolved.team ? `${resolved.team.name} · ` : ""}
              {isZh ? "进展简报" : "Reports"}
            </CardFrameTitle>
          </CardFrameHeader>
          <CardPanel className="divide-y divide-border p-1">
            {reports.map((report) => {
              const summary = isZh
                ? `完成 ${report.counts.done ?? 0} · 待审 ${report.counts.review ?? 0} · 逾期 ${report.counts.overdue ?? 0}`
                : `${report.counts.done ?? 0} done · ${report.counts.review ?? 0} in review · ${report.counts.overdue ?? 0} overdue`;

              if (report.period === "week") {
                const target = report.doc?.ref ? `/p/${encodeURIComponent(report.doc.ref)}` : "/";
                return (
                  <div key={report.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-foreground">{report.title}</div>
                        <div className="text-xs text-muted-foreground">{summary}</div>
                      </div>
                    </div>
                    <Button variant="outline" size="xs" onClick={() => onNavigate(target)}>
                      {report.doc?.ref ?? (isZh ? "查看周报" : "Open doc")}
                    </Button>
                  </div>
                );
              }

              const isOpen = Boolean(expanded[report.id]);
              const bodyHtml = isOpen && report.body ? renderSafeMarkdownHtml(report.body) : "";
              return (
                <div key={report.id} className="px-4 py-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-auto sm:h-auto w-full justify-between px-0 py-1 text-left"
                    onClick={() => setExpanded((prev) => ({ ...prev, [report.id]: !prev[report.id] }))}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground">{report.title || report.day}</div>
                      <div className="text-xs font-normal text-muted-foreground">{summary}</div>
                    </div>
                    {isOpen ? (
                      <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    )}
                  </Button>
                  {isOpen && bodyHtml && (
                    <div className="mt-3 border-t border-border pt-3">
                      <HtmlContent
                        className={PROSE_CLASS}
                        onClick={(e) => handleCloudWebMarkdownClick(e, onNavigate)}
                        html={bodyHtml}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </CardPanel>
        </CardFrame>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void handleLoadMore()}>
            {loadingMore ? (isZh ? "加载中…" : "Loading…") : isZh ? "加载更早简报" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /me/tags & /:org/:team/tags                                                */
/* -------------------------------------------------------------------------- */

export function CloudWebTagsView({
  client,
  orgSlug,
  teamHandle,
  teams,
}: {
  client: CloudWebClient;
  orgSlug: string | null;
  teamHandle: string | null;
  teams: CloudWebTeam[];
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const resolved = useMemo(() => resolveScope(orgSlug, teamHandle, teams), [orgSlug, teamHandle, teams]);

  const [tags, setTags] = useState<CloudTagCount[] | null>(null);
  const [newTag, setNewTag] = useState("");
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTags(null);
    client
      .listTags(resolved.scope)
      .then((list) => {
        if (!cancelled) setTags(list);
      })
      .catch(() => {
        if (!cancelled) setTags([]);
      });
    return () => {
      cancelled = true;
    };
  }, [client, resolved.scope]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTag.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await client.createTag(resolved.scope, clean);
      setTags(updated);
      setNewTag("");
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "创建标签失败。" : "Could not create tag.");
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = renameValue.trim();
    if (!editingTag || !target || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await client.renameTag(resolved.scope, editingTag, target);
      setTags(updated);
      setEditingTag(null);
      setRenameValue("");
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "重命名标签失败。" : "Could not rename tag.");
    } finally {
      setBusy(false);
    }
  };

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleDelete = async (name: string) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await client.deleteTag(resolved.scope, name);
      setTags(updated);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "删除标签失败。" : "Could not delete tag.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>
            {resolved.team ? `${resolved.team.name} · ` : ""}
            {isZh ? "标签管理" : "Tags"}
          </CardFrameTitle>
          <CardFrameDescription>
            {isZh
              ? "重命名或删除标签会自动同步到该空间内所有带有该标签的任务。"
              : "Renaming or deleting a tag updates every task that uses it in this space."}
          </CardFrameDescription>
        </CardFrameHeader>
        <CardPanel className="space-y-4 p-4">
          <form onSubmit={handleCreate} className="flex gap-2">
            <Input
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              placeholder={isZh ? "新建标签名称…" : "New tag name…"}
              className="flex-1"
            />
            <Button type="submit" variant="primary" size="default" disabled={busy || !newTag.trim()}>
              <Plus className="size-4" />
              {isZh ? "添加" : "Add"}
            </Button>
          </form>

          {!tags ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : tags.length === 0 ? (
            <EmptyState>
              <EmptyHeader>
                <EmptyTitle>{isZh ? "暂无标签" : "No tags yet"}</EmptyTitle>
                <EmptyDescription>
                  {isZh ? "创建一个标签来按模块、优先级或迭代归类任务。" : "Create a tag above to organize tasks."}
                </EmptyDescription>
              </EmptyHeader>
            </EmptyState>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border">
              {tags.map((tag) => (
                <div key={tag.name} className="flex items-center justify-between gap-3 px-4 py-3">
                  {editingTag === tag.name ? (
                    <form onSubmit={handleRename} className="flex flex-1 items-center gap-2">
                      <Input
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        className="flex-1"
                        autoFocus
                      />
                      <Button type="submit" variant="primary" size="xs" disabled={busy || !renameValue.trim()}>
                        {isZh ? "保存" : "Save"}
                      </Button>
                      <Button type="button" variant="ghost" size="xs" onClick={() => setEditingTag(null)}>
                        {isZh ? "取消" : "Cancel"}
                      </Button>
                    </form>
                  ) : (
                    <>
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Tag className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate text-sm font-medium text-foreground">{tag.name}</span>
                        <Badge variant="secondary" size="sm">{tag.count}</Badge>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            setEditingTag(tag.name);
                            setRenameValue(tag.name);
                          }}
                        >
                          <Edit3 className="size-3" />
                          {isZh ? "重命名" : "Rename"}
                        </Button>
                        <Button variant="ghost" size="xs" disabled={busy} onClick={() =>
                            confirmDelete({
                              title: isZh ? `删除标签「${tag.name}」？` : `Delete the tag “${tag.name}”?`,
                              description: isZh
                                ? "所有任务上的这个标签都会去掉，无法恢复。任务本身不受影响。"
                                : "It is taken off every task. This can't be undone. The tasks stay.",
                              onDelete: () => handleDelete(tag.name),
                            })
                          }>
                          <Trash2 className="size-3" />
                          {isZh ? "删除" : "Delete"}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardPanel>
      </CardFrame>
      {confirmDeleteDialog}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /me/archive & /:org/:team/archive                                          */
/* -------------------------------------------------------------------------- */

export function CloudWebArchiveView({
  client,
  orgSlug,
  teamHandle,
  teams,
  onNavigate,
}: {
  client: CloudWebClient;
  orgSlug: string | null;
  teamHandle: string | null;
  teams: CloudWebTeam[];
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const resolved = useMemo(() => resolveScope(orgSlug, teamHandle, teams), [orgSlug, teamHandle, teams]);

  const [search, setSearch] = useState("");
  const [tasks, setTasks] = useState<CloudArchivedTask[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (query: string) => {
      setError(null);
      try {
        const res = await client.listArchived(resolved.scope, { search: query.trim() || undefined });
        setTasks(res.tasks ?? []);
        setTotal(res.total ?? null);
        setNextCursor(res.next ?? null);
      } catch (err) {
        setError(err instanceof CloudWebApiError ? err.message : isZh ? "加载归档列表失败。" : "Could not load archive.");
        setTasks([]);
      }
    },
    [client, isZh, resolved.scope],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(search);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [load, search]);

  const handleRestore = async (task: CloudArchivedTask) => {
    setRestoringId(task.id);
    setError(null);
    try {
      await client.unarchiveTask(task.id);
      setTasks((prev) => prev?.filter((item) => item.id !== task.id) ?? null);
    } catch {
      setError(isZh ? "恢复任务失败。" : "Could not restore task.");
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <SearchInput
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={
          total && !search.trim()
            ? isZh
              ? `搜索 ${total} 条已归档任务…`
              : `Search ${total} archived tasks…`
            : isZh
              ? "搜索已归档任务…"
              : "Search archived tasks…"
        }
      />

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!tasks ? (
        <CardFrame>
          <CardPanel className="space-y-3 p-5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </CardPanel>
        </CardFrame>
      ) : tasks.length === 0 ? (
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{search.trim() ? (isZh ? "未找到匹配的归档任务" : "No matches") : isZh ? "归档箱为空" : "Archive is empty"}</EmptyTitle>
            <EmptyDescription>
              {isZh
                ? "完成或取消超过两周的任务会自动移入归档，随时可在这里检索或恢复。"
                : "Tasks done or canceled for over two weeks automatically move here and can be restored anytime."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      ) : (
        <CardFrame>
          <CardFrameHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Archive className="size-4 text-muted-foreground" />
                <CardFrameTitle>{isZh ? "已归档任务" : "Archived tasks"}</CardFrameTitle>
              </div>
              {total !== null && <Badge variant="outline" size="sm">{total}</Badge>}
            </div>
          </CardFrameHeader>
          <CardPanel className="divide-y divide-border p-1">
            {tasks.map((task) => {
              const title = task.title || task.name || task.ref || task.id;
              const target = task.ref ? `/p/${encodeURIComponent(task.ref)}` : `/p/${encodeURIComponent(task.id)}`;
              return (
                <div key={task.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto sm:h-auto max-w-full justify-start px-0 py-0 text-left font-medium"
                      onClick={() => onNavigate(target)}
                    >
                      {task.ref && <span className="mr-2 font-mono text-xs text-muted-foreground">{task.ref}</span>}
                      <span className="truncate text-sm text-foreground">{title}</span>
                    </Button>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {task.doneAt ? `${isZh ? "完成于 " : "Done "}${formatDate(task.doneAt, isZh)}` : ""}
                      {task.canceledAt ? `${isZh ? "取消于 " : "Canceled "}${formatDate(task.canceledAt, isZh)}` : ""}
                      {task.archivedAt ? ` · ${isZh ? "归档于 " : "Archived "}${formatDate(task.archivedAt, isZh)}` : ""}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={restoringId === task.id}
                    onClick={() => void handleRestore(task)}
                  >
                    <RotateCcw className="size-3" />
                    {isZh ? "恢复" : "Restore"}
                  </Button>
                </div>
              );
            })}
          </CardPanel>
        </CardFrame>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const res = await client.listArchived(resolved.scope, {
                search: search.trim() || undefined,
                before: nextCursor,
              });
              setTasks((prev) => [...(prev ?? []), ...(res.tasks ?? [])]);
              setNextCursor(res.next ?? null);
            }}
          >
            {isZh ? "加载更多" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /activity-log                                                              */
/* -------------------------------------------------------------------------- */

function describeActivity(act: CloudActivity, isZh: boolean): string {
  const actor = act.agent ? `${act.agent.name}${act.actor ? ` (${act.actor.name})` : ""}` : act.actor?.name ?? (isZh ? "系统" : "System");
  const target = act.data.name || act.data.ref || (isZh ? "任务" : "task");
  switch (act.kind) {
    case "created":
      return isZh ? `${actor} 创建了「${target}」` : `${actor} created "${target}"`;
    case "status_changed": {
      if (act.data.to === "canceled") return isZh ? `${actor} 取消了「${target}」` : `${actor} canceled "${target}"`;
      const to = taskStatusLabel(String(act.data.to ?? ""), isZh);
      return isZh ? `${actor} 将「${target}」状态改为${to}` : `${actor} moved "${target}" to ${to}`;
    }
    case "commented":
      return isZh ? `${actor} 评论了「${target}」` : `${actor} commented on "${target}"`;
    case "work_started":
      return isZh ? `${actor} 开始处理「${target}」` : `${actor} started working on "${target}"`;
    case "work_finished":
      return isZh ? `${actor} 完成了「${target}」的阶段交付` : `${actor} finished work on "${target}"`;
    case "asked":
      return isZh ? `${actor} 在「${target}」发起了待你处理` : `${actor} asked for input on "${target}"`;
    default:
      return isZh ? `${actor} 更新了「${target}」` : `${actor} updated "${target}"`;
  }
}

export function CloudWebActivityLogView({
  client,
  onNavigate,
}: {
  client: CloudWebClient;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [filter, setFilter] = useState<"all" | "mcp" | "app">("all");
  const [activities, setActivities] = useState<CloudActivity[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setActivities(null);
    client
      .listActivityLog({ via: filter === "all" ? undefined : filter })
      .then((res) => {
        if (!cancelled) {
          setActivities(res.activities ?? []);
          setHasMore(Boolean(res.more));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setActivities([]);
          setHasMore(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, filter]);

  const handleLoadMore = async () => {
    if (!activities?.length || loadingMore) return;
    const before = activities[activities.length - 1]?.createdAt;
    setLoadingMore(true);
    try {
      const res = await client.listActivityLog({
        via: filter === "all" ? undefined : filter,
        before,
      });
      setActivities((prev) => [...(prev ?? []), ...(res.activities ?? [])]);
      setHasMore(Boolean(res.more));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex items-center justify-between gap-3">
        <SegmentedControl>
          <SegmentedControlItem aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
            {isZh ? "全部动态" : "All"}
          </SegmentedControlItem>
          <SegmentedControlItem aria-pressed={filter === "mcp"} onClick={() => setFilter("mcp")}>
            {isZh ? "AI 代理" : "AI agents"}
          </SegmentedControlItem>
          <SegmentedControlItem aria-pressed={filter === "app"} onClick={() => setFilter("app")}>
            {isZh ? "团队成员" : "People"}
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      {!activities ? (
        <CardFrame>
          <CardPanel className="space-y-3 p-5">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </CardPanel>
        </CardFrame>
      ) : activities.length === 0 ? (
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{isZh ? "暂无动态记录" : "No activity yet"}</EmptyTitle>
            <EmptyDescription>
              {isZh
                ? "你、团队成员以及 AI 代理通过 MCP 执行的变更都会按时间记录在这里。"
                : "Changes made by people and AI agents over MCP appear here chronologically."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      ) : (
        <CardFrame>
          <CardFrameHeader>
            <div className="flex items-center gap-2">
              <ActivityIcon className="size-4 text-muted-foreground" />
              <CardFrameTitle>{isZh ? "活动日志" : "Activity log"}</CardFrameTitle>
            </div>
          </CardFrameHeader>
          <CardPanel className="divide-y divide-border p-1">
            {activities.map((act) => {
              const targetRef = act.data.ref || act.taskId;
              return (
                <div key={act.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-foreground">{describeActivity(act, isZh)}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>{formatDateTime(act.createdAt, isZh)}</span>
                      {act.via === "mcp" && <Badge variant="outline" size="sm">MCP</Badge>}
                      {act.data.ref && <span className="font-mono">{act.data.ref}</span>}
                    </div>
                  </div>
                  {targetRef && (
                    <Button variant="ghost" size="xs" onClick={() => onNavigate(`/p/${encodeURIComponent(targetRef)}`)}>
                      {isZh ? "查看" : "Open"}
                    </Button>
                  )}
                </div>
              );
            })}
          </CardPanel>
        </CardFrame>
      )}

      {hasMore && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void handleLoadMore()}>
            {loadingMore ? (isZh ? "加载中…" : "Loading…") : isZh ? "加载更早动态" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}
