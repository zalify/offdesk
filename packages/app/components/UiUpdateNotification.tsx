import { useEffect, useSyncExternalStore } from "react";
import {
  applyUiUpdate,
  canAutoApplyUiUpdate,
  cancelAutoReload,
  checkUiUpdate,
  formatUiProgress,
  getUiDownloadPercent,
  getUiUpdateState,
  startUiUpdateLifecycle,
  subscribeUiUpdates,
} from "../lib/uiUpdates";
import { isTauri } from "../lib/platform";
import { colors } from "../lib/colors";
import { Button } from "./Primitives.web";
import { rem } from "../lib/rem";

/** Only this successfully mounted subtree acknowledges the new UI, not its error boundary. */
export function UiUpdateLifecycle() {
  useEffect(() => {
    if (!isTauri()) return;
    return startUiUpdateLifecycle();
  }, []);
  return null;
}

export function UiUpdateNotification({ inline = false }: { inline?: boolean }) {
  const { status, busy, message, countdownSec, applying, deferredByBlocker } =
    useSyncExternalStore(subscribeUiUpdates, getUiUpdateState, getUiUpdateState);

  // Floating progress and countdowns are unified through `showNotice("ui-ota")`
  // (status line on Desktop, safe-area floating toast on Mobile) and the quiet
  // `↑ reload UI` status-bar trigger.
  if (!inline || !status?.enabled) return null;

  const phase = status.phase;
  const percent = getUiDownloadPercent(status);
  const inProgress =
    busy ||
    applying ||
    status.checking ||
    phase === "checking" ||
    phase === "downloading" ||
    phase === "verifying" ||
    phase === "applying";
  const showProgressBar = phase === "downloading" || phase === "verifying";
  const canApply = canAutoApplyUiUpdate(status);

  let text: string;
  if (applying || phase === "applying") {
    text = "Reloading interface…";
  } else if (phase === "downloading") {
    text = formatUiProgress(status);
  } else if (phase === "verifying") {
    text = "Verifying UI update…";
  } else if (busy || status.checking || phase === "checking") {
    text = "Checking for interface updates…";
  } else if (status.pendingVersion) {
    if (countdownSec !== null) {
      text = `Interface ${status.pendingVersion} is ready · reloading in ${countdownSec}s…`;
    } else if (canApply) {
      text = deferredByBlocker
        ? `Interface ${status.pendingVersion} is ready (waiting for active edits to finish).`
        : `Interface ${status.pendingVersion} is ready to reload.`;
    } else {
      text = `Interface ${status.pendingVersion} is ready. Restart the app to apply.`;
    }
  } else {
    text = message ?? "Interface updates install without replacing the app.";
  }

  return (
    <div
      data-testid="ui-update-settings"
      style={{
        fontSize: rem(12),
        marginTop: 12,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        alignItems: "flex-start",
      }}
    >
      <div style={{ color: colors.fg3, textTransform: "lowercase" }}>
        Interface: {status.currentVersion} · {status.channel}
      </div>
      <div
        role="status"
        aria-live="polite"
        style={{ fontFamily: "var(--font-sans)", fontSize: rem(13), color: colors.fg2 }}
      >
        {text}
      </div>
      {showProgressBar ? (
        <div
          data-testid="ui-update-progress-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
          style={{
            width: "100%",
            maxWidth: 280,
            height: 4,
            borderRadius: 2,
            background: colors.lineSoft,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: percent !== null ? `${percent}%` : "40%",
              height: "100%",
              background: colors.accent,
              transition: "width 120ms ease-out",
            }}
          />
        </div>
      ) : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {status.pendingVersion && canApply ? (
          <Button
            size="sm"
            testId="ui-update-reload-now"
            disabled={applying}
            onClick={() => void applyUiUpdate()}
            ariaLabel="Reload to apply interface update"
          >
            {applying ? "reloading…" : "reload now"}
          </Button>
        ) : null}
        {countdownSec !== null && status.pendingVersion ? (
          <Button
            size="sm"
            kind="secondary"
            onClick={() => cancelAutoReload(status.pendingVersion ?? undefined)}
            ariaLabel="Cancel automatic reload"
          >
            cancel
          </Button>
        ) : null}
        <Button
          size="sm"
          kind="secondary"
          disabled={inProgress}
          onClick={() => void checkUiUpdate()}
          ariaLabel="Check interface updates"
        >
          check interface updates
        </Button>
      </div>
    </div>
  );
}
