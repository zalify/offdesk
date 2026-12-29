/**
 * Projects and Artifacts for someone signed in to an Offdesk account with no computer of
 * their own, read from Cloud: the projects they were invited to, each with its tasks, docs
 * and people, and every doc of those projects as Artifacts. A project's chats and the files
 * its AI employees make stay on the computer of the person who runs them.
 */
import { useMemo, useState } from "react";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileText, Send } from "lucide-react";
import type { CloudDocSummary, CloudTaskItem, CloudTaskList } from "@offdesk/shared";

import type { CloudClient } from "@/lib/cloudClient";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { isTaskEnded, taskStatusLabel } from "@/lib/taskStatus";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  HtmlContent,
  IconButton,
  ListAvatar,
  NavRow,
  NoticeBanner,
  NoticeBannerAction,
  SegmentedControl,
  SegmentedControlItem,
  Textarea,
} from "@/components/odk-ui";
import { TaskStatusIcon } from "@/components/PrecisionTaskListParts.web";
import { WorkspaceSquareLogo } from "@/components/PrecisionWorkspaceLogo.web";

/** What a row opens: a task or a doc, with what the list already knows of it. */
export interface AccountItemRef {
  id: string;
  kind: "task" | "doc";
  title: string;
  teamId: string | null;
}

const copy = (isZh: boolean) => ({
  back: isZh ? "返回" : "Back",
  loadFailed: isZh ? "连不上 Offdesk，检查网络后再试" : "Can’t reach Offdesk. Check the connection and try again.",
  retry: isZh ? "重试" : "Try again",
  retrying: isZh ? "重试中…" : "Trying…",
  noProjects: isZh ? "还没有加入任何项目" : "You are not in any project yet",
  noProjectsWhy: isZh
    ? "接受别人的邀请后，项目会出现在这里。"
    : "Projects show up here once you accept someone’s invitation.",
  openTasks: (n: number) => (isZh ? `${n} 个待办` : `${n} open`),
  tasks: isZh ? "任务" : "Tasks",
  docs: isZh ? "文档" : "Docs",
  people: isZh ? "成员" : "People",
  noTasks: isZh ? "这个项目还没有任务" : "No tasks in this project yet",
  noDocs: isZh ? "这个项目还没有文档" : "No docs in this project yet",
  ended: isZh ? "已结束的任务" : "Ended",
  staysThere: isZh
    ? "项目里的对话和 AI 员工做出来的文件留在对方的电脑上，这里看不到。"
    : "The project’s chats and the files its AI employees make stay on the other person’s computer.",
  noArtifacts: isZh ? "还没有产出" : "No artifacts yet",
  noArtifactsWhy: isZh
    ? "你所在项目里的文档会出现在这里。"
    : "The docs of the projects you are in show up here.",
  comments: isZh ? "评论" : "Comments",
  noComments: isZh ? "还没有评论" : "No comments yet",
  writeComment: isZh ? "写评论…" : "Write a comment…",
  send: isZh ? "发送" : "Send",
  sending: isZh ? "发送中…" : "Sending…",
  sendFailed: isZh ? "没发出去，请再试一次" : "It didn’t send. Try again.",
  markDone: isZh ? "标为完成" : "Mark done",
  reopen: isZh ? "重新打开" : "Reopen",
  saving: isZh ? "保存中…" : "Saving…",
  noBody: isZh ? "没有正文" : "Nothing written here",
  role: (role: string | null | undefined) =>
    role === "owner" ? (isZh ? "所有者" : "Owner") : role === "admin" ? (isZh ? "管理员" : "Admin") : isZh ? "成员" : "Member",
});

function useTeams(client: CloudClient, baseUrl: string) {
  return useQuery(
    {
      queryKey: odkQueryKeys.accountTeams(baseUrl),
      queryFn: async () => (await client.fetchTeamsAndLists()).filter((list) => list.kind === "team"),
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    },
    odkQueryClient,
  );
}

function LoadFailed({ isZh, actionKey, onRetry }: { isZh: boolean; actionKey: string; onRetry: () => unknown }) {
  const t = copy(isZh);
  return (
    <NoticeBanner
      tone="danger"
      title={t.loadFailed}
      actions={
        <NoticeBannerAction actionKey={actionKey} onAction={onRetry} runningLabel={t.retrying} disableWhenDone={false}>
          {t.retry}
        </NoticeBannerAction>
      }
    />
  );
}

