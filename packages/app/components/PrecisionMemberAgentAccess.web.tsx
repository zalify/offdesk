/**
 * In a project: which of its people may use the person's AI employees there (用我的 AI 员工).
 * Off by default. On, the member talks to the AI employees picked from their own Offdesk;
 * each runs on this computer in a folder of the member's own (a shared Bot,
 * lib/botSharesApi.ts). What an AI employee may do for them (commands, the web, MCP
 * servers) is set on its own page.
 */
import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  createBotShare,
  deleteBotShare,
  listAllBotShares,
  updateBotShare,
  type BotShare,
} from "@/lib/botSharesApi";
import { CloudClient, loadCloudConfig, type CloudTeamMember } from "@/lib/cloudClient";
import { useI18n } from "@/lib/i18n";
import {
  canShareAgent,
  isEmptyPlan,
  memberSharesIn,
  parseMonthlyLimit,
  planMemberAccess,
} from "@/lib/memberAgentAccess";
import type { Project } from "@/lib/projects";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import {
  Checkbox,
  FormField,
  FormPage,
  Input,
  ListAvatar,
  ListRow,
  ListRows,
  ListSection,
  ListState,
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/odk-ui";
import { AgentPortrait } from "./AgentPortrait.web";

interface Person {
  id: string;
  name: string;
}

function personOf(member: CloudTeamMember): Person {
  return { id: member.userId || member.id, name: member.name };
}

/** The project's people on Offdesk Cloud, without you. Nobody when it has no team there. */
function useProjectPeople(teamId: string | null) {
  return useQuery(
    {
      queryKey: ["odk", "cloud-team-members-for-share", "team", teamId] as const,
      enabled: Boolean(teamId),
      staleTime: 60_000,
      retry: false,
      queryFn: async (): Promise<Person[]> => {
        const cfg = loadCloudConfig();
        if (!cfg?.token || !teamId) return [];
        const client = new CloudClient({ baseUrl: cfg.baseUrl, token: cfg.token });
        const [members, me] = await Promise.all([
          client.fetchTeamMembers(teamId),
          client.fetchMe().catch(() => null),
        ]);
        return members.map(personOf).filter((person) => person.id !== me?.id);
      },
    },
    odkQueryClient,
  );
}

/** The section of a project's members: each person, and whether they may use your AI employees. */
export function ProjectAgentAccessSection({ project }: { project: Project }) {
  const isZh = useI18n().locale === "zh-CN";
  const teamId = project.space?.cloudListId ?? null;
  const people = useProjectPeople(teamId);
  const shares = useQuery(
    {
      queryKey: odkQueryKeys.allBotShares(),
      queryFn: ({ signal }) => listAllBotShares(signal),
      enabled: Boolean(teamId),
      staleTime: 30_000,
      retry: false,
    },
    odkQueryClient,
  );
  const [editing, setEditing] = useState<Person | null>(null);
  const agentIds = useMemo(() => project.agents.map((agent) => agent.id), [project.agents]);

  // An older Hub has no shares to list, and a project of one has nobody to set this for
  const list = people.data ?? [];
  if (!teamId || shares.isError || list.length === 0) return null;

  return (
    <>
      <ListSection
        testId="project-agent-access"
        label={isZh ? "用我的 AI 员工" : "Use of my AI employees"}
        count={list.length}
      >
        {list.map((person) => {
          const count = memberSharesIn(shares.data ?? [], person.id, agentIds).length;
          return (
            <ListRow
              key={person.id}
              testId={`project-agent-access-${person.id}`}
              picture={<ListAvatar size="sm" text={person.name} />}
              title={person.name}
              trailing={
                <ListState tone={count > 0 ? "live" : "default"}>
                  {count > 0
                    ? isZh
                      ? `可用 ${count} 个`
                      : `${count} allowed`
                    : isZh
                      ? "不能用"
                      : "Off"}
                </ListState>
              }
              onOpen={() => setEditing(person)}
            />
          );
        })}
      </ListSection>
      <MemberAgentAccessForm
        open={editing !== null}
        person={editing}
        project={project}
        shares={shares.data ?? []}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

function MemberAgentAccessForm({
  open,
  person,
  project,
  shares,
  onClose,
}: {
  open: boolean;
  person: Person | null;
  project: Project;
  shares: readonly BotShare[];
  onClose: () => void;
}) {
  const isZh = useI18n().locale === "zh-CN";
  const agentIds = useMemo(() => project.agents.map((agent) => agent.id), [project.agents]);
  const current = useMemo(
    () => (person ? memberSharesIn(shares, person.id, agentIds) : []),
    [shares, person, agentIds],
  );
  const [on, setOn] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [monthly, setMonthly] = useState("20");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useDialogOpenInit(open, person?.id ?? "none", () => {
    setOn(current.length > 0);
    setPicked(new Set(current.map((share) => share.bot_id)));
    const limit = current[0]?.monthly_usd;
    setMonthly(current.length === 0 ? "20" : limit == null ? "" : String(limit));
    setSaving(false);
    setFailure(null);
  });

  const limit = parseMonthlyLimit(monthly);
  const plan = planMemberAccess(current, on ? [...picked] : [], limit.ok ? limit.value : null);
  const canSubmit = !saving && Boolean(person) && !isEmptyPlan(plan) && (!on || (picked.size > 0 && limit.ok));

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const submit = async () => {
    if (!person || !canSubmit) return;
    setSaving(true);
    setFailure(null);
    try {
      for (const id of plan.remove) await deleteBotShare(id);
      for (const change of plan.update) await updateBotShare(change.id, { monthly_usd: change.monthly_usd });
      for (const botId of plan.create) {
        await createBotShare(botId, {
          member_id: person.id,
          member_name: person.name,
          tools: [],
          monthly_usd: limit.ok ? limit.value : null,
        });
      }
      onClose();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
      void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.allBotShares() });
    }
  };

  const name = person?.name ?? "";
  return (
    <FormPage
      open={open}
      title={isZh ? `${name} · 用我的 AI 员工` : `${name} · use of my AI employees`}
      submitLabel={saving ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存" : "Save"}
      submitShort={isZh ? "保存" : "Save"}
      canSubmit={canSubmit}
      onSubmit={() => void submit()}
      onClose={onClose}
      onCancel={onClose}
      failure={failure}
      testId="member-agent-access"
    >
      <FormField
        label={isZh ? "能不能用" : "Access"}
        hint={
          isZh
            ? "用的是你这台电脑和你的订阅。你能看到 TA 和 AI 员工的全部对话，TA 那边会有提示。"
            : "It runs on this computer and your subscription. You can read their conversations with the AI employees, and they are told so."
        }
      >
      <SegmentedControl size="sm" aria-label={isZh ? "能不能用" : "Access"} className="w-full">
        <SegmentedControlItem
          aria-pressed={!on}
          onClick={() => setOn(false)}
          className="flex-1 justify-center"
          data-testid="member-agent-access-off"
        >
          {isZh ? "关" : "Off"}
        </SegmentedControlItem>
        <SegmentedControlItem
          aria-pressed={on}
          onClick={() => setOn(true)}
          className="flex-1 justify-center"
          data-testid="member-agent-access-on"
        >
          {isZh ? "隔离使用" : "In a folder of their own"}
        </SegmentedControlItem>
      </SegmentedControl>
      </FormField>

      {on ? (
        <>
          <FormField
            label={isZh ? "可以用哪些 AI 员工" : "Which AI employees"}
            hint={
              isZh
                ? "TA 和选中的 AI 员工单独对话，只能用自己的文件夹，看不到你的文件和对话。能做什么（运行命令、联网、MCP）在 AI 员工自己的页面里设。"
                : "They talk to the ones you pick on their own, in a folder of their own, and see none of your files or conversations. What each may do for them (commands, the web, MCP) is set on its own page."
            }
          >
            <ListRows flush testId="member-agent-access-agents">
              {project.agents.map((agent) => {
                const allowed = canShareAgent(agent);
                return (
                  <ListRow
                    key={agent.id}
                    testId={`member-agent-access-agent-${agent.id}`}
                    picture={
                      <ListAvatar size="sm">
                        <AgentPortrait agent={agent} />
                      </ListAvatar>
                    }
                    title={agent.name}
                    meta={
                      allowed
                        ? agent.role?.trim() || undefined
                        : isZh
                          ? "暂时只能共享 Claude 的 AI 员工"
                          : "Only Claude's AI employees can be shared for now"
                    }
                    trailing={
                      allowed ? (
                        <Checkbox
                          checked={picked.has(agent.id)}
                          tabIndex={-1}
                          aria-hidden="true"
                          className="pointer-events-none"
                        />
                      ) : undefined
                    }
                    onOpen={allowed ? () => toggle(agent.id) : undefined}
                  />
                );
              })}
            </ListRows>
          </FormField>
          <FormField
            label={isZh ? "每个 AI 员工的每月额度（美元）" : "Monthly limit for each (USD)"}
            hint={
              isZh
                ? "按 API 价格估算，到了就停。留空是不限。"
                : "Estimated at API prices; it stops there. Empty is no limit."
            }
          >
            <Input
              size="sm"
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
              inputMode="decimal"
              aria-label={isZh ? "每月额度" : "Monthly limit"}
              data-testid="member-agent-access-monthly"
            />
          </FormField>
        </>
      ) : null}
    </FormPage>
  );
}
