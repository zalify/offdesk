/**
 * Shared Bots (共享 Bot), the side of the person who owns the Bot: who in the Space may use
 * it, with which abilities, and how much they used this month. The member talks to it from
 * their own Offdesk (no Claude needed); it runs on this Bot's computer, locked into their
 * own folder, and the person can read those conversations.
 */
import React, { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Pause, Play, Share2, Trash2, Users } from "lucide-react";
import type { SpaceInfo } from "@offdesk/shared";
import {
  createBotShare,
  deleteBotShare,
  formatShareUsage,
  listBotShares,
  parseHosts,
  parseMcpServers,
  updateBotShare,
  type BotShare,
  type BotShareInput,
  type ShareTool,
} from "@/lib/botSharesApi";
import { CloudClient, loadCloudConfig, type CloudTeamMember } from "@/lib/cloudClient";
import { useI18n } from "@/lib/i18n";
import { cloudTeamIdOfSpace } from "@/lib/unifiedSpaces";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import {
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
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Textarea,
  useConfirmDelete,
} from "@/components/odk-ui";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const TOOL_CHOICES: { id: ShareTool; zh: string; en: string; zhHint: string; enHint: string }[] = [
  {
    id: "Bash",
    zh: "运行命令",
    en: "Run commands",
    zhHint: "在沙箱里跑，只能读写 TA 自己的文件夹，比如剪视频要用的 ffmpeg",
    enHint: "Sandboxed to their own folder, e.g. ffmpeg for video",
  },
  { id: "WebFetch", zh: "打开网页", en: "Open web pages", zhHint: "读取指定网址的内容", enHint: "Read a given URL" },
  { id: "WebSearch", zh: "网页搜索", en: "Web search", zhHint: "上网搜资料", enHint: "Search the web" },
];

function memberUserId(member: CloudTeamMember): string {
  return member.userId || member.id;
}

/**
 * The Bot's Space's members on Offdesk Cloud, without you. The Space's team is the one it
 * is linked to, or the team of the same name it shows as one project with. Empty when
 * there is neither.
 */
function useSpaceCloudMembers(spaceId: string | null | undefined, enabled: boolean) {
  const spaces = odkQueryClient.getQueryData<SpaceInfo[]>(odkQueryKeys.hubSpaces()) ?? [];
  const space = spaces.find((s) => s.id === spaceId) ?? null;
  const boundTeamId = space?.cloud_list_id?.trim() || null;
  const query = useQuery(
    {
      queryKey: ["odk", "cloud-team-members-for-share", space?.id ?? null, boundTeamId] as const,
      enabled: enabled && !!space,
      staleTime: 60_000,
      queryFn: async () => {
        const none = { teamId: boundTeamId, members: [] as CloudTeamMember[], meId: null as string | null };
        const cfg = loadCloudConfig();
        if (!cfg?.token || !space) return none;
        const client = new CloudClient({ baseUrl: cfg.baseUrl, token: cfg.token });
        const teamId = boundTeamId ?? cloudTeamIdOfSpace(space, await client.fetchTeamsAndLists());
        if (!teamId) return none;
        const [members, me] = await Promise.all([client.fetchTeamMembers(teamId), client.fetchMe().catch(() => null)]);
        const meId = me?.id ?? null;
        return { teamId, members: members.filter((m) => memberUserId(m) !== meId), meId };
      },
    },
    odkQueryClient,
  );
  return { ...query, teamId: boundTeamId ?? query.data?.teamId ?? null, spaceName: space?.name ?? null };
}

export interface PrecisionBotShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: PrecisionAgentMember;
  /** null shares with someone new. */
  share: BotShare | null;
  takenMemberIds: string[];
}