/** A screen over the four pages: a back button, a title, and its own scroll. */
function Screen({
  title,
  subtitle,
  isZh,
  onBack,
  testId,
  footer,
  children,
}: {
  title: string;
  subtitle?: string | null;
  isZh: boolean;
  onBack: () => void;
  testId: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-dvh w-full flex-col bg-background font-sans text-foreground" data-testid={testId}>
      <header className="flex shrink-0 items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+12px)] pb-2">
        <IconButton variant="ghost" aria-label={copy(isZh).back} onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="m-0 truncate text-row font-semibold text-foreground">{title}</h1>
          {subtitle ? <span className="truncate text-sub text-muted-foreground">{subtitle}</span> : null}
        </div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4">{children}</main>
      {footer ? (
        <footer className="shrink-0 border-t px-3 pt-2 pb-[max(10px,env(safe-area-inset-bottom))]">{footer}</footer>
      ) : null}
    </div>
  );
}

/** The Projects page: the projects (Cloud teams) the person is in. */
export function AccountProjectList({
  client,
  baseUrl,
  isZh,
  onOpen,
}: {
  client: CloudClient;
  baseUrl: string;
  isZh: boolean;
  onOpen: (team: CloudTaskList) => void;
}) {
  const t = copy(isZh);
  const teamsQuery = useTeams(client, baseUrl);
  const teams = teamsQuery.data ?? [];
  if (teamsQuery.isError && teams.length === 0) {
    return <LoadFailed isZh={isZh} actionKey="account:reload-projects" onRetry={() => teamsQuery.refetch()} />;
  }
  if (teamsQuery.isSuccess && teams.length === 0) {
    return (
      <EmptyState data-testid="account-no-projects">
        <EmptyHeader>
          <EmptyTitle>{t.noProjects}</EmptyTitle>
          <EmptyDescription>{t.noProjectsWhy}</EmptyDescription>
        </EmptyHeader>
      </EmptyState>
    );
  }
  if (teams.length === 0) return null;
  return (
    <CardFrame data-testid="account-projects">
      <CardPanel className="divide-y divide-border p-1">
        {teams.map((team) => (
          <NavRow
            key={team.id}
            data-testid={`account-project-${team.id}`}
            leading={<WorkspaceSquareLogo kind="space" name={team.name} logo={team.logo ?? null} size="sm" initial />}
            trailing={
              team.openCount > 0 ? (
                <Badge variant="secondary" size="sm">{t.openTasks(team.openCount)}</Badge>
              ) : undefined
            }
            onClick={() => onOpen(team)}
          >
            <span className="flex min-w-0 flex-col py-1 text-left">
              <span className="truncate text-row font-medium text-foreground">{team.name}</span>
              {team.org?.name && team.org.name !== team.name ? (
                <span className="truncate text-sub text-muted-foreground">{team.org.name}</span>
              ) : null}
            </span>
          </NavRow>
        ))}
      </CardPanel>
    </CardFrame>
  );
}

function TaskRows({
  tasks,
  isZh,
  onOpen,
}: {
  tasks: CloudTaskItem[];
  isZh: boolean;
  onOpen: (item: AccountItemRef) => void;
}) {
  return (
    <CardFrame>
      <CardPanel className="divide-y divide-border p-1">
        {tasks.map((task) => (
          <NavRow
            key={task.id}
            data-testid={`account-task-${task.id}`}
            leading={<TaskStatusIcon status={task.status} />}
            onClick={() => onOpen({ id: task.id, kind: "task", title: task.title, teamId: task.teamId ?? null })}
          >
            <span className="flex min-w-0 flex-col py-1 text-left">
              <span className="truncate text-row text-foreground">{task.title}</span>
              <span className="truncate text-sub text-muted-foreground">
                {[task.ref, taskStatusLabel(task.status, isZh), task.assigneeName].filter(Boolean).join(" · ")}
              </span>
            </span>
          </NavRow>
        ))}
      </CardPanel>
    </CardFrame>
  );
}

