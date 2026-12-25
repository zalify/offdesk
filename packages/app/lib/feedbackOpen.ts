// OFF-176: opening 问题反馈 from anywhere (the sidebar, Settings, ⌘K, an error
// notice). The dialog shows at once (OFF-222): nothing here may wait first.

import { updateSettings } from "./api";
import { recordFeedbackLog } from "./feedbackLog";
import { useOdkUiStore, type FeedbackDialogState } from "./odkUiStore";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

let seq = 0;

export function openFeedback(
  source: FeedbackDialogState["source"],
  opts: { errorText?: string | null } = {},
): void {
  if (useOdkUiStore.getState().feedback) return;
  seq += 1;
  useOdkUiStore.getState().setFeedback({ source, errorText: opts.errorText ?? null, seq });
  void markFeedbackHintSeen();
}

export function closeFeedback(): void {
  useOdkUiStore.getState().setFeedback(null);
}

/** For an error notice: its action opens a report with the error in it. */
export function feedbackActionFor(errorText: string, isZh = true) {
  recordFeedbackLog("notice", errorText);
  return {
    label: isZh ? "反馈问题" : "Report",
    run: () => openFeedback("error", { errorText }),
  };
}

// ── The one-time hint next to the 问题反馈 button ──────────────────────────
// Kept in the Hub's settings, so it shows once per person, not once per device.

export const FEEDBACK_HINT_SETTING = "ui.feedbackHintSeen";

export async function markFeedbackHintSeen(): Promise<void> {
  if (odkQueryClient.getQueryData<boolean>(odkQueryKeys.feedbackHint()) !== false) return;
  setSharedQueryData<boolean>(odkQueryKeys.feedbackHint(), () => true, true);
  try {
    await updateSettings({ [FEEDBACK_HINT_SETTING]: "1" });
  } catch {
    // Shown again next time; nothing else depends on it
  }
}
