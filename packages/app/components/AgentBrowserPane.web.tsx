import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type CompositionEvent as ReactCompositionEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import type {
  AgentBrowserDialog,
  AgentBrowserInfo,
  AgentBrowserInputEvent,
  AgentBrowserView,
} from "@offdesk/shared";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Hand,
  Keyboard,
  Loader2,
  Monitor,
  RotateCw,
  Smartphone,
  Square,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  HiddenImeTextarea,
  IconButton,
  Input,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
  StatusDot,
} from "@/components/odk-ui";
import {
  browserShortcut,
  containedImageRect,
  isComposingKey,
  keyEvent,
  mapClientPointToViewport,
  mouseEvent,
  softInputAction,
  softKeyEvents,
  stillComposing,
  textEvent,
  viewportPerClientPx,
  IDENTITY_VIEW_ZOOM,
  wheelEvent,
  type SoftKeyName,
} from "@/lib/agentBrowserInput";
import { dialogText, normalizeBrowserUrl } from "@/lib/agentBrowserOverlay";
import { AgentBrowserTouch } from "@/lib/agentBrowserTouch";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { detectOS } from "@/lib/platform";
import { useCoarsePointer, useIsPhone } from "@/lib/useIsPhone";
import {
  reclaimNoticeText,
  useAgentBrowserReclaimNotice,
} from "@/lib/useAgentBrowserReclaimNotice";
import {
  COMPACT_STREAM_QUALITY,
  DESKTOP_STREAM_QUALITY,
  useAgentBrowserStream,
  type AgentBrowserStreamState,
} from "@/lib/useAgentBrowserStream";

const IS_MAC = typeof navigator !== "undefined" && detectOS() === "macos";

type WheelInput = Extract<AgentBrowserInputEvent, { kind: "wheel" }>;
type NavAction = Extract<AgentBrowserInputEvent, { kind: "navigate" }>["action"];

/** Keys a phone keyboard lacks or an empty field swallows. */
const SOFT_KEYS: { name: SoftKeyName; zh: string; en: string }[] = [
  { name: "Tab", zh: "下一项", en: "Tab" },
  { name: "ArrowLeft", zh: "←", en: "←" },
  { name: "ArrowRight", zh: "→", en: "→" },
  { name: "Backspace", zh: "删除", en: "Delete" },
  { name: "Enter", zh: "回车", en: "Enter" },
];

/** `host + path` of a page URL, without scheme, query or fragment. */
function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "data:") return "data: URL";
    if (!parsed.host) return url;
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
}

function streamStateLabel(state: AgentBrowserStreamState, isZh: boolean): string {
  switch (state) {
    case "live":
      return isZh ? "实时画面" : "Live";
    case "connecting":
      return isZh ? "连接中" : "Connecting";
    case "reconnecting":
      return isZh ? "重连中" : "Reconnecting";
    case "paused":
      return isZh ? "已暂停" : "Paused";
    case "closed":
      return isZh ? "已关闭" : "Closed";
  }
}