function DocRows({
  docs,
  teamNames,
  isZh,
  onOpen,
}: {
  docs: CloudDocSummary[];
  /** With it, each row says which project the doc is in. */
  teamNames?: ReadonlyMap<string, string>;
  isZh: boolean;
  onOpen: (item: AccountItemRef) => void;
}) {
  const now = Date.now();
  return (
    <CardFrame>
      <CardPanel className="divide-y divide-border p-1">
        {docs.map((doc) => (
          <NavRow
            key={doc.id}
            data-testid={`account-doc-${doc.id}`}
            leading={<FileText className="size-4" />}
            onClick={() => onOpen({ id: doc.id, kind: "doc", title: doc.title, teamId: doc.teamId ?? null })}
          >
            <span className="flex min-w-0 flex-col py-1 text-left">
              <span className="truncate text-row text-foreground">{doc.title}</span>
              <span className="truncate text-sub text-muted-foreground">
                {[
                  doc.teamId ? teamNames?.get(doc.teamId) : null,
                  formatThreadActivityAge(doc.updatedAt, now, isZh),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </NavRow>
        ))}
      </CardPanel>
    </CardFrame>
  );
}

type ProjectTab = "tasks" | "docs" | "people";

/** One project: its tasks, docs and people. */
export function AccountProjectScreen({
  client,
  baseUrl,
  team,
  isZh,
  onBack,
  onOpenItem,
}: {
  client: CloudClient;
  baseUrl: string;
  team: CloudTaskList;
  isZh: boolean;
  onBack: () => void;
  onOpenItem: (item: AccountItemRef) => void;
}) {
  const t = copy(isZh);
  const [tab, setTab] = useState<ProjectTab>("tasks");
  const tasksQuery = useQuery(
    {
      queryKey: odkQueryKeys.accountTeamTasks(baseUrl, team.id),
      queryFn: () => client.fetchTasks(team.id),
      staleTime: 15_000,
      refetchOnWindowFocus: true,
    },
    odkQueryClient,
  );
  const docsQuery = useQuery(
    {
      queryKey: odkQueryKeys.accountTeamDocs(baseUrl, team.id),
      queryFn: () => client.fetchDocs(team.id),
      staleTime: 30_000,
      enabled: tab === "docs",
    },
    odkQueryClient,
  );
  const membersQuery = useQuery(
    {
      queryKey: odkQueryKeys.accountTeamMembers(baseUrl, team.id),
      queryFn: () => client.fetchTeamMembers(team.id),
      staleTime: 60_000,
      enabled: tab === "people",
    },
    odkQueryClient,
  );
  const tasks = tasksQuery.data ?? [];
  const open = tasks.filter((task) => !isTaskEnded(task.status));
  const ended = tasks.filter((task) => isTaskEnded(task.status));
  const docs = docsQuery.data ?? [];
  const members = membersQuery.data ?? [];
  const current = tab === "tasks" ? tasksQuery : tab === "docs" ? docsQuery : membersQuery;
  const tabs: { id: ProjectTab; label: string }[] = [
    { id: "tasks", label: t.tasks },
    { id: "docs", label: t.docs },
    { id: "people", label: t.people },
  ];

  return (
    <Screen
      title={team.name}
      subtitle={team.org?.name && team.org.name !== team.name ? team.org.name : null}
      isZh={isZh}
      onBack={onBack}
      testId="account-project-screen"
    >
      <SegmentedControl size="sm" aria-label={team.name} className="w-full shrink-0">
        {tabs.map((item) => (
          <SegmentedControlItem
            key={item.id}
            aria-pressed={tab === item.id}
            onClick={() => setTab(item.id)}
            className="flex-1 justify-center"
            data-testid={`account-project-tab-${item.id}`}
          >
            {item.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>

      {current.isError && !current.data ? (
        <LoadFailed isZh={isZh} actionKey={`account:reload-project-${tab}`} onRetry={() => current.refetch()} />
      ) : null}

      {tab === "tasks" ? (
        <>
          {open.length > 0 ? <TaskRows tasks={open} isZh={isZh} onOpen={onOpenItem} /> : null}
          {tasksQuery.isSuccess && tasks.length === 0 ? (
            <EmptyState data-testid="account-project-no-tasks">
              <EmptyHeader>
                <EmptyTitle>{t.noTasks}</EmptyTitle>
                <EmptyDescription>{t.staysThere}</EmptyDescription>
              </EmptyHeader>
            </EmptyState>
          ) : null}
          {ended.length > 0 ? (
            <section className="flex flex-col gap-2">
              <h2 className="m-0 px-1 text-sub font-medium text-muted-foreground">{t.ended}</h2>
              <TaskRows tasks={ended} isZh={isZh} onOpen={onOpenItem} />
            </section>
          ) : null}
        </>
      ) : null}

      {tab === "docs" ? (
        <>
          {docs.length > 0 ? <DocRows docs={docs} isZh={isZh} onOpen={onOpenItem} /> : null}
          {docsQuery.isSuccess && docs.length === 0 ? (
            <EmptyState data-testid="account-project-no-docs">
              <EmptyHeader>
                <EmptyTitle>{t.noDocs}</EmptyTitle>
                <EmptyDescription>{t.staysThere}</EmptyDescription>
              </EmptyHeader>
            </EmptyState>
          ) : null}
        </>
      ) : null}

      {tab === "people" && members.length > 0 ? (
        <CardFrame data-testid="account-project-people">
          <CardPanel className="divide-y divide-border p-1">
            {members.map((member) => (
              <div key={member.id} className="flex items-center gap-3 px-2 py-2">
                <ListAvatar size="sm" text={member.name} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-row text-foreground">{member.name}</span>
                  {member.email ? (
                    <span className="truncate text-sub text-muted-foreground">{member.email}</span>
                  ) : null}
                </span>
                <Badge variant="secondary" size="sm">{t.role(member.role)}</Badge>
              </div>
            ))}
          </CardPanel>
        </CardFrame>
      ) : null}
    </Screen>
  );
}

/** A task or a doc: what it says, and the comments under it. */
export function AccountItemScreen({
  client,
  baseUrl,
  item,
  isZh,
  onBack,
}: {
  client: CloudClient;
  baseUrl: string;
  item: AccountItemRef;
  isZh: boolean;
  onBack: () => void;
}) {
  const t = copy(isZh);
  const [draft, setDraft] = useState("");
  const fullQuery = useQuery(
    { queryKey: odkQueryKeys.accountItem(baseUrl, item.id), queryFn: () => client.fetchFullDoc(item.id), staleTime: 15_000 },
    odkQueryClient,
  );
  const commentsQuery = useQuery(
    {
      queryKey: odkQueryKeys.accountItemComments(baseUrl, item.id),
      queryFn: () => client.listComments(item.id),
      staleTime: 15_000,
      refetchOnWindowFocus: true,
    },
    odkQueryClient,
  );
  // A task's status comes with its project's list
  const tasksQuery = useQuery(
    {
      queryKey: odkQueryKeys.accountTeamTasks(baseUrl, item.teamId ?? "personal"),
      queryFn: () => client.fetchTasks(item.teamId ?? undefined),
      staleTime: 15_000,
      enabled: item.kind === "task",
    },
    odkQueryClient,
  );
  const task = item.kind === "task" ? (tasksQuery.data ?? []).find((row) => row.id === item.id) ?? null : null;

  const send = useMutation(
    {
      mutationFn: (body: string) => client.addComment(item.id, body),
      onSuccess: () => {
        setDraft("");
        void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.accountItemComments(baseUrl, item.id) });
      },
    },
    odkQueryClient,
  );
  const setStatus = useMutation(
    {
      mutationFn: (done: boolean) =>
        client.updateTask(item.id, { status: done ? "done" : "not-started", teamId: item.teamId }),
      onSuccess: () => odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.account(baseUrl) }),
    },
    odkQueryClient,
  );

  const full = fullQuery.data ?? null;
  const html = useMemo(() => (full?.content ? renderSafeMarkdownHtml(full.content) : ""), [full?.content]);
  const comments = commentsQuery.data ?? [];
  const now = Date.now();
  const text = draft.trim();

  return (
    <Screen
      title={full?.title || item.title}
      subtitle={[full?.ref, task ? taskStatusLabel(task.status, isZh) : null].filter(Boolean).join(" · ") || null}
      isZh={isZh}
      onBack={onBack}
      testId="account-item-screen"
      footer={
        <div className="flex items-end gap-2">
          <Textarea
            size="sm"
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t.writeComment}
            aria-label={t.comments}
            data-testid="account-item-comment-input"
          />
          <Button
            variant="primary"
            disabled={!text || send.isPending}
            onClick={() => send.mutate(text)}
            data-testid="account-item-comment-send"
          >
            <Send aria-hidden="true" />
            <span>{send.isPending ? t.sending : t.send}</span>
          </Button>
        </div>
      }
    >
      {fullQuery.isError && !full ? (
        <LoadFailed isZh={isZh} actionKey="account:reload-item" onRetry={() => fullQuery.refetch()} />
      ) : null}
      {task ? (
        <Button
          variant="outline"
          disabled={setStatus.isPending}
          onClick={() => setStatus.mutate(!isTaskEnded(task.status))}
          data-testid="account-item-toggle-done"
        >
          {setStatus.isPending ? t.saving : isTaskEnded(task.status) ? t.reopen : t.markDone}
        </Button>
      ) : null}
      {full ? (
        <CardFrame>
          <CardPanel>
            {html ? (
              <HtmlContent className="odk-md text-body text-foreground" html={html} data-testid="account-item-body" />
            ) : (
              <p className="m-0 text-sub text-muted-foreground">{t.noBody}</p>
            )}
          </CardPanel>
        </CardFrame>
      ) : null}
      <section className="flex flex-col gap-2" data-testid="account-item-comments">
        <h2 className="m-0 px-1 text-sub font-medium text-muted-foreground">{t.comments}</h2>
        {send.isError ? <p className="m-0 px-1 text-sub text-destructive-foreground">{t.sendFailed}</p> : null}
        {comments.length === 0 && commentsQuery.isSuccess ? (
          <p className="m-0 px-1 text-sub text-muted-foreground">{t.noComments}</p>
        ) : null}
        {comments.length > 0 ? (
          <CardFrame>
            <CardPanel className="flex flex-col divide-y divide-border p-1">
              {comments.map((comment) => (
                <div key={comment.id} className="flex flex-col gap-1 px-2 py-2">
                  <span className="text-sub text-muted-foreground">
                    {[comment.authorName, formatThreadActivityAge(comment.createdAt, now, isZh)].filter(Boolean).join(" · ")}
                  </span>
                  <HtmlContent className="odk-md text-body text-foreground" html={renderSafeMarkdownHtml(comment.body)} />
                </div>
              ))}
            </CardPanel>
          </CardFrame>
        ) : null}
      </section>
    </Screen>
  );
}

/** The Artifacts page: every doc of the projects the person is in, newest first. */
export function AccountArtifactList({
  client,
  baseUrl,
  isZh,
  onOpenItem,
}: {
  client: CloudClient;
  baseUrl: string;
  isZh: boolean;
  onOpenItem: (item: AccountItemRef) => void;
}) {
  const t = copy(isZh);
  const teamsQuery = useTeams(client, baseUrl);
  const teams = teamsQuery.data ?? [];
  const docQueries = useQueries(
    {
      queries: teams.map((team) => ({
        queryKey: odkQueryKeys.accountTeamDocs(baseUrl, team.id),
        queryFn: () => client.fetchDocs(team.id),
        staleTime: 30_000,
      })),
    },
    odkQueryClient,
  );
  const teamNames = useMemo(() => new Map(teams.map((team) => [team.id, team.name])), [teams]);
  const docs = docQueries
    .flatMap((query) => query.data ?? [])
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const settled = teamsQuery.isSuccess && docQueries.every((query) => !query.isPending);
  const failed = teamsQuery.isError || (docQueries.length > 0 && docQueries.every((query) => query.isError));

  if (failed && docs.length === 0) {
    return (
      <LoadFailed
        isZh={isZh}
        actionKey="account:reload-artifacts"
        onRetry={() => odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.account(baseUrl) })}
      />
    );
  }
  if (settled && docs.length === 0) {
    return (
      <EmptyState data-testid="account-no-artifacts">
        <EmptyHeader>
          <EmptyTitle>{t.noArtifacts}</EmptyTitle>
          <EmptyDescription>{`${t.noArtifactsWhy} ${t.staysThere}`}</EmptyDescription>
        </EmptyHeader>
      </EmptyState>
    );
  }
  if (docs.length === 0) return null;
  return (
    <div data-testid="account-artifacts">
      <DocRows docs={docs} teamNames={teamNames} isZh={isZh} onOpen={onOpenItem} />
    </div>
  );
}
