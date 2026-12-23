import { useState, type ComponentType, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, ExternalLink, MessagesSquare, RefreshCw } from "lucide-react";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SectionCard,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@/components/odk-ui";
import type {
  CloudChatChannel,
  CloudFeishuApp,
  CloudFeishuDomain,
  CloudTeamChat,
  CloudWebClient,
  CloudWebTeam,
} from "@/lib/cloudWebApi";
import { openExternalUrl } from "@/lib/openExternalUrl";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  IM_PLATFORMS,
  imErrorText,
  imSyncState,
  managesRole,
  type ImPlatform,
  type ImPlatformId,
} from "@/lib/spaceImSync";

interface PanelProps {
  client: CloudWebClient;
  team: CloudWebTeam;
  isZh: boolean;
  /** The platform's row: its name, and the status the panel gives it. */
  row: (status: ReactNode, children: ReactNode) => ReactNode;
}

/** A "ready" platform's settings (see IM_PLATFORMS). */
const PLATFORM_PANELS: Partial<Record<ImPlatformId, ComponentType<PanelProps>>> = {
  feishu: FeishuPanel,
};

/** Space settings › 同步到 IM: where the activity of this Space's tasks is posted. */
export function CloudWebSpaceImSync({
  client,
  team,
  isZh,
}: {
  client: CloudWebClient;
  team: CloudWebTeam;
  isZh: boolean;
}) {
  return (
    <SectionCard
      title={isZh ? "同步到 IM" : "Sync to chat"}
      icon={<MessagesSquare className="size-4 text-muted-foreground" />}
      description={
        isZh
          ? "把这个 Space 的任务动态发到一个群里，每个任务一个话题。"
          : "Post what happens to this Space's tasks to a group, one thread per task."
      }
      rows
      data-testid="space-im-sync"
    >
      {IM_PLATFORMS.map((platform) => {
        const Panel = platform.state === "ready" ? PLATFORM_PANELS[platform.id] : undefined;
        const row = (status: ReactNode, children: ReactNode) => (
          <PlatformRow platform={platform} isZh={isZh} status={status}>
            {children}
          </PlatformRow>
        );
        return Panel ? (
          // Keyed by Space: what was typed or opened for one isn't kept for the next
          <Panel key={`${platform.id}:${team.id}`} client={client} team={team} isZh={isZh} row={row} />
        ) : (
          <div key={platform.id}>{row(<Badge size="sm">{isZh ? "即将支持" : "Coming soon"}</Badge>, null)}</div>
        );
      })}
    </SectionCard>
  );
}

function PlatformRow({
  platform,
  isZh,
  status,
  children,
}: {
  platform: ImPlatform;
  isZh: boolean;
  status: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 px-4 py-3" data-testid={`space-im-${platform.id}`}>
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium text-foreground">{platform.name[isZh ? 0 : 1]}</span>
        {status}
      </div>
      {children}
    </div>
  );
}

