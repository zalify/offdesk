// The first thing a person asks an agent to do, right after this computer became their
// Hub, and the phone that then joins that conversation. What was done or put off is kept
// in the Hub (`/api/onboarding`), so quitting halfway picks up where it stopped.

import type { HubOnboarding } from "./api";
import { getDeviceId, markOnboardingTipSeen, requestControl } from "./api";
import { odkQueryKeys, setSharedQueryData } from "./queryClient";
import { setupText } from "./setupText";
import { startAgentRun } from "./terminalBotsApi";
import type { StartedAgentRun } from "@offdesk/shared";

/** The first task was started or skipped. */
export const FIRST_TASK_TIP = "first-task";
/** The step was shown. Installing an agent opens a terminal, which counts as a session. */
export const FIRST_TASK_SHOWN_TIP = "first-task-shown";
/** The phone panel beside the first conversation was closed. */
export const CONNECT_PHONE_TIP = "connect-phone";

export type FirstTaskAgent = "claude" | "codex" | "antigravity";

export const FIRST_TASK_AGENTS: readonly {
  id: FirstTaskAgent;
  label: string;
  /** Installs it, then opens it to sign in. None: Offdesk doesn't offer to install it. */
  install?: string;
  signIn: string;
}[] = [
  {
    id: "claude",
    label: "Claude Code",
    install:
      'curl -fsSL https://claude.ai/install.sh | bash && "$HOME/.local/bin/claude"',
    signIn: "claude",
  },
  {
    id: "codex",
    label: "Codex",
    install:
      'curl -fsSL https://chatgpt.com/codex/install.sh | sh && "$HOME/.local/bin/codex"',
    signIn: "codex",
  },
  { id: "antigravity", label: "Antigravity", signIn: "agy" },
];

export interface FirstTaskOption {
  id: "pick" | "review" | "tidy";
  title: string;
  hint: string;
  /** The conversation's name. */
  label: string;
  prompt: string;
}

/**
 * Each looks first and ends in a multiple-choice question, so the person's next step is a
 * tap, on the computer or the phone.
 */
export function firstTaskOptions(isZh: boolean): FirstTaskOption[] {
  const tr = setupText(isZh);
  return [
    {
      id: "pick",
      title: tr(
        "Find the 3 things most worth doing here, and ask me which to start with",
        "看看这个项目，挑出 3 件最值得先做的事，问我先做哪一件",
      ),
      hint: tr("Changes nothing until you choose", "你选之前不会改动任何文件"),
      label: tr("3 things worth doing first", "挑出 3 件最值得先做的事"),
      prompt: tr(
        "Look through this project and find the 3 things most worth doing first. Prefer small ones you can finish and check in this conversation. Don't change any files yet. Then ask me which one to start with as a multiple-choice question (use your question tool if you have one), with a short reason for each and your recommendation first. Once I choose, do that one, check it, and tell me what changed. Don't commit anything.",
        "看看这个项目，挑出 3 件最值得先做的事，优先选能在这次对话里做完并检查好的小事。先不要改动任何文件。然后用一道选择题问我先做哪一件（有提问工具就用它），每个选项附一句理由，把你推荐的放在第一个。我选好以后就去做那一件，做完检查一遍，告诉我改了什么。不要提交代码。",
      ),
    },
    {
      id: "review",
      title: tr(
        "Check the last week of changes for problems",
        "检查最近一周的改动，看有没有问题",
      ),
      hint: tr("For a project under Git", "适合用 Git 管理的项目"),
      label: tr("Check last week's changes", "检查最近一周的改动"),
      prompt: tr(
        "Check the changes made in this project over the last week and look for problems. Don't change any files yet. Tell me what you found in a few lines, most serious first, then ask me which one to fix as a multiple-choice question (use your question tool if you have one). Once I choose, fix it, check it, and tell me what changed. Don't commit anything.",
        "检查这个项目最近一周的改动，找出有问题的地方。先不要改动任何文件。用几行话告诉我发现了什么，最严重的放前面，然后用一道选择题问我先修哪一个（有提问工具就用它）。我选好以后就去修，修完检查一遍，告诉我改了什么。不要提交代码。",
      ),
    },
    {
      id: "tidy",
      title: tr(
        "Tidy up this folder, and show me the plan first",
        "整理这个文件夹，先给我看方案",
      ),
      hint: tr("Works for any folder, not only code", "任何文件夹都可以，不限代码"),
      label: tr("Tidy up this folder", "整理这个文件夹"),
      prompt: tr(
        "Look at what is in this folder and work out how to tidy it up. Don't move, rename or delete anything yet. Show me a short plan, then ask me how to go ahead as a multiple-choice question (use your question tool if you have one). Once I choose, do it, never delete a file without asking, and tell me what moved where.",
        "看看这个文件夹里有什么，想一个整理方案。先不要移动、重命名或删除任何东西。给我看简短的方案，然后用一道选择题问我怎么做（有提问工具就用它）。我选好以后就去做，删除任何文件前都要先问我，做完告诉我什么移到了哪里。",
      ),
    },
  ];
}

