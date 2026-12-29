/**
 * The phone app for someone signed in to an Offdesk account with no computer of their
 * own: the same four pages as with a computer, filled from Cloud. Messages has the AI
 * employees other people shared with them (they run on that person's computer) and the
 * invitations waiting for them; Projects has the projects they were invited to and
 * Artifacts those projects' docs (AccountProjects.web.tsx); Computer is where they
 * connect one of their own.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bot, Copy, LogOut, QrCode, UserRound, UsersRound } from "lucide-react";

import {
  clearAccountSession,
  createAccountFetch,
  type AccountSession,
} from "@/lib/accountSession";
import { CloudClient, type CloudMyInvitation } from "@/lib/cloudClient";
import type { CloudTaskList } from "@offdesk/shared";
import { useI18n } from "@/lib/i18n";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { createSharedBotsApi, type SharedBot } from "@/lib/sharedBotsCloudApi";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  IconButton,
  NavRow,
  NoticeBanner,
  NoticeBannerAction,
  StatusDot,
} from "@/components/odk-ui";
import { CloudWebSharedBotView, sharedBotKeys } from "@/components/cloud/CloudWebSharedBotViews.web";
import {
  AccountArtifactList,
  AccountItemScreen,
  AccountProjectList,
  AccountProjectScreen,
  type AccountItemRef,
} from "./AccountProjects.web";
import { MAIN_NAV_ITEMS, MainNavButton, type MainNavItem } from "@/components/PrecisionMainNav.web";

type Page = MainNavItem["id"] | "account";

const copy = (isZh: boolean) => ({
  title: (page: Page) =>
    page === "account"
      ? isZh ? "账号" : "Account"
      : (() => {
          const item = MAIN_NAV_ITEMS.find((i) => i.id === page);
          return item ? (isZh ? item.zh : item.en) : "";
        })(),
  account: isZh ? "账号" : "Account",
  back: isZh ? "返回" : "Back",
  shared: isZh ? "分享给我的 AI 员工" : "AI employees shared with me",
  from: (name: string) => (isZh ? `${name} 分享` : `From ${name}`),
  paused: isZh ? "已暂停" : "Paused",
  online: isZh ? "在线" : "Online",
  offline: isZh ? "离线" : "Offline",
  invited: (inv: CloudMyInvitation) =>
    isZh ? `${inv.inviter} 邀请你加入 ${inv.team}` : `${inv.inviter} invited you to join ${inv.team}`,
  invitedWhy: isZh
    ? "加入后，就能看到这个项目的任务和文档，用对方分享给你的 AI 员工。"
    : "Once you join, you see the project’s tasks and docs and can use the AI employees they share with you.",
  accept: isZh ? "接受邀请" : "Accept",
  accepting: isZh ? "加入中…" : "Joining…",
  decline: isZh ? "暂不加入" : "Not now",
  noneTitle: isZh ? "还没有人给你分享 AI 员工" : "Nobody has shared an AI employee with you yet",
  noneWhy: (email: string | null) =>
    email
      ? isZh
        ? `请对方在项目成员里把 AI 员工开给你，用的是这个邮箱：${email}`
        : `Ask them to give you an AI employee under the project's members, for this address: ${email}`
      : isZh
        ? "请对方在项目成员里把 AI 员工开给你。"
        : "Ask them to give you an AI employee under the project's members.",
  copyEmail: isZh ? "复制我的邮箱" : "Copy my email",
  copied: isZh ? "已复制" : "Copied",
  haveComputer: isZh ? "我自己有电脑，去连接" : "I have a computer of my own",
  loadFailed: isZh ? "连不上 Offdesk，检查网络后再试" : "Can’t reach Offdesk. Check the connection and try again.",
  retry: isZh ? "重试" : "Try again",
  retrying: isZh ? "重试中…" : "Trying…",
  connectTitle: isZh ? "连接自己的电脑" : "Connect your own computer",
  connectWhy: isZh
    ? "在电脑上装好 Offdesk，就能有自己的 AI 员工，用这部手机随时派活。"
    : "With Offdesk on your computer you get AI employees of your own, and hand them work from this phone.",
  scan: isZh ? "扫码连接" : "Scan to connect",
  signedInAs: isZh ? "当前账号" : "Signed in as",
  signOut: isZh ? "退出登录" : "Sign out",
});

function SharedBotRows({
  bots,
  isZh,
  onOpen,
}: {
  bots: SharedBot[];
  isZh: boolean;
  onOpen: (shareId: string) => void;
}) {
  const t = copy(isZh);
  return (
    <section className="flex flex-col gap-2" data-testid="account-shared-bots">
      <h2 className="m-0 px-1 text-sub font-medium text-muted-foreground">{t.shared}</h2>
      <CardFrame>
        <CardPanel className="divide-y divide-border p-1">
          {bots.map((bot) => (
            <NavRow
              key={bot.id}
              data-testid={`account-shared-bot-${bot.id}`}
              leading={<Bot className="size-4" />}
              trailing={
                bot.state === "paused" ? (
                  <Badge variant="secondary" size="sm">{t.paused}</Badge>
                ) : (
                  <StatusDot tone={bot.online ? "ok" : "idle"} size="xs" />
                )
              }
              onClick={() => onOpen(bot.id)}
            >
              <span className="flex min-w-0 flex-col py-1 text-left">
                <span className="truncate text-row font-medium text-foreground">{bot.bot.name}</span>
                <span className="truncate text-sub text-muted-foreground">
                  {t.from(bot.sharedBy.name)}
                  {bot.state === "paused" ? "" : ` · ${bot.online ? t.online : t.offline}`}
                </span>
              </span>
            </NavRow>
          ))}
        </CardPanel>
      </CardFrame>
    </section>
  );
}

function InvitationCard({
  invitation,
  isZh,
  client,
  baseUrl,
}: {
  invitation: CloudMyInvitation;
  isZh: boolean;
  client: CloudClient;
  baseUrl: string;
}) {
  const t = copy(isZh);
  const answer = useMutation(
    {
      mutationFn: (accept: boolean) => client.answerInvitation(invitation.id, accept),
      onSuccess: () => {
        void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.cloudInvitations() });
        void odkQueryClient.invalidateQueries({ queryKey: sharedBotKeys.list() });
        void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.account(baseUrl) });
      },
    },
    odkQueryClient,
  );
  return (
    <CardFrame data-testid={`account-invitation-${invitation.id}`}>
      <CardPanel className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <UsersRound className="size-4" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="text-row font-medium text-foreground">{t.invited(invitation)}</div>
            <p className="m-0 text-sub text-muted-foreground">{t.invitedWhy}</p>
          </div>
        </div>
        {answer.isError ? (
          <p className="m-0 text-sub text-destructive-foreground">{t.loadFailed}</p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" disabled={answer.isPending} onClick={() => answer.mutate(true)}>
            {answer.isPending && answer.variables ? t.accepting : t.accept}
          </Button>
          <Button variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate(false)}>
            {t.decline}
          </Button>
        </div>
      </CardPanel>
    </CardFrame>
  );
}

export function AccountHome({
  session,
  onConnectComputer,
}: {
  session: AccountSession;
  /** To the screens that pair a computer (scan its code). */
  onConnectComputer: () => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const t = copy(isZh);
  const [page, setPage] = useState<Page>("chat");
  const [openShareId, setOpenShareId] = useState<string | null>(null);
  const [openTeam, setOpenTeam] = useState<CloudTaskList | null>(null);
  const [openItem, setOpenItem] = useState<AccountItemRef | null>(null);
  const [copied, setCopied] = useState(false);

  const baseUrl = session.baseUrl;
  const { api, client } = useMemo(() => {
    const accountFetch = createAccountFetch();
    return {
      api: createSharedBotsApi(baseUrl, accountFetch),
      // The token the client is given is only a placeholder: accountFetch sends the current one
      client: new CloudClient({ baseUrl, token: "account", fetchImpl: accountFetch }),
    };
  }, [baseUrl]);

  const botsQuery = useQuery(
    { queryKey: sharedBotKeys.list(), queryFn: api.list, staleTime: 15_000, refetchInterval: 30_000 },
    odkQueryClient,
  );
  const invitationsQuery = useQuery(
    {
      queryKey: odkQueryKeys.cloudInvitations(),
      queryFn: () => client.listMyInvitations(),
      staleTime: 60_000,
      refetchOnWindowFocus: true,
    },
    odkQueryClient,
  );
  const meQuery = useQuery(
    { queryKey: odkQueryKeys.accountMe(baseUrl), queryFn: () => client.fetchMe(), staleTime: 5 * 60_000 },
    odkQueryClient,
  );

  const bots = botsQuery.data ?? [];
  const invitations = invitationsQuery.data ?? [];
  const me = meQuery.data ?? null;
  const email = me?.email ?? null;

  // What the next person to sign in here must not see
  const signOut = () => {
    odkQueryClient.removeQueries({ queryKey: sharedBotKeys.all() });
    odkQueryClient.removeQueries({ queryKey: odkQueryKeys.cloudInvitations() });
    odkQueryClient.removeQueries({ queryKey: odkQueryKeys.accountMe(baseUrl) });
    odkQueryClient.removeQueries({ queryKey: odkQueryKeys.account(baseUrl) });
    clearAccountSession();
  };

  if (openShareId) {
    return (
      <div
        className="flex h-dvh w-full flex-col bg-background px-3 pt-[calc(env(safe-area-inset-top)+12px)] pb-[calc(env(safe-area-inset-bottom)+12px)] font-sans text-foreground"
        data-testid="account-shared-bot-screen"
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
          <CloudWebSharedBotView api={api} shareId={openShareId} onNavigate={() => setOpenShareId(null)} />
        </div>
      </div>
    );
  }

  if (openItem) {
    return (
      <AccountItemScreen client={client} baseUrl={baseUrl} item={openItem} isZh={isZh} onBack={() => setOpenItem(null)} />
    );
  }
  if (openTeam) {
    return (
      <AccountProjectScreen
        client={client}
        baseUrl={baseUrl}
        team={openTeam}
        isZh={isZh}
        onBack={() => setOpenTeam(null)}
        onOpenItem={setOpenItem}
      />
    );
  }

  const failed = botsQuery.isError && bots.length === 0;
  const nothingYet = botsQuery.isSuccess && bots.length === 0 && invitations.length === 0;

  return (
    <div
      className="flex h-dvh w-full flex-col bg-background font-sans text-foreground"
      data-testid="account-home"
      data-page={page}
    >
      <header className="flex shrink-0 items-center gap-2 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-2">
        {page === "account" ? (
          <IconButton variant="ghost" aria-label={t.back} onClick={() => setPage("chat")}>
            <ArrowLeft />
          </IconButton>
        ) : null}
        <h1 className="m-0 min-w-0 flex-1 truncate text-page font-semibold text-foreground">{t.title(page)}</h1>
        {page === "account" ? null : (
          <IconButton
            variant="outline"
            aria-label={t.account}
            data-testid="account-open"
            onClick={() => setPage("account")}
          >
            <UserRound />
          </IconButton>
        )}
      </header>

      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4">
        {page === "chat" ? (
          <>
            {failed ? (
              <NoticeBanner
                tone="danger"
                title={t.loadFailed}
                actions={
                  <NoticeBannerAction
                    actionKey="account:reload-shared-bots"
                    onAction={() => botsQuery.refetch()}
                    runningLabel={t.retrying}
                    disableWhenDone={false}
                  >
                    {t.retry}
                  </NoticeBannerAction>
                }
              />
            ) : null}
            {invitations.map((invitation) => (
              <InvitationCard key={invitation.id} invitation={invitation} isZh={isZh} client={client} baseUrl={baseUrl} />
            ))}
            {bots.length > 0 ? <SharedBotRows bots={bots} isZh={isZh} onOpen={setOpenShareId} /> : null}
            {nothingYet ? (
              <EmptyState data-testid="account-nothing-shared">
                <EmptyHeader>
                  <EmptyTitle>{t.noneTitle}</EmptyTitle>
                  <EmptyDescription>{t.noneWhy(email)}</EmptyDescription>
                </EmptyHeader>
                <div className="flex flex-col items-stretch gap-2">
                  {email ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard?.writeText(email).then(() => setCopied(true));
                      }}
                    >
                      <Copy aria-hidden="true" />
                      <span>{copied ? t.copied : t.copyEmail}</span>
                    </Button>
                  ) : null}
                  <Button variant="ghost" onClick={onConnectComputer}>
                    {t.haveComputer}
                  </Button>
                </div>
              </EmptyState>
            ) : null}
          </>
        ) : null}

        {page === "tasks" ? (
          <AccountProjectList client={client} baseUrl={baseUrl} isZh={isZh} onOpen={setOpenTeam} />
        ) : null}

        {page === "docs" ? (
          <AccountArtifactList client={client} baseUrl={baseUrl} isZh={isZh} onOpenItem={setOpenItem} />
        ) : null}

        {page === "files" ? (
          <CardFrame data-testid="account-connect-computer">
            <CardPanel className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <div className="text-row font-medium text-foreground">{t.connectTitle}</div>
                <p className="m-0 text-sub text-muted-foreground">{t.connectWhy}</p>
              </div>
              <Button variant="primary" size="lg" fullWidth onClick={onConnectComputer}>
                <QrCode aria-hidden="true" />
                <span>{t.scan}</span>
              </Button>
            </CardPanel>
          </CardFrame>
        ) : null}

        {page === "account" ? (
          <>
            <CardFrame>
              <CardPanel className="flex flex-col gap-0.5">
                <div className="text-sub text-muted-foreground">{t.signedInAs}</div>
                <div className="truncate text-row font-medium text-foreground" data-testid="account-email">
                  {me ? me.email || me.name : "…"}
                </div>
              </CardPanel>
            </CardFrame>
            <Button
              variant="outline"
              data-testid="account-sign-out"
              onClick={signOut}
            >
              <LogOut aria-hidden="true" />
              <span>{t.signOut}</span>
            </Button>
          </>
        ) : null}
      </main>

      {page === "account" ? null : (
        <nav
          aria-label={isZh ? "主导航" : "Main navigation"}
          className="shrink-0 px-3 pt-1.5 pb-[max(10px,env(safe-area-inset-bottom))]"
          data-testid="account-dock"
        >
          <div className="mx-auto grid max-w-md grid-cols-4 gap-0.5 rounded-full border bg-popover p-1 shadow-xs/5">
            {MAIN_NAV_ITEMS.map((item) => (
              <MainNavButton
                key={item.id}
                item={item}
                active={page === item.id}
                onSelect={(id) => setPage(id)}
                look="dock"
              />
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
