// What a stopped hub setup says (D3): which step stopped, why, and the fix the
// app can apply itself. Pure, so every failure can be read in a test.

import type { HubPortCheck, HubStatus } from "./desktopHub";
import { setupText, type SetupText } from "./setupText";

const english = setupText(false);

export const SETUP_STEP_COUNT = 4;

export interface SetupFailure {
  /** The setup step that stopped, 0–3. */
  step: number;
  eyebrow: string;
  title: string;
  detail?: string;
  /** The fix, when the app has one. Without a port it's the install again. */
  fix?: { label: string; port?: number };
}

/** Which of the four steps are done, in the order they run. */
export function setupProgress(status: HubStatus): boolean[] {
  const setup = status.setup;
  return [
    setup?.hub_running ?? status.listening,
    setup?.machine_registered ?? false,
    setup?.node_online ?? false,
    setup?.tmux_available ?? false,
  ];
}

export function portFailure(
  { port, holder, next_free }: HubPortCheck,
  tr: SetupText = english,
): SetupFailure {
  const by = holder ? `${holder.name} (pid ${holder.pid})` : tr("another program", "其他程序");
  return {
    step: 0,
    eyebrow: tr("error: the hub didn’t start", "Hub 未能启动"),
    title: tr(`Port ${port} is in use by ${by}.`, `端口 ${port} 已被 ${by} 占用。`),
    detail: next_free
      ? tr(
          "Another hub or a dev server may be running. Offdesk can use the next free port instead.",
          "可能有另一个 Hub 或开发服务器正在运行。Offdesk 可以改用下一个空闲端口。",
        )
      : tr(
          "Another hub or a dev server may be running. Stop it, then retry.",
          "可能有另一个 Hub 或开发服务器正在运行。请先停止它，然后重试。",
        ),
    fix: next_free ? { label: tr(`Use port ${next_free} and retry`, `改用端口 ${next_free} 重试`), port: next_free } : undefined,
  };
}

/** The steps before tmux have to pass for tmux to be what stopped setup. */
export function setupFailure(
  error: string,
  status: HubStatus,
  tr: SetupText = english,
): SetupFailure {
  const step = setupProgress(status).indexOf(false);
  if (step === 3 && status.setup) {
    return {
      step,
      eyebrow: tr("error: tmux didn’t start", "tmux 未能启动"),
      title: tr("tmux can’t run from where the app is now.", "App 移动后，tmux 无法从当前位置运行。"),
      detail: tr(
        "The copy bundled with Offdesk usually breaks when the app moves after setup. Setting the hub up again points it at the right place.",
        "设置完成后移动 App，内置的 tmux 通常会失效。重新设置 Hub 即可恢复。",
      ),
      fix: { label: tr("Repair tmux and retry", "修复 tmux 并重试") },
    };
  }
  return {
    step: Math.max(step, 0),
    eyebrow: tr("error: setup stopped", "设置已停止"),
    title: error.replace(/^Error:\s*/, ""),
  };
}

/** For an issue. Built from checks only: no link, token or log. */
export function setupDiagnostics(status: HubStatus, failure: SetupFailure, appVersion: string | null): string {
  const names = ["hub running", "machine registered", "node online", "tmux available"];
  const checks = setupProgress(status).map((done, index) => `${done ? "[x]" : "[ ]"} ${names[index]}`);
  return [
    `Offdesk ${appVersion ?? "(version unknown)"}`,
    navigator.userAgent,
    `port ${status.port ?? 4317}, ${status.listening ? "something answers" : "nothing answers"}`,
    `hub service ${status.hub_installed ? "installed" : "not installed"}, node service ${status.node_installed ? "installed" : "not installed"}`,
    ...checks,
    `stopped at step ${failure.step + 1} of ${SETUP_STEP_COUNT}: ${failure.title}`,
    ...(status.setup?.error ? [`setup check: ${status.setup.error}`] : []),
  ].join("\n");
}
