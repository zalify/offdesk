"use client";

/**
 * Page layouts and the parts they are made of, named for what they are for.
 *
 * A shell says once how its screen is laid out (`PageFrameProvider`); a page fills
 * `ListDetailPage`, `ListHeader`, `ListRow`, `DetailBar`… with its own content and never asks
 * which device it is on. What differs between the phone, the foldable and the desktop (sizes,
 * the way back, opening over the list or beside it) lives here and nowhere else.
 * The catalogue with an example is in docs/STYLEGUIDE.md › Page Layouts.
 */
import * as React from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Search,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useVisualViewport } from "@/lib/hooks";
import { useI18n } from "@/lib/i18n";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  clampListPaneWidth,
  resolveListPaneBounds,
  useListPaneWidth,
} from "@/lib/listPaneResize";
import { useMobileBackHandler, useMobileBackPage } from "@/lib/mobileBackNavigation";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { useFormFactor } from "@/lib/useIsPhone";
import { useLongPress } from "@/lib/useLongPress";
import { nativePadsSafeArea, usePhoneKeyboardOpen } from "@/lib/usePhoneKeyboardOpen";
import {
  Button,
  IconButton,
  Input,
  SearchInput,
  Textarea,
  type ButtonProps,
} from "./controls";
import {
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Menu,
  MenuPopup,
  MenuTrigger,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetPopup,
  Tabs,
  TabsList,
  TabsTab,
} from "./overlays";
import { NoticeBanner, UnstyledAction } from "./patterns";
import { PANE_GAP, PANE_LOOK, PANE_RESIZER, usePaneGroup } from "./panes";
import { CardFrame, CardPanel, Skeleton, StatusDot } from "./surfaces";

// ── What the shell says about its screen ────────────────────────────────────

/** `touch`: phone and foldable. `dense`: the desktop. */
export type Density = "touch" | "dense";

export interface PageFrame {
  density: Density;
  /** What is picked opens beside the list; otherwise over the whole screen. */
  split: boolean;
  /** The avatar in front of the page's name, where the shell has no rail for it. */
  account?: React.ReactNode;
  /** The navigation under the list, where it stands there. */
  navigation?: React.ReactNode;
  /** The list's width beside the detail; the desktop's by default. */
  listWidthClassName?: string;
}

const DESKTOP_FRAME: PageFrame = { density: "dense", split: true };

const PageFrameContext = React.createContext<PageFrame>(DESKTOP_FRAME);

export function PageFrameProvider({
  frame,
  children,
}: {
  frame: PageFrame;
  children?: React.ReactNode;
}) {
  return <PageFrameContext.Provider value={frame}>{children}</PageFrameContext.Provider>;
}

export function usePageFrame(): PageFrame {
  return React.useContext(PageFrameContext);
}

interface DetailFrame {
  density: Density;
  /** In a chat's side panel: a lower bar. */
  panel: boolean;
  onBack?: () => void;
  /** Where back leads, for screen readers. */
  backLabel?: string;
  /** How many others wait there: beside the way back, or a dot on what shows the list again. */
  waiting?: number;
  onClose?: () => void;
  expanded: boolean;
  onToggleExpanded?: () => void;
}

const DetailFrameContext = React.createContext<DetailFrame | null>(null);

/** What the place a detail is shown in gives it; `density` for parts that aren't in odk-ui yet. */
export function useDetailFrame(): DetailFrame {
  const page = usePageFrame();
  return (
    React.useContext(DetailFrameContext) ?? {
      density: page.density,
      panel: false,
      expanded: false,
    }
  );
}

/**
 * Puts a detail (its `DetailBar` and content) in a chat's side panel. The panel says what its
 * bar offers: going back, closing, or taking the whole window.
 */
export function DetailPanel({
  density,
  onBack,
  onClose,
  expanded = false,
  onToggleExpanded,
  children,
}: {
  density: Density;
  onBack?: () => void;
  onClose?: () => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <DetailFrameContext.Provider
      value={{ density, panel: true, onBack, onClose, expanded, onToggleExpanded }}
    >
      {children}
    </DetailFrameContext.Provider>
  );
}

export type DetailPlace = Omit<DetailFrame, "panel" | "expanded"> & { expanded?: boolean };

/**
 * Around a `DetailBar` where the shell itself holds what is open, next to its `ListPane`: the
 * way back on a phone, expanding over the list beside it, closing a side panel.
 */
export function DetailPane({
  children,
  expanded = false,
  ...place
}: DetailPlace & { children?: React.ReactNode }) {
  return (
    <DetailFrameContext.Provider value={{ ...place, expanded, panel: false }}>
      {children}
    </DetailFrameContext.Provider>
  );
}

/**
 * Something opened from within a detail (a terminal in the list of terminals, a folder in a
 * folder): the way back leads to where it was opened, on every screen.
 */
export function DetailStep({
  onBack,
  children,
}: {
  onBack: () => void;
  children?: React.ReactNode;
}) {
  const frame = useDetailFrame();
  useMobileBackHandler(true, onBack);
  return (
    <DetailFrameContext.Provider value={{ ...frame, onBack, backLabel: undefined, waiting: undefined }}>
      {children}
    </DetailFrameContext.Provider>
  );
}

// ── Pages ───────────────────────────────────────────────────────────────────

/**
 * What was picked in a list (a task, a doc) over the whole screen, like a chat. It
 * follows the visible part of the screen, so what is at its foot sits right on the keyboard
 * and the bar stays at the top.
 */
export function PhonePage({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const viewport = useVisualViewport();
  const padded = nativePadsSafeArea();
  useMobileBackPage(open, onClose);
  // What it showed stays while it slides away
  const shown = React.useRef(children);
  if (open) shown.current = children;
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetPopup
        side="right"
        showCloseButton={false}
        initialFocus={false}
        data-back-page=""
        aria-label={title}
        style={
          !padded && viewport && viewport.height > 0
            ? { top: viewport.offsetTop, height: viewport.height }
            : undefined
        }
        className={cn(
          "w-screen max-w-none border-0 bg-surface",
          !padded && "pt-[env(safe-area-inset-top)]",
        )}
      >
        {shown.current}
      </SheetPopup>
    </Sheet>
  );
}

/**
 * Something new to fill in (a task): a page of its own on the phone and the foldable, with the
 * way back and the button that makes it in the bar and the tools at the foot, right on the
 * keyboard; a dialog on the desktop. Fill it with `FormName`, `FormText`, `FormTool` and
 * `FormChoice`, which look right in both.
 */
export function FormPage({
  open,
  title,
  description,
  submitLabel,
  submitShort,
  submitIcon,
  canSubmit,
  onSubmit,
  onClose,
  onCancel,
  failure,
  hint,
  tools,
  choice,
  files,
  onFiles,
  children,
  testId,
}: {
  open: boolean;
  title: string;
  /** Under the title of the dialog. */
  description?: string;
  /** 创建任务 */
  submitLabel: string;
  /** In the page's bar, under its title: 创建. */
  submitShort: string;
  submitIcon?: React.ReactNode;
  canSubmit: boolean;
  onSubmit: () => void;
  /** Left with the way back, Escape or a press beside it. */
  onClose: () => void;
  /** Given up with 取消, which only the dialog has. */
  onCancel: () => void;
  /** Why it couldn't be made the last time. */
  failure?: string | null;
  /** Its keys, in the dialog's foot. */
  hint?: React.ReactNode;
  /** `FormTool`s. */
  tools?: React.ReactNode;
  /** A `FormChoice`: where it goes. */
  choice?: React.ReactNode;
  /** What was added to it. */
  files?: React.ReactNode;
  /** Files pasted or dropped anywhere on it. */
  onFiles?: (data: DataTransfer) => boolean;
  children?: React.ReactNode;
  /** The form; `<testId>-submit` is its button. */
  testId: string;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const touch = useFormFactor() !== "desktop";
  const keyboardOpen = usePhoneKeyboardOpen(touch && open);
  const padded = nativePadsSafeArea();
  const [dragging, setDragging] = React.useState(false);
  const takesFiles = onFiles
    ? {
        onPaste: (e: React.ClipboardEvent) => {
          if (onFiles(e.clipboardData)) e.preventDefault();
        },
        onDragOver: (e: React.DragEvent) => {
          e.preventDefault();
          setDragging(true);
        },
        onDragLeave: () => setDragging(false),
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          setDragging(false);
          onFiles(e.dataTransfer);
        },
      }
    : null;
  const failed = failure ? <NoticeBanner tone="danger" title={failure} /> : null;

  if (touch) {
    return (
      <PhonePage open={open} onClose={onClose} title={title}>
        <DetailPane density="touch" onBack={onClose}>
          <div data-testid={testId} className="flex h-full min-h-0 flex-col" {...takesFiles}>
            <DetailBar
              actions={
                <DetailBarButton
                  primary
                  disabled={!canSubmit}
                  data-testid={`${testId}-submit`}
                  onClick={onSubmit}
                >
                  {submitShort}
                </DetailBarButton>
              }
            >
              <DetailTitle value={title} />
            </DetailBar>
            <DetailBody className="gap-3">
              {failed}
              {children}
              {files}
            </DetailBody>
            {tools || choice ? (
              <div
                data-testid={`${testId}-tools`}
                className={cn(
                  "shrink-0 border-t border-border bg-surface px-3 py-2",
                  !padded && !keyboardOpen && "pb-[max(8px,env(safe-area-inset-bottom))]",
                )}
              >
                <div className="mx-auto flex w-full max-w-[756px] items-center gap-1">
                  {tools}
                  {choice ? <div className="ml-auto flex min-w-0 justify-end">{choice}</div> : null}
                </div>
              </div>
            ) : null}
          </div>
        </DetailPane>
      </PhonePage>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      data-testid={testId}
      maxWidth="sm"
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </DialogHeader>
      <DialogBody
        className={cn(
          "flex flex-col gap-3 transition-colors",
          dragging && "rounded-xl bg-brand/5 ring-1 ring-brand/40",
        )}
        {...takesFiles}
      >
        <DetailPane density="dense">
          {children}
          {choice}
          {tools ? (
            <div className="flex flex-wrap items-center justify-between gap-2">{tools}</div>
          ) : null}
          {files}
          {failed}
        </DetailPane>
      </DialogBody>
      <DialogFooter className="items-center sm:justify-between">
        <span className="hidden items-center gap-1 text-[11px] text-foreground-muted sm:inline-flex">
          {hint}
        </span>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={!canSubmit}
            data-testid={`${testId}-submit`}
            onClick={onSubmit}
          >
            {submitIcon}
            {submitLabel}
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
}

function FormLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span aria-hidden="true" className="text-xs font-medium text-foreground-secondary">
        {label}
      </span>
      {children}
    </div>
  );
}

/** One thing to fill in on a `FormPage` that isn't its name: what it is, the control, and a line on what it does. */
export function FormField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-foreground-secondary">{label}</span>
      {children}
      {hint ? <p className="text-tiny text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** What a `FormPage` is about, in one line; Enter makes it. */
export function FormName({
  label,
  value,
  onChange,
  placeholder,
  short,
  onEnter,
  inputRef,
  autoFocus,
  testId,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  /** In the dialog, under its label. */
  placeholder: string;
  /** On the page, where nothing stands over it: 任务标题. */
  short: string;
  onEnter: () => void;
  inputRef?: React.Ref<HTMLInputElement>;
  autoFocus?: boolean;
  testId?: string;
}) {
  const touch = useDetailFrame().density === "touch";
  const field = (
    <Input
      ref={inputRef}
      autoFocus={autoFocus}
      unstyled={touch}
      size={touch ? undefined : "sm"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (isImeComposingEvent(e) || e.key !== "Enter" || e.shiftKey) return;
        e.preventDefault();
        onEnter();
      }}
      placeholder={touch ? short : placeholder}
      aria-label={label}
      data-testid={testId}
      className={
        touch
          ? "block w-full shrink-0 [&_input]:h-9 [&_input]:w-full [&_input]:bg-transparent [&_input]:p-0 [&_input]:text-xl [&_input]:leading-9 [&_input]:font-semibold [&_input]:text-foreground [&_input]:outline-none [&_input]:placeholder:text-muted-foreground/70"
          : undefined
      }
    />
  );
  return touch ? field : <FormLabel label={label}>{field}</FormLabel>;
}

