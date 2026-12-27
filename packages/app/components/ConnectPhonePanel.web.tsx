// Beside the first conversation: take it to the phone. The phone opens on the newest
// conversation, so once it's paired the agent's question is right there.

import { useEffect } from "react";
import { Smartphone, ShieldCheck } from "lucide-react";
import { ANDROID_APP_URL, IPHONE_APP_URL, useHubPhoneLink, usePairedPhone } from "@/lib/hubPhone";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { openExternalUrl } from "@/lib/openExternalUrl";
import { useSetupText } from "@/lib/setupText";
import { useConnectPhone } from "@/lib/useConnectPhone";
import { Badge, Button, NavRow, Separator, Spinner } from "@/components/odk-ui";
import { SecurePairingPanel } from "./SecureConnectionPanel";

export function GetPhoneApp() {
  const tr = useSetupText();
  return (
    <div className="flex flex-col gap-3">
      <Separator />
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
        <span>{tr("No app yet?", "还没有安装 App？")}</span>
        <Button
          variant="outline"
          size="xs"
          onClick={() => openExternalUrl(IPHONE_APP_URL)}
          aria-label={tr("iPhone app", "iPhone 版 App")}
        >
          iPhone
        </Button>
        <Button
          variant="outline"
          size="xs"
          onClick={() => openExternalUrl(ANDROID_APP_URL)}
          aria-label={tr("Android app", "Android 版 App")}
        >
          Android
        </Button>
      </div>
    </div>
  );
}

export function ConnectPhonePanel({
  onClose,
  remoteReady = false,
}: {
  onClose: () => void;
  /** Remote access is on (lib/useRemoteAccess.ts): the code then works on any network. */
  remoteReady?: boolean;
}) {
  const tr = useSetupText();
  const { link, setLink, error } = useHubPhoneLink();
  // It came on after the Hub's link was read: read the link again, for its remote address
  const needsRemoteAddress = remoteReady && link !== null && !link.secure_url;
  useEffect(() => {
    if (needsRemoteAddress) setLink(null);
    // Once per time remote access comes on, also when the Hub still gives no address
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteReady]);
  const { phone } = usePairedPhone(link);
  const setOpen = useOdkUiStore((state) => state.setPhonePanelOpen);

  // Open until closed by hand: pairing a phone ends the step, and must not hide the result
  useEffect(() => setOpen(true), [setOpen]);

  return (
    <aside
      className="flex w-[320px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-border-outline bg-surface p-5"
      aria-label={tr("Connect your phone", "连接手机")}
      data-testid="connect-phone-panel"
    >
      {phone ? (
        <>
          <div>
            <Badge variant="success">
              <ShieldCheck className="size-3" aria-hidden="true" />
              <span>{tr("Connected", "已连接")}</span>
            </Badge>
          </div>
          <h2 className="m-0 text-lg font-semibold tracking-tight text-foreground">
            {tr(`This conversation is on ${phone.name}`, `这个对话已同步到 ${phone.name}`)}
          </h2>
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            {tr(
              "When the agent asks you something, tap an answer on your phone. It goes on working here.",
              "智能体问你问题时，在手机上点选答案，它会在这台 Mac 上继续工作。",
            )}
          </p>
          <Button variant="primary" onClick={onClose} data-testid="connect-phone-done">
            {tr("Done", "完成")}
          </Button>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <h2 className="m-0 text-lg font-semibold tracking-tight text-foreground">
              {tr("Take this conversation to your phone", "把这个对话带到手机上")}
            </h2>
            <p className="m-0 text-sm leading-relaxed text-muted-foreground">
              {link?.secure_url
                ? tr(
                    "Scan it with the Offdesk app. Your phone connects from any network.",
                    "用手机上的 Offdesk App 扫码，不在同一个 Wi‑Fi 下也能连接。",
                  )
                : tr(
                    "Your phone and this Mac need to be on the same Wi-Fi.",
                    "手机和这台 Mac 需要连接同一个 Wi‑Fi。",
                  )}
            </p>
          </div>
          {link ? (
            <SecurePairingPanel
              auto
              baseUrl={link.secure_url ?? link.url}
              managed={Boolean(link.secure_url)}
            />
          ) : (
            <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-3.5" />
              {error ?? tr("Waiting for the Hub…", "等待 Hub…")}
            </span>
          )}
          <GetPhoneApp />
          <Button variant="outline" onClick={onClose} data-testid="connect-phone-later">
            {tr("Connect later", "稍后再连")}
          </Button>
        </>
      )}
    </aside>
  );
}

/** The panel while its step is open, else nothing. */
export function ConnectPhoneAside({ remoteReady }: { remoteReady?: boolean }) {
  const { open, close } = useConnectPhone();
  return open ? <ConnectPhonePanel onClose={close} remoteReady={remoteReady} /> : null;
}

/** In the sidebar until a phone is paired. */
export function ConnectPhoneRow() {
  const tr = useSetupText();
  const { open, pending, show } = useConnectPhone();
  if (!pending || open) return null;
  return (
    <NavRow
      tone="accent"
      density="compact"
      className="mb-2"
      leading={<Smartphone className="size-3.5" aria-hidden="true" />}
      onClick={show}
      data-testid="connect-phone-row"
    >
      {tr("Connect your phone", "连接手机")}
    </NavRow>
  );
}
