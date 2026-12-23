// OFF-176 问题反馈: one form, in a dialog (opened from the sidebar, ⌘K or an
// error notice) and as a Settings page. A description, screenshots (the page
// as it was, or from the photo library) and the facts gathered on their own,
// all shown before sending. Offdesk Cloud keeps it and opens a task for the team.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, CircleCheck, ImagePlus, MessageSquareWarning, X } from "lucide-react";

import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileInput,
  IconButton,
  NoticeBanner,
  Popover,
  PopoverDescription,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
  SectionCard,
  Textarea,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { getServerUrl } from "@/lib/serverUrl";
import { isTauri } from "@/lib/platform";
import { loadCloudConfig } from "@/lib/cloudClient";
import {
  buildFeedbackEnvironment,
  feedbackEnvironmentRows,
  feedbackEnvironmentSummary,
  type FeedbackConnectionMode,
  type FeedbackEnvironment,
} from "@/lib/feedbackEnvironment";
import { feedbackLogEntries, formatFeedbackLog } from "@/lib/feedbackLog";
import {
  FEEDBACK_MAX_DESCRIPTION,
  FEEDBACK_MAX_SCREENSHOTS,
  feedbackErrorMessage,
  submitFeedback,
  type FeedbackReceipt,
} from "@/lib/feedbackApi";
import { captureCurrentPage, FEEDBACK_EXCLUDE_LAYER, prepareScreenshot } from "@/lib/feedbackCapture";
import {
  closeFeedback,
  markFeedbackHintSeen,
  openFeedback,
  useFeedbackHintVisible,
} from "@/lib/feedbackOpen";
import { useConnectPhone } from "@/lib/useConnectPhone";
import { openExternalUrl } from "@/lib/openExternalUrl";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  HUB_VERSION_QUERY_KEY,
  MACHINES_USAGE_QUERY_KEY,
} from "@/lib/useMachineModelUsage";
import type { HubVersionInfo, MachineModelUsageSnapshot } from "@offdesk/shared";

export type FeedbackConnection = FeedbackConnectionMode | null;

// ── Gathering the environment ────────────────────────────────────────────

function useAppVersion(): string | null {
  const { data } = useQuery<string | null>({
    queryKey: odkQueryKeys.appVersion(),
    staleTime: Infinity,
    queryFn: async () => {
      if (!isTauri()) return null;
      try {
        return await (await import("@tauri-apps/api/app")).getVersion();
      } catch {
        return null;
      }
    },
  }, odkQueryClient);
  return data ?? null;
}

function currentPageLabel(): string {
  const { activeNav, settingsSection, stageOpen, activeStageTab } = useOdkUiStore.getState();
  const parts: string[] = [activeNav];
  if (activeNav === "settings" && settingsSection) parts.push(settingsSection);
  if (stageOpen) parts.push(`stage:${activeStageTab}`);
  const path = typeof window === "undefined" ? "" : window.location.pathname;
  return `${parts.join(" › ")}${path && path !== "/" ? ` (${path})` : ""}`;
}

/** The environment as of now; `refresh` takes it again (on open). */
function useFeedbackEnvironment(connection: FeedbackConnection, openKey: number) {
  const appVersion = useAppVersion();
  return useMemo<FeedbackEnvironment>(() => {
    const hubVersion = odkQueryClient.getQueryData<HubVersionInfo>(HUB_VERSION_QUERY_KEY);
    const nodes = odkQueryClient.getQueryData<MachineModelUsageSnapshot[]>(MACHINES_USAGE_QUERY_KEY);
    let hubUrl: string | null = null;
    try {
      hubUrl = getServerUrl();
    } catch {
      hubUrl = null;
    }
    const cloud = loadCloudConfig();
    return buildFeedbackEnvironment({
      userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
      maxTouchPoints: typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints,
      inApp: isTauri(),
      appVersion,
      uiVersion:
        typeof window === "undefined"
          ? null
          : ((window as Window & { __OFFDESK_UI_VERSION__?: string }).__OFFDESK_UI_VERSION__ ?? "bundled"),
      screen:
        typeof window === "undefined"
          ? null
          : { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 },
      page: currentPageLabel(),
      hubUrl,
      hubVersion: hubVersion?.hub ?? null,
      connection,
      language:
        (typeof document !== "undefined" && document.documentElement.lang) ||
        (typeof navigator !== "undefined" ? navigator.language : null),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null,
      signedInToCloud: Boolean(cloud?.token),
      nodes: nodes ?? [],
    });
    // openKey: taken again each time the form opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appVersion, connection, openKey]);
}

// ── The draft ────────────────────────────────────────────────────────────

interface Shot {
  id: number;
  blob: Blob;
  url: string;
  fromPage: boolean;
}

type SendState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "sent"; receipt: FeedbackReceipt }
  | { status: "failed"; message: string };

function newClientKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16),
  );
}