/** What else there is to say about it, as long as it needs; ⌘Enter makes it. */
export function FormText({
  label,
  value,
  onChange,
  placeholder,
  short,
  onEnter,
  testId,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  /** On the page: 补充说明（可选）. */
  short: string;
  onEnter: () => void;
  testId?: string;
}) {
  const touch = useDetailFrame().density === "touch";
  const field = (
    <Textarea
      unstyled={touch}
      size={touch ? undefined : "sm"}
      rows={3}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (isImeComposingEvent(e) || e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
        e.preventDefault();
        onEnter();
      }}
      placeholder={touch ? short : placeholder}
      aria-label={label}
      data-testid={testId}
      className={
        touch
          ? "flex w-full flex-1 [&_textarea]:w-full [&_textarea]:resize-none [&_textarea]:bg-transparent [&_textarea]:p-0 [&_textarea]:font-sans [&_textarea]:text-base [&_textarea]:leading-[1.6] [&_textarea]:text-foreground [&_textarea]:outline-none [&_textarea]:placeholder:text-muted-foreground/70"
          : undefined
      }
    />
  );
  return touch ? field : <FormLabel label={label}>{field}</FormLabel>;
}

/** Something to add to a `FormPage` or have done with it; with `active` it is on or off. */
export function FormTool({
  icon,
  label,
  short,
  active,
  disabled,
  onClick,
  testId,
}: {
  icon: React.ReactNode;
  label: string;
  /** At the page's foot, where it stands beside the others: 附件. */
  short: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  const touch = useDetailFrame().density === "touch";
  return (
    <Button
      type="button"
      variant={touch ? "ghost" : "outline"}
      size={touch ? "default" : "xs"}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        "shrink-0",
        touch ? "h-10 gap-1.5 px-2.5 text-sm sm:h-10 [&_svg]:size-[18px]" : "gap-1.5 [&_svg]:size-3",
        active
          ? "border-brand/40 bg-brand/10 text-brand hover:bg-brand/15"
          : touch && "text-foreground-secondary",
      )}
    >
      {icon}
      {touch ? short : label}
    </Button>
  );
}

