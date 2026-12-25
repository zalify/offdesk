import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  ExternalLink,
  Palette,
  Plus,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CloudWebApiError,
  type CloudDesignSystemDetail,
  type CloudDesignSystemSummary,
  type CloudHubRun,
  type CloudNeedsYouItem,
  type CloudWebClient,
  type CloudWebTeam,
} from "@/lib/cloudWebApi";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { handleCloudWebMarkdownClick } from "@/lib/cloudDeepLinks";
import { useI18n } from "@/lib/i18n";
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
  FileInput,
  Skeleton,
  StatusDot,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Textarea,
  HtmlContent,
  useConfirmDelete,
} from "@/components/odk-ui";

const PROSE_CLASS =
  "odk-md max-w-none space-y-2.5 text-sm leading-relaxed text-foreground [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_p]:my-2 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs";

function canManageRole(role: string | null | undefined): boolean {
  return Boolean(role && /\b(owner|admin)\b/.test(role));
}

function findTeam(teams: CloudWebTeam[], orgSlug: string, teamHandle: string): CloudWebTeam | null {
  return (
    teams.find(
      (t) =>
        (t.org?.slug?.toLowerCase() === orgSlug || !t.org) &&
        (t.handle?.toLowerCase() === teamHandle || t.slug.toLowerCase() === teamHandle),
    ) ?? null
  );
}

/* -------------------------------------------------------------------------- */
/* /:org/:team/design-systems                                                 */
/* -------------------------------------------------------------------------- */

