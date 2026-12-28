import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import {
  ActionChip,
  Button,
  Checkbox,
  FormField,
  FormName,
  FormPage,
  Input,
  ListAvatar,
  ListRow,
  ListRows,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  UnstyledAction,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { getComposerEngineSpec } from "@/lib/composerEngineControls";
import { useI18n } from "@/lib/i18n";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { newChatTools, type NewChatTool } from "@/lib/newChat";
import { odkQueryClient } from "@/lib/queryClient";
import { listMachineAgents } from "@/lib/terminalBotsApi";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { AgentPortrait } from "./AgentPortrait.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const COLORS = ["#2563eb", "#059669", "#7c3aed", "#d97706", "#e11d48", "#0891b2"] as const;

/** An AI employee made with the project: what it is called, what it does, and what it runs on. */
export interface NewProjectAgent {
  name: string;
  role?: string;
  engine: NewChatTool;
  model?: string;
  effort?: string;
}

/** A project to make in one go. Only the name is needed. */
export interface NewProjectInput {
  name: string;
  color: string;
  /** Where its conversations start. */
  cwd?: string;
  /** AI employees that move in from the project they are in now. */
  moveAgentIds: string[];
  newAgent?: NewProjectAgent;
  /** People to invite by email, through Offdesk Cloud. */
  emails: string[];
}

/**
 * 新建项目: its name, the folder its conversations start in, the AI employees that work in it
 * and the people to invite. A dialog on the desktop, a page on touch.
 */
export function PrecisionNewProjectForm({
  open,
  onClose,
  agents,
  projectNameOf,
  folders,
  machineId,
  cloud,
  canLink,
  onCreate,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  /** Every AI employee there is; one belongs to one project. */
  agents: readonly PrecisionAgentMember[];
  /** The project an AI employee is in now. */
  projectNameOf: (agent: PrecisionAgentMember) => string;
  /** Folders used lately, to pick from. */
  folders: readonly string[];
  /** The computer a new AI employee starts on; without one there is none to make. */
  machineId: string | null;
  /** Signed in to Offdesk Cloud, which sends the invitations. */
  cloud: boolean;
  /** People can also join by a link, made under Members and invites. */
  canLink: boolean;
  onCreate: (input: NewProjectInput) => Promise<{ id: string } | void> | void;
  onCreated?: (project: { id: string; name: string }, then: { link: boolean }) => void;
}) {
  const isZh = useI18n().locale === "zh-CN";
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(COLORS[0]);
  const [cwd, setCwd] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [making, setMaking] = useState(false);
  const [agentName, setAgentName] = useState("");
  const [agentRole, setAgentRole] = useState("");
  const [engine, setEngine] = useState<NewChatTool | null>(null);
  const [model, setModel] = useState("");
  const [link, setLink] = useState(false);
  const [email, setEmail] = useState("");
  const [emails, setEmails] = useState<string[]>([]);
  const addEmail = () => {
    const next = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)) return;
    setEmails((prev) => (prev.includes(next) ? prev : [...prev, next]));
    setEmail("");
  };
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useDialogOpenInit(open, "new-project", () => {
    setName("");
    setColor(COLORS[0]);
    setCwd("");
    setPicked(new Set());
    setMaking(false);
    setAgentName("");
    setAgentRole("");
    setEngine(null);
    setModel("");
    setLink(false);
    setEmail("");
    setEmails([]);
    setFailure(null);
  });

  const { data: installed } = useQuery(
    {
      queryKey: ["offdesk", "machine-agents", machineId],
      queryFn: ({ signal }) => listMachineAgents(machineId!, signal),
      enabled: open && making && Boolean(machineId),
      staleTime: 120_000,
      retry: 1,
    },
    odkQueryClient,
  );
  const tools = newChatTools(installed);
  const tool = tools.find((t) => t.id === engine)?.id ?? tools[0].id;
  const spec = useMemo(
    () =>
      getComposerEngineSpec(tool, installed?.find((a) => a.agent === tool)?.models, model || null),
    [installed, model, tool],
  );
  const models = spec?.models ?? [];
  const modelId = models.find((m) => m.id === model)?.id ?? models[0]?.id ?? "";
  const chosen = models.find((m) => m.id === modelId);
  const effort =
    spec?.efforts.find((e) => e.id === chosen?.defaultEffort)?.id ??
    spec?.efforts.find((e) => e.id === "medium")?.id ??
    spec?.efforts[0]?.id;

  const moving = agents.filter((a) => picked.has(a.id));
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const shownFolders = useMemo(() => {
    const label = (dir: string) => dir.split("/").filter(Boolean).slice(-2).join("/") || dir;
    const seen = new Set<string>();
    return folders.filter((dir) => !seen.has(label(dir)) && seen.add(label(dir))).slice(0, 3);
  }, [folders]);
  const canSubmit = Boolean(name.trim()) && !creating && (!making || Boolean(agentName.trim()));

  const submit = async () => {
    if (!canSubmit) return;
    setCreating(true);
    setFailure(null);
    try {
      const created = await onCreate({
        name: name.trim(),
        color,
        cwd: cwd.trim() || undefined,
        moveAgentIds: [...picked],
        emails: cloud ? emails : [],
        newAgent: making
          ? {
              name: agentName.trim(),
              role: agentRole.trim() || undefined,
              engine: tool,
              model: modelId || undefined,
              effort,
            }
          : undefined,
      });
      onClose();
      if (created?.id) onCreated?.({ id: created.id, name: name.trim() }, { link });
    } catch (err) {
      setFailure(
        err instanceof Error ? err.message : isZh ? "没能创建项目" : "Couldn't create the project",
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <FormPage
      open={open}
      title={isZh ? "新建项目" : "New project"}
      submitLabel={creating ? (isZh ? "创建中…" : "Creating…") : isZh ? "创建项目" : "Create project"}
      submitShort={isZh ? "创建" : "Create"}
      canSubmit={canSubmit}
      onSubmit={() => void submit()}
      onClose={onClose}
      onCancel={onClose}
      failure={failure}
      hint={isZh ? "只有名字必填" : "Only the name is needed"}
      testId="new-project"
    >
      <FormName
        label={isZh ? "名字" : "Name"}
        value={name}
        onChange={setName}
        placeholder={isZh ? "例如：Acme 独立站" : "e.g. Acme storefront"}
        short={isZh ? "项目名字" : "Project name"}
        onEnter={() => void submit()}
        autoFocus
        testId="new-project-name"
      />
      <div className="flex items-center gap-2" data-testid="new-project-colors">
        {COLORS.map((swatch) => (
          <UnstyledAction
            key={swatch}
            onClick={() => setColor(swatch)}
            aria-label={swatch}
            aria-pressed={color === swatch}
            className={cn(
              "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
              color === swatch ? "scale-110 border-foreground" : "border-transparent",
            )}
          >
            <span className="size-4 rounded-full" style={{ backgroundColor: swatch }} />
          </UnstyledAction>
        ))}
      </div>

      <FormField
        label={isZh ? "工作目录" : "Folder"}
        hint={
          isZh
            ? "项目里新开的对话默认在这个目录。不填就每次再选。"
            : "New conversations in the project start here. Leave it empty to pick each time."
        }
      >
        <Input
          size="sm"
          value={cwd}
          onChange={(e) => setCwd(e.target.value)}
          placeholder="~/workspaces/acme-store"
          aria-label={isZh ? "工作目录" : "Folder"}
          className="font-mono"
          data-testid="new-project-cwd"
        />
        {shownFolders.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {shownFolders.map((dir) => (
              <ActionChip key={dir} active={cwd === dir} onClick={() => setCwd(dir)} title={dir}>
                <span className="truncate">{dir.split("/").filter(Boolean).slice(-2).join("/") || dir}</span>
              </ActionChip>
            ))}
          </div>
        ) : null}
      </FormField>

      <FormField
        label={isZh ? "AI 员工" : "AI employees"}
        hint={
          moving.length > 0
            ? isZh
              ? `${moving.map((a) => a.name).join("、")} 会从现在的项目移过来，对话和记忆一起带着。`
              : `${moving.map((a) => a.name).join(", ")} will move here from the project they are in now, with their conversations and memory.`
            : isZh
              ? "一个 AI 员工只在一个项目里。先不加也可以，之后在项目里添加。"
              : "An AI employee is in one project. You can add them later, in the project."
        }
      >
        {agents.length > 0 ? (
          <ListRows flush testId="new-project-agents">
            {agents.map((agent) => (
              <ListRow
                key={agent.id}
                testId={`new-project-agent-${agent.id}`}
                picture={
                  <ListAvatar size="sm">
                    <AgentPortrait agent={agent} />
                  </ListAvatar>
                }
                title={agent.name}
                meta={[agent.role?.trim(), isZh ? `现在在「${projectNameOf(agent)}」` : `Now in ${projectNameOf(agent)}`]
                  .filter(Boolean)
                  .join(" · ")}
                trailing={
                  <Checkbox
                    checked={picked.has(agent.id)}
                    tabIndex={-1}
                    aria-hidden="true"
                    className="pointer-events-none"
                  />
                }
                onOpen={() => toggle(agent.id)}
              />
            ))}
          </ListRows>
        ) : null}
        {!making && machineId ? (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setMaking(true)}
              data-testid="new-project-add-agent"
            >
              <Plus />
              {isZh ? "新建一个 AI 员工" : "New AI employee"}
            </Button>
          </div>
        ) : null}
      </FormField>

      {making ? (
        <FormField
          label={isZh ? "新建 AI 员工" : "New AI employee"}
          hint={
            isZh
              ? "和项目一起建好，档案和规矩之后在它的页面里写。"
              : "Made with the project. Its profile and rules are written on its page later."
          }
        >
          <div className="flex flex-col gap-2" data-testid="new-project-new-agent">
            <div className="flex items-center gap-2">
              <Input
                size="sm"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder={isZh ? "新 AI 员工的名字" : "The new AI employee's name"}
                aria-label={isZh ? "新 AI 员工的名字" : "The new AI employee's name"}
                autoFocus
                data-testid="new-project-agent-name"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={isZh ? "不新建了" : "Don't make one"}
                onClick={() => setMaking(false)}
              >
                <X />
              </Button>
            </div>
            <Input
              size="sm"
              value={agentRole}
              onChange={(e) => setAgentRole(e.target.value)}
              placeholder={isZh ? "职责（可不填），例如：界面和线框图" : "What it does (optional)"}
              aria-label={isZh ? "职责" : "What it does"}
              data-testid="new-project-agent-role"
            />
            <SegmentedControl
              size="sm"
              aria-label={isZh ? "用什么来做" : "What it runs on"}
              className="w-full"
            >
              {tools.map((t) => (
                <SegmentedControlItem
                  key={t.id}
                  aria-pressed={t.id === tool}
                  onClick={() => {
                    setEngine(t.id);
                    setModel("");
                  }}
                  className="flex-1 justify-center"
                  data-testid={`new-project-agent-engine-${t.id}`}
                >
                  {t.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
            {models.length > 0 ? (
              <Select
                value={modelId}
                onValueChange={(val) => {
                  if (typeof val === "string") setModel(val);
                }}
              >
                <SelectTrigger size="sm" data-testid="new-project-agent-model">
                  <SelectValue placeholder={isZh ? "选择模型" : "Select model"}>
                    {(val: string | null) =>
                      models.find((m) => m.id === val)?.label || val || (isZh ? "选择模型" : "Select model")
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {models.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
          </div>
        </FormField>
      ) : null}

      <FormField
        label={isZh ? "成员" : "People"}
        hint={
          cloud
            ? isZh
              ? "邮箱：回车添加，创建时由 Offdesk Cloud 发邀请邮件。链接：创建后打开「成员和邀请」，生成一条发给对方。"
              : "Email: press Enter to add; Offdesk Cloud sends the invitations when the project is made. Link: Members and invites opens after creating, to make one to send."
            : isZh
              ? "创建后打开「成员和邀请」，生成一条链接发给对方。登录 Offdesk Cloud 后还可以按邮箱邀请。"
              : "Members and invites opens after creating, to make a link to send. Sign in to Offdesk Cloud to invite by email too."
        }
      >
        {cloud ? (
          <>
            <Input
              size="sm"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={addEmail}
              onKeyDown={(e) => {
                if (isImeComposingEvent(e)) return;
                if (e.key === "Enter" || e.key === "," || e.key === " ") {
                  e.preventDefault();
                  addEmail();
                }
              }}
              placeholder="name@example.com"
              aria-label={isZh ? "成员的邮箱" : "A person's email"}
              data-testid="new-project-email"
            />
            {emails.length > 0 ? (
              <div className="flex flex-wrap gap-1" data-testid="new-project-emails">
                {emails.map((address) => (
                  <ActionChip
                    key={address}
                    onClick={() => setEmails((prev) => prev.filter((a) => a !== address))}
                    aria-label={isZh ? `不邀请 ${address}` : `Don't invite ${address}`}
                  >
                    <span className="truncate">{address}</span>
                    <X aria-hidden="true" className="size-3 text-muted-foreground" />
                  </ActionChip>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
        {canLink ? (
          <label className="flex items-center gap-2 text-body text-foreground">
            <Checkbox
              checked={link}
              onCheckedChange={(next) => setLink(next === true)}
              data-testid="new-project-link"
            />
            {isZh ? "创建后生成邀请链接" : "Make an invite link after creating"}
          </label>
        ) : null}
      </FormField>
    </FormPage>
  );
}