function readable(onboarding: HubOnboarding | undefined): onboarding is HubOnboarding {
  return Array.isArray(onboarding?.tips_seen) && typeof onboarding?.done?.session === "boolean";
}

/** Someone who already used Offdesk isn't asked. */
export function shouldOfferFirstTask(onboarding: HubOnboarding | undefined): boolean {
  if (!readable(onboarding)) return false;
  if (onboarding.tips_seen.includes(FIRST_TASK_TIP)) return false;
  return !onboarding.done.session || onboarding.tips_seen.includes(FIRST_TASK_SHOWN_TIP);
}

/** Past the first task, with no phone yet. */
export function phoneStepPending(onboarding: HubOnboarding | undefined): boolean {
  return (
    readable(onboarding) &&
    onboarding.tips_seen.includes(FIRST_TASK_TIP) &&
    !onboarding.done.phone
  );
}

/** Whether the phone panel shows on its own, before the person opened or closed it. */
export function phonePanelShowsItself(onboarding: HubOnboarding | undefined): boolean {
  return phoneStepPending(onboarding) && !onboarding?.tips_seen.includes(CONNECT_PHONE_TIP);
}

export async function markFirstRunTip(tip: string): Promise<void> {
  const next = await markOnboardingTipSeen(tip);
  setSharedQueryData<HubOnboarding>(odkQueryKeys.onboarding(), next, next);
}

/**
 * Folders the person's own agents worked in lately, newest first: not the home folder, not
 * a temporary or hidden one, nor anything inside a hidden one (agents' own worktrees).
 */
export function recentProjectFolders(
  sessions: readonly { cwd: string }[],
  home: string,
  limit = 3,
): string[] {
  const homeDir = home.replace(/\/+$/, "");
  const out: string[] = [];
  for (const { cwd } of sessions) {
    const path = cwd.replace(/\/+$/, "");
    if (!path || path === homeDir || out.includes(path)) continue;
    if (/^(\/private)?\/(tmp|var)(\/|$)/.test(path)) continue;
    if (path.split("/").some((part) => part.startsWith("."))) continue;
    out.push(path);
    if (out.length >= limit) break;
  }
  return out;
}

/** `/Users/a/Code/shop` as `~/Code/shop`. */
export function shortPath(path: string, home: string): string {
  const homeDir = home.replace(/\/+$/, "");
  if (!homeDir) return path;
  if (path === homeDir) return "~";
  return path.startsWith(`${homeDir}/`) ? `~${path.slice(homeDir.length)}` : path;
}

/** The agent to start with: the one used last, else the first installed in our order. */
export function preferredAgent(
  installed: readonly { agent: string }[],
  sessions: readonly { agent: string }[],
): FirstTaskAgent | null {
  const has = (id: string) => installed.some((entry) => entry.agent === id);
  const known = (id: string) => FIRST_TASK_AGENTS.find((entry) => entry.id === id)?.id;
  const used = sessions.find((session) => has(session.agent) && known(session.agent));
  if (used) return known(used.agent) ?? null;
  return FIRST_TASK_AGENTS.find((entry) => has(entry.id))?.id ?? null;
}

export async function startFirstTask(input: {
  machineId: string;
  agent: FirstTaskAgent;
  cwd: string;
  prompt: string;
  label?: string;
}): Promise<StartedAgentRun> {
  const deviceId = getDeviceId();
  // The Hub may already have given this device control
  await requestControl(input.machineId, deviceId).catch(() => {});
  return startAgentRun({
    machine_id: input.machineId,
    agent: input.agent,
    cwd: input.cwd,
    label: input.label,
    prompt: input.prompt,
    device_id: deviceId,
    permission_mode: "auto",
  });
}

