// Settings › device, on the computer that is the Hub: whether phones can reach it away
// from its Wi‑Fi. It turns itself on for a signed-in Offdesk account (lib/remoteAccess.ts);
// this card says where that stands and turns it off or back on.

import type { CloudWorkspaceState } from "@/lib/cloudClient";
import { useSetupText } from "@/lib/setupText";
import { useRemoteAccess } from "@/lib/useRemoteAccess";
import { Badge, Button, SectionCard, Spinner, StatusDot } from "@/components/odk-ui";

export function RemoteAccessCard({ cloudWorkspace }: { cloudWorkspace?: CloudWorkspaceState }) {
  const tr = useSetupText();
  const { onHub, signedIn, access, working, error, turnOn, turnOff } = useRemoteAccess(cloudWorkspace);
  if (!onHub) return null;

  const state = !signedIn ? "signed-out" : (access?.state ?? "starting");
  const on = state === "ready" || state === "verifying" || state === "starting";
  const badge =
    state === "ready"
      ? tr("On", "已开启")
      : state === "verifying" || state === "starting"
        ? tr("Turning on", "正在开启")
        : state === "failed"
          ? tr("Not working", "未生效")
          : tr("Off", "未开启");
  const line =
    state === "ready"
      ? tr(
          "Your phone reaches this computer from any network. What it carries is end-to-end encrypted.",
          "手机不在同一个 Wi‑Fi 下也能连接这台电脑，传输内容端到端加密。",
        )
      : state === "verifying" || state === "starting"
        ? tr(
            "Checking the connection. Keep this computer online.",
            "正在检查连接，请保持这台电脑联网。",
          )
        : state === "off"
          ? tr(
              "Your phone connects only on the same Wi‑Fi as this computer.",
              "手机只能在与这台电脑相同的 Wi‑Fi 下连接。",
            )
          : state === "no-access"
            ? tr(
                "Remote access is by invitation for now. Enter an invitation code under Account to turn it on.",
                "远程连接目前仅对受邀账号开放。在「账户」中填写邀请码后自动开启。",
              )
            : state === "other-computer"
              ? tr(
                  "This account's remote access is in use on another computer. An account has one for now.",
                  "此账号的远程连接已用于另一台电脑，目前每个账号仅支持一台。",
                )
              : state === "signed-out"
                ? tr(
                    "Sign in to your Offdesk account and it turns on by itself.",
                    "登录 Offdesk 账号后自动开启。",
                  )
                : tr("Remote access could not be turned on.", "远程连接未能开启。");
  const detail = access?.state === "failed" ? access.message : error;

  return (
    <SectionCard
      data-testid="settings-remote-access"
      title={tr("Remote access", "远程连接")}
      action={
        <Badge variant="outline">
          {working ? <Spinner className="size-3" /> : <StatusDot tone={state === "ready" ? "online" : "offline"} size="xs" />}
          {badge}
        </Badge>
      }
      actions={
        !signedIn ? undefined : on ? (
          <Button
            variant="outline"
            size="sm"
            disabled={working}
            onClick={turnOff}
            data-testid="settings-remote-access-off"
          >
            {tr("Turn off", "关闭")}
          </Button>
        ) : state === "off" || state === "failed" ? (
          <Button
            variant="outline"
            size="sm"
            disabled={working}
            onClick={turnOn}
            data-testid="settings-remote-access-on"
          >
            {state === "failed" ? tr("Try again", "重试") : tr("Turn on", "开启")}
          </Button>
        ) : undefined
      }
    >
      <p className="m-0 text-sub text-foreground">{line}</p>
      {access?.state === "ready" && access.url ? (
        <p className="m-0 break-all font-mono text-sub text-muted-foreground">{access.url}</p>
      ) : null}
      {detail ? (
        <p role="alert" className="m-0 text-sub text-destructive-foreground">
          {detail}
        </p>
      ) : null}
    </SectionCard>
  );
}