export function PrecisionBotShareDialog({ open, onOpenChange, agent, share, takenMemberIds }: PrecisionBotShareDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const members = useSpaceCloudMembers(agent.spaceId, open && !share);

  const [memberId, setMemberId] = useState("");
  const [tools, setTools] = useState<ShareTool[]>([]);
  const [hosts, setHosts] = useState("");
  const [mcp, setMcp] = useState("");
  const [brief, setBrief] = useState("");
  const [monthly, setMonthly] = useState("");
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, share?.id ?? `new:${agent.id}`, () => {
    setMemberId(share?.member_id ?? "");
    setTools(share?.tools ?? []);
    setHosts(share?.network_domains.join("\n") ?? "");
    setMcp(share && Object.keys(share.mcp_servers).length ? JSON.stringify(share.mcp_servers, null, 2) : "");
    setBrief(share?.instructions ?? "");
    setMonthly(share?.monthly_usd != null ? String(share.monthly_usd) : share ? "" : "20");
    setError(null);
  });

  const choices = (members.data?.members ?? []).filter((m) => !takenMemberIds.includes(memberUserId(m)));
  const memberItems = useMemo(
    () => Object.fromEntries(choices.map((m) => [memberUserId(m), m.name])),
    [choices],
  );

  const save = useMutation(
    {
      mutationFn: async () => {
        const servers = parseMcpServers(mcp);
        if ("error" in servers && typeof servers.error === "string") {
          throw new Error(
            isZh
              ? "MCP 配置要是 JSON 对象：{\"名字\": {\"type\": \"http\", \"url\": …}}"
              : "MCP servers must be a JSON object: {\"name\": {\"type\": \"http\", \"url\": …}}",
          );
        }
        const limit = monthly.trim() === "" ? null : Number(monthly);
        if (limit != null && !(limit >= 0)) throw new Error(isZh ? "每月额度要是数字" : "The monthly limit must be a number");
        const input: BotShareInput = {
          tools,
          network_domains: parseHosts(hosts),
          mcp_servers: servers as Record<string, unknown>,
          instructions: brief.trim() || null,
          monthly_usd: limit,
        };
        if (share) return updateBotShare(share.id, input);
        const member = choices.find((m) => memberUserId(m) === memberId);
        if (!member) throw new Error(isZh ? "先选一位成员" : "Pick a member first");
        return createBotShare(agent.id, { ...input, member_id: memberUserId(member), member_name: member.name });
      },
      onSuccess: () => {
        void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.botShares(agent.id) });
        onOpenChange(false);
      },
      onError: (err) => setError(err instanceof Error ? err.message : String(err)),
    },
    odkQueryClient,
  );

  const toggleTool = (tool: ShareTool, on: boolean) =>
    setTools((prev) => (on ? [...new Set([...prev, tool])] : prev.filter((t) => t !== tool)));

  const notOnCloud = !share && !members.teamId && !members.isLoading;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} maxWidth="md" data-testid="bot-share-dialog">
      <DialogHeader>
        <DialogTitle>
          {share
            ? isZh
              ? `共享给 ${share.member_name}`
              : `Shared with ${share.member_name}`
            : isZh
              ? `把 ${agent.name} 共享给成员`
              : `Share ${agent.name}`}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "对方装 Offdesk 就能用，不用装 Claude：用这台电脑的订阅，只在 TA 自己的文件夹里干活。对话你都能看到，需要确认的操作由 TA 自己确认。"
            : "They only need Offdesk: it runs here on your subscription, in a folder of their own. You can read their conversations; they approve its actions."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-4">
        {share ? null : notOnCloud ? (
          <p className="rounded-lg border border-border-outline bg-background-secondary/40 px-3 py-2.5 text-xs text-foreground-secondary">
            {isZh
              ? "这个 Bot 所在的 Space 还没同步到 Cloud。先在 Space 设置里同步并邀请成员，才能共享。"
              : "This Bot's Space isn't on Offdesk Cloud yet. Sync it and invite people first."}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? `${members.spaceName ?? "Space"} 里的成员` : `Member of ${members.spaceName ?? "the Space"}`}
            </span>
            <Select items={memberItems} value={memberId} onValueChange={(v) => setMemberId(v ?? "")}>
              <SelectTrigger size="sm" data-testid="bot-share-member-select">
                <SelectValue placeholder={members.isLoading ? (isZh ? "正在加载…" : "Loading…") : isZh ? "选择成员" : "Pick a member"}>
                  {memberItems[memberId]}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {choices.map((m) => (
                  <SelectItem key={memberUserId(m)} value={memberUserId(m)}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {!members.isLoading && choices.length === 0 ? (
              <span className="text-[11px] text-foreground-muted">
                {isZh ? "没有可选的成员，先邀请 TA 加入这个 Space" : "No one to pick: invite them to the Space first"}
              </span>
            ) : null}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "能做什么（读写 TA 文件夹里的文件始终可以）" : "Abilities (reading and editing files in their folder always)"}
          </span>
          {TOOL_CHOICES.map((choice) => (
            <label
              key={choice.id}
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-outline bg-background-secondary/40 px-3 py-2.5 text-xs"
            >
              <Checkbox
                checked={tools.includes(choice.id)}
                onCheckedChange={(checked) => toggleTool(choice.id, checked === true)}
                className="mt-0.5"
                data-testid={`bot-share-tool-${choice.id}`}
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium text-foreground">{isZh ? choice.zh : choice.en}</span>
                <span className="text-[11px] text-foreground-muted">{isZh ? choice.zhHint : choice.enHint}</span>
              </span>
            </label>
          ))}
        </div>

        {tools.includes("Bash") ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "命令可以访问的网站（一行一个，留空则不能联网）" : "Sites commands may reach (one per line; none if empty)"}
            </span>
            <Textarea
              value={hosts}
              onChange={(e) => setHosts(e.target.value)}
              rows={2}
              placeholder="example.myshopify.com"
              data-testid="bot-share-hosts"
            />
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "MCP（可选，JSON，密钥写成 {{vault:名字}}）" : "MCP servers (optional JSON; secrets as {{vault:NAME}})"}
          </span>
          <Textarea
            value={mcp}
            onChange={(e) => setMcp(e.target.value)}
            rows={4}
            className="font-mono text-[11.5px]"
            placeholder={'{"shopify": {"type": "http", "url": "https://…/mcp",\n  "headers": {"Authorization": "Bearer {{vault:SHOPIFY}}"}}}'}
            data-testid="bot-share-mcp"
          />
          <span className="text-[11px] text-foreground-muted">
            {isZh
              ? "密钥在这台电脑上填进去，不经过 Cloud，对方也看不到"
              : "Secrets are filled in on this computer; they never reach Cloud or the member"}
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "给 Bot 的说明（可选）" : "Brief for the Bot (optional)"}
          </span>
          <Textarea
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            rows={3}
            placeholder={isZh ? "比如：帮我爸剪视频，成片放 outputs/，每次先给 30 秒样片" : "e.g. Cut Dad's videos; put finished ones in outputs/"}
            data-testid="bot-share-brief"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "每月额度（美元，按 API 价估算，留空不限）" : "Monthly limit (USD at API prices; empty for none)"}
          </span>
          <Input
            value={monthly}
            onChange={(e) => setMonthly(e.target.value)}
            inputMode="decimal"
            className="w-32"
            data-testid="bot-share-monthly"
          />
        </div>
      </DialogBody>

      {error ? (
        <div role="alert" className="mx-6 mb-2 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-xs text-danger max-sm:mx-4">
          {error}
        </div>
      ) : null}

      <DialogFooter>
        <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={save.isPending}>
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={save.isPending || (!share && (notOnCloud || !memberId))}
          onClick={() => {
            setError(null);
            save.mutate();
          }}
          data-testid="bot-share-save"
        >
          {save.isPending ? <Loader2 size={13} className="animate-spin" /> : null}
          <span>{share ? (isZh ? "保存" : "Save") : isZh ? "共享" : "Share"}</span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** The 共享给成员 card in a Bot's profile: each member, their usage this month, pause or stop. */