function AddressBar({
  url,
  editable,
  inputRef,
  onGo,
  onDone,
  isZh,
}: {
  url: string;
  editable: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onGo: (url: string) => void;
  onDone: () => void;
  isZh: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  return (
    <Input
      ref={inputRef}
      size="sm"
      data-testid="agent-browser-address"
      aria-label={isZh ? "网址" : "Address"}
      aria-invalid={invalid || undefined}
      title={url}
      readOnly={!editable}
      value={draft ?? shortUrl(url)}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      onFocus={(event) => {
        setDraft(url);
        const field = event.currentTarget;
        window.requestAnimationFrame(() => {
          if (document.activeElement === field) field.select();
        });
      }}
      onBlur={() => {
        setDraft(null);
        setInvalid(false);
      }}
      onChange={(event) => {
        setDraft(event.target.value);
        setInvalid(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (!editable) return;
          const next = normalizeBrowserUrl(draft ?? "");
          if (!next) {
            setInvalid(true);
            return;
          }
          onGo(next);
          event.currentTarget.blur();
          onDone();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
          onDone();
        }
      }}
      className={cn(
        "min-w-0 flex-1 font-mono text-xs",
        draft === null && "text-foreground-muted",
      )}
    />
  );
}

function BrowserDialogOverlay({
  dialog,
  canAnswer,
  onAnswer,
  isZh,
}: {
  dialog: AgentBrowserDialog;
  canAnswer: boolean;
  onAnswer: (accept: boolean, promptText?: string) => void;
  isZh: boolean;
}) {
  const text = dialogText(dialog);
  const [answer, setAnswer] = useState(dialog.default_prompt ?? "");
  const [sent, setSent] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const acceptRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!canAnswer) return;
    (inputRef.current ?? acceptRef.current)?.focus({ preventScroll: true });
  }, [canAnswer]);

  const answerWith = (accept: boolean) => {
    if (!canAnswer || sent) return;
    setSent(true);
    onAnswer(accept, accept && dialog.kind === "prompt" ? answer : undefined);
  };

  return (
    <div
      data-testid="agent-browser-dialog"
      data-kind={dialog.kind}
      role="presentation"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (!canAnswer) return;
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          answerWith(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          answerWith(text.dismiss === null);
        }
      }}
      className="absolute inset-0 z-20 flex items-start justify-center bg-black/50 p-4 pt-12"
    >
      <div
        role="alertdialog"
        aria-label={text.title}
        className="flex w-full max-w-[420px] flex-col gap-3 rounded-xl border border-border-outline bg-surface p-4 text-foreground shadow-xl"
      >
        <div className="text-sm font-semibold">{text.title}</div>
        {text.message ? (
          <div
            data-testid="agent-browser-dialog-message"
            className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap break-words text-xs text-foreground-secondary"
          >
            {text.message}
          </div>
        ) : null}
        {dialog.kind === "prompt" ? (
          <Input
            ref={inputRef}
            size="sm"
            data-testid="agent-browser-dialog-input"
            aria-label={isZh ? "输入内容" : "Answer"}
            value={answer}
            readOnly={!canAnswer}
            onChange={(e) => setAnswer(e.target.value)}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        ) : null}
        <div className="flex items-center justify-end gap-2">
          {!canAnswer ? (
            <span className="mr-auto text-xs text-foreground-muted">
              {isZh ? "请先接管控制权再响应弹窗" : "Take over to answer"}
            </span>
          ) : null}
          {text.dismiss !== null ? (
            <Button
              size="sm"
              variant="outline"
              data-testid="agent-browser-dialog-dismiss"
              disabled={!canAnswer || sent}
              onClick={() => answerWith(false)}
            >
              {text.dismiss}
            </Button>
          ) : null}
          <Button
            ref={acceptRef}
            size="sm"
            variant="primary"
            data-testid="agent-browser-dialog-accept"
            disabled={!canAnswer || sent}
            onClick={() => answerWith(true)}
          >
            {text.accept}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Live screencast and remote control surface for one Agent Browser tab.
 * View-only until the person clicks "Take over", then pointer drags (captchas/sliders),
 * clicks, wheel, keyboard, IME composition, and paste all forward directly to Chromium.
 */