/** Where what a `FormPage` makes goes: one of `options`. */
export function FormChoice({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string; short: string }[];
  onChange: (next: string) => void;
  testId?: string;
}) {
  const touch = useDetailFrame().density === "touch";
  const picked = options.find((option) => option.value === value);
  const field = (
    <Select
      value={value}
      onValueChange={(next) => {
        if (typeof next === "string" && next) onChange(next);
      }}
    >
      <SelectTrigger
        size={touch ? undefined : "sm"}
        aria-label={label}
        data-testid={testId}
        className={touch ? "h-10 w-auto min-w-0 max-w-[200px] sm:h-10" : "w-full"}
      >
        <SelectValue>{(touch ? picked?.short : picked?.label) ?? value}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
  return touch ? field : <FormLabel label={label}>{field}</FormLabel>;
}

/** Whether the list is out of sight, so that it leaves the back button alone. */
const ListHiddenContext = React.createContext(false);

/**
 * Where a list stands: a column with the navigation under it on the foldable and the desktop, the
 * whole screen on a phone. `ListDetailPage` has one; use it alone where the shell itself holds
 * what is picked, like the chats.
 */
export function ListPane({
  testId,
  label,
  hidden = false,
  children,
}: {
  testId?: string;
  /** For screen readers, where no page around it says so. */
  label?: string;
  /** Out of sight, but it keeps its place for when it comes back. */
  hidden?: boolean;
  children?: React.ReactNode;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const { density, split, navigation, listWidthClassName } = usePageFrame();
  const touch = density === "touch";
  // Beside other panes of the desktop it is one of them
  const pane = usePaneGroup(false) && split && !touch;
  const { width: storedWidth, setWidth: setStoredWidth } = useListPaneWidth(density);
  const paneRef = React.useRef<HTMLDivElement | null>(null);
  const resizerRef = React.useRef<HTMLDivElement | null>(null);
  const [draggingWidth, setDraggingWidth] = React.useState<number | null>(null);
  const frameRef = React.useRef<number | null>(null);
  const [containerWidth, setContainerWidth] = React.useState<number>(0);

  const dragRef = React.useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    containerWidth: number;
    lastWidth: number;
    moved: boolean;
  } | null>(null);

  React.useEffect(() => {
    if (!split || hidden) return;
    const parent = paneRef.current?.parentElement;
    if (!parent) return;
    const sync = () => {
      setContainerWidth(parent.clientWidth);
    };
    sync();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(sync);
      ro.observe(parent);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [split, hidden]);

  // Prevent Android WebView / iOS Safari from hijacking horizontal touch drags on the divider.
  React.useEffect(() => {
    if (!split || hidden) return;
    const el = resizerRef.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => {
      if (dragRef.current) {
        e.preventDefault();
      }
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, [split, hidden]);

  const rawWidth = draggingWidth ?? storedWidth;
  const effectiveWidth =
    split && rawWidth !== null
      ? clampListPaneWidth({
          requested: rawWidth,
          containerWidth,
          density,
        })
      : null;
  const bounds = resolveListPaneBounds(containerWidth, density);
  const resizing = draggingWidth !== null;

  const handleResizerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const pane = paneRef.current;
    if (!pane) return;
    e.preventDefault();
    const startWidth = pane.getBoundingClientRect().width;
    const parentWidth = pane.parentElement?.clientWidth ?? containerWidth;
    setContainerWidth(parentWidth);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth,
      containerWidth: parentWidth,
      lastWidth: startWidth,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic or unsupported pointer capture.
    }
    if (e.pointerType === "touch") {
      try {
        navigator.vibrate?.(8);
      } catch {
        // Haptics are optional.
      }
    }
    setDraggingWidth(
      clampListPaneWidth({
        requested: startWidth,
        containerWidth: parentWidth,
        density,
      }),
    );
  };

  const handleResizerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) >= 2) {
      drag.moved = true;
    }
    const next = clampListPaneWidth({
      requested: drag.startWidth + dx,
      containerWidth: drag.containerWidth,
      density,
    });
    drag.lastWidth = next;
    // A mouse reports more often than the screen draws: one width a frame, the latest
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        if (dragRef.current) setDraggingWidth(dragRef.current.lastWidth);
      });
    }
  };

  const finishResizerDrag = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors.
    }
    setDraggingWidth(null);
    if (commit && drag.moved) {
      setStoredWidth(drag.lastWidth);
    }
  };

  const handleResizerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const current =
      effectiveWidth ?? paneRef.current?.getBoundingClientRect().width ?? 296;
    const step = e.shiftKey ? 48 : 24;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setStoredWidth(
        clampListPaneWidth({
          requested: current - step,
          containerWidth,
          density,
        }),
      );
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setStoredWidth(
        clampListPaneWidth({
          requested: current + step,
          containerWidth,
          density,
        }),
      );
    } else if (e.key === "Home" || e.key === "0") {
      e.preventDefault();
      setStoredWidth(null);
    }
  };

  return (
    <>
      <div
        ref={paneRef}
        role={label ? "region" : undefined}
        aria-label={label}
        data-testid={testId}
        style={effectiveWidth !== null ? { width: `${effectiveWidth}px` } : undefined}
        className={cn(
          "min-h-0 min-w-0 flex-col overflow-hidden",
          hidden ? "hidden" : "flex",
          resizing && "select-none",
          // A touch screen's list stands on the canvas, in trays; the desktop's is a panel itself
          touch ? "bg-canvas" : "bg-background",
          split
            ? cn(
                "shrink-0",
                pane ? PANE_LOOK : "border-r border-border",
                effectiveWidth === null && (listWidthClassName ?? "w-74"),
              )
            : "flex-1",
        )}
      >
        <ListHiddenContext.Provider value={hidden}>{children}</ListHiddenContext.Provider>
        {navigation}
      </div>
      {split && !hidden ? (
        <div
          ref={resizerRef}
          role="separator"
          aria-orientation="vertical"
          aria-label={isZh ? "拖动调整左右栏宽度" : "Resize list and detail panes"}
          aria-valuemin={bounds.min}
          aria-valuemax={bounds.max}
          aria-valuenow={effectiveWidth ?? undefined}
          tabIndex={0}
          title={
            isZh
              ? "拖动调整左右宽度（双击恢复默认）"
              : "Drag to resize (double-click to reset)"
          }
          data-testid={testId ? `${testId}-resizer` : "list-pane-resizer"}
          data-resizing={resizing ? "" : undefined}
          onPointerDown={handleResizerPointerDown}
          onPointerMove={handleResizerPointerMove}
          onPointerUp={(e) => finishResizerDrag(e, true)}
          onPointerCancel={(e) => finishResizerDrag(e, false)}
          onDoubleClick={() => setStoredWidth(null)}
          onKeyDown={handleResizerKeyDown}
          className={cn(
            "group relative z-10 flex shrink-0 cursor-col-resize touch-none select-none items-center justify-center focus:outline-none",
            touch ? "-mx-2.5 w-5" : pane ? PANE_RESIZER : "-mx-1.5 w-3",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-full transition-colors",
              resizing
                ? "w-[2px] bg-brand"
                : "w-px bg-transparent group-hover:w-[2px] group-hover:bg-brand/60 group-focus-visible:w-[2px] group-focus-visible:bg-brand",
            )}
          />
          {touch ? (
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-all",
                resizing
                  ? "h-14 w-1 bg-brand shadow-xs"
                  : "h-9 w-[3px] bg-border-strong/50 group-hover:bg-brand/70",
              )}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * A list, and what is picked in it: beside the list on the foldable and the desktop, over the
 * whole screen on a phone. The way back and the button that gives the detail the list's room
 * are in the detail's `DetailBar` without the page doing anything.
 */
export function ListDetailPage({
  label,
  testId,
  list,
  detail,
  placeholder,
  onCloseDetail,
  alwaysBack = false,
  backLabel,
}: {
  /** The page's name, for screen readers. */
  label: string;
  testId?: string;
  /** `ListHeader`, maybe `FilterChips`, then `ListBody`. */
  list: React.ReactNode;
  /** `null` while nothing is picked. */
  detail: React.ReactNode | null;
  /** What to do next, where the detail will be: 选一个产出，在这里看内容. */
  placeholder: string;
  onCloseDetail: () => void;
  /** The detail was opened from another one: it also needs a way back beside the list. */
  alwaysBack?: boolean;
  /** Where that way back leads: 返回对话. */
  backLabel?: string;
}) {
  const { density, split } = usePageFrame();
  const [expanded, setExpanded] = React.useState(false);
  const hasDetail = Boolean(detail);
  if (expanded && !hasDetail) setExpanded(false);
  const showBack = !split || alwaysBack;
  // On the desktop the list and what is open are two panes, a little apart
  const panes = usePaneGroup(split && density === "dense") && split && density === "dense";
  useMobileBackHandler(split && hasDetail && alwaysBack, onCloseDetail);
  // Over the list, it gives the list back first
  useMobileBackHandler(split && hasDetail && expanded, () => setExpanded(false));
  const frame: DetailFrame = {
    density,
    panel: false,
    onBack: showBack ? onCloseDetail : undefined,
    backLabel,
    expanded,
    onToggleExpanded: split ? () => setExpanded((prev) => !prev) : undefined,
  };
  return (
    <section
      data-testid={testId}
      aria-label={label}
      className={cn(
        "relative flex h-full min-h-0 min-w-0 flex-1 font-sans text-foreground",
        panes ? PANE_GAP : "overflow-hidden bg-background-secondary",
      )}
    >
      <ListPane hidden={split && expanded && hasDetail}>{list}</ListPane>
      <DetailFrameContext.Provider value={frame}>
        {split ? (
          <div
            data-testid="page-detail"
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
              panes ? PANE_LOOK : "bg-surface",
            )}
          >
            {hasDetail ? (
              detail
            ) : (
              <DetailMessage testId="detail-placeholder">{placeholder}</DetailMessage>
            )}
          </div>
        ) : (
          <PhonePage open={hasDetail} onClose={onCloseDetail} title={label}>
            {detail}
          </PhonePage>
        )}
      </DetailFrameContext.Provider>
    </section>
  );
}

// ── The list ────────────────────────────────────────────────────────────────

/** How far everything in a list stands from its edge, and from the next thing. */
const LIST_INSET = "mx-2";
const LIST_GAP = "gap-2.5";

/** The rows around this one stand in a panel of their own: a hairline parts them. */
const ListPanelContext = React.createContext(false);

/**
 * Whether a group of rows gets a tray and a panel. Not in the desktop's list, where the pane
 * itself is the panel and rows lie on it; everywhere else (a touch screen's canvas, a detail).
 */
function useListFramed(): boolean {
  const touch = usePageFrame().density === "touch";
  const inDetail = React.useContext(DetailFrameContext) !== null;
  return touch || inDetail;
}

/** The panel a group's rows stand in, edge to edge. */
function ListPanel({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <CardPanel className={cn("flex flex-col overflow-hidden p-0", className)}>
      <ListPanelContext.Provider value={true}>{children}</ListPanelContext.Provider>
    </CardPanel>
  );
}

/**
 * The one row over every list: the avatar (where the shell has no rail), the page's name,
 * search, then the page's own buttons (`ListHeaderAction`), + last. A line closes it off from what
 * scrolls under it, and what comes next keeps a little clear of the line.
 */
export function ListHeader({
  testId,
  title,
  onBack,
  backLabel,
  busy = false,
  search,
  children,
}: {
  /** Prefix: `<testId>-list-header`, `-search-toggle`, `-search`. */
  testId: string;
  /** Text, or a `ListTitleMenu`. */
  title: React.ReactNode;
  /** This list was opened from another one: the way back, in place of the avatar. */
  onBack?: () => void;
  /** 返回消息 */
  backLabel?: string;
  busy?: boolean;
  /** The magnifier opens a field under the row; Escape or a second press closes and clears it. */
  search?: {
    label: string;
    query: string;
    onQueryChange: (next: string) => void;
  };
  children?: React.ReactNode;
}) {
  const { density, account } = usePageFrame();
  const { locale } = useI18n();
  const touch = density === "touch";
  // Coming back to a list that was searched shows what was found
  const [searchOpen, setSearchOpen] = React.useState(Boolean(search?.query));
  const closeSearch = () => {
    setSearchOpen(false);
    search?.onQueryChange("");
  };
  const hidden = React.useContext(ListHiddenContext);
  useMobileBackHandler(Boolean(onBack) && !searchOpen && !hidden, () => onBack?.());
  useMobileBackHandler(searchOpen && !hidden, closeSearch);
  return (
    <div
      data-slot="list-header"
      data-testid={`${testId}-list-header`}
      className="shrink-0 border-b border-border"
    >
      <div
        data-tauri-drag-region
        className={cn(
          // 52px with the line, which meets the one under the `DetailBar` beside it
          "box-border flex h-[51px] w-full items-center",
          touch ? "gap-1.5 pr-2 pl-3" : "gap-0.5 pr-2 pl-1.5",
        )}
      >
        {onBack ? (
          <ListHeaderAction
            label={backLabel ?? (locale === "zh-CN" ? "返回" : "Back")}
            data-testid={`${testId}-list-back`}
            onClick={onBack}
          >
            <ArrowLeft />
          </ListHeaderAction>
        ) : (
          account
        )}
        {typeof title === "string" ? (
          <h2
            data-tauri-drag-region
            className={cn(
              "m-0 min-w-0 flex-1 truncate px-2 text-page font-semibold text-foreground",
            )}
          >
            {title}
          </h2>
        ) : (
          <div className="min-w-0 flex-1" data-tauri-drag-region>
            {title}
          </div>
        )}
        {busy ? (
          <Loader2
            size={14}
            aria-label={locale === "zh-CN" ? "正在刷新" : "Refreshing"}
            className="mr-1 shrink-0 animate-spin text-muted-foreground"
          />
        ) : null}
        {search ? (
          <ListHeaderAction
            label={search.label}
            active={searchOpen}
            aria-pressed={searchOpen}
            data-testid={`${testId}-search-toggle`}
            onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          >
            <Search />
          </ListHeaderAction>
        ) : null}
        {children}
      </div>
      {search && searchOpen ? (
        <div className={cn("flex items-center gap-1.5 pb-2", touch ? "px-3.5 pt-0.5" : "px-2.5")}>
          <SearchInput
            groupClassName="min-w-0 flex-1"
            size={touch ? undefined : "sm"}
            value={search.query}
            onChange={(e) => search.onQueryChange(e.target.value)}
            onClear={() => search.onQueryChange("")}
            clearLabel={locale === "zh-CN" ? "清空搜索" : "Clear search"}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !isImeComposingEvent(e)) closeSearch();
            }}
            placeholder={search.label}
            aria-label={search.label}
            autoFocus
            data-testid={`${testId}-search`}
          />
          <Button
            type="button"
            variant="ghost"
            size={touch ? "sm" : "xs"}
            onClick={closeSearch}
            data-testid={`${testId}-search-cancel`}
            className="shrink-0 px-2 text-foreground-secondary hover:text-foreground"
          >
            {locale === "zh-CN" ? "取消" : "Cancel"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

type BarButtonProps = Omit<
  React.ComponentProps<typeof IconButton>,
  "size" | "variant" | "aria-label" | "title"
> & {
  /** What it does: read out, and shown on hover. */
  label: string;
  /** Its keys, shown on hover: ⌘T */
  shortcut?: string;
};

/** A button in a `ListHeader`; pass the icon alone, its size comes with the screen. */
export function ListHeaderAction({ label, shortcut, className, ...props }: BarButtonProps) {
  const touch = usePageFrame().density === "touch";
  return (
    <IconButton
      variant="ghost"
      size={touch ? "icon-lg" : "icon-sm"}
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cn(
        "shrink-0 [&_svg]:stroke-[1.8]",
        touch ? "[&_svg]:size-5" : "[&_svg]:size-[17px]",
        className,
      )}
      {...props}
    />
  );
}

/** The page's name as a menu, for the `title` of a `ListHeader`: which list, which computer. */
export function ListTitleMenu({
  label,
  title,
  leading,
  testId,
  children,
}: {
  /** What it changes, for screen readers: 切换电脑. */
  label: string;
  title: string;
  /** Before the name: a state. */
  leading?: React.ReactNode;
  testId?: string;
  /** What to choose from; without it the name is only a name. */
  children?: React.ReactNode;
}) {
  const touch = usePageFrame().density === "touch";
  const look = cn(
    "inline-flex max-w-full items-center rounded-lg px-2 text-left font-semibold text-foreground",
    "text-page",
    touch ? "h-9 gap-2" : "h-8 gap-1.5",
  );
  const name = (
    <>
      {leading}
      <span className="min-w-0 truncate">{title}</span>
    </>
  );
  if (!children) {
    return (
      <h2 data-testid={testId} data-tauri-drag-region className={cn(look, "m-0")}>
        {name}
      </h2>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        data-testid={testId}
        aria-label={`${title} · ${label}`}
        className={cn(
          look,
          "cursor-pointer transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent",
        )}
      >
        {name}
        <ChevronDown
          size={touch ? 16 : 14}
          strokeWidth={2}
          aria-hidden="true"
          className="-ml-0.5 shrink-0 text-muted-foreground"
        />
      </MenuTrigger>
      <MenuPopup align="start" className="w-60">
        {children}
      </MenuPopup>
    </Menu>
  );
}

function Chip({
  on,
  testId,
  onClick,
  onOpenActions,
  clearable = false,
  children,
}: {
  on: boolean;
  testId: string;
  onClick: () => void;
  onOpenActions?: (at: { x: number; y: number }) => void;
  /** Tapping it again turns it off, which its × says. */
  clearable?: boolean;
  children: string;
}) {
  const touch = usePageFrame().density === "touch";
  const press = useActionsPress(onClick, onOpenActions);
  return (
    <UnstyledAction
      aria-pressed={on}
      data-testid={testId}
      {...press}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        "rounded-lg text-sub",
        touch ? "h-9 px-3 @max-[380px]:px-2.5" : "h-7 px-2.5",
        on
          ? "border border-foreground bg-foreground text-background"
          : "border border-transparent text-muted-foreground hover:bg-frame hover:text-foreground",
        onOpenActions && "select-none [-webkit-touch-callout:none]",
      )}
    >
      {children}
      {on && clearable ? (
        <X aria-hidden="true" className={cn("-me-0.5 opacity-60", touch ? "size-3.5" : "size-3")} />
      ) : null}
    </UnstyledAction>
  );
}

export interface FilterChip<Id extends string> {
  id: Id;
  label: string;
  /** What can be done with it (a group the person made), after a long press or a right click. */
  onOpenActions?: (at: { x: number; y: number }) => void;
}

/**
 * One row of kinds or states; one of them is on, or with `onClear` none until one is picked.
 * It scrolls sideways when they don't fit. Under a `ListHeader` it stays put over the list, with
 * the same room under it as over it: what scrolls goes under that room, never against the chips.
 */
export function FilterChips<Id extends string>({
  label,
  testId,
  items,
  value,
  onChange,
  onClear,
}: {
  /** What they choose between: 类型. */
  label: string;
  /** Prefix: `<testId>-filters`, `<testId>-filter-<id>`. */
  testId: string;
  items: readonly FilterChip<Id>[];
  value: Id | null;
  onChange: (next: Id) => void;
  /** The one that is on was tapped again: back to everything. */
  onClear?: () => void;
}) {
  const touch = usePageFrame().density === "touch";
  return (
    <div
      data-slot="filter-chips"
      className="@container shrink-0 [[data-slot=list-header]+&]:py-2"
    >
      <div
        role="group"
        aria-label={label}
        data-testid={`${testId}-filters`}
        className={cn(
          "scrollbar-hidden flex shrink-0 items-center overflow-x-auto",
          // A narrow column: closer together, so a row that nearly fits does
          touch ? "gap-1.5 px-3 @max-[380px]:gap-1" : "gap-1 px-3",
        )}
      >
        {items.map((item) => (
          <Chip
            key={item.id}
            on={item.id === value}
            testId={`${testId}-filter-${item.id}`}
            clearable={Boolean(onClear)}
            onClick={() => (onClear && item.id === value ? onClear() : onChange(item.id))}
            onOpenActions={item.onOpenActions}
          >
            {item.label}
          </Chip>
        ))}
      </div>
    </div>
  );
}

/** `ListTile`s in a `ListBody`, in place of rows: things told apart by how they look. */
export function ListTiles({ children }: { children?: React.ReactNode }) {
  return (
    <div
      className={cn(
        "grid shrink-0 grid-cols-[repeat(auto-fill,minmax(min(128px,calc(50%-4px)),1fr))] items-start gap-2",
        LIST_INSET,
      )}
    >
      {children}
    </div>
  );
}

/** One thing by its look: a cover, and under it what it is, its name, when, and who made it. */
export function ListTile({
  testId,
  cover,
  picture,
  by,
  title,
  meta,
  hint,
  active = false,
  onOpen,
}: {
  testId?: string;
  /** Fills a plate of 4:3; decorative, the name says what it is. */
  cover: React.ReactNode;
  /** A `ListAvatar` of size `xs`: its kind, in the colour of the cover. */
  picture?: React.ReactNode;
  /** At the end, who made it: a `ListAvatar` of size `line`. */
  by?: React.ReactNode;
  title: string;
  meta?: string;
  /** On hover, and what a screen reader says: here the whole name. */
  hint?: string;
  /** It is the one shown beside the list; never marked where it opens over the list. */
  active?: boolean;
  onOpen: () => void;
}) {
  const { split } = usePageFrame();
  const on = split && active;
  return (
    <div role="listitem" data-testid={testId} data-active={on ? "" : undefined} className="min-w-0">
      {/* A panel of its own on the ground: the cover brings the colour, the name stands under it */}
      <UnstyledAction
        title={hint}
        aria-label={hint}
        aria-current={on ? "true" : undefined}
        onClick={onOpen}
        className={cn(
          "group/tile flex w-full min-w-0 flex-col rounded-2xl border bg-background bg-clip-padding p-1 text-left shadow-xs/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          on ? "border-foreground/50" : "border-border hover:border-foreground/25",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "@container/cover relative block aspect-[4/3] w-full shrink-0 overflow-hidden rounded-xl bg-muted",
            // A cover is drawn to its own width; one out of sight is not redrawn while the list is made wider
            "[content-visibility:auto]",
          )}
        >
          {cover}
        </span>
        <span className="flex w-full min-w-0 items-center gap-2 px-1.5 pt-2 pb-1.5">
          {picture}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sub leading-tight font-medium text-foreground">{title}</span>
            {meta ? (
              <span className="truncate text-tiny leading-tight tabular-nums text-muted-foreground">
                {meta}
              </span>
            ) : null}
          </span>
          {by}
        </span>
      </UnstyledAction>
    </div>
  );
}

/**
 * The scrolling part of a list. What stands in it keeps the same distance from the edge and from
 * each other: a `ListSection`, `ListRows`, `ListTiles`, `ListAsks`, `ListHost`, `ListLinks`.
 */
export function ListBody({
  ref,
  testId,
  top,
  children,
}: {
  /** To scroll to a row. */
  ref?: React.Ref<HTMLDivElement>;
  testId?: string;
  /** Over the rows, and scrolls with them: `ListAsks`, `FilterChips`. */
  top?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div
      ref={ref}
      role={top ? undefined : "list"}
      data-testid={testId}
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain pt-2 pb-2",
        // The chips over it already keep their room
        "[[data-slot=filter-chips]+&]:pt-0",
        LIST_GAP,
      )}
    >
      {top}
      {top ? (
        <div role="list" className={cn("flex shrink-0 flex-col", LIST_GAP)}>
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

/**
 * Sticky top selection toolbar for list multi-select mode (count, select-all/clear, cancel).
 */
export function ListSelectionBar({
  testId,
  countLabel,
  allSelected,
  hasSelectable,
  selectAllLabel,
  clearLabel,
  cancelLabel,
  onToggleSelectAll,
  onCancel,
}: {
  testId?: string;
  countLabel: string;
  allSelected: boolean;
  hasSelectable: boolean;
  selectAllLabel: string;
  clearLabel: string;
  cancelLabel: string;
  onToggleSelectAll: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      data-slot="list-selection-bar"
      data-testid={testId}
      className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 py-1.5"
    >
      <span
        data-testid={testId ? `${testId}-count` : undefined}
        className="min-w-0 truncate text-xs font-medium tabular-nums text-foreground"
      >
        {countLabel}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          variant="ghost"
          size="xs"
          disabled={!hasSelectable}
          data-testid={testId ? `${testId}-toggle-all` : undefined}
          onClick={onToggleSelectAll}
        >
          {allSelected ? clearLabel : selectAllLabel}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          data-testid={testId ? `${testId}-cancel` : undefined}
          onClick={onCancel}
        >
          {cancelLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * Sticky footer bar for list multi-select mode holding the batch action button(s).
 */
export function ListSelectionFooter({
  testId,
  children,
}: {
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-slot="list-selection-footer"
      data-testid={testId}
      className="flex shrink-0 items-center gap-2 border-t border-border bg-card/95 px-3 py-2"
    >
      {children}
    </div>
  );
}

/** At the top of a `ListBody`: what the rows can't say themselves, and what to do about it. */
export function ListNotice(props: React.ComponentProps<typeof NoticeBanner>) {
  return (
    <div className={cn("shrink-0", LIST_INSET)}>
      <NoticeBanner {...props} />
    </div>
  );
}

/** How many are new; nothing at 0. Red, or `quiet` in a list where most rows could have one. */
export function ListCount({
  count,
  small = false,
  quiet = false,
  label,
  testId,
}: {
  count: number;
  /** On the corner of an icon. */
  small?: boolean;
  quiet?: boolean;
  /** For screen readers: 3 条未读. */
  label?: string;
  testId?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      data-testid={testId}
      role={label ? "img" : undefined}
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full px-1 font-semibold leading-none tabular-nums",
        quiet ? "bg-foreground text-background" : "bg-danger text-white",
        small ? "h-4 min-w-4 text-[10px]" : "h-[18px] min-w-[18px] text-[11px]",
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * Handlers for a row or a heading that opens on a press and shows its actions after a long
 * press or a right click, at the pointer.
 */
export function useActionsPress(
  onPress: (event?: React.MouseEvent) => void,
  onOpenActions: ((at: { x: number; y: number }) => void) | undefined,
) {
  const touch = usePageFrame().density === "touch";
  const at = React.useRef({ x: 0, y: 0 });
  const bind = useLongPress<null>(() => onOpenActions?.(at.current));
  if (!onOpenActions) return { onClick: (e: React.MouseEvent) => onPress(e) };
  if (!touch) {
    return {
      onClick: (e: React.MouseEvent) => onPress(e),
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        onOpenActions({ x: e.clientX, y: e.clientY });
      },
    };
  }
  const press = bind(null, () => onPress());
  return {
    ...press,
    onPointerDown: (e: React.PointerEvent) => {
      at.current = { x: e.clientX, y: e.clientY };
      press.onPointerDown(e);
    },
    onContextMenu: (e: React.MouseEvent) => {
      at.current = { x: e.clientX, y: e.clientY };
      press.onContextMenu(e);
    },
  };
}

/**
 * The line over a group of rows. With `onToggle` it folds them and says how many there are; with
 * `onOpenActions` a long press (right click) on it shows what can be done with the group.
 * `strip`: it stands on the tray of its group, not on the pane.
 */
function ListSectionHeading({
  label,
  count,
  unread = 0,
  tone = "default",
  named = false,
  collapsed = false,
  strip = false,
  action,
  onToggle,
  onOpenActions,
  testId,
}: {
  label: string;
  count?: number;
  /** While it is folded: how many of its rows have something new. */
  unread?: number;
  tone?: "default" | "danger";
  /** A name the person gave, so it stands out from 最近 and 已完成. */
  named?: boolean;
  collapsed?: boolean;
  strip?: boolean;
  /** At its end, something to do with the whole group: 排序. */
  action?: React.ReactNode;
  onToggle?: () => void;
  onOpenActions?: (at: { x: number; y: number }) => void;
  testId?: string;
}) {
  const { locale } = useI18n();
  const touch = usePageFrame().density === "touch";
  const press = useActionsPress(onToggle ?? (() => {}), onOpenActions);
  const ink = tone === "danger" ? "text-danger" : strip ? "text-foreground" : "text-muted-foreground";
  const size = strip ? "text-sub font-semibold" : "text-tiny";
  const number =
    count === undefined ? null : (
      <span className="font-normal tabular-nums text-muted-foreground">{count}</span>
    );
  if (!onToggle) {
    return (
      <div
        className={cn(
          "flex shrink-0 items-center gap-1.5",
          size,
          strip ? "min-h-8 pr-1 pl-2.5" : "px-4 pt-1.5 pb-1",
        )}
      >
        <h3 data-testid={testId} className={cn("m-0 min-w-0 truncate", ink)}>
          {label}
        </h3>
        {number}
        {action ? <span className="ml-auto flex shrink-0 items-center">{action}</span> : null}
      </div>
    );
  }
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <UnstyledAction
      data-testid={testId}
      aria-expanded={!collapsed}
      {...press}
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        size,
        strip
          ? cn("rounded-xl pr-2 pl-2", touch ? "min-h-10" : "min-h-8")
          : cn("mx-2 rounded-lg px-2", touch ? "min-h-11" : "min-h-8"),
        onOpenActions && "select-none [-webkit-touch-callout:none]",
      )}
    >
      <Chevron aria-hidden="true" className="size-3.5 shrink-0 stroke-2 text-muted-foreground" />
      <span className={cn("min-w-0 truncate", ink, named && !strip && "font-semibold text-foreground")}>
        {label}
      </span>
      {number}
      {collapsed && unread > 0 ? (
        <span className="flex flex-1 justify-end">
          <ListCount
            count={unread}
            label={locale === "zh-CN" ? `${unread} 条未读` : `${unread} unread`}
            testId={testId ? `${testId}-unread` : undefined}
          />
        </span>
      ) : null}
    </UnstyledAction>
  );
}

/**
 * Rows that belong together, under their name. On a touch screen and in a detail they stand in a
 * panel on a tray, which carries the name; in the desktop's list they lie on the pane itself.
 * Folded, only the name stays.
 */
export function ListSection({
  testId,
  empty,
  children,
  ...heading
}: Omit<React.ComponentProps<typeof ListSectionHeading>, "testId" | "strip"> & {
  /** On the section; its heading is `<testId>-heading`. */
  testId?: string;
  /** In place of the rows when it has none: how something gets here. */
  empty?: string;
  children?: React.ReactNode;
}) {
  const framed = useListFramed();
  const collapsed = Boolean(heading.onToggle && heading.collapsed);
  const has = React.Children.count(children) > 0;
  const none = empty ? <p className="m-0 text-sub text-muted-foreground">{empty}</p> : null;
  const head = (
    <ListSectionHeading
      {...heading}
      strip={framed}
      testId={testId ? `${testId}-heading` : undefined}
    />
  );
  return (
    <section
      aria-label={heading.label}
      data-testid={testId}
      data-collapsed={collapsed ? "" : undefined}
      data-slot="list-rows"
      className={cn("flex shrink-0 flex-col", framed && LIST_INSET)}
    >
      {framed ? (
        <CardFrame>
          {head}
          {collapsed || !(has || none) ? null : (
            <ListPanel>{has ? children : <div className="px-3 py-3">{none}</div>}</ListPanel>
          )}
        </CardFrame>
      ) : (
        <>
          {head}
          {collapsed ? null : has ? children : none ? <div className="px-4 py-1.5">{none}</div> : null}
        </>
      )}
    </section>
  );
}

/** Rows that belong together and need no name: the same panel on a tray, without a line over it. */
export function ListRows({
  testId,
  flush = false,
  children,
}: {
  testId?: string;
  /** Among the fields of a form: as wide as they are, with no inset of its own. */
  flush?: boolean;
  children?: React.ReactNode;
}) {
  const framed = useListFramed();
  if (React.Children.count(children) === 0) return null;
  if (!framed) {
    return (
      <div data-testid={testId} data-slot="list-rows" className="flex shrink-0 flex-col">
        {children}
      </div>
    );
  }
  return (
    <div
      data-testid={testId}
      data-slot="list-rows"
      className={cn("flex shrink-0 flex-col", !flush && LIST_INSET)}
    >
      <CardFrame>
        <ListPanel>{children}</ListPanel>
      </CardFrame>
    </div>
  );
}

const AVATAR_SIZE = {
  touch: { line: 20, xs: 26, sm: 36, md: 44, lg: 54 },
  dense: { line: 18, xs: 22, sm: 28, md: 32, lg: 44 },
} as const;

/** A folder's name short enough for a tile: "acme-shop" → "acme". */
export function shortPlaceName(name: string): string {
  const clean = name.trim();
  if (/[\u3400-\u9fff]/.test(clean)) return Array.from(clean).slice(0, 3).join("");
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  const first = parts[0] ?? clean;
  return (first.length < 3 && parts[1] ? `${first}-${parts[1]}` : first).slice(0, 7);
}

/**
 * Who or what a row is about, for `ListRow`'s `picture`. A portrait shows by itself that its Agent
 * works. What has no portrait shows an icon (`plain`) or a name in letters (`text`, with the
 * `mark` of the tool on its corner), and moves a little while `working`.
 */
export function ListAvatar({
  working = false,
  plain = false,
  tint,
  text,
  code,
  icon,
  mark,
  size = "md",
  children,
}: {
  working?: boolean;
  /** An icon in place of a portrait, on grey. */
  plain?: boolean;
  /** With `plain`: a colour for the icon and, thinned, under it, in place of grey. */
  tint?: string;
  /** In place of a portrait, a name: the folder a chat works in. */
  text?: string;
  /** In place of a portrait, a task's number in two lines: its list, then the number. */
  code?: { list: string; number: string };
  /** In place of a portrait, an icon on a card, which `mark` says whose it is. */
  icon?: React.ReactNode;
  /** With `text`, `code` or `icon`: a small picture on the corner. */
  mark?: React.ReactNode;
  /** `line` in a row's second line (`who`), `xs` in a `ListTile`, `sm` in a card, `lg` in `ListPins`. */
  size?: "line" | "xs" | "sm" | "md" | "lg";
  children?: React.ReactNode;
}) {
  const { density } = usePageFrame();
  const px = AVATAR_SIZE[density][size];
  const box = { width: px, height: px, borderRadius: Math.round(px * 0.27) };
  if (text !== undefined || code || icon) {
    const letters = text !== undefined ? shortPlaceName(text) : "";
    const widths = Array.from(letters).reduce((sum, ch) => sum + (ch > "\u2e80" ? 1 : 0.58), 0);
    const markPx = Math.round(px * 0.42);
    return (
      <span
        data-working={working ? "" : undefined}
        style={box}
        className="relative flex shrink-0 items-center justify-center border border-border bg-card font-semibold tracking-tight text-foreground shadow-xs/5"
      >
        {code ? (
          // Up and left a little, clear of the picture on the corner
          <span
            aria-hidden="true"
            data-list-avatar-code=""
            className="flex -translate-x-px -translate-y-0.5 flex-col items-center font-mono leading-none tabular-nums"
          >
            <span
              className="text-muted-foreground"
              style={{ fontSize: Math.min(px * 0.22, (px * 0.9) / Math.max(code.list.length, 3)) }}
            >
              {code.list}
            </span>
            <span
              style={{
                fontSize: Math.min(px * 0.31, (px * 1.25) / Math.max(code.number.length, 3)),
                marginTop: Math.round(px * 0.05),
              }}
            >
              {code.number}
            </span>
          </span>
        ) : icon ? (
          <span
            aria-hidden="true"
            data-list-avatar-icon=""
            className="flex -translate-x-px -translate-y-0.5 text-muted-foreground [&_svg]:size-[1em] [&_svg]:stroke-[1.8]"
            style={{ fontSize: Math.round(px * 0.42) }}
          >
            {icon}
          </span>
        ) : (
          <span
            aria-hidden="true"
            className="leading-none"
            style={{ fontSize: Math.min(px * 0.29, (px * 0.84) / Math.max(widths, 1)) }}
          >
            {letters}
          </span>
        )}
        {mark ? (
          <span
            data-list-avatar-mark=""
            style={{ width: markPx, height: markPx }}
            className="absolute -right-[3px] -bottom-[3px] flex items-center justify-center rounded-full border border-border bg-card [&_svg]:size-[72%]"
          >
            {working ? <span className="odk-avatar-icon-working size-full items-center justify-center">{mark}</span> : mark}
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <span
      data-working={working ? "" : undefined}
      style={plain && tint ? ({ ...box, "--tint": tint } as React.CSSProperties) : box}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden",
        plain && "[&_svg]:stroke-[1.8]",
        plain &&
          (tint
            ? "bg-[color-mix(in_oklab,var(--tint)_14%,var(--background))] text-(--tint) dark:bg-[color-mix(in_oklab,var(--tint)_24%,var(--background))]"
            : "bg-muted text-muted-foreground"),
        plain &&
          (size === "xs"
            ? "[&_svg]:size-3.5"
            : density === "touch"
              ? "[&_svg]:size-5"
              : "[&_svg]:size-[17px]"),
      )}
    >
      {plain && working ? <span className="odk-avatar-icon-working">{children}</span> : children}
    </span>
  );
}

/** `new`: there is something the person has not read. */
export type ListTone = "default" | "new" | "live" | "attention" | "danger";

const LIST_TONE: Record<ListTone, string> = {
  default: "text-muted-foreground",
  new: "text-foreground",
  // The theme colour the person picked, not a blue of its own
  live: "text-brand",
  attention: "text-amber-700 dark:text-amber-400",
  danger: "text-danger",
};

/**
 * One thing in a list: a picture or a control, its name, and a second line about it. Its text
 * is as wide as the row; what is at the end of a line stays while the rest is cut off.
 */
export function ListRow({
  testId,
  icon,
  picture,
  control,
  title,
  badge,
  time,
  working,
  who,
  meta,
  metaTone = "default",
  metaEnd,
  actionOnHover,
  trailing,
  action,
  hint,
  ended = false,
  active = false,
  marked = false,
  selection,
  onOpen,
  onOpenActions,
  onHover,
  onHoverEnd,
}: {
  testId?: string;
  /** An icon; it gets a tile of its own. */
  icon?: React.ReactNode;
  /** In place of the icon, who it is about: a `ListAvatar`. */
  picture?: React.ReactNode;
  /** In place of the icon, something with a press of its own: a `ListRowMenu`. */
  control?: React.ReactNode;
  title: string;
  /** Right after the name: what is being done to it now. */
  badge?: React.ReactNode;
  /** At the end of the first line: when it last changed. */
  time?: string;
  /** In place of `time`, that it is being worked on right now: 工作中. */
  working?: string;
  /**
   * Before `meta`, whose it is when the row's own picture says something else (a task's state):
   * a `ListAvatar` of size `line`. Their name is the first of the words in `meta`.
   */
  who?: React.ReactNode;
  /** Who and when, or what is happening. */
  meta?: React.ReactNode;
  /** `live`: it is happening now. `attention`: it waits for the person. */
  metaTone?: ListTone;
  /** At the end of the second line: when it is due, or a `ListCount`. */
  metaEnd?: { label: string; hint?: string; tone?: "default" | "danger" } | React.ReactElement;
  /** At the end of the row: a count, a state. */
  trailing?: React.ReactNode;
  /** At the end of the row, a `Button` of its own: 恢复. */
  action?: React.ReactNode;
  /**
   * The `action` is only there under the pointer, at the end of the second line, so it takes no
   * room from the row at rest. This is its look without its doing (same size): it keeps the
   * room in the line. A touch screen has no pointer: there the page puts it in `onOpenActions`.
   */
  actionOnHover?: React.ReactNode;
  /** Shown on hover: what the row has no room for. */
  hint?: string;
  /** Nothing is left to do about it. */
  ended?: boolean;
  /** It is the one shown beside the list; never marked where it opens over the list. */
  active?: boolean;
  /** Stands out for a moment (it was scrolled to), or while its actions are open. */
  marked?: boolean;
  /** Multi-select state when the list is in batch selection mode. */
  selection?: "checked" | "unchecked" | "disabled";
  /** Without it the row only says something, next to its `action`. */
  onOpen?: (event?: React.MouseEvent) => void;
  /**
   * Shows what can be done with it, in an `ActionsMenu`: after a long press on touch; on the
   * desktop after a right click, or with the ⋯ the row gets under the pointer.
   */
  onOpenActions?: (at: { x: number; y: number }) => void;
  /** The pointer came over it, with these buttons held. */
  onHover?: (buttons: number) => void;
  onHoverEnd?: () => void;
}) {
  const { density, split } = usePageFrame();
  const { locale } = useI18n();
  const touch = density === "touch";
  const framed = React.useContext(ListPanelContext);
  const inSelection = selection !== undefined;
  const isSelected = selection === "checked";
  const isDisabledSelection = selection === "disabled";
  const on = !inSelection && split && active;
  const effectiveOnOpen = isDisabledSelection ? undefined : onOpen;
  const effectiveOnOpenActions = inSelection ? undefined : onOpenActions;
  const press = useActionsPress(effectiveOnOpen ?? (() => {}), effectiveOnOpenActions);
  const Body = effectiveOnOpen ? UnstyledAction : "div";
  const more = Boolean(effectiveOnOpenActions) && !touch;
  // What ⋯ takes the place of
  const underMore = more && "group-hover/listrow:invisible group-focus-within/listrow:invisible";
  const hoverAction = !inSelection && Boolean(action && actionOnHover) && !touch;
  return (
    <div
      role="listitem"
      data-slot="list-row"
      data-testid={testId}
      data-active={on ? "" : undefined}
      data-selected={isSelected ? "true" : undefined}
      aria-selected={inSelection ? isSelected : undefined}
      onMouseEnter={!inSelection && onHover ? (e) => onHover(e.buttons) : undefined}
      onMouseLeave={!inSelection ? onHoverEnd : undefined}
      className={cn(
        "group/listrow relative flex shrink-0 items-start transition-colors",
        framed
          ? cn(
              // A hairline over every row but the first, from where its words begin
              "before:pointer-events-none before:absolute before:top-0 before:right-0 before:h-px before:bg-border first:before:hidden",
              control || !(picture || icon)
                ? "before:left-3"
                : touch
                  ? picture
                    ? "before:left-17"
                    : "before:left-16"
                  : "before:left-13",
            )
          : "mx-2 rounded-lg",
        isSelected
          ? "bg-brand/10 hover:bg-brand/14"
          : on
            ? "bg-accent"
            : effectiveOnOpen && "hover:bg-accent/60 active:bg-accent",
        marked && !on && !isSelected && "bg-accent",
        isDisabledSelection && "opacity-45",
        (effectiveOnOpenActions || inSelection) && "select-none [-webkit-touch-callout:none]",
      )}
    >
      {control ? (
        <span className={cn("flex shrink-0 pt-1", framed ? "pl-1.5" : "pl-0.5")}>{control}</span>
      ) : null}
      <Body
        {...(effectiveOnOpen ? press : {})}
        title={hint}
        aria-current={on ? "true" : undefined}
        className={cn(
          "flex min-w-0 flex-1 items-center rounded-[inherit] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          touch ? "gap-3 py-2.5" : picture || control ? "gap-2.5 py-2" : "gap-2.5 py-1.5",
          control
            ? touch
              ? "pr-3 pl-1"
              : "pr-2 pl-0.5"
            : framed
              ? touch
                ? "px-3"
                : "px-2.5"
              : touch
                ? "px-2.5"
                : "px-2",
        )}
      >
        {inSelection ? (
          <span
            aria-hidden="true"
            data-testid={testId ? `${testId}-checkbox` : undefined}
            className={cn(
              "flex size-4 shrink-0 items-center justify-center rounded-sm border transition-colors",
              isSelected
                ? "border-brand bg-brand text-brand-foreground"
                : isDisabledSelection
                  ? "border-border bg-muted/40 text-transparent"
                  : "border-border-strong bg-background text-transparent",
            )}
          >
            {isSelected ? <Check className="size-3 stroke-[2.5]" /> : null}
          </span>
        ) : null}
        {control ? null : picture ? (
          picture
        ) : icon ? (
          <span
            aria-hidden="true"
            className={cn(
              "flex shrink-0 items-center justify-center [&_svg]:stroke-[1.7]",
              "rounded-lg",
              touch ? "size-10 [&_svg]:size-4.5" : "size-8 [&_svg]:size-4",
              on ? "bg-brand/10 text-brand" : "bg-muted text-muted-foreground",
            )}
          >
            {icon}
          </span>
        ) : null}
        <span className={cn("flex min-w-0 flex-1 flex-col", touch ? "gap-1" : "gap-0.5")}>
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "min-w-0 truncate text-row font-medium leading-tight",
                ended ? "text-muted-foreground line-through" : "text-foreground",
              )}
            >
              {title}
            </span>
            {badge}
            {working ? (
              <span className={cn("ml-auto flex shrink-0 pl-0.5", underMore)}>
                <ListWorking>{working}</ListWorking>
              </span>
            ) : time ? (
              <span
                className={cn(
                  "ml-auto shrink-0 pl-0.5 text-tiny leading-tight tabular-nums text-muted-foreground",
                  underMore,
                )}
              >
                {time}
              </span>
            ) : null}
          </span>
          {meta || metaEnd ? (
            <span
              className={cn(
                "flex min-w-0 items-center text-sub leading-tight",
                who ? "gap-1.5" : "gap-2",
                // As tall with a `ListCount` as without
                picture && "min-h-4.5",
                LIST_TONE[metaTone],
              )}
            >
              {who}
              <span className="min-w-0 flex-1 truncate">{meta}</span>
              {!metaEnd ? null : React.isValidElement(metaEnd) ? (
                metaEnd
              ) : (
                <span
                  title={metaEnd.hint}
                  className={cn(
                    "shrink-0 tabular-nums",
                    metaEnd.tone === "danger" ? "text-danger" : "text-muted-foreground",
                  )}
                >
                  {metaEnd.label}
                </span>
              )}
              {hoverAction ? (
                <span
                  aria-hidden="true"
                  className="invisible hidden h-0 shrink-0 overflow-hidden group-hover/listrow:flex group-has-[[data-popup-open]]/listrow:flex"
                >
                  {actionOnHover}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
        {trailing && more && !time && !working ? (
          <span className={cn("flex shrink-0 items-center", underMore)}>{trailing}</span>
        ) : (
          trailing
        )}
      </Body>
      {hoverAction ? (
        <span
          data-slot="list-row-hover-action"
          className={cn(
            "absolute bottom-[7px] hidden group-hover/listrow:flex has-[[data-popup-open]]:flex",
            framed ? "right-2.5" : "right-2",
          )}
        >
          {action}
        </span>
      ) : action && !actionOnHover ? (
        <span
          className={cn(
            "flex shrink-0",
            time || working ? (touch ? "self-end pb-2.5" : "self-end pb-1.5") : "self-center",
            touch ? "pr-3" : "pr-2",
          )}
        >
          {action}
        </span>
      ) : null}
      {more ? (
        <IconButton
          variant="ghost"
          size="icon-xs"
          data-testid={testId ? `${testId}-more` : undefined}
          aria-label={locale === "zh-CN" ? `${title} 更多操作` : `More actions for ${title}`}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            onOpenActions?.({ x: box.left, y: box.bottom });
          }}
          className={cn(
            "absolute right-1.5 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/listrow:opacity-100",
            time || working ? "top-1" : "top-1/2 -translate-y-1/2",
          )}
        >
          <MoreHorizontal />
        </IconButton>
      ) : null}
    </div>
  );
}

/** Three dots that take turns, and a word: it is being worked on right now. */
export function ListWorking({ children }: { children: string }) {
  return (
    <span
      data-testid="list-working"
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-tiny leading-tight font-medium",
        LIST_TONE.live,
      )}
    >
      <span aria-hidden="true" className="odk-working-dots">
        <i />
        <i />
        <i />
      </span>
      {children}
    </span>
  );
}

/** At the end of a row or its second line, in few words: how it is doing. */
export function ListState({
  tone = "default",
  testId,
  children,
}: {
  tone?: ListTone;
  testId?: string;
  children: string;
}) {
  return (
    <span data-testid={testId} className={cn("shrink-0 text-sub", LIST_TONE[tone])}>
      {children}
    </span>
  );
}

/**
 * The picture in front of a row as a menu of its own, for a `ListRow`'s `control`: the state of
 * a task. Without choices it only shows the state.
 */
export function ListRowMenu({
  label,
  icon,
  children,
}: {
  /** What it says: 状态：进行中. */
  label: string;
  icon: React.ReactNode;
  children?: React.ReactNode;
}) {
  const touch = usePageFrame().density === "touch";
  const look = cn(
    "inline-flex shrink-0 items-center justify-center rounded-lg",
    touch ? "size-9 [&_svg]:size-4.5" : "size-7 [&_svg]:size-4",
  );
  if (!children) {
    return (
      <span role="img" aria-label={label} title={label} className={look}>
        {icon}
      </span>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        aria-label={label}
        title={label}
        className={cn(
          look,
          "cursor-pointer transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        )}
      >
        {icon}
      </MenuTrigger>
      <MenuPopup align="start">{children}</MenuPopup>
    </Menu>
  );
}

export interface Meter {
  label: string;
  /** 0–100. */
  percent: number;
  /** Under the bar: 41 / 64 GB. */
  detail?: string;
  /** It is nearly used up: said in place of the detail, or of the label where there is none. */
  alert?: string | null;
}

/** How much of each is used, side by side on one panel; without its own tray inside a card. */
export function Meters({ items, bare = false }: { items: readonly Meter[]; bare?: boolean }) {
  const cells = items.map(({ label, percent, detail, alert }) => (
    <span
      key={label}
      className={cn("flex min-w-0 flex-col bg-background px-3 pt-2 pb-3", alert && "text-danger")}
    >
      <span className={cn("truncate text-xs leading-4", !alert && "text-muted-foreground")}>
        {alert && detail === undefined ? alert : label}
      </span>
      <span className="text-page leading-6 font-semibold tabular-nums">{percent}%</span>
      <span aria-hidden="true" className="mt-1 block h-1 overflow-hidden rounded-full bg-muted">
        <span
          className="block h-full rounded-full bg-current"
          style={{ width: `${Math.min(100, Math.max(2, percent))}%` }}
        />
      </span>
      {detail !== undefined ? (
        <span
          className={cn(
            "mt-1.5 truncate text-xs leading-4 tabular-nums",
            !alert && "text-muted-foreground",
          )}
        >
          {alert ?? (detail || "\u00a0")}
        </span>
      ) : null}
    </span>
  ));
  const grid = "grid min-w-0 shrink-0 auto-cols-fr grid-flow-col gap-px bg-border";
  if (bare) return <span className={cn(grid, "w-full border-t border-border")}>{cells}</span>;
  return (
    <CardFrame>
      <CardPanel className={cn(grid, "overflow-hidden p-0")}>{cells}</CardPanel>
    </CardFrame>
  );
}

/** The one thing a list is about, over its `ListLinks`: who is there, its name, how it is doing. */
export function ListHost({
  testId,
  figures,
  title,
  meta,
  tone = "default",
  meters,
  active = false,
  onOpen,
}: {
  testId?: string;
  /** `AgentFigure`s, side by side; not shown on the desktop, where the sidebar has them. */
  figures?: readonly React.ReactNode[];
  title: string;
  meta?: string;
  /** `off`: it cannot be reached. */
  tone?: "default" | "off";
  meters?: readonly Meter[];
  active?: boolean;
  onOpen: () => void;
}) {
  const { density, split } = usePageFrame();
  const touch = density === "touch";
  const on = split && active;
  return (
    <CardFrame className={cn("shrink-0", LIST_INSET)}>
      <CardPanel className={cn("overflow-hidden p-0 transition-colors", on && "border-foreground/40")}>
        <UnstyledAction
          data-testid={testId}
          data-active={on ? "" : undefined}
          aria-current={on ? "true" : undefined}
          onClick={onOpen}
          className="flex w-full flex-col text-left text-foreground transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {touch && figures?.length ? (
            <span aria-hidden="true" className="flex h-29 w-full gap-1 px-1 pt-1">
              {figures.map((figure, i) => (
                <span key={i} className="flex min-w-0 flex-1">
                  {figure}
                </span>
              ))}
            </span>
          ) : null}
          <span className="flex w-full min-w-0 flex-col gap-0.5 px-3 pt-2.5 pb-3">
            <span className="truncate text-row font-semibold">{title}</span>
            {meta ? (
              <span className="flex min-w-0 items-center gap-1.5 text-sub leading-4 text-muted-foreground">
                <StatusDot tone={tone === "off" ? "offline" : "online"} size="xs" />
                <span className="min-w-0 truncate">{meta}</span>
              </span>
            ) : null}
          </span>
          {meters?.length ? <Meters bare items={meters} /> : null}
        </UnstyledAction>
      </CardPanel>
    </CardFrame>
  );
}

/**
 * A short, fixed set of places to go (the parts of a computer, its folders) on one panel, where
 * `ListRow` is for things people make. `titled` says its `label` on the tray, over the panel.
 */
export function ListLinks({
  label,
  titled = false,
  children,
}: {
  label: string;
  titled?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <CardFrame role="group" aria-label={label} className={cn("shrink-0", LIST_INSET)}>
      {titled ? <ListSectionHeading strip label={label} /> : null}
      <CardPanel className="flex flex-col overflow-hidden p-0">{children}</CardPanel>
    </CardFrame>
  );
}

/** One place in `ListLinks`: its icon, its name, and at the end how it is doing. */
export function ListLink({
  testId,
  icon,
  title,
  value,
  tone = "default",
  active = false,
  hint,
  onOpen,
}: {
  testId?: string;
  icon: React.ReactNode;
  title: string;
  /** 14 个在运行 */
  value?: string;
  /** `danger`: it needs the person. */
  tone?: "default" | "danger";
  active?: boolean;
  /** Shown on hover: a full path. */
  hint?: string;
  onOpen: () => void;
}) {
  const { density, split } = usePageFrame();
  const touch = density === "touch";
  const on = split && active;
  return (
    <UnstyledAction
      data-testid={testId}
      data-active={on ? "" : undefined}
      aria-current={on ? "true" : undefined}
      title={hint}
      onClick={onOpen}
      className={cn(
        "flex w-full min-w-0 shrink-0 items-center border-t border-border text-left text-row text-foreground transition-colors first:border-t-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        touch ? "min-h-12 gap-3 px-3 [&>svg]:size-4.5" : "min-h-9 gap-2.5 px-2.5 [&>svg]:size-4",
        "[&>svg]:shrink-0 [&>svg]:stroke-[1.7] [&>svg]:text-muted-foreground",
        on ? "bg-accent" : "hover:bg-accent/60 active:bg-accent",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      {value ? (
        <span
          className={cn(
            "max-w-[60%] shrink-0 truncate text-sub font-normal",
            tone === "danger" ? "text-danger" : "text-muted-foreground",
          )}
        >
          {value}
        </span>
      ) : null}
      {split ? null : <ChevronRight aria-hidden="true" className="-mr-1 size-4! opacity-60" />}
    </UnstyledAction>
  );
}

/** In place of the rows when there are none: still loading, or why, and what to do about it. */
export function ListEmpty({
  testId,
  loading = false,
  tone = "default",
  children,
  action,
}: {
  testId?: string;
  loading?: boolean;
  tone?: "default" | "danger";
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const { locale } = useI18n();
  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-4 py-10 text-sub text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
        <span>{locale === "zh-CN" ? "正在加载…" : "Loading…"}</span>
      </div>
    );
  }
  return (
    <div
      data-testid={testId}
      role={tone === "danger" ? "alert" : undefined}
      className={cn(
        "flex flex-col items-center gap-3 px-6 py-10 text-center text-sub leading-relaxed",
        tone === "danger" ? "text-danger" : "text-muted-foreground",
      )}
    >
      <span className="max-w-65">{children}</span>
      {action}
    </div>
  );
}

// Uneven, as names and messages are: how long the two lines of each row are, in percent
const LOADING_ROWS = [
  [38, 72],
  [52, 58],
  [30, 80],
  [46, 64],
  [34, 50],
  [56, 74],
  [42, 60],
  [28, 68],
] as const;

/** In place of the rows while the list loads for the first time: rows without their words. */
export function ListLoading() {
  const touch = usePageFrame().density === "touch";
  const framed = useListFramed();
  const { locale } = useI18n();
  const rows = LOADING_ROWS.map(([title, meta], i) => (
    <div
      key={i}
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center",
        touch ? "gap-3 px-3 py-2.5" : "mx-2 gap-2.5 px-2 py-2",
      )}
      // Fades out downwards: how many there will be isn't known
      style={{ opacity: 1 - i / (LOADING_ROWS.length + 2) }}
    >
      <Skeleton className={cn("shrink-0 rounded-lg", touch ? "size-10" : "size-8")} />
      <span className={cn("flex min-w-0 flex-1 flex-col", touch ? "gap-2" : "gap-1.5")}>
        <Skeleton className={touch ? "h-3.5" : "h-3"} style={{ width: `${title}%` }} />
        <Skeleton className={touch ? "h-3" : "h-2.5"} style={{ width: `${meta}%` }} />
      </span>
    </div>
  ));
  return (
    <div
      role="status"
      aria-label={locale === "zh-CN" ? "正在加载…" : "Loading…"}
      data-testid="list-loading"
      className={cn("flex shrink-0 flex-col", framed && LIST_INSET)}
    >
      {framed ? (
        <CardFrame>
          <CardPanel className="flex flex-col overflow-hidden p-0">{rows}</CardPanel>
        </CardFrame>
      ) : (
        rows
      )}
    </div>
  );
}

// ── What is picked ──────────────────────────────────────────────────────────

/**
 * The bar over what is open, as tall as the row over the list: the way back, what it is
 * (`children`), its buttons, the button that gives it the list's room, and ⋯.
 */
export function DetailBar({
  children,
  actions,
  menu,
}: {
  /** `DetailTitle`, or segments that switch how it is shown. */
  children?: React.ReactNode;
  /** `DetailBarAction`s and at most one or two buttons with text. */
  actions?: React.ReactNode;
  /** A `DetailBarMenu`: always last. */
  menu?: React.ReactNode;
}) {
  const { density, panel, onBack, onClose, expanded, onToggleExpanded, ...frame } =
    useDetailFrame();
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const waiting = frame.waiting ?? 0;
  const backLabel = frame.backLabel ?? (isZh ? "返回" : "Back");
  return (
    <div
      data-tauri-drag-region
      data-testid="detail-bar"
      className={cn(
        "@container/detailbar box-border flex shrink-0 items-center gap-1 border-b border-border bg-surface",
        panel ? "h-11" : "h-[52px]",
        density === "touch" ? "px-2" : "px-3",
      )}
    >
      {onBack ? (
        <DetailBarAction
          label={
            waiting > 0
              ? isZh
                ? `${backLabel}，${waiting} 个对话等你看`
                : `${backLabel}, ${waiting} need you`
              : backLabel
          }
          data-testid="detail-back"
          onClick={onBack}
          className={waiting > 0 ? "w-auto gap-1.5 px-2.5" : undefined}
        >
          <ArrowLeft />
          {waiting > 0 ? (
            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-xs font-medium tabular-nums">
              {waiting > 99 ? "99+" : waiting}
            </span>
          ) : null}
        </DetailBarAction>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-1" data-tauri-drag-region>
        {children}
      </div>
      {actions}
      {onToggleExpanded ? (
        <DetailBarAction
          label={
            expanded
              ? panel || onClose
                ? isZh
                  ? "退出全屏"
                  : "Exit full screen"
                : isZh
                  ? "显示列表"
                  : "Show the list"
              : isZh
                ? "展开"
                : "Expand"
          }
          data-testid="detail-expand"
          onClick={onToggleExpanded}
          className="relative"
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
          {expanded && waiting > 0 ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-danger ring-2 ring-surface"
            />
          ) : null}
        </DetailBarAction>
      ) : null}
      {menu}
      {onClose ? (
        <DetailBarAction
          label={isZh ? "关闭" : "Close"}
          data-testid="detail-close"
          onClick={onClose}
        >
          <X />
        </DetailBarAction>
      ) : null}
    </div>
  );
}

/** The views of a side panel, in its `DetailBar`; `count` is how many there are in one. */
export function DetailTabs<Id extends string>({
  label,
  testId,
  items,
  value,
  onChange,
  fill = false,
}: {
  /** What they switch, for screen readers. */
  label: string;
  /** Prefix: `<testId>-<id>`. */
  testId: string;
  items: readonly { id: Id; label: string; count?: number }[];
  value: Id;
  onChange: (next: Id) => void;
  /** Over a page's lists on a narrow screen: as wide as they are, in equal parts. */
  fill?: boolean;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as Id)} className="min-w-0">
      <TabsList
        size="sm"
        aria-label={label}
        className={cn("max-w-full overflow-x-auto", fill && "w-full [&>[role=tab]]:flex-1")}
      >
        {items.map((item) => (
          <TabsTab
            key={item.id}
            value={item.id}
            data-testid={`${testId}-${item.id}`}
            className="h-7 shrink-0 gap-1.5 px-2.5 text-sub"
          >
            <span>{item.label}</span>
            {item.count ? (
              <span
                data-testid={`${testId}-count-${item.id}`}
                className="tabular-nums text-muted-foreground"
              >
                {item.count > 99 ? "99+" : item.count}
              </span>
            ) : null}
          </TabsTab>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** A button in a `DetailBar`; pass the icon alone, its size comes with the screen. */
export function DetailBarAction({
  label,
  shortcut,
  text,
  className,
  children,
  ...props
}: BarButtonProps & {
  /** Said beside the icon where the bar is wide enough: the way to somewhere else. */
  text?: string;
}) {
  const touch = useDetailFrame().density === "touch";
  return (
    <IconButton
      variant="ghost"
      size={touch ? "icon-lg" : "icon-sm"}
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cn(
        "shrink-0 [&_svg]:stroke-[1.8]",
        touch ? "[&_svg]:size-[19px]" : "[&_svg]:size-4",
        text &&
          "@min-[560px]/detailbar:mr-1 @min-[560px]/detailbar:w-auto @min-[560px]/detailbar:gap-1.5 @min-[560px]/detailbar:border-input @min-[560px]/detailbar:bg-popover @min-[560px]/detailbar:px-2.5 @min-[560px]/detailbar:shadow-xs/5",
        className,
      )}
      {...props}
    >
      {children}
      {text ? <span className="hidden @min-[560px]/detailbar:inline">{text}</span> : null}
    </IconButton>
  );
}

/** A button with text in a `DetailBar`; `primary` is the one thing to do next. */
export function DetailBarButton({
  primary = false,
  busy = false,
  children,
  ...props
}: Omit<ButtonProps, "variant" | "size"> & { primary?: boolean; busy?: boolean }) {
  return (
    <Button
      type="button"
      variant={primary ? "default" : "outline"}
      size="sm"
      className="mr-1 shrink-0"
      {...props}
    >
      {busy ? <Loader2 className="animate-spin" /> : null}
      {children}
    </Button>
  );
}

/** ⋯: what is seldom needed, deleting last. */
export function DetailBarMenu({
  testId,
  anchorRef,
  label,
  busy = false,
  marked = false,
  active = false,
  children,
}: {
  testId?: string;
  /** For something that opens where the menu was. */
  anchorRef?: React.Ref<HTMLButtonElement>;
  /** Said in place of 更多操作, when the dot needs saying too. */
  label?: string;
  /** Something started from it is still going. */
  busy?: boolean;
  /** A dot: something in it is on (a link is shared). */
  marked?: boolean;
  /** Something opened from it is open. */
  active?: boolean;
  children: React.ReactNode;
}) {
  const { locale } = useI18n();
  return (
    <Menu>
      <MenuTrigger
        ref={anchorRef}
        render={
          <DetailBarAction
            label={label ?? (locale === "zh-CN" ? "更多操作" : "More actions")}
            data-testid={testId}
            active={active}
            className="relative"
          />
        }
      >
        {busy ? <Loader2 className="animate-spin" /> : <MoreHorizontal />}
        {marked ? (
          <span
            aria-hidden="true"
            data-testid={testId ? `${testId}-mark` : undefined}
            className="pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-brand"
          />
        ) : null}
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-[190px]">
        {children}
      </MenuPopup>
    </Menu>
  );
}

/** The name of what is open; with `onRename`, pressing it changes it. */
export function DetailTitle({
  value,
  meta,
  picture,
  onRename,
  testId,
}: {
  value: string;
  /** Under it: who made it and when. */
  meta?: string;
  /** Before both, who that is: a `ListAvatar` of size `sm`. */
  picture?: React.ReactNode;
  onRename?: (next: string) => void;
  testId?: string;
}) {
  const { density } = useDetailFrame();
  const { locale } = useI18n();
  const [draft, setDraft] = React.useState<string | null>(null);
  const cancelled = React.useRef(false);
  const touch = density === "touch";
  const text = "min-w-0 truncate text-row font-semibold text-foreground";
  if (draft !== null && onRename) {
    return (
      <Input
        autoFocus
        size={touch ? undefined : "sm"}
        value={draft}
        aria-label={locale === "zh-CN" ? "名称" : "Name"}
        data-testid={testId ? `${testId}-input` : undefined}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const next = draft.trim();
          if (!cancelled.current && next && next !== value) onRename(next);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (isImeComposingEvent(e)) return;
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            e.stopPropagation();
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
        className="max-w-[420px] min-w-0 flex-1"
      />
    );
  }
  const twoLines = (name: React.ReactNode) =>
    meta || picture ? (
      <div className="flex min-w-0 items-center gap-2 pl-1">
        {picture}
        <div className="flex min-w-0 flex-col items-start">
          {name}
          {meta ? (
            <span className="max-w-full truncate px-1.5 text-xs leading-4 text-muted-foreground">
              {meta}
            </span>
          ) : null}
        </div>
      </div>
    ) : (
      name
    );
  const line = meta ? "max-w-full leading-5" : "leading-8";
  if (!onRename) {
    return twoLines(
      <span data-testid={testId} title={meta ? value : undefined} className={cn(text, "px-1.5", meta && line)}>
        {value}
      </span>,
    );
  }
  return twoLines(    <UnstyledAction
      data-testid={testId}
      title={locale === "zh-CN" ? "点一下改名" : "Click to rename"}
      onClick={() => {
        cancelled.current = false;
        setDraft(value);
      }}
      className={cn(
        text,
        line,
        "cursor-text rounded-md px-1.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      )}
    >
      {value}
    </UnstyledAction>,
  );
}

/** The name as the first line of what is being written, as large as when it is read. */
export function DetailTitleField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
}) {
  return (
    <Input
      unstyled
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      className="w-full shrink-0 [&_input]:h-auto [&_input]:w-full [&_input]:bg-transparent [&_input]:p-0 [&_input]:text-xl [&_input]:leading-7 [&_input]:font-semibold [&_input]:text-foreground [&_input]:outline-none [&_input]:placeholder:text-muted-foreground/70"
    />
  );
}

/** Beside the name, for what saves by itself: 保存中…, then 已保存. */
export function DetailSaveState({ state }: { state?: "saving" | "saved" | (string & {}) | null }) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  if (state !== "saving" && state !== "saved") return null;
  return (
    <span
      role="status"
      className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
    >
      {state === "saved" ? <Check size={13} className="text-success" /> : null}
      <span className={cn(state === "saved" && "hidden @min-[480px]/detailbar:inline")}>
        {state === "saved" ? (isZh ? "已保存" : "Saved") : isZh ? "保存中…" : "Saving…"}
      </span>
    </span>
  );
}

/** Text to read or write, in a column that stays easy to read on a wide screen. */
export function DetailBody({
  className,
  lists = false,
  children,
}: {
  /** For the column: its gaps, or `flex-1` for a field that takes the height. */
  className?: string;
  /** It holds lists and not text: they keep the inset they have on a list's own page, and get more width. */
  lists?: boolean;
  children?: React.ReactNode;
}) {
  const touch = useDetailFrame().density === "touch";
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain",
        lists ? (touch ? "px-1 py-3" : "px-4 py-5") : touch ? "px-5 py-4" : "px-6 py-5",
      )}
    >
      <div
        className={cn(
          "mx-auto flex w-full flex-1 flex-col",
          lists ? "max-w-[860px]" : "max-w-[740px]",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** What is known about the thing shown, as `DetailProperty`s on one panel: two in a row, or all of them. */
export function DetailProperties({ testId, children }: { testId?: string; children?: React.ReactNode }) {
  return (
    <CardFrame className="@container/properties min-w-0 shrink-0">
      <CardPanel
        data-testid={testId}
        className="grid grid-cols-2 gap-px overflow-hidden bg-border p-0 [&>*:last-child:nth-child(odd)]:col-span-2 @min-[440px]/properties:auto-cols-fr @min-[440px]/properties:grid-flow-col @min-[440px]/properties:grid-cols-none @min-[440px]/properties:[&>*:last-child:nth-child(odd)]:col-span-1"
      >
        {children}
      </CardPanel>
    </CardFrame>
  );
}

/**
 * One of them: its name over its value. It is pressed to change the value, so it goes in a
 * `MenuTrigger`'s or `PopoverTrigger`'s `render`; `disabled`, it only says it.
 */
export function DetailProperty({
  label,
  disabled,
  children,
  className,
  ...props
}: React.ComponentProps<typeof UnstyledAction> & { label: string }) {
  const touch = useDetailFrame().density === "touch";
  return (
    <div className="flex min-w-0 bg-background">
      <UnstyledAction
        disabled={disabled}
        className={cn(
          "flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[popup-open]:bg-accent disabled:cursor-default",
          touch ? "px-3.5 py-2.5" : "px-3 py-2",
          !disabled && "hover:bg-accent",
          className,
        )}
        {...props}
      >
        <span className="text-tiny leading-4 text-muted-foreground">{label}</span>
        <span className="flex w-full min-w-0 items-center gap-1.5 text-body leading-5 font-medium text-foreground [&_svg]:shrink-0">
          {children}
        </span>
      </UnstyledAction>
    </div>
  );
}

/** `ListRow`s (or `ListEmpty`) as the content of a detail, in the same column as `DetailBody`. */
export function DetailRows({ testId, children }: { testId?: string; children?: React.ReactNode }) {
  const touch = useDetailFrame().density === "touch";
  return (
    <div
      data-testid={testId}
      className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      <div
        role="list"
        className={cn("mx-auto flex w-full max-w-190 flex-1 flex-col py-2.5", LIST_GAP, !touch && "px-2")}
      >
        {children}
      </div>
    </div>
  );
}

/** One line in the middle of the detail: nothing picked, still loading, or what went wrong. */
export function DetailMessage({
  loading = false,
  tone = "default",
  testId,
  children,
}: {
  loading?: boolean;
  tone?: "default" | "danger";
  testId?: string;
  children?: React.ReactNode;
}) {
  const { locale } = useI18n();
  return (
    <div
      data-testid={testId}
      role={tone === "danger" ? "alert" : undefined}
      className={cn(
        "flex min-h-0 flex-1 items-center justify-center gap-2 p-6 text-center text-sm",
        tone === "danger" ? "text-danger" : "text-muted-foreground",
      )}
    >
      {loading ? <Loader2 size={14} className="shrink-0 animate-spin" /> : null}
      <span>{children ?? (locale === "zh-CN" ? "正在加载…" : "Loading…")}</span>
    </div>
  );
}

/** Asks for one name: a new group's, or a new one for a chat. */
export function NameDialog({
  title,
  label,
  placeholder,
  value = "",
  action,
  open,
  onClose,
  onSubmit,
  testId = "name-dialog",
}: {
  /** 重命名对话 */
  title: string;
  /** What the field is, for screen readers: 分组名称. */
  label: string;
  /** An example: 例如：本周发版. */
  placeholder?: string;
  /** What it is called now. */
  value?: string;
  /** The verb on the button: 创建, 保存. */
  action: string;
  open: boolean;
  onClose: () => void;
  onSubmit: (name: string) => void;
  /** Prefix: `<testId>-input`, `<testId>-submit`. */
  testId?: string;
}) {
  const { locale } = useI18n();
  const [name, setName] = React.useState(value);
  useDialogOpenInit(open, title, () => setName(value));
  // The words stay while the dialog closes
  const shown = React.useRef({ title, action });
  if (open) shown.current = { title, action };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      className="max-w-sm"
      data-testid={testId}
    >
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onSubmit(name.trim());
          onClose();
        }}
      >
        <DialogHeader>
          <DialogTitle>{shown.current.title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && isImeComposingEvent(e)) e.preventDefault();
            }}
            onFocus={(e) => e.currentTarget.select()}
            placeholder={placeholder}
            aria-label={label}
            autoFocus
            data-testid={`${testId}-input`}
          />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {locale === "zh-CN" ? "取消" : "Cancel"}
          </Button>
          <Button
            type="submit"
            variant="default"
            disabled={!name.trim()}
            data-testid={`${testId}-submit`}
          >
            {shown.current.action}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** Asks once before something that can't be undone. */
export function ConfirmDialog({
  title,
  description,
  action,
  open,
  onClose,
  onConfirm,
  typeToConfirm,
  testId = "confirm-action",
}: {
  /** The question, with the name of what it is about: 结束「构建」？ */
  title: string;
  /** What will happen. */
  description: string;
  /** The verb on the button: 结束. */
  action: string;
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<unknown> | unknown;
  /** For what takes everything in it along: the button waits until this name is typed. */
  typeToConfirm?: string;
  /** On the button that does it. */
  testId?: string;
}) {
  const { locale } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [typed, setTyped] = React.useState("");
  // The words stay while the dialog closes
  const shown = React.useRef({ title, description, action });
  if (open) shown.current = { title, description, action };
  const blocked = busy || (typeToConfirm !== undefined && typed.trim() !== typeToConfirm.trim());
  const close = () => {
    setTyped("");
    onClose();
  };
  const confirm = () => {
    if (blocked) return;
    setBusy(true);
    void Promise.resolve(onConfirm()).finally(() => {
      setBusy(false);
      close();
    });
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()} className="max-w-sm">
      <DialogHeader>
        <DialogTitle>{shown.current.title}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <p className="m-0 text-sm text-muted-foreground">{shown.current.description}</p>
        {typeToConfirm !== undefined ? (
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeComposingEvent(e)) confirm();
            }}
            placeholder={typeToConfirm}
            aria-label={shown.current.title}
            autoFocus
            data-testid={`${testId}-name`}
          />
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          {locale === "zh-CN" ? "取消" : "Cancel"}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={blocked}
          data-testid={testId}
          onClick={confirm}
        >
          {shown.current.action}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Asks once before something that can't be brought back is deleted. */
export function ConfirmDeleteDialog({
  name,
  open,
  onClose,
  onDelete,
}: {
  /** What it is called. */
  name: string;
  open: boolean;
  onClose: () => void;
  onDelete: () => Promise<unknown> | unknown;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return (
    <ConfirmDialog
      title={isZh ? `删除「${name}」？` : `Delete “${name}”?`}
      description={isZh ? "删除后无法恢复。" : "This can't be undone."}
      action={isZh ? "删除" : "Delete"}
      open={open}
      onClose={onClose}
      onConfirm={onDelete}
      testId="confirm-delete"
    />
  );
}

export interface ConfirmDeleteRequest {
  /** The question, with the name of what it is about: 删除「构建」？ */
  title: string;
  /** What will happen; that it can't be undone, unless said otherwise. */
  description?: string;
  /** The verb on the button; 删除 unless said otherwise. */
  action?: string;
  onDelete: () => Promise<unknown> | unknown;
}

/**
 * `ConfirmDialog` for the delete buttons of a screen: a button calls `confirmDelete(…)`, nothing
 * is deleted until the person says yes. Render `confirmDeleteDialog` once, outside menus and
 * popovers (they close, and would take it along) but inside the `Dialog` the buttons are in.
 */
export function useConfirmDelete(): {
  confirmDelete: (request: ConfirmDeleteRequest) => void;
  confirmDeleteDialog: React.ReactElement;
} {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [request, setRequest] = React.useState<ConfirmDeleteRequest | null>(null);
  return {
    confirmDelete: setRequest,
    confirmDeleteDialog: (
      <ConfirmDialog
        title={request?.title ?? ""}
        description={request?.description ?? (isZh ? "删除后无法恢复。" : "This can't be undone.")}
        action={request?.action ?? (isZh ? "删除" : "Delete")}
        open={request !== null}
        onClose={() => setRequest(null)}
        onConfirm={() => request?.onDelete()}
        testId="confirm-delete"
      />
    ),
  };
}
