// A browser code scanned for a hub older than this app. The phone would
// show the interface built into that hub, so say so before it happens and
// offer encrypted pairing, which keeps the app's own interface.

import { AlertCircle, ArrowLeft, QrCode } from "lucide-react";
import { hubInterfaceLabel } from "@/lib/hubVersionCheck";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Wordmark,
} from "@/components/odk-ui";

export function OldHubNotice({
  host,
  appVersion,
  hub,
  target,
  busy,
  error,
  onBack,
  onScanEncrypted,
  onOpenAnyway,
}: {
  host: string;
  /** This app's own version; the row is left out until it is known. */
  appVersion: string | null;
  /** The hub's version, null for a hub from before 0.23. */
  hub: string | null;
  /** The hub version to update to (built with, capped at the newest release). */
  target: string;
  busy: boolean;
  error: string | null;
  /** Back to the welcome screen, nothing opened. */
  onBack: () => void;
  onScanEncrypted: () => void;
  onOpenAnyway: () => void;
}) {
  const hubLabel = hubInterfaceLabel(hub);

  const row = (label: string, value: string, attention = false) => (
    <div className="flex items-baseline justify-between gap-3 py-2 text-xs">
      <span className="min-w-0 text-muted-foreground">{label}</span>
      <span
        className={
          attention
            ? "shrink-0 whitespace-nowrap font-mono font-medium text-destructive-foreground"
            : "shrink-0 whitespace-nowrap font-mono font-medium text-foreground"
        }
      >
        {value}
      </span>
    </div>
  );

  return (
    <div
      data-testid="old-hub-notice"
      className="flex min-h-screen w-full justify-center bg-background px-5 pt-[calc(env(safe-area-inset-top)+24px)] pb-[calc(env(safe-area-inset-bottom)+24px)] font-sans text-foreground"
    >
      <div className="flex w-full max-w-[440px] flex-col gap-5">
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            disabled={busy}
            data-testid="old-hub-back"
          >
            <ArrowLeft aria-hidden="true" />
            <span>Back</span>
          </Button>
          <Wordmark size={15} />
        </div>

        <div className="flex flex-col gap-2">
          <div>
            <Badge variant="warning">Connect {host}</Badge>
          </div>
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
            This Hub is older than your app
          </h1>
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            You scanned a browser code. With it, the phone shows the interface
            built into the Hub, not the one in this app.
          </p>
        </div>

        <CardFrame>
          <CardPanel className="divide-y divide-border py-1">
            {appVersion ? row("This app", appVersion) : null}
            {row(`${host} Hub`, hubLabel, true)}
            {row(
              "You would see",
              hub ? `${hub} interface` : "An older interface",
              true,
            )}
          </CardPanel>
        </CardFrame>

        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-sm font-semibold text-foreground">
            To get the new interface
          </h2>
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            Pair encrypted: on {host} open Settings → Phone and scan the
            encrypted code. Or update the Hub on {host} to {target}.
          </p>
        </div>

        {error ? (
          <Alert variant="error">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <div className="mt-auto flex flex-col gap-2.5 pt-2">
          <Button
            variant="primary"
            size="lg"
            fullWidth
            onClick={onScanEncrypted}
            disabled={busy}
            data-testid="old-hub-scan-encrypted"
          >
            <QrCode aria-hidden="true" />
            <span>Scan the encrypted code</span>
          </Button>
          <Button
            variant="outline"
            size="lg"
            fullWidth
            onClick={onOpenAnyway}
            disabled={busy}
            data-testid="old-hub-open-anyway"
          >
            {hub
              ? `Open the ${hub} interface anyway`
              : "Open the older interface anyway"}
          </Button>
        </div>
      </div>
    </div>
  );
}