export function PrecisionBotSharesSection({ agent }: { agent: PrecisionAgentMember }) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BotShare | null>(null);

  const isClaude = !agent.engine || agent.engine === "claude";
  const query = useQuery(
    {
      queryKey: odkQueryKeys.botShares(agent.id),
      queryFn: ({ signal }) => listBotShares(agent.id, signal),
      staleTime: 30_000,
      refetchInterval: 60_000,
      retry: false,
    },
    odkQueryClient,
  );
  const shares = query.data ?? [];
  const refresh = () => void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.botShares(agent.id) });

  const toggle = useMutation(
    {
      mutationFn: (share: BotShare) => updateBotShare(share.id, { state: share.state === "active" ? "paused" : "active" }),
      onSuccess: refresh,
    },
    odkQueryClient,
  );
  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();
  const remove = useMutation({ mutationFn: (share: BotShare) => deleteBotShare(share.id), onSuccess: refresh }, odkQueryClient);

  // An older Hub has no shares API: say nothing rather than an error
  if (query.isError && shares.length === 0) return null;
  if (!isClaude && shares.length === 0) return null;

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border-outline bg-background p-3.5" data-testid="bot-shares-section">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <Users size={13} strokeWidth={1.9} />
          {isZh ? `共享给成员 (${shares.length})` : `Shared with (${shares.length})`}
        </span>
        <Button
          variant="outline"
          size="xs"
          className="shrink-0 gap-1"
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
          data-testid="bot-share-add-btn"
        >
          <Share2 size={11} strokeWidth={1.9} />
          <span>{isZh ? "共享" : "Share"}</span>
        </Button>
      </div>

      {shares.length === 0 ? (
        <p className="text-[12px] text-foreground-muted">
          {isZh
            ? "让 Space 里的人用这个 Bot：TA 只要装 Offdesk，用你的订阅，在自己的文件夹里干活。"
            : "Let someone in the Space use this Bot with just Offdesk, on your subscription, in a folder of their own."}
        </p>
      ) : (
        <div className="flex flex-col divide-y divide-border-outline">
          {shares.map((share) => (
            <div key={share.id} className="flex items-center gap-2 py-2" data-testid={`bot-share-${share.id}`}>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                  <span className="truncate">{share.member_name}</span>
                  {share.state === "paused" ? (
                    <Badge variant="secondary" size="sm">{isZh ? "已暂停" : "Paused"}</Badge>
                  ) : null}
                </span>
                <span className="truncate text-[11px] text-foreground-muted">
                  {isZh ? "本月 " : ""}
                  {formatShareUsage(share.usage, share.monthly_usd)}
                  {` · ${share.usage?.conversations ?? 0}${isZh ? " 个对话" : " conversations"}`}
                  {` · ${share.folder}`}
                </span>
              </div>
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setEditing(share);
                  setDialogOpen(true);
                }}
              >
                {isZh ? "设置" : "Edit"}
              </Button>
              <Button
                variant="outline"
                size="xs"
                aria-label={share.state === "active" ? (isZh ? "暂停" : "Pause") : isZh ? "恢复" : "Resume"}
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(share)}
              >
                {share.state === "active" ? <Pause size={11} /> : <Play size={11} />}
              </Button>
              <Button
                variant="outline"
                size="xs"
                aria-label={isZh ? "停止共享" : "Stop sharing"}
                disabled={remove.isPending}
                onClick={() =>
                  confirmDelete({
                    title: isZh ? `停止共享给「${share.member_name}」？` : `Stop sharing with “${share.member_name}”?`,
                    description: isZh
                      ? "对方会马上不能再用这个 Bot。要恢复需要重新共享。"
                      : "They can't use this Bot any more, unless you share it again.",
                    action: isZh ? "停止共享" : "Stop sharing",
                    onDelete: () => remove.mutateAsync(share).catch(() => {}),
                  })
                }
              >
                <Trash2 size={11} />
              </Button>
            </div>
          ))}
        </div>
      )}

      <PrecisionBotShareDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        agent={agent}
        share={editing}
        takenMemberIds={shares.map((s) => s.member_id)}
      />
      {confirmDeleteDialog}
    </div>
  );
}