/** A setting with its buttons: beside it, or under it in a narrow card. */
function SettingLine({ title, help, actions }: { title: ReactNode; help?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-3">
      <div className="min-w-0">
        <div className="text-[13px] font-medium break-words text-foreground">{title}</div>
        {help ? <div className="mt-0.5 text-xs leading-relaxed break-words text-muted-foreground">{help}</div> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <Alert variant="error">
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="m-0 list-decimal space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

function Labeled({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-foreground">{label}</span>
      {children}
      {help ? <span className="text-xs text-muted-foreground">{help}</span> : null}
    </label>
  );
}

/* -------------------------------------------------------------------------- */
/* Feishu                                                                     */
/* -------------------------------------------------------------------------- */

const FEISHU_CONSOLES: Record<CloudFeishuDomain, string> = {
  feishu: "https://open.feishu.cn/app",
  lark: "https://open.larksuite.com/app",
};

type FeishuDialog =
  | "app"
  | "events"
  | "group"
  | "people"
  | "stop-events"
  | "disconnect-app"
  | "disconnect-group";

/**
 * The org has one Feishu app (its owners and admins connect it); each Space picks a group
 * (the Space's owners and admins). Both are here: 组织 has no page of its own for someone
 * in a single org (see orgLayer.ts).
 */
function FeishuPanel({ client, team, isZh, row }: PanelProps) {
  const origin = client.apiOrigin;
  const org = team.org?.id ?? "";
  const manage = managesRole(team.role);
  const [dialog, setDialog] = useState<FeishuDialog | null>(null);
  const close = () => setDialog(null);

  const chatKey = odkQueryKeys.spaceChat(origin, team.id);
  const chat = useQuery({ queryKey: chatKey, queryFn: () => client.getTeamChat(team.id) }, odkQueryClient);
  const orgKey = odkQueryKeys.orgFeishu(origin, org);
  const orgFeishu = useQuery(
    {
      queryKey: orgKey,
      queryFn: async () => {
        const [app, detail] = await Promise.all([client.getOrgFeishu(org), client.getOrg(org)]);
        return { app, manage: managesRole(detail.org.role) };
      },
      enabled: Boolean(org),
    },
    odkQueryClient,
  );

  const setChannel = (channel: CloudChatChannel | null) =>
    odkQueryClient.setQueryData<CloudTeamChat>(chatKey, (prev) => (prev ? { ...prev, channel } : prev));
  /** The org's app changed: every Space of the org reads its group again. */
  const setApp = (app: CloudFeishuApp | null) => {
    odkQueryClient.setQueryData<{ app: CloudFeishuApp | null; manage: boolean }>(orgKey, (prev) => ({
      manage: prev?.manage ?? true,
      app,
    }));
    odkQueryClient.removeQueries({ queryKey: odkQueryKeys.spaceChatGroups(origin, team.id) });
    odkQueryClient.removeQueries({ queryKey: odkQueryKeys.spaceChatPeople(origin, team.id) });
    return odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.spaceChats(origin) });
  };

  // A setting saves as it's ticked
  const options = useMutation(
    {
      mutationFn: (data: { includeComments?: boolean; includePm?: boolean }) => client.connectTeamChat(team.id, data),
      onSuccess: setChannel,
    },
    odkQueryClient,
  );

  if (chat.isPending) return row(null, <Skeleton className="h-9 w-full" />);
  if (!chat.data) {
    return row(
      null,
      <>
        <ErrorNote>{imErrorText(chat.error, isZh)}</ErrorNote>
        <div>
          <Button size="sm" variant="outline" disabled={chat.isFetching} onClick={() => void chat.refetch()}>
            <RefreshCw className="size-3.5" />
            {isZh ? "重新加载" : "Reload"}
          </Button>
        </div>
      </>,
    );
  }

  const { connection, channel } = chat.data;
  const state = imSyncState(chat.data);
  const app = orgFeishu.data?.app ?? null;
  const manageApp = orgFeishu.data?.manage ?? false;
  const botName = connection?.botName ?? app?.botName ?? (isZh ? "飞书机器人" : "the Feishu bot");
  const shown = options.isPending && channel ? { ...channel, ...options.variables } : channel;

  const status = {
    "no-app": <Badge size="sm">{isZh ? "未连接" : "Not connected"}</Badge>,
    "no-group": <Badge size="sm" variant="warning">{isZh ? "未选群" : "No group yet"}</Badge>,
    syncing: <Badge size="sm" variant="success">{isZh ? "同步中" : "Syncing"}</Badge>,
    stopped: <Badge size="sm" variant="danger">{isZh ? "已停止发送" : "Stopped"}</Badge>,
  }[state];

  return (
    <>
      {row(
        status,
        <>
          {orgFeishu.isError ? <ErrorNote>{imErrorText(orgFeishu.error, isZh)}</ErrorNote> : null}

          {state === "no-app" ? (
            <SettingLine
              title={isZh ? "先连接一个飞书应用" : "Connect a Feishu app first"}
              help={
                manageApp
                  ? isZh
                    ? "整个组织连接一次，之后每个 Space 各选一个群。"
                    : "Connect it once for the organization, then each Space picks its group."
                  : isZh
                    ? "组织的创建者或管理员可以连接。"
                    : "An owner or admin of the organization can connect it."
              }
              actions={
                manageApp ? (
                  <Button size="sm" variant="primary" onClick={() => setDialog("app")} data-testid="space-im-feishu-connect">
                    {isZh ? "连接飞书" : "Connect Feishu"}
                  </Button>
                ) : null
              }
            />
          ) : (
            <SettingLine
              title={
                channel
                  ? channel.disconnected
                    ? channel.name
                    : isZh
                      ? `发送到「${channel.name}」`
                      : `Posts to ${channel.name}`
                  : isZh
                    ? "还没有选群"
                    : "No group chosen"
              }
              help={
                channel?.disconnected
                  ? channel.error
                  : channel
                    ? isZh
                      ? "群里的所有人都能看到这个 Space 的任务名和评论，包括不在 Space 里的人。"
                      : "Everyone in the group sees this Space's task names and comments, including people who aren't in the Space."
                    : manage
                      ? null
                      : isZh
                        ? "Space 的创建者或管理员可以选择。"
                        : "An owner or admin of the Space can choose one."
              }
              actions={
                manage ? (
                  <>
                    <Button
                      size="sm"
                      variant={state === "syncing" ? "outline" : "primary"}
                      onClick={() => setDialog("group")}
                      data-testid="space-im-feishu-group"
                    >
                      {state === "syncing"
                        ? isZh ? "更换群" : "Change group"
                        : state === "stopped"
                          ? isZh ? "重新连接" : "Connect again"
                          : isZh ? "选择群" : "Choose a group"}
                    </Button>
                    {channel ? (
                      <Button size="sm" variant="destructive-outline" onClick={() => setDialog("disconnect-group")}>
                        {isZh ? "停止同步" : "Stop syncing"}
                      </Button>
                    ) : null}
                  </>
                ) : null
              }
            />
          )}

          {shown && state === "syncing" ? (
            <>
              {options.isError ? <ErrorNote>{imErrorText(options.error, isZh)}</ErrorNote> : null}
              <SyncOptions
                isZh={isZh}
                disabled={!manage || options.isPending}
                includeComments={shown.includeComments}
                includePm={shown.includePm}
                onChange={(change) => options.mutate(change)}
              />
              {manage ? (
                <SettingLine
                  title={isZh ? "成员对应" : "People"}
                  help={
                    isZh
                      ? "群里的人按邮箱对应到 Space 成员；飞书用了别的邮箱的，可以手动对应。"
                      : "People in the group are matched to Space members by email. Link anyone whose Feishu account uses another email."
                  }
                  actions={
                    <Button size="sm" variant="outline" onClick={() => setDialog("people")} data-testid="space-im-feishu-people">
                      {isZh ? "查看对应" : "Link people"}
                    </Button>
                  }
                />
              ) : null}
            </>
          ) : null}

          {app ? (
            <div className="flex flex-col gap-3 border-t border-border pt-3">
              {app.events ? (
                <SettingLine
                  title={
                    <span className="flex items-center gap-2">
                      {isZh ? "接收飞书消息" : "Messages from Feishu"}
                      <Badge size="sm" variant={app.events.on ? "success" : "secondary"}>
                        {app.events.on ? (isZh ? "已开启" : "On") : isZh ? "未开启" : "Off"}
                      </Badge>
                    </span>
                  }
                  help={
                    isZh
                      ? "在任务话题里回复会成为评论，@机器人 可以建任务或向 AI 提问。"
                      : "Replies in a task's thread become comments, and mentioning the bot makes a task or asks AI."
                  }
                  actions={
                    manageApp ? (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setDialog("events")} data-testid="space-im-feishu-events">
                          {app.events.on ? (isZh ? "修改" : "Change") : isZh ? "去设置" : "Set up"}
                        </Button>
                        {app.events.on ? (
                          <Button size="sm" variant="destructive-outline" onClick={() => setDialog("stop-events")}>
                            {isZh ? "关闭" : "Turn off"}
                          </Button>
                        ) : null}
                      </>
                    ) : null
                  }
                />
              ) : null}
              <SettingLine
                title={isZh ? `飞书应用：${botName}` : `Feishu app: ${botName}`}
                help={
                  <>
                    {isZh ? "组织里的所有 Space 共用 · " : "Shared by every Space in the organization · "}
                    <span className="font-mono">{app.appId}</span>
                  </>
                }
                actions={
                  manageApp ? (
                    <>
                      <Button size="sm" variant="outline" onClick={() => setDialog("app")}>
                        {isZh ? "更换应用" : "Replace"}
                      </Button>
                      <Button size="sm" variant="destructive-outline" onClick={() => setDialog("disconnect-app")}>
                        {isZh ? "断开连接" : "Disconnect"}
                      </Button>
                    </>
                  ) : null
                }
              />
            </div>
          ) : null}
        </>,
      )}

      <Dialog open={dialog === "app"} onOpenChange={(open) => !open && close()} data-testid="space-im-feishu-app-dialog">
        <FeishuAppForm
          isZh={isZh}
          replacing={Boolean(app)}
          initialDomain={app?.domain ?? "feishu"}
          onCancel={close}
          onSave={async (data) => {
            await setApp(await client.connectOrgFeishu(org, data));
            close();
          }}
        />
      </Dialog>
      <Dialog
        open={dialog === "events" && Boolean(app?.events)}
        onOpenChange={(open) => !open && close()}
        data-testid="space-im-feishu-events-dialog"
      >
        {app?.events ? (
          <FeishuEventsForm
            isZh={isZh}
            events={app.events}
            onCancel={close}
            onSave={async (data) => {
              await setApp(await client.setOrgFeishuEvents(org, data));
              close();
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={dialog === "group"} onOpenChange={(open) => !open && close()} data-testid="space-im-feishu-group-dialog">
        <FeishuGroupForm
          client={client}
          teamId={team.id}
          isZh={isZh}
          botName={botName}
          channel={channel}
          onCancel={close}
          onSave={async (data) => {
            setChannel(await client.connectTeamChat(team.id, data));
            // Another group has other people in it
            odkQueryClient.removeQueries({ queryKey: odkQueryKeys.spaceChatPeople(origin, team.id) });
            close();
          }}
        />
      </Dialog>
      <Dialog open={dialog === "people"} onOpenChange={(open) => !open && close()} data-testid="space-im-feishu-people-dialog">
        <FeishuPeople client={client} teamId={team.id} isZh={isZh} onClose={close} />
      </Dialog>
      <Dialog open={dialog === "stop-events"} onOpenChange={(open) => !open && close()} maxWidth="sm">
        <ConfirmBody
          isZh={isZh}
          title={isZh ? "关闭接收飞书消息？" : "Stop taking messages from Feishu?"}
          description={
            isZh
              ? "组织里所有 Space 的群都不再把回复变成评论，@机器人 也不会有反应。任务动态照常发送。"
              : "In every Space of the organization, replies stop becoming comments and the bot stops answering. Activity is still posted."
          }
          action={isZh ? "关闭" : "Turn off"}
          onCancel={close}
          onConfirm={async () => {
            await setApp(await client.setOrgFeishuEvents(org, { verificationToken: "", encryptKey: "" }));
            close();
          }}
        />
      </Dialog>
      <Dialog open={dialog === "disconnect-group"} onOpenChange={(open) => !open && close()} maxWidth="sm">
        <ConfirmBody
          isZh={isZh}
          title={isZh ? "停止向这个群发送？" : "Stop posting to this group?"}
          description={
            isZh
              ? "已经发出的消息会保留。重新连接后会开新的话题。"
              : "The messages already there stay. Connecting it again starts new threads."
          }
          action={isZh ? "停止同步" : "Stop syncing"}
          onCancel={close}
          onConfirm={async () => {
            await client.disconnectTeamChat(team.id);
            setChannel(null);
            close();
          }}
        />
      </Dialog>
      <Dialog open={dialog === "disconnect-app"} onOpenChange={(open) => !open && close()} maxWidth="sm">
        <ConfirmBody
          isZh={isZh}
          title={isZh ? "断开飞书？" : "Disconnect Feishu?"}
          description={
            isZh
              ? "组织里所有 Space 都会停止向各自的群发送动态。"
              : "Every Space in the organization stops posting to its group."
          }
          action={isZh ? "断开连接" : "Disconnect"}
          onCancel={close}
          onConfirm={async () => {
            await client.disconnectOrgFeishu(org);
            await setApp(null);
            close();
          }}
        />
      </Dialog>
    </>
  );
}

function SyncOptions({
  isZh,
  disabled,
  includeComments,
  includePm,
  onChange,
}: {
  isZh: boolean;
  disabled: boolean;
  includeComments: boolean;
  includePm: boolean;
  onChange: (change: { includeComments?: boolean; includePm?: boolean }) => void;
}) {
  return (
    <div className="flex flex-col gap-2 text-[13px] text-foreground">
      <label className="flex items-start gap-2">
        <Checkbox
          className="mt-0.5"
          checked={includeComments}
          disabled={disabled}
          onCheckedChange={(checked) => onChange({ includeComments: checked === true })}
          data-testid="space-im-include-comments"
        />
        <span>{isZh ? "评论也发到群里" : "Also post comments"}</span>
      </label>
      <label className="flex items-start gap-2">
        <Checkbox
          className="mt-0.5"
          checked={includePm}
          disabled={disabled}
          onCheckedChange={(checked) => onChange({ includePm: checked === true })}
          data-testid="space-im-include-pm"
        />
        <span>
          {isZh
            ? "AI 对任务的判断也发到群里：现状、下一步和在等谁"
            : "Also post AI's read of a task: where it stands, what's next and who it waits on"}
        </span>
      </label>
    </div>
  );
}

/** Runs a dialog's save: busy while it does, and what went wrong if it fails. */
function useDialogSave(isZh: boolean) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(imErrorText(err, isZh));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function ConfirmBody({
  isZh,
  title,
  description,
  action,
  onCancel,
  onConfirm,
}: {
  isZh: boolean;
  title: string;
  description: string;
  action: string;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { busy, error, run } = useDialogSave(isZh);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {error ? (
        <DialogBody>
          <ErrorNote>{error}</ErrorNote>
        </DialogBody>
      ) : null}
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={busy}
          onClick={() => void run(onConfirm)}
          data-testid="space-im-confirm"
        >
          {action}
        </Button>
      </DialogFooter>
    </>
  );
}

function FeishuAppForm({
  isZh,
  replacing,
  initialDomain,
  onCancel,
  onSave,
}: {
  isZh: boolean;
  replacing: boolean;
  initialDomain: CloudFeishuDomain;
  onCancel: () => void;
  onSave: (data: { appId: string; appSecret: string; domain: CloudFeishuDomain }) => Promise<void>;
}) {
  const [domain, setDomain] = useState(initialDomain);
  const [appId, setAppId] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const { busy, error, run } = useDialogSave(isZh);
  const domains: Record<CloudFeishuDomain, string> = {
    feishu: isZh ? "飞书（feishu.cn）" : "Feishu (feishu.cn)",
    lark: "Lark (larksuite.com)",
  };
  const steps = isZh
    ? [
        "在飞书开发者后台创建一个企业自建应用。",
        "添加「机器人」能力。",
        "开通权限 im:message:send_as_bot、im:chat:readonly 和 im:resource（用于发送任务和评论里的图片）。",
        "创建版本并发布，等管理员审核通过。",
        "把「凭证与基础信息」里的 App ID 和 App Secret 填到这里。",
      ]
    : [
        "In the Feishu developer console, create a custom app.",
        "Add the Bot capability.",
        "Grant im:message:send_as_bot, im:chat:readonly and im:resource (to post images of tasks and comments).",
        "Create a version and publish it; an admin approves it.",
        "Copy the App ID and App Secret from Credentials here.",
      ];
  return (
    <form
      className="contents"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void run(() => onSave({ appId: appId.trim(), appSecret: appSecret.trim(), domain }));
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {replacing ? (isZh ? "更换飞书应用" : "Replace the Feishu app") : isZh ? "连接飞书" : "Connect Feishu"}
        </DialogTitle>
        <DialogDescription>
          {isZh ? "整个组织共用这一个应用。" : "The whole organization shares this one app."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <Steps steps={steps} />
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => openExternalUrl(FEISHU_CONSOLES[domain])}>
            <ExternalLink className="size-3.5" />
            {isZh ? "打开开发者后台" : "Open the developer console"}
          </Button>
        </div>
        <Labeled label={isZh ? "版本" : "Edition"}>
          <Select
            value={domain}
            items={domains}
            onValueChange={(next) => {
              if (next === "feishu" || next === "lark") setDomain(next);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue>{domains[domain]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="feishu">{domains.feishu}</SelectItem>
              <SelectItem value="lark">{domains.lark}</SelectItem>
            </SelectPopup>
          </Select>
        </Labeled>
        <Labeled label="App ID">
          <Input
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            required
            placeholder="cli_…"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            data-1p-ignore
            className="font-mono"
          />
        </Labeled>
        <Labeled
          label="App Secret"
          help={isZh ? "加密保存，之后不会再显示。" : "Stored encrypted. It is never shown again."}
        >
          <Input
            type="password"
            value={appSecret}
            onChange={(e) => setAppSecret(e.target.value)}
            required
            autoComplete="off"
            data-1p-ignore
          />
        </Labeled>
        {error ? <ErrorNote>{error}</ErrorNote> : null}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={busy || !appId.trim() || !appSecret.trim()}>
          {busy ? (isZh ? "连接中…" : "Connecting…") : isZh ? "连接" : "Connect"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function FeishuEventsForm({
  isZh,
  events,
  onCancel,
  onSave,
}: {
  isZh: boolean;
  events: NonNullable<CloudFeishuApp["events"]>;
  onCancel: () => void;
  onSave: (data: { verificationToken: string; encryptKey: string }) => Promise<void>;
}) {
  const [verificationToken, setVerificationToken] = useState("");
  const [encryptKey, setEncryptKey] = useState("");
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useDialogSave(isZh);
  const steps = isZh
    ? [
        "在应用的「事件与回调」里打开「加密策略」，把 Verification Token 填到这里并保存。",
        "在「事件配置」里选择「将事件发送至开发者服务器」，粘贴下面的请求地址。",
        "添加事件「接收消息」（im.message.receive_v1）。",
        "开通权限 im:message.group_msg、im:message:readonly、contact:user.id:readonly 和 im:message.reactions:write_only。",
        "创建版本并发布。",
      ]
    : [
        "In the app's Events & callbacks, open Encryption strategy and copy the Verification Token here. Save.",
        "Under Event configuration, choose \"Send events to developer's server\" and paste the Request URL below.",
        "Add the event Receive message (im.message.receive_v1).",
        "Grant im:message.group_msg, im:message:readonly, contact:user.id:readonly and im:message.reactions:write_only.",
        "Create a version and publish it.",
      ];
  return (
    <form
      className="contents"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void run(() => onSave({ verificationToken: verificationToken.trim(), encryptKey: encryptKey.trim() }));
      }}
    >
      <DialogHeader>
        <DialogTitle>{isZh ? "接收飞书消息" : "Messages from Feishu"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "开启后，飞书会把机器人所在群的所有消息发给 Offdesk。Offdesk 只保留任务话题里的回复和 @机器人 的消息，其他的直接丢弃。有人 @机器人 时，它会先看话题或群里前面的消息来弄清任务，这些消息也不会保存。"
            : "Feishu then sends Offdesk every message of the groups the bot is in. Offdesk keeps only replies in task threads and messages that mention the bot. When it is mentioned, the bot reads the messages before it to work out the task, and keeps none of them."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <Steps steps={steps} />
        <Labeled label={isZh ? "请求地址" : "Request URL"}>
          <span className="flex items-center gap-2">
            <Input value={events.url} readOnly onFocus={(e) => e.target.select()} className="font-mono" />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0"
              onClick={() => {
                void navigator.clipboard.writeText(events.url).then(
                  () => setCopied(true),
                  () => setCopied(false),
                );
              }}
            >
              <Copy className="size-3.5" />
              {copied ? (isZh ? "已复制" : "Copied") : isZh ? "复制" : "Copy"}
            </Button>
          </span>
        </Labeled>
        <Labeled
          label="Verification Token"
          help={isZh ? "加密保存，之后不会再显示。" : "Stored encrypted. It is never shown again."}
        >
          <Input
            type="password"
            value={verificationToken}
            onChange={(e) => setVerificationToken(e.target.value)}
            required
            autoComplete="off"
            data-1p-ignore
          />
        </Labeled>
        <Labeled
          label="Encrypt Key"
          help={
            isZh
              ? "选填。只有在飞书里设置了才需要填。"
              : "Optional. Fill it in only if you set one in Feishu."
          }
        >
          <Input
            type="password"
            value={encryptKey}
            onChange={(e) => setEncryptKey(e.target.value)}
            autoComplete="off"
            data-1p-ignore
          />
        </Labeled>
        {error ? <ErrorNote>{error}</ErrorNote> : null}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={busy || !verificationToken.trim()}>
          {busy ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function FeishuGroupForm({
  client,
  teamId,
  isZh,
  botName,
  channel,
  onCancel,
  onSave,
}: {
  client: CloudWebClient;
  teamId: string;
  isZh: boolean;
  botName: string;
  channel: CloudChatChannel | null;
  onCancel: () => void;
  onSave: (data: { chatId: string; includeComments: boolean; includePm: boolean }) => Promise<void>;
}) {
  const groups = useQuery(
    {
      queryKey: odkQueryKeys.spaceChatGroups(client.apiOrigin, teamId),
      queryFn: () => client.listTeamChatGroups(teamId),
      // The bot was often added to the group a moment ago
      staleTime: 0,
    },
    odkQueryClient,
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [includeComments, setIncludeComments] = useState(channel?.includeComments ?? true);
  const [includePm, setIncludePm] = useState(channel?.includePm ?? true);
  const { busy, error, run } = useDialogSave(isZh);
  const list = groups.data ?? [];
  // Only a group the bot is in now can be saved
  const chosen = list.find((g) => g.id === (picked ?? channel?.id)) ?? null;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{isZh ? "选择飞书群" : "Choose a Feishu group"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "群里的所有人都能看到这个 Space 的任务名和评论，包括不在 Space 里的人。"
            : "Everyone in the group sees this Space's task names and comments, including people who aren't in the Space."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {groups.isPending ? (
          <Skeleton className="h-9 w-full" />
        ) : groups.isError ? (
          <ErrorNote>{imErrorText(groups.error, isZh)}</ErrorNote>
        ) : list.length === 0 ? (
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            {isZh
              ? `「${botName}」还不在任何群里。先在飞书里把它拉进群，再重新加载。`
              : `${botName} isn't in any group yet. Add it to a group in Feishu, then reload.`}
          </p>
        ) : (
          <Labeled label={isZh ? "群" : "Group"}>
            <Select
              value={chosen?.id ?? null}
              items={Object.fromEntries(list.map((g) => [g.id, g.name]))}
              onValueChange={(id) => {
                if (typeof id === "string") setPicked(id);
              }}
            >
              <SelectTrigger className="w-full" data-testid="space-im-feishu-group-select">
                <SelectValue>{chosen?.name ?? (isZh ? "选择一个群" : "Choose a group")}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {list.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </Labeled>
        )}
        <div>
          <Button variant="outline" size="sm" disabled={groups.isFetching} onClick={() => void groups.refetch()}>
            <RefreshCw className="size-3.5" />
            {isZh ? "重新加载群" : "Reload groups"}
          </Button>
        </div>
        <SyncOptions
          isZh={isZh}
          disabled={busy}
          includeComments={includeComments}
          includePm={includePm}
          onChange={(change) => {
            if (change.includeComments !== undefined) setIncludeComments(change.includeComments);
            if (change.includePm !== undefined) setIncludePm(change.includePm);
          }}
        />
        {error ? <ErrorNote>{error}</ErrorNote> : null}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !chosen}
          onClick={() => {
            if (chosen) void run(() => onSave({ chatId: chosen.id, includeComments, includePm }));
          }}
          data-testid="space-im-feishu-group-save"
        >
          {busy ? (isZh ? "连接中…" : "Connecting…") : isZh ? "同步到这个群" : "Sync to this group"}
        </Button>
      </DialogFooter>
    </>
  );
}

const NOT_LINKED = "none";

function FeishuPeople({
  client,
  teamId,
  isZh,
  onClose,
}: {
  client: CloudWebClient;
  teamId: string;
  isZh: boolean;
  onClose: () => void;
}) {
  const key = odkQueryKeys.spaceChatPeople(client.apiOrigin, teamId);
  const people = useQuery({ queryKey: key, queryFn: () => client.listTeamChatPeople(teamId) }, odkQueryClient);
  const link = useMutation(
    {
      mutationFn: (v: { personId: string; userId: string | null }) =>
        client.linkTeamChatPerson(teamId, v.personId, v.userId),
      onSuccess: (next) => odkQueryClient.setQueryData(key, next),
    },
    odkQueryClient,
  );
  const items: Record<string, string> = {
    [NOT_LINKED]: isZh ? "未对应" : "Not linked",
    ...Object.fromEntries((people.data?.members ?? []).map((m) => [m.id, m.name])),
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{isZh ? "成员对应" : "People"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "对应后，他们在飞书里的回复会记在自己名下，@他们 时也能在飞书收到通知。"
            : "Once linked, their replies in Feishu are theirs, and mentions reach them there."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {people.isPending ? (
          <Skeleton className="h-9 w-full" />
        ) : people.isError ? (
          <ErrorNote>{imErrorText(people.error, isZh)}</ErrorNote>
        ) : people.data.people.length === 0 ? (
          <p className="m-0 text-xs text-muted-foreground">{isZh ? "群里还没有人。" : "No one is in the group yet."}</p>
        ) : (
          <div className="divide-y divide-border">
            {people.data.people.map((person) => {
              const saving = link.isPending && link.variables.personId === person.id;
              const value = (saving ? link.variables.userId : person.userId) ?? NOT_LINKED;
              return (
                <div key={person.id} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{person.name}</span>
                  {person.userId && !person.manual ? (
                    <span className="shrink-0 text-xs text-muted-foreground">{isZh ? "按邮箱" : "by email"}</span>
                  ) : null}
                  <Select
                    value={value}
                    items={items}
                    disabled={link.isPending}
                    onValueChange={(next) => {
                      if (typeof next !== "string" || next === value) return;
                      link.mutate({ personId: person.id, userId: next === NOT_LINKED ? null : next });
                    }}
                  >
                    <SelectTrigger size="sm" className="w-2/5 max-w-48 min-w-0 shrink-0" aria-label={person.name}>
                      <SelectValue>{items[value] ?? items[NOT_LINKED]}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {Object.entries(items).map(([id, name]) => (
                        <SelectItem key={id} value={id}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              );
            })}
          </div>
        )}
        {link.isError ? <ErrorNote>{imErrorText(link.error, isZh)}</ErrorNote> : null}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onClose}>
          {isZh ? "完成" : "Done"}
        </Button>
      </DialogFooter>
    </>
  );
}