export function CloudWebDesignSystemsView({
  client,
  orgSlug,
  teamHandle,
  teams,
  onNavigate,
}: {
  client: CloudWebClient;
  orgSlug: string;
  teamHandle: string;
  teams: CloudWebTeam[];
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const team = useMemo(() => findTeam(teams, orgSlug, teamHandle), [orgSlug, teamHandle, teams]);
  const manage = canManageRole(team?.role);
  const base = `/${orgSlug}/${teamHandle}/design-systems`;

  const [systems, setSystems] = useState<CloudDesignSystemSummary[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!team) return;
    let cancelled = false;
    client
      .listDesignSystems(team.id)
      .then((list) => {
        if (!cancelled) setSystems(list);
      })
      .catch(() => {
        if (!cancelled) setSystems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [client, team]);

  if (!team) {
    return (
      <div className="mx-auto max-w-3xl">
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{isZh ? "未找到这个 Space" : "Space not found"}</EmptyTitle>
            <EmptyDescription>{isZh ? "请先从左侧切换器选择一个 Space。" : "Select a valid space from the switcher."}</EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      </div>
    );
  }

  const handleImportZip = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const created = await client.importDesignSystem(team.id, file);
      onNavigate(`${base}/${created.id}`);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "导入设计系统压缩包失败。" : "Could not import design system zip.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="m-0 text-lg font-semibold text-foreground">
            {team.name} · {isZh ? "设计系统" : "Design systems"}
          </h2>
          <p className="mt-1 mb-0 text-xs text-muted-foreground">
            {isZh
              ? "上传品牌规范与 Token 压缩包，供 AI 在画布与界面原型中自动遵循。"
              : "Import brand books and tokens so AI canvases follow your design language."}
          </p>
        </div>
        {manage && (
          <div>
            <FileInput
              inputRef={fileRef}
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void handleImportZip(file);
              }}
            />
            <Button variant="primary" size="sm" disabled={uploading} onClick={() => fileRef.current?.click()}>
              <Upload className="size-3.5" />
              {uploading ? (isZh ? "导入中…" : "Importing…") : isZh ? "导入 .zip" : "Import .zip"}
            </Button>
          </div>
        )}
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!systems ? (
        <CardFrame>
          <CardPanel className="space-y-3 p-5">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </CardPanel>
        </CardFrame>
      ) : systems.length === 0 ? (
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{isZh ? "暂无设计系统" : "No design systems yet"}</EmptyTitle>
            <EmptyDescription>
              {isZh ? "导入包含配色、字体与组件预览的 zip 包即可开始使用。" : "Import a zip bundle with tokens and components to get started."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {systems.map((sys) => (
            <CardFrame key={sys.id}>
              <CardPanel className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Palette className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate text-sm font-semibold text-foreground">{sys.name}</span>
                    {sys.default && <Badge variant="success" size="sm">{isZh ? "默认" : "Default"}</Badge>}
                    <Badge variant="outline" size="sm">v{sys.version}</Badge>
                  </div>
                  {sys.description && (
                    <p className="mt-1 mb-0 truncate text-xs text-muted-foreground">{sys.description}</p>
                  )}
                  <div className="mt-1 text-xs text-muted-foreground">
                    {[
                      sys.counts.colors ? `${sys.counts.colors} ${isZh ? "色板" : "colors"}` : null,
                      sys.counts.textStyles ? `${sys.counts.textStyles} ${isZh ? "字阶" : "text styles"}` : null,
                      sys.counts.components ? `${sys.counts.components} ${isZh ? "组件" : "components"}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {sys.palette && sys.palette.length > 0 && (
                    <div className="flex overflow-hidden rounded-md border border-border">
                      {sys.palette.slice(0, 6).map((hex, i) => (
                        <span key={i} className="block size-5" style={{ backgroundColor: hex }} />
                      ))}
                    </div>
                  )}
                  <Button variant="outline" size="xs" onClick={() => onNavigate(`${base}/${sys.id}`)}>
                    {isZh ? "查看详情" : "Inspect"}
                  </Button>
                </div>
              </CardPanel>
            </CardFrame>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /:org/:team/design-systems/:id                                             */
/* -------------------------------------------------------------------------- */

export function CloudWebDesignSystemDetailView({
  client,
  orgSlug,
  teamHandle,
  systemId,
  teams,
  onNavigate,
}: {
  client: CloudWebClient;
  orgSlug: string;
  teamHandle: string;
  systemId: string;
  teams: CloudWebTeam[];
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const team = useMemo(() => findTeam(teams, orgSlug, teamHandle), [orgSlug, teamHandle, teams]);
  const manage = canManageRole(team?.role);
  const base = `/${orgSlug}/${teamHandle}/design-systems`;

  const [system, setSystem] = useState<CloudDesignSystemDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    client
      .getDesignSystem(systemId)
      .then((res) => {
        if (!cancelled) setSystem(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof CloudWebApiError ? err.message : isZh ? "加载设计系统详情失败。" : "Could not load design system.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, isZh, systemId]);

  const readmeHtml = useMemo(
    () => (system?.readme ? renderSafeMarkdownHtml(system.readme) : ""),
    [system?.readme],
  );

  const handleSetDefault = async () => {
    if (!system || busy) return;
    setBusy(true);
    try {
      const updated = await client.updateDesignSystem(system.id, { default: true });
      setSystem(updated);
    } finally {
      setBusy(false);
    }
  };

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleDelete = async () => {
    if (!system || busy) return;
    setBusy(true);
    try {
      await client.deleteDesignSystem(system.id);
      onNavigate(base);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => onNavigate(base)}>
          <ArrowLeft className="size-3.5" />
          {isZh ? "返回设计系统列表" : "All design systems"}
        </Button>
        {manage && system && (
          <div className="flex items-center gap-2">
            {!system.default && (
              <Button variant="outline" size="xs" disabled={busy} onClick={() => void handleSetDefault()}>
                <Star className="size-3" />
                {isZh ? "设为空间默认" : "Set default"}
              </Button>
            )}
            <Button variant="outline" size="xs" disabled={busy} onClick={() =>
                confirmDelete({
                  title: isZh ? `删除设计系统「${system.name}」？` : `Delete the design system “${system.name}”?`,
                  onDelete: handleDelete,
                })
              }>
              <Trash2 className="size-3" />
              {isZh ? "删除" : "Delete"}
            </Button>
          </div>
        )}
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!system ? (
        <CardFrame>
          <CardPanel className="space-y-4 p-6">
            <Skeleton className="h-8 w-1/3" />
            <Skeleton className="h-32 w-full" />
          </CardPanel>
        </CardFrame>
      ) : (
        <CardFrame>
          <CardFrameHeader>
            <div className="flex flex-wrap items-center gap-2">
              <CardFrameTitle className="text-xl">{system.name}</CardFrameTitle>
              {system.default && <Badge variant="success" size="sm">{isZh ? "默认" : "Default"}</Badge>}
              <Badge variant="outline" size="sm">v{system.version}</Badge>
            </div>
            {system.description && <CardFrameDescription>{system.description}</CardFrameDescription>}
          </CardFrameHeader>
          <CardPanel className="p-5">
            <Tabs defaultValue="guide">
              <TabsList className="mb-4">
                <TabsTab value="guide">{isZh ? "规范说明" : "Brand book"}</TabsTab>
                <TabsTab value="colors">{isZh ? "色彩 Token" : "Colors"}</TabsTab>
                <TabsTab value="components">{isZh ? "组件预览" : "Components"}</TabsTab>
              </TabsList>

              <TabsPanel value="guide">
                {readmeHtml ? (
                  <HtmlContent
                    className={PROSE_CLASS}
                    onClick={(e) => handleCloudWebMarkdownClick(e, onNavigate)}
                    html={readmeHtml}
                  />
                ) : (
                  <p className="m-0 text-xs text-muted-foreground">{isZh ? "暂无规范文档。" : "No brand book README."}</p>
                )}
              </TabsPanel>

              <TabsPanel value="colors">
                {system.tokens?.colors && system.tokens.colors.length > 0 ? (
                  <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                    {system.tokens.colors.map((c) => {
                      const firstVal = Object.values(c.value)[0] ?? "#888888";
                      return (
                        <div key={c.name} className="flex items-center gap-3 rounded-lg border border-border p-3">
                          <span className="size-8 shrink-0 rounded-md border border-border" style={{ backgroundColor: firstVal }} />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-foreground">{c.name}</div>
                            <div className="truncate font-mono text-[11px] text-muted-foreground">{firstVal}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="m-0 text-xs text-muted-foreground">{isZh ? "未解析到色彩 Token。" : "No color tokens found."}</p>
                )}
              </TabsPanel>

              <TabsPanel value="components">
                {system.components.length > 0 ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    {system.components.map((comp) => (
                      <div key={comp.name} className="overflow-hidden rounded-xl border border-border">
                        <div className="border-b border-border bg-muted/40 px-3.5 py-2.5">
                          <div className="text-xs font-semibold text-foreground">{comp.name}</div>
                          {comp.summary && <div className="text-[11px] text-muted-foreground">{comp.summary}</div>}
                        </div>
                        {comp.preview && (
                          <iframe
                            src={comp.preview}
                            title={comp.name}
                            sandbox="allow-scripts"
                            className="block w-full border-0 bg-white"
                            style={{ height: Math.min(Math.max(comp.height ?? 240, 160), 420) }}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="m-0 text-xs text-muted-foreground">{isZh ? "暂无组件预览。" : "No component previews."}</p>
                )}
              </TabsPanel>
            </Tabs>
          </CardPanel>
        </CardFrame>
      )}
      {confirmDeleteDialog}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /agents/:key                                                               */
/* -------------------------------------------------------------------------- */

export function CloudWebAgentDetailView({
  client,
  agentKey,
  needsYou,
  onNavigate,
  onRefresh,
}: {
  client: CloudWebClient;
  agentKey: string;
  needsYou: CloudNeedsYouItem[];
  onNavigate: (path: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [runs, setRuns] = useState<CloudHubRun[] | null>(null);
  const [prompt, setPrompt] = useState("");
  const [creating, setCreating] = useState(false);
  const [createdNotice, setCreatedNotice] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    const list = await client.listHubRuns().catch(() => []);
    setRuns(list);
  }, [client]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const displayName = useMemo(() => {
    if (agentKey.startsWith("hub:")) {
      const parts = agentKey.split(":");
      return parts[3] || "Agent";
    }
    return agentKey;
  }, [agentKey]);

  const matchingRuns = useMemo(() => {
    const lower = displayName.toLowerCase();
    return (runs ?? []).filter((r) => {
      const rk = `hub:${r.bridgeId ?? ""}:${r.machine?.id ?? ""}:${r.agent ?? ""}`;
      return rk === agentKey || (r.agent ?? "").toLowerCase() === lower;
    });
  }, [agentKey, displayName, runs]);

  const activeRuns = matchingRuns.filter((r) => !r.endedAt);
  const recentRuns = matchingRuns.filter((r) => Boolean(r.endedAt)).slice(0, 8);
  const waitingForThisAgent = needsYou.filter(
    (item) => (item.agent ?? "").toLowerCase().includes(displayName.toLowerCase()),
  );

  const handleAssignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = prompt.trim();
    if (!clean || creating) return;
    setCreating(true);
    setCreatedNotice(null);
    try {
      const [first, ...rest] = clean.split("\n");
      const task = await client.createTask({
        title: first.trim(),
        description: rest.join("\n").trim() || undefined,
      });
      setPrompt("");
      setCreatedNotice(
        isZh
          ? `已创建任务 ${task.ref ? `${task.ref} · ` : ""}${task.title}`
          : `Created task ${task.ref ? `${task.ref} · ` : ""}${task.title}`,
      );
      await onRefresh();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Button variant="ghost" size="sm" onClick={() => onNavigate("/")}>
        <ArrowLeft className="size-3.5" />
        {isZh ? "返回工作台" : "Back to workspace"}
      </Button>

      <CardFrame>
        <CardPanel className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-center gap-3.5">
            <div className="flex size-11 items-center justify-center rounded-xl border border-border bg-muted/60">
              <Bot className="size-5 text-foreground" />
            </div>
            <div>
              <div className="text-base font-semibold text-foreground">{displayName}</div>
              <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                <StatusDot tone={waitingForThisAgent.length > 0 ? "wa" : activeRuns.length > 0 ? "run" : "idle"} size="xs" />
                <span>
                  {waitingForThisAgent.length > 0
                    ? isZh
                      ? "等待你拍板"
                      : "Waiting on you"
                    : activeRuns.length > 0
                      ? isZh
                        ? "正在执行任务"
                        : "Working"
                      : isZh
                        ? "空闲待命"
                        : "Idle"}
                </span>
                {matchingRuns[0]?.machine?.name && <span>· {matchingRuns[0].machine.name}</span>}
              </div>
            </div>
          </div>
          <Badge variant="outline" size="sm">
            {activeRuns.length} {isZh ? "进行中" : "active"}
          </Badge>
        </CardPanel>
      </CardFrame>

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{isZh ? "派发新任务" : "Assign new work"}</CardFrameTitle>
          <CardFrameDescription>
            {isZh ? "第一行作为任务标题，其余内容作为详细上下文。" : "First line becomes the task title; remaining lines become details."}
          </CardFrameDescription>
        </CardFrameHeader>
        <CardPanel className="space-y-3 p-4">
          {createdNotice && (
            <Alert variant="success">
              <AlertDescription>{createdNotice}</AlertDescription>
            </Alert>
          )}
          <form onSubmit={handleAssignTask} className="space-y-2.5">
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              placeholder={isZh ? "描述你想交给这位 AI 队友完成的事情…" : "Describe what you want this AI teammate to work on…"}
            />
            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={creating || !prompt.trim()}>
                <Plus className="size-3.5" />
                {creating ? (isZh ? "派发中…" : "Creating…") : isZh ? "创建并派发任务" : "Create task"}
              </Button>
            </div>
          </form>
        </CardPanel>
      </CardFrame>

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{isZh ? "正在进行的工作" : "Active runs"}</CardFrameTitle>
        </CardFrameHeader>
        <CardPanel className="divide-y divide-border p-1">
          {!runs ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-12 w-full" />
            </div>
          ) : activeRuns.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              {isZh ? "当前没有正在运行的会话。" : "No active runs right now."}
            </div>
          ) : (
            activeRuns.map((run) => (
              <div key={run.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-foreground">
                    {run.task?.name || run.label || run.cwd || run.id}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[run.machine?.name, run.progress?.current, run.status].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {run.task?.ref && (
                  <Button variant="ghost" size="xs" onClick={() => onNavigate(`/p/${encodeURIComponent(run.task!.ref!)}`)}>
                    <ExternalLink className="size-3" />
                    {run.task.ref}
                  </Button>
                )}
              </div>
            ))
          )}
        </CardPanel>
      </CardFrame>

      {recentRuns.length > 0 && (
        <CardFrame>
          <CardFrameHeader>
            <CardFrameTitle>{isZh ? "近期完成" : "Recently finished"}</CardFrameTitle>
          </CardFrameHeader>
          <CardPanel className="divide-y divide-border p-1">
            {recentRuns.map((run) => (
              <div key={run.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate text-sm text-foreground">{run.task?.name || run.label || run.id}</div>
                  <div className="text-xs text-muted-foreground">{run.machine?.name || run.status}</div>
                </div>
                <Badge variant="secondary" size="sm">{run.status}</Badge>
              </div>
            ))}
          </CardPanel>
        </CardFrame>
      )}
    </div>
  );
}