export function AgentBrowserPane({
  browser,
  visible = true,
  readOnly = false,
  compact = false,
  autoTakeOnHandoff = false,
}: {
  browser: AgentBrowserInfo;
  visible?: boolean;
  /** Mini PiP mode: canvas only, no toolbar/banners/input forwarding. */
  readOnly?: boolean;
  /** Lower-bandwidth quality for compact/mobile viewports. */
  compact?: boolean;
  /** When true and the browser is asking for human help, automatically take control once opened. */
  autoTakeOnHandoff?: boolean;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const browserId = browser.id;
  const isPhone = useIsPhone();
  // With a finger, typing is a separate step: the keyboard would cover half the
  // page on every tap, so it opens from its own button.
  const coarse = useCoarsePointer();
  const setPickedView = useOdkUiStore((s) => s.setAgentBrowserView);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const addressRef = useRef<HTMLInputElement | null>(null);
  const [inputFocused, setInputFocused] = useState(false);
  const [typing, setTyping] = useState(false);

  const {
    deviceId,
    mine: holdsControl,
    otherDevice,
    state,
    hasFrame,
    metaRef,
    sendInput,
    changeControl,
    controlBusy,
    error,
  } = useAgentBrowserStream({
    browser,
    visible,
    quality: compact ? COMPACT_STREAM_QUALITY : DESKTOP_STREAM_QUALITY,
    bodyRef,
    canvasRef,
  });

  const autoTakenIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !autoTakeOnHandoff ||
      readOnly ||
      !visible ||
      !deviceId ||
      holdsControl ||
      otherDevice ||
      controlBusy ||
      !browser.handoff ||
      autoTakenIdRef.current === browserId
    ) {
      return;
    }
    autoTakenIdRef.current = browserId;
    void changeControl("take");
  }, [
    autoTakeOnHandoff,
    browser.handoff,
    browserId,
    changeControl,
    controlBusy,
    deviceId,
    holdsControl,
    otherDevice,
    readOnly,
    visible,
  ]);

  const mine = holdsControl && !readOnly;
  const reclaimNotice = useAgentBrowserReclaimNotice(browser, deviceId, holdsControl);

  const nav = browser.nav;
  const canNavigate = mine && nav !== undefined;
  const navigate = useCallback(
    (action: NavAction, url?: string) =>
      sendInput(
        url === undefined
          ? { kind: "navigate", action }
          : { kind: "navigate", action, url },
      ),
    [sendInput],
  );
  const focusPage = useCallback(() => {
    if (mine && !coarse) textareaRef.current?.focus({ preventScroll: true });
  }, [coarse, mine]);

  const viewportPoint = useCallback(
    (clientX: number, clientY: number, clamp: boolean) => {
      const canvas = canvasRef.current;
      if (!canvas || canvas.width === 0 || canvas.height === 0) return null;
      const box = canvas.getBoundingClientRect();
      if (clamp) {
        const image = containedImageRect(box, canvas.width, canvas.height);
        if (!image) return null;
        clientX = Math.min(image.left + image.width, Math.max(image.left, clientX));
        clientY = Math.min(image.top + image.height, Math.max(image.top, clientY));
      }
      return mapClientPointToViewport(
        clientX,
        clientY,
        box,
        canvas.width,
        canvas.height,
        metaRef.current,
      );
    },
    [metaRef],
  );

  const composingRef = useRef(false);

  useEffect(() => {
    focusPage();
  }, [focusPage]);

  const pendingMoveRef = useRef<AgentBrowserInputEvent | null>(null);
  const pendingWheelRef = useRef<WheelInput | null>(null);
  const frameRef = useRef(0);
  const flushPending = useCallback(() => {
    frameRef.current = 0;
    const wheel = pendingWheelRef.current;
    const move = pendingMoveRef.current;
    pendingWheelRef.current = null;
    pendingMoveRef.current = null;
    if (move) sendInput(move);
    if (wheel) sendInput(wheel);
  }, [sendInput]);
  const scheduleFlush = useCallback(() => {
    if (frameRef.current === 0) {
      frameRef.current = window.requestAnimationFrame(flushPending);
    }
  }, [flushPending]);
  useEffect(
    () => () => {
      if (frameRef.current !== 0) window.cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!mine) {
      pendingMoveRef.current = null;
      pendingWheelRef.current = null;
      composingRef.current = false;
      textareaRef.current?.blur();
    }
  }, [mine]);

  const queueWheel = useCallback(
    (next: WheelInput) => {
      const queued = pendingWheelRef.current;
      pendingWheelRef.current = queued
        ? {
            ...next,
            delta_x: (next.delta_x ?? 0) + (queued.delta_x ?? 0),
            delta_y: (next.delta_y ?? 0) + (queued.delta_y ?? 0),
          }
        : next;
      scheduleFlush();
    },
    [scheduleFlush],
  );

  // Fingers: tap, scroll and drag (lib/agentBrowserTouch.ts).
  const touchRef = useRef<AgentBrowserTouch | null>(null);
  useEffect(() => {
    const body = bodyRef.current;
    if (!mine || !body) return;
    const touch = new AgentBrowserTouch({
      toPage: viewportPoint,
      pagePerClientPx: () => {
        const canvas = canvasRef.current;
        return canvas
          ? viewportPerClientPx(
              canvas.getBoundingClientRect(),
              IDENTITY_VIEW_ZOOM,
              canvas.width,
              canvas.height,
              metaRef.current,
            )
          : 1;
      },
      send: (event) => {
        flushPending();
        sendInput(event);
      },
      queue: (event) => {
        if (event.kind === "wheel") queueWheel(event);
        else {
          pendingMoveRef.current = event;
          scheduleFlush();
        }
      },
    });
    touchRef.current = touch;
    // No emulated mouse events after a touch: they would click twice and take
    // the focus (and with it the soft keyboard) from the text field.
    const keepTouch = (event: TouchEvent) => event.preventDefault();
    body.addEventListener("touchstart", keepTouch, { passive: false });
    return () => {
      body.removeEventListener("touchstart", keepTouch);
      touch.cancel();
      touchRef.current = null;
    };
  }, [flushPending, metaRef, mine, queueWheel, scheduleFlush, sendInput, viewportPoint]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!mine) return;
    if (event.pointerType === "touch") {
      if (touchRef.current?.down(event.pointerId, event.clientX, event.clientY)) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      return;
    }
    textareaRef.current?.focus({ preventScroll: true });
    if (!event.isPrimary) return;
    const point = viewportPoint(event.clientX, event.clientY, false);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    flushPending();
    sendInput(mouseEvent("down", point, event));
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") {
      touchRef.current?.move(event.pointerId, event.clientX, event.clientY);
      return;
    }
    if (!mine || !event.isPrimary) return;
    const captured = event.currentTarget.hasPointerCapture(event.pointerId);
    const point = viewportPoint(event.clientX, event.clientY, captured);
    if (!point) return;
    pendingMoveRef.current = mouseEvent("move", point, event);
    scheduleFlush();
  };
  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") {
      if (event.type === "pointercancel") touchRef.current?.cancel();
      else touchRef.current?.up(event.pointerId, event.clientX, event.clientY);
      return;
    }
    if (!mine || !event.isPrimary) return;
    const captured = event.currentTarget.hasPointerCapture(event.pointerId);
    const point = viewportPoint(event.clientX, event.clientY, captured);
    if (captured) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!point || !captured) return;
    flushPending();
    sendInput(mouseEvent("up", point, event));
  };

  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !mine) return;
    const onWheel = (event: WheelEvent) => {
      const point = viewportPoint(event.clientX, event.clientY, false);
      if (!point) return;
      event.preventDefault();
      queueWheel(wheelEvent(point, event) as WheelInput);
    };
    body.addEventListener("wheel", onWheel, { passive: false });
    return () => body.removeEventListener("wheel", onWheel);
  }, [mine, viewportPoint, queueWheel]);

  const justComposedRef = useRef(false);
  const isPasteShortcut = (event: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
  }) => (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v";

  const shortcutOf = (event: ReactKeyboardEvent<HTMLTextAreaElement>) =>
    nav === undefined ? null : browserShortcut(event.nativeEvent, IS_MAC);

  const clearTextarea = () => {
    if (textareaRef.current) textareaRef.current.value = "";
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (!mine) return;
    composingRef.current = stillComposing(composingRef.current, event.nativeEvent);
    if (isComposingKey(event.nativeEvent) || composingRef.current) return;
    if (isPasteShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const shortcut = shortcutOf(event);
    if (shortcut === "address") addressRef.current?.focus();
    else if (shortcut !== null) navigate(shortcut);
    else sendInput(keyEvent("down", event.nativeEvent));
  };
  const handleKeyUp = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (!mine) return;
    composingRef.current = stillComposing(composingRef.current, event.nativeEvent);
    if (isComposingKey(event.nativeEvent) || composingRef.current) return;
    if (isPasteShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (shortcutOf(event) !== null) return;
    sendInput(keyEvent("up", event.nativeEvent));
  };
  const handleCompositionEnd = (
    event: ReactCompositionEvent<HTMLTextAreaElement>,
  ) => {
    composingRef.current = false;
    justComposedRef.current = true;
    clearTextarea();
    window.requestAnimationFrame(() => {
      justComposedRef.current = false;
    });
    if (!mine) return;
    const text = textEvent(event.data);
    if (text) sendInput(text);
  };
  const handleInput = () => {
    const value = textareaRef.current?.value ?? "";
    if (composingRef.current || justComposedRef.current) return;
    clearTextarea();
    if (!mine) return;
    const text = textEvent(value);
    if (text) sendInput(text);
  };
  const handlePaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    if (!mine) return;
    const text = textEvent(event.clipboardData.getData("text/plain"));
    if (text) sendInput(text);
  };

  // Phone keyboards edit an empty field: what they delete or break never shows
  // up as text, only as a `beforeinput`.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!mine || !textarea) return;
    const onBeforeInput = (event: InputEvent) => {
      const action = softInputAction(
        event.inputType,
        event.data,
        composingRef.current || event.isComposing,
      );
      if (action?.kind !== "key") return;
      event.preventDefault();
      for (const key of softKeyEvents(action.key)) sendInput(key);
    };
    textarea.addEventListener("beforeinput", onBeforeInput);
    return () => textarea.removeEventListener("beforeinput", onBeforeInput);
  }, [mine, sendInput]);

  // Focus has to happen inside the tap, or the soft keyboard stays shut.
  const toggleKeyboard = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (document.activeElement === textarea) textarea.blur();
    else textarea.focus({ preventScroll: true });
  };

  const switchView = (view: AgentBrowserView) => {
    if (view === browser.view) return;
    setPickedView(view);
    // Taking again with another viewport switches it (and keeps control).
    void changeControl("take");
  };

  const keepFocus = (event: { preventDefault: () => void }) =>
    event.preventDefault();

  const streamTone =
    state === "live"
      ? "online"
      : state === "connecting" || state === "reconnecting"
        ? "wa"
        : "offline";

  return (
    <div
      data-testid={`agent-browser-pane-${browserId}`}
      data-browser-id={browserId}
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background text-foreground"
    >
      {!readOnly ? (
        <div
          data-testid="agent-browser-header"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-outline bg-background-secondary px-3 py-2"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 max-sm:basis-full">
            {nav ? (
              <>
                <IconButton
                  variant="outline"
                  size="icon-xs"
                  data-testid="agent-browser-back"
                  aria-label={isZh ? "后退" : "Back"}
                  title={
                    !mine
                      ? isZh
                        ? "请先接管后再操作导航"
                        : "Take over to navigate"
                      : isZh
                        ? "后退"
                        : `Back (${IS_MAC ? "⌘[" : "Alt+←"})`
                  }
                  disabled={!canNavigate || !nav.can_go_back}
                  onMouseDown={keepFocus}
                  onClick={() => navigate("back")}
                >
                  <ArrowLeft size={13} strokeWidth={1.85} />
                </IconButton>
                <IconButton
                  variant="outline"
                  size="icon-xs"
                  data-testid="agent-browser-forward"
                  aria-label={isZh ? "前进" : "Forward"}
                  title={
                    !mine
                      ? isZh
                        ? "请先接管后再操作导航"
                        : "Take over to navigate"
                      : isZh
                        ? "前进"
                        : `Forward (${IS_MAC ? "⌘]" : "Alt+→"})`
                  }
                  disabled={!canNavigate || !nav.can_go_forward}
                  onMouseDown={keepFocus}
                  onClick={() => navigate("forward")}
                >
                  <ArrowRight size={13} strokeWidth={1.85} />
                </IconButton>
                <IconButton
                  variant="outline"
                  size="icon-xs"
                  data-testid={
                    nav.loading ? "agent-browser-stop" : "agent-browser-reload"
                  }
                  aria-label={
                    nav.loading
                      ? isZh
                        ? "停止加载"
                        : "Stop"
                      : isZh
                        ? "刷新"
                        : "Reload"
                  }
                  title={
                    nav.loading
                      ? isZh
                        ? "停止"
                        : "Stop"
                      : isZh
                        ? "刷新"
                        : `Reload (${IS_MAC ? "⌘R" : "Ctrl+R"})`
                  }
                  disabled={!canNavigate}
                  onMouseDown={keepFocus}
                  onClick={() => navigate(nav.loading ? "stop" : "reload")}
                >
                  {nav.loading ? (
                    <Square size={11} strokeWidth={2} />
                  ) : (
                    <RotateCw size={13} strokeWidth={1.85} />
                  )}
                </IconButton>
              </>
            ) : null}

            <AddressBar
              url={browser.url}
              editable={canNavigate}
              inputRef={addressRef}
              onGo={(url) => navigate("goto", url)}
              onDone={focusPage}
              isZh={isZh}
            />
          </div>

          <div className="flex shrink-0 items-center gap-2 max-sm:w-full">
            <Badge
              variant={mine ? "brand" : otherDevice ? "warning" : "neutral"}
              size="sm"
              data-testid="agent-browser-control-state"
              data-controller={mine ? "me" : otherDevice ? "other" : "agent"}
            >
              {mine
                ? isZh
                  ? "你在操作"
                  : "You're driving"
                : otherDevice
                  ? isZh
                    ? "其他设备在操作"
                    : "Another device"
                  : isZh
                    ? "智能体在操作"
                    : "Agent driving"}
            </Badge>
            <span className="flex-1 sm:hidden" />

            {mine && browser.view && (isPhone || browser.view === "mobile") ? (
              <SegmentedControl
                aria-label={isZh ? "页面视图" : "Page view"}
                data-testid="agent-browser-view"
                data-view={browser.view}
              >
                <SegmentedControlItem
                  data-testid="agent-browser-view-mobile"
                  aria-pressed={browser.view === "mobile"}
                  disabled={controlBusy}
                  onMouseDown={keepFocus}
                  onClick={() => switchView("mobile")}
                >
                  <Smartphone />
                  {isZh ? "手机" : "Phone"}
                </SegmentedControlItem>
                <SegmentedControlItem
                  data-testid="agent-browser-view-desktop"
                  aria-pressed={browser.view === "desktop"}
                  disabled={controlBusy}
                  onMouseDown={keepFocus}
                  onClick={() => switchView("desktop")}
                >
                  <Monitor />
                  {isZh ? "桌面" : "Desktop"}
                </SegmentedControlItem>
              </SegmentedControl>
            ) : null}

            {mine && coarse ? (
              <IconButton
                variant="outline"
                size="icon-xs"
                data-testid="agent-browser-keyboard"
                aria-label={isZh ? "键盘" : "Keyboard"}
                aria-pressed={typing}
                onMouseDown={keepFocus}
                onClick={toggleKeyboard}
              >
                <Keyboard size={13} strokeWidth={1.85} />
              </IconButton>
            ) : null}

            <Button
              size="xs"
              variant={mine ? "outline" : "primary"}
              data-testid={mine ? "agent-browser-release" : "agent-browser-take"}
              disabled={controlBusy || deviceId === null}
              onClick={(e) => {
                e.stopPropagation();
                void changeControl(mine ? "release" : "take");
              }}
            >
              <Hand size={12} strokeWidth={1.9} />
              <span>
                {mine
                  ? isZh
                    ? isPhone
                      ? "交还"
                      : "交还给智能体"
                    : "Hand back"
                  : isZh
                    ? "接管操作"
                    : "Take over"}
              </span>
            </Button>

            <span
              data-testid="agent-browser-state"
              className="hidden items-center gap-1 text-[11px] text-foreground-muted sm:inline-flex"
            >
              <StatusDot tone={streamTone} size="xs" />
              <span>{streamStateLabel(state, isZh)}</span>
            </span>
          </div>
        </div>
      ) : null}

      {!readOnly && error ? (
        <div className="shrink-0 px-3 pt-2">
          <NoticeBanner
            tone="danger"
            data-testid="agent-browser-error"
            title={isZh ? "浏览器操作出错" : "Browser error"}
            description={error}
          />
        </div>
      ) : null}

      {!readOnly && reclaimNotice ? (
        <div className="shrink-0 px-3 pt-2">
          <NoticeBanner
            tone="danger"
            data-testid="agent-browser-reclaimed"
            icon={<AlertTriangle size={14} className="text-destructive" />}
            title={reclaimNoticeText(reclaimNotice.reason, reclaimNotice.fromYou)}
            actions={
              <IconButton
                size="icon-xs"
                variant="ghost"
                data-testid="agent-browser-reclaimed-dismiss"
                aria-label={isZh ? "关闭提示" : "Dismiss"}
                onClick={(e) => {
                  e.stopPropagation();
                  reclaimNotice.dismiss();
                }}
              >
                <X size={13} />
              </IconButton>
            }
          />
        </div>
      ) : null}

      {!readOnly && browser.handoff ? (
        <div className="shrink-0 px-3 py-2">
          <NoticeBanner
            tone="danger"
            data-testid="agent-browser-handoff"
            icon={<AlertTriangle size={14} className="text-destructive" />}
            title={
              isZh
                ? `智能体需要你帮忙：${browser.handoff.reason}`
                : `The agent needs you: ${browser.handoff.reason}`
            }
            actions={
              mine ? (
                <Button
                  size="xs"
                  variant="primary"
                  data-testid="agent-browser-handoff-release"
                  disabled={controlBusy}
                  onClick={(e) => {
                    e.stopPropagation();
                    void changeControl("release");
                  }}
                >
                  {isZh ? "操作好了，交还智能体" : "Done, hand back"}
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="primary"
                  data-testid="agent-browser-handoff-take"
                  disabled={controlBusy || deviceId === null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void changeControl("take");
                  }}
                >
                  {isZh ? "立即接管" : "Take over"}
                </Button>
              )
            }
          />
        </div>
      ) : null}

      <div className="relative flex min-h-0 min-w-0 flex-1">
        <div
          ref={bodyRef}
          data-testid="agent-browser-body"
          data-controlling={mine ? "true" : "false"}
          tabIndex={mine ? 0 : -1}
          onFocus={() => {
            setInputFocused(true);
            focusPage();
          }}
          onBlur={() => setInputFocused(false)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onContextMenu={(e) => {
            if (mine) e.preventDefault();
          }}
          className={cn(
            "relative min-h-0 min-w-0 flex-1 select-none bg-background-secondary outline-none",
            mine ? "cursor-crosshair touch-none" : "cursor-default",
            mine && inputFocused && "ring-2 ring-inset ring-brand/60",
          )}
        >
          <HiddenImeTextarea
            textareaRef={textareaRef}
            data-testid="agent-browser-input"
            aria-label={isZh ? "向浏览器输入文字" : "Type into the agent browser"}
            tabIndex={-1}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onKeyDown={handleKeyDown}
            onKeyUp={handleKeyUp}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={handleCompositionEnd}
            onFocus={() => setTyping(true)}
            onBlur={() => {
              setTyping(false);
              composingRef.current = false;
            }}
            onInput={handleInput}
            onPaste={handlePaste}
          />
          <canvas
            ref={canvasRef}
            data-testid="agent-browser-canvas"
            data-frames="0"
            className={cn(
              "absolute inset-0 h-full w-full object-contain",
              hasFrame ? "visible" : "invisible",
            )}
          />
          {!hasFrame ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-foreground-muted">
              <Loader2 size={18} className="animate-spin opacity-70" />
              <span>
                {isZh ? "正在连接实时浏览器画面…" : "Waiting for the browser…"}
              </span>
            </div>
          ) : null}
          {!readOnly && !mine && hasFrame ? (
            <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
              <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-border-outline bg-surface/90 px-3 py-1.5 text-xs text-foreground shadow-lg backdrop-blur">
                <span>
                  {isPhone
                    ? isZh
                      ? "只读预览，接管后可操作"
                      : "View only until you take over"
                    : isZh
                      ? "当前为只读预览，点击接管即可拖动滑块或输入"
                      : "View only — take over to click, drag, or type"}
                </span>
                <Button
                  size="xs"
                  variant="primary"
                  disabled={controlBusy || deviceId === null}
                  onClick={(e) => {
                    e.stopPropagation();
                    void changeControl("take");
                  }}
                >
                  {isZh ? "接管" : "Take over"}
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        {nav?.loading ? (
          <div
            data-testid="agent-browser-loading"
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-brand/20"
          >
            <span className="block h-full w-2/5 animate-pulse bg-brand" />
          </div>
        ) : null}

        {!readOnly && browser.dialog ? (
          <BrowserDialogOverlay
            key={`${browser.dialog.kind}:${browser.dialog.message}`}
            dialog={browser.dialog}
            canAnswer={mine}
            isZh={isZh}
            onAnswer={(accept, promptText) => {
              sendInput(
                promptText === undefined
                  ? { kind: "dialog", accept }
                  : { kind: "dialog", accept, prompt_text: promptText },
              );
              focusPage();
            }}
          />
        ) : null}
      </div>

      {mine && coarse && typing ? (
        <div
          data-testid="agent-browser-soft-keys"
          className="flex shrink-0 items-center gap-1.5 border-t border-border-outline bg-background-secondary px-3 py-2"
        >
          {SOFT_KEYS.map((key) => (
            <Button
              key={key.name}
              size="xs"
              variant="outline"
              aria-label={key.name}
              className="flex-1"
              onMouseDown={keepFocus}
              onClick={() => {
                for (const event of softKeyEvents(key.name)) sendInput(event);
              }}
            >
              {isZh ? key.zh : key.en}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
