// OFF-176: opening 问题反馈 from anywhere (the sidebar, Settings, ⌘K, an error
// notice). The page is captured first, so the report starts with a screenshot
// of what the person was looking at, without the dialog in it.

import { useQuery } from "@tanstack/react-query";
import { getSettings, updateSettings } from "./api";
import { captureCurrentPage } from "./feedbackCapture";
import { recordFeedbackLog } from "./feedbackLog";
import { useOdkUiStore, type FeedbackDialogState } from "./odkUiStore";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

let seq = 0;
let opening = false;

export async function openFeedback(
  source: FeedbackDialogState["source"],
  opts: { errorText?: string | null } = {},
): Promise<void> {
  if (opening || useOdkUiStore.getState().feedback) return;
  opening = true;
  try {
    // An open menu or sheet would be in the capture: let the tap's close finish first
    await new Promise((resolve) => setTimeout(resolve, 120));
    const pageCapture = await captureCurrentPage();
    seq += 1;
    useOdkUiStore.getState().setFeedback({ source, errorText: opts.errorText ?? null, pageCapture, seq });
  } finally {
    opening = false;
  }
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
    run: () => void openFeedback("error", { errorText }),
  };
}

// ── The one-time hint next to the 问题反馈 button ──────────────────────────
// Kept in the Hub's settings, so it shows once per person, not once per device.

export const FEEDBACK_HINT_SETTING = "ui.feedbackHintSeen";

export function useFeedbackHintVisible(hubConnected: boolean): boolean {
  const { data } = useQuery<boolean>({
    queryKey: odkQueryKeys.feedbackHint(),
    enabled: hubConnected,
    staleTime: Infinity,
    queryFn: async () => (await getSettings()).settings?.[FEEDBACK_HINT_SETTING] === "1",
  }, odkQueryClient);
  return hubConnected && data === false;
}

export async function markFeedbackHintSeen(): Promise<void> {
  if (odkQueryClient.getQueryData<boolean>(odkQueryKeys.feedbackHint()) !== false) return;
  setSharedQueryData<boolean>(odkQueryKeys.feedbackHint(), () => true, true);
  try {
    await updateSettings({ [FEEDBACK_HINT_SETTING]: "1" });
  } catch {
    // Shown again next time; nothing else depends on it
  }
}