let shotSeq = 0;

function useFeedbackDraft(isZh: boolean) {
  const [description, setDescription] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [includeLogs, setIncludeLogs] = useState(true);
  const [clientKey, setClientKey] = useState(newClientKey);
  const [send, setSend] = useState<SendState>({ status: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const shotsRef = useRef(shots);
  shotsRef.current = shots;

  useEffect(() => () => shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  const addShots = useCallback((blobs: Array<{ blob: Blob; fromPage: boolean }>) => {
    setShots((prev) => {
      const room = FEEDBACK_MAX_SCREENSHOTS - prev.length;
      const next = blobs.slice(0, Math.max(0, room)).map(({ blob, fromPage }) => ({
        id: ++shotSeq,
        blob,
        url: URL.createObjectURL(blob),
        fromPage,
      }));
      return [...prev, ...next];
    });
  }, []);

  const removeShot = useCallback((id: number) => {
    setShots((prev) => {
      const gone = prev.find((s) => s.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return prev.filter((s) => s.id !== id);
    });
  }, []);

  const reset = useCallback(
    (start: { description?: string }) => {
      shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url));
      setShots([]);
      setDescription(start.description ?? "");
      setIncludeLogs(true);
      setClientKey(newClientKey());
      setSend({ status: "idle" });
      setNotice(null);
    },
    [],
  );

  const pickFiles = useCallback(
    async (files: FileList | null) => {
      if (!files?.length) return;
      const prepared: Array<{ blob: Blob; fromPage: boolean }> = [];
      let skipped = 0;
      for (const file of Array.from(files)) {
        const blob = await prepareScreenshot(file);
        if (blob) prepared.push({ blob, fromPage: false });
        else skipped += 1;
      }
      const room = FEEDBACK_MAX_SCREENSHOTS - shotsRef.current.length;
      if (prepared.length > room) skipped += prepared.length - room;
      addShots(prepared);
      setNotice(
        skipped
          ? isZh
            ? `有 ${skipped} 张图片没加上（最多 ${FEEDBACK_MAX_SCREENSHOTS} 张，只支持图片）`
            : `${skipped} image(s) not added (${FEEDBACK_MAX_SCREENSHOTS} max, images only)`
          : null,
      );
    },
    [addShots, isZh],
  );

  const submit = useCallback(
    async (environment: FeedbackEnvironment) => {
      if (!description.trim() || send.status === "sending") return;
      setSend({ status: "sending" });
      try {
        const receipt = await submitFeedback({
          description,
          environment,
          logs: includeLogs ? formatFeedbackLog() : null,
          screenshots: shots.map((s) => s.blob),
          clientKey,
        });
        setSend({ status: "sent", receipt });
      } catch (error) {
        setSend({ status: "failed", message: feedbackErrorMessage(error, isZh) });
      }
    },
    [clientKey, description, includeLogs, isZh, send.status, shots],
  );

  return {
    description,
    setDescription,
    shots,
    addShots,
    removeShot,
    pickFiles,
    includeLogs,
    setIncludeLogs,
    send,
    notice,
    setNotice,
    reset,
    submit,
  };
}

type FeedbackDraft = ReturnType<typeof useFeedbackDraft>;

// ── The form ─────────────────────────────────────────────────────────────

function FeedbackFields({
  isZh,
  draft,
  environment,
  onCapture,
  capturing,
}: {
  isZh: boolean;
  draft: FeedbackDraft;
  environment: FeedbackEnvironment;
  onCapture: () => void;
  capturing: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [showEnv, setShowEnv] = useState(false);
  const logs = feedbackLogEntries();
  const rows = feedbackEnvironmentRows(environment, isZh);
  const full = draft.shots.length >= FEEDBACK_MAX_SCREENSHOTS;
  const disabled = draft.send.status === "sending";

  return (
    <div className="flex flex-col gap-4" data-testid="precision-feedback-fields">
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-foreground">
          {isZh ? "问题描述" : "What happened"}
          <span className="ms-1 text-danger">*</span>
        </span>
        <Textarea
          data-testid="precision-feedback-description"
          value={draft.description}
          maxLength={FEEDBACK_MAX_DESCRIPTION}
          disabled={disabled}
          onChange={(event) => draft.setDescription(event.target.value)}
          placeholder={
            isZh
              ? "发生了什么？你本来想做什么？能重现的话写下步骤。"
              : "What happened, and what did you expect? Steps to reproduce help."
          }
          className="min-h-[112px]"
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-foreground">
            {isZh ? "截图" : "Screenshots"}
            <span className="ms-1.5 text-xs font-normal text-muted-foreground">
              {draft.shots.length}/{FEEDBACK_MAX_SCREENSHOTS}
            </span>
          </span>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              data-testid="precision-feedback-capture"
              disabled={disabled || full || capturing}
              onClick={onCapture}
            >
              <Camera className="size-3.5" />
              {capturing ? (isZh ? "截取中…" : "Capturing…") : isZh ? "截取当前页面" : "Capture this page"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-testid="precision-feedback-pick"
              disabled={disabled || full}
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus className="size-3.5" />
              {isZh ? "从相册选择" : "Choose images"}
            </Button>
            <FileInput
              inputRef={fileRef}
              accept="image/*"
              multiple
              data-testid="precision-feedback-file"
              onChange={(event) => {
                void draft.pickFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>
        </div>
        {draft.shots.length ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-testid="precision-feedback-shots">
            {draft.shots.map((shot, index) => (
              <div
                key={shot.id}
                className="relative aspect-[4/3] overflow-hidden rounded-lg border border-border bg-muted"
              >
                <img
                  src={shot.url}
                  alt={isZh ? `截图 ${index + 1}` : `Screenshot ${index + 1}`}
                  className="size-full object-cover object-left-top"
                />
                <IconButton
                  size="icon-xs"
                  variant="outline"
                  aria-label={isZh ? "移除这张截图" : "Remove screenshot"}
                  data-testid="precision-feedback-remove-shot"
                  disabled={disabled}
                  onClick={() => draft.removeShot(shot.id)}
                  className="absolute right-1 top-1 bg-background/90"
                >
                  <X className="size-3" />
                </IconButton>
                {shot.fromPage ? (
                  <Badge variant="secondary" className="absolute bottom-1 left-1">
                    {isZh ? "当前页面" : "This page"}
                  </Badge>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
            {capturing
              ? isZh
                ? "正在截取当前页面，可以先写描述。"
                : "Capturing this page. You can start writing."
              : isZh
              ? "截图能帮我们更快看懂问题。可以截取当前页面，或从相册选（最多 6 张）。"
              : "A screenshot helps a lot: capture this page or choose images (up to 6)."}
          </div>
        )}
        {draft.notice ? <NoticeBanner tone="neutral" title={draft.notice} /> : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-foreground">
          {isZh ? "会一起提交的信息" : "Sent along"}
        </span>
        <CardFrame data-testid="precision-feedback-environment">
          <CardPanel className="flex flex-col gap-2 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-xs text-foreground" data-testid="precision-feedback-env-summary">
                {feedbackEnvironmentSummary(environment, isZh)}
              </span>
              <Button
                size="xs"
                variant="outline"
                className="shrink-0"
                data-testid="precision-feedback-env-toggle"
                onClick={() => setShowEnv((v) => !v)}
              >
                {showEnv ? (isZh ? "收起" : "Hide") : isZh ? `查看全部 ${rows.length} 项` : `Show all ${rows.length}`}
              </Button>
            </div>
            {showEnv ? (
              <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 border-t border-border pt-2 text-xs">
                {rows.map((row) => (
                  <div key={row.key} className="contents">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="min-w-0 break-words font-mono text-[11.5px] text-foreground">{row.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </CardPanel>
        </CardFrame>
        <label className="mt-1 flex items-start gap-2 text-xs text-foreground">
          <Checkbox
            checked={draft.includeLogs}
            disabled={disabled || logs.length === 0}
            onCheckedChange={(checked) => draft.setIncludeLogs(Boolean(checked))}
            data-testid="precision-feedback-include-logs"
          />
          <span className="flex flex-col gap-0.5">
            <span>
              {logs.length
                ? isZh
                  ? `附上近期错误日志（${logs.length} 条）`
                  : `Include recent errors (${logs.length})`
                : isZh
                  ? "近期没有错误日志"
                  : "No recent errors"}
            </span>
            <span className="text-muted-foreground">
              {isZh
                ? "只在这个页面的内存里，token、密码等已隐藏。"
                : "Kept in this page only; tokens and passwords are masked."}
            </span>
          </span>
        </label>
        {logs.length ? (
          <div className="flex flex-col gap-1.5">
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              onClick={() => setShowLogs((v) => !v)}
            >
              {showLogs ? (isZh ? "收起日志" : "Hide errors") : isZh ? "查看日志" : "Show errors"}
            </Button>
            {showLogs ? (
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-muted p-2 font-mono text-[11px] text-foreground">
                {formatFeedbackLog(logs)}
              </pre>
            ) : null}
          </div>
        ) : null}
      </div>

      {draft.send.status === "failed" ? (
        <NoticeBanner tone="danger" title={draft.send.message} data-testid="precision-feedback-error" />
      ) : null}
    </div>
  );
}

function FeedbackReceiptView({ isZh, receipt }: { isZh: boolean; receipt: FeedbackReceipt }) {
  return (
    <div className="flex flex-col items-center gap-3 py-6 text-center" data-testid="precision-feedback-receipt">
      <CircleCheck className="size-9 text-success" />
      <div className="flex flex-col gap-1">
        <span className="text-[15px] font-semibold text-foreground">
          {isZh ? `已收到，反馈编号 #${receipt.number}` : `Received as report #${receipt.number}`}
        </span>
        <span className="text-xs text-muted-foreground">
          {isZh
            ? "谢谢！开发团队会跟进，再联系时报这个编号就能找到。"
            : "Thanks! The team will follow up; quote this number if you get in touch."}
        </span>
      </div>
      {receipt.url ? (
        <Button size="sm" variant="outline" onClick={() => openExternalUrl(receipt.url)}>
          {isZh ? "查看反馈" : "View report"}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Captures the page into the draft; an open report dialog stays open and isn't
 * in the picture. `cancel` drops a capture still running (the report closed).
 */
function useCaptureIntoDraft(draft: FeedbackDraft, isZh: boolean) {
  const [capturing, setCapturing] = useState(false);
  const running = useRef<AbortController | null>(null);
  const { addShots, setNotice } = draft;
  const cancel = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setCapturing(false);
  }, []);
  const capture = useCallback(
    async ({ delayMs = 0, quiet = false }: { delayMs?: number; quiet?: boolean } = {}) => {
      running.current?.abort();
      const { signal } = (running.current = new AbortController());
      setCapturing(true);
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      const blob = await captureCurrentPage(signal);
      if (signal.aborted) return;
      setCapturing(false);
      if (blob) addShots([{ blob, fromPage: true }]);
      if (blob) setNotice(null);
      else if (!quiet) {
        setNotice(
          isZh
            ? "这次没截到，可以用系统截屏后从相册选。"
            : "Couldn't capture the page. Take a system screenshot and choose it instead.",
        );
      }
    },
    [addShots, isZh, setNotice],
  );
  useEffect(() => () => running.current?.abort(), []);
  return { capture, cancel, capturing };
}

/** The dialog's opening, and the close of the menu or drawer it came from, finish first. */
const CAPTURE_AFTER_OPEN_MS = 250;

// ── The dialog (mounted once in the workbench) ───────────────────────────

export function PrecisionFeedbackDialog({
  isZh,
  connection,
}: {
  isZh: boolean;
  connection: FeedbackConnection;
}) {
  const feedback = useOdkUiStore((s) => s.feedback);
  const draft = useFeedbackDraft(isZh);
  const environment = useFeedbackEnvironment(connection, feedback?.seq ?? 0);
  const { capture, cancel, capturing } = useCaptureIntoDraft(draft, isZh);
  const reset = draft.reset;

  // Each open starts a fresh report with its error; the page capture follows
  const seq = feedback?.seq ?? 0;
  const seenSeq = useRef(0);
  useEffect(() => {
    if (!feedback) {
      cancel();
      return;
    }
    if (seenSeq.current === seq) return;
    seenSeq.current = seq;
    reset({
      description: feedback.errorText
        ? isZh
          ? `出错提示：「${feedback.errorText}」\n\n我当时在做：`
          : `Error shown: "${feedback.errorText}"\n\nWhat I was doing: `
        : "",
    });
    void capture({ delayMs: CAPTURE_AFTER_OPEN_MS, quiet: true });
  }, [cancel, capture, feedback, isZh, reset, seq]);

  const sent = draft.send.status === "sent" ? draft.send.receipt : null;
  const sending = draft.send.status === "sending";

  return (
    <Dialog
      open={Boolean(feedback)}
      onOpenChange={(open) => {
        if (!open && !sending) closeFeedback();
      }}
      maxWidth="lg"
      data-testid="precision-feedback-dialog"
      aria-label={isZh ? "问题反馈" : "Report a problem"}
    >
      <DialogHeader {...FEEDBACK_EXCLUDE_LAYER}>
        <DialogTitle className="flex items-center gap-2">
          <MessageSquareWarning className="size-4 text-brand" />
          {isZh ? "问题反馈" : "Report a problem"}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "描述问题并附上截图，设备和版本信息会自动带上，提交后开发团队会跟进。"
            : "Describe it and add a screenshot; device and versions are added for you. The team follows up on every report."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {sent ? (
          <FeedbackReceiptView isZh={isZh} receipt={sent} />
        ) : (
          <FeedbackFields
            isZh={isZh}
            draft={draft}
            environment={environment}
            onCapture={() => void capture()}
            capturing={capturing}
          />
        )}
      </DialogBody>
      <DialogFooter>
        {sent ? (
          <Button onClick={closeFeedback} data-testid="precision-feedback-done">
            {isZh ? "完成" : "Done"}
          </Button>
        ) : (
          <>
            <Button variant="outline" disabled={sending} onClick={closeFeedback}>
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              data-testid="precision-feedback-submit"
              disabled={!draft.description.trim() || sending || capturing}
              onClick={() => void draft.submit(environment)}
            >
              {sending
                ? isZh
                  ? "提交中…"
                  : "Sending…"
                : draft.send.status === "failed"
                  ? isZh
                    ? "重试"
                    : "Retry"
                  : isZh
                    ? "提交"
                    : "Send"}
            </Button>
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}

// ── The Settings page ────────────────────────────────────────────────────

export function PrecisionFeedbackSettingsPage({
  isZh,
  connection,
}: {
  isZh: boolean;
  connection: FeedbackConnection;
}) {
  const draft = useFeedbackDraft(isZh);
  const [openKey, setOpenKey] = useState(1);
  const environment = useFeedbackEnvironment(connection, openKey);
  const { capture, capturing } = useCaptureIntoDraft(draft, isZh);
  const sent = draft.send.status === "sent" ? draft.send.receipt : null;
  const sending = draft.send.status === "sending";

  return (
    <SectionCard
      data-testid="precision-settings-feedback"
      icon={<MessageSquareWarning className="size-4 text-brand" />}
      title={isZh ? "问题反馈" : "Report a problem"}
      description={
        isZh
          ? "遇到问题可以在这里反馈。设备、系统、App 和 Hub/节点版本会自动带上，提交后开发团队会跟进。"
          : "Tell us what went wrong. Device, system, app and Hub/node versions are added; the team follows up."
      }
      footer={
        sent ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              draft.reset({});
              setOpenKey((k) => k + 1);
            }}
          >
            {isZh ? "再反馈一个问题" : "Report another"}
          </Button>
        ) : (
          <div className={cn("flex w-full justify-end")}>
            <Button
              size="sm"
              data-testid="precision-feedback-submit"
              disabled={!draft.description.trim() || sending || capturing}
              onClick={() => void draft.submit(environment)}
            >
              {sending
                ? isZh
                  ? "提交中…"
                  : "Sending…"
                : draft.send.status === "failed"
                  ? isZh
                    ? "重试"
                    : "Retry"
                  : isZh
                    ? "提交"
                    : "Send"}
            </Button>
          </div>
        )
      }
    >
      {sent ? (
        <FeedbackReceiptView isZh={isZh} receipt={sent} />
      ) : (
        <FeedbackFields
          isZh={isZh}
          draft={draft}
          environment={environment}
          onCapture={() => void capture()}
          capturing={capturing}
        />
      )}
    </SectionCard>
  );
}

// ── The entry button, with its one-time hint ─────────────────────────────

/**
 * 问题反馈 in the sidebar / rail / drawer, next to Settings. The first time a
 * person sees it (kept in the Hub's settings), a hint says what it's for.
 */
export function FeedbackEntryButton({
  isZh,
  size = "icon-xs",
  iconSize = 14,
  className,
  hintSide = "right",
  showHint = true,
  onOpened,
}: {
  isZh: boolean;
  size?: "icon-xs" | "icon-sm" | "icon-lg";
  iconSize?: number;
  className?: string;
  hintSide?: "right" | "top" | "bottom" | "left";
  /** Only one entry on screen shows the hint. */
  showHint?: boolean;
  /** E.g. closing the drawer the button sits in. */
  onOpened?: () => void;
}) {
  // One thing at a time: not while the first run is asking for the phone
  const phoneStepOpen = useConnectPhone().open;
  const hintWanted = useFeedbackHintVisible(showHint) && !phoneStepOpen;
  // Wait for the app to settle before pointing at the button
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!hintWanted) return;
    const timer = window.setTimeout(() => setSettled(true), 2500);
    return () => window.clearTimeout(timer);
  }, [hintWanted]);
  const hintOpen = hintWanted && settled;
  const label = isZh ? "问题反馈" : "Report a problem";
  const open = () => {
    onOpened?.();
    openFeedback(hintOpen ? "hint" : "sidebar");
  };

  return (
    <Popover
      open={hintOpen}
      onOpenChange={(next) => {
        if (!next) void markFeedbackHintSeen();
      }}
    >
      <PopoverTrigger
        render={
          <IconButton
            variant="ghost"
            size={size}
            className={className}
            aria-label={label}
            title={label}
            data-testid="precision-nav-feedback"
            onClick={open}
          >
            <MessageSquareWarning size={iconSize} strokeWidth={1.8} />
          </IconButton>
        }
      />
      <PopoverPopup side={hintSide} className="w-64" data-testid="precision-feedback-hint">
        <div className="flex flex-col gap-2">
          <PopoverTitle className="text-[13px]">
            {isZh ? "遇到问题可以在这里反馈" : "Something wrong? Tell us here"}
          </PopoverTitle>
          <PopoverDescription className="text-xs">
            {isZh
              ? "写一句发生了什么，附张截图就行，设备和版本信息会自动带上。"
              : "Say what happened and add a screenshot; device and versions are added for you."}
          </PopoverDescription>
          <div className="flex gap-2 pt-1">
            <Button size="xs" onClick={open}>
              {isZh ? "去反馈" : "Report"}
            </Button>
            <Button size="xs" variant="outline" onClick={() => void markFeedbackHintSeen()}>
              {isZh ? "知道了" : "Got it"}
            </Button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
