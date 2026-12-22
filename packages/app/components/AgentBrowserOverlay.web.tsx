import React, { useState } from "react";
import type { AgentBrowserInfo, TerminalInfo } from "@offdesk/shared";
import {
  Globe,
  Lock,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Plus,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Dialog,
  IconButton,
  Input,
  NoticeBanner,
  StatusDot,
} from "@/components/odk-ui";
import {
  browserIsPrivate,
  browserLabel,
  browserNeedsPerson,
  browserOwnerLabel,
  miniBrowserStatus,
  type BrowserOverlayMode,
} from "@/lib/agentBrowserOverlay";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useVisualViewport } from "@/lib/hooks";
import { useAgentBrowserTabs } from "@/lib/useAgentBrowserTabs";
import { useIsPhone } from "@/lib/useIsPhone";
import { AgentBrowserPane } from "./AgentBrowserPane.web";

export interface AgentBrowserOverlayProps {
  mode: BrowserOverlayMode;
  machineId: string;
  machineName: string;
  browsers: AgentBrowserInfo[];
  selectedId: string | null;
  deviceId: string | null;
  terminals: readonly TerminalInfo[];
  activeTerminalId?: string | null;
  onSelect: (browserId: string) => void;
  onClose: () => void;
  onMinimize: () => void;
  onExpand: () => void;
}

/**
 * Floating live Agent Browser window + compact bottom-right live PiP window.
 * Backed 100% by Coss UI (`@/components/odk-ui`).
 */
export function AgentBrowserOverlay({
  mode,
  machineId,
  machineName,
  browsers,
  selectedId: rememberedId,
  deviceId,
  terminals,
  activeTerminalId = null,
  onSelect,
  onClose,
  onMinimize,
  onExpand,
}: AgentBrowserOverlayProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const isPhone = useIsPhone();
  const [fullscreen, setFullscreen] = useState(false);
  // iOS lays the soft keyboard over the page: keep the window above it.
  const viewport = useVisualViewport();
  const covered =
    isPhone && viewport && viewport.scale === 1
      ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      : 0;

  const {
    selectedBrowserId,
    selected,
    showForm,
    setAdding,
    address,
    setAddress,
    opening,
    error,
    setError,
    closingIds,
    submit,
    closeTab,
  } = useAgentBrowserTabs({
    machineId,
    browsers,
    rememberedId,
    deviceId,
    activeTerminalId,
    onSelect,
  });

  if (mode === "closed") return null;

  if (mode === "mini" && selected) {
    const status = miniBrowserStatus(selected, deviceId);
    return (
      <div
        data-testid="agent-browser-mini"
        className="fixed bottom-16 right-4 z-40 flex w-[320px] flex-col overflow-hidden rounded-xl border border-border-outline bg-surface shadow-2xl"
      >
        <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background-secondary px-2.5">
          <Button
            variant="ghost"
            size="xs"
            onClick={onExpand}
            className="min-w-0 flex-1 justify-start gap-1.5 px-1"
          >
            <StatusDot
              tone={
                status.tone === "needsYou"
                  ? "err"
                  : status.tone === "you"
                    ? "online"
                    : "idle"
              }
              size="xs"
            />
            <span className="truncate text-xs font-medium">
              {browserLabel(selected)}
            </span>
          </Button>
          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton
              variant="ghost"
              size="icon-xs"
              aria-label={isZh ? "展开浏览器" : "Expand browser"}
              onClick={onExpand}
            >
              <Maximize2 size={12} />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-xs"
              aria-label={isZh ? "关闭预览" : "Close"}
              onClick={onClose}
            >
              <X size={12} />
            </IconButton>
          </div>
        </div>
        <div
          role="presentation"
          onClick={onExpand}
          className="relative h-[200px] w-full cursor-pointer bg-black"
        >
          <AgentBrowserPane browser={selected} visible readOnly compact />
        </div>
      </div>
    );
  }

  return (
    <Dialog
      open={mode === "expanded"}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      showCloseButton={false}
      aria-label={isZh ? "智能体实时浏览器" : "Live Agent Browser"}
      data-testid="agent-browser-overlay"
      fullscreen={fullscreen}
      style={
        covered > 0 && viewport
          ? fullscreen
            ? { top: viewport.offsetTop, bottom: covered }
            : { marginBottom: covered, maxHeight: viewport.height }
          : undefined
      }
      className="flex h-[88dvh] w-[94vw] max-w-[1280px] flex-col overflow-hidden p-0 max-sm:w-full sm:max-w-[1280px]"
    >
      {/* Top window chrome & tab strip */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border-outline bg-background-secondary px-3 py-2">
        <div className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-foreground-secondary">
          <Globe size={14} strokeWidth={1.85} className="text-brand" />
          <span className="max-sm:sr-only">{isZh ? "实时浏览器" : "Browser"}</span>
          {machineName ? (
            <Badge variant="neutral" size="sm" className="hidden sm:inline-flex">
              {machineName}
            </Badge>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {browsers.map((browser) => {
            const active = browser.id === selectedBrowserId && !showForm;
            const needsYou = browserNeedsPerson(browser);
            const owner = browserOwnerLabel(browser, terminals);
            const closing = closingIds.has(browser.id);
            return (
              <div
                key={browser.id}
                data-testid={`agent-browser-tab-${browser.id}`}
                className={cn(
                  "flex max-w-[240px] shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors",
                  active
                    ? "border-border-outline bg-surface text-foreground shadow-xs"
                    : "border-transparent bg-transparent text-foreground-muted hover:bg-surface/60 hover:text-foreground",
                )}
              >
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setAdding(false);
                    onSelect(browser.id);
                  }}
                  className="h-5 min-w-0 flex-1 justify-start gap-1.5 px-1 text-xs font-medium"
                >
                  {needsYou ? (
                    <StatusDot tone="err" size="xs" />
                  ) : browserIsPrivate(browser) ? (
                    <Lock size={11} className="shrink-0 opacity-75" />
                  ) : null}
                  <span className="truncate">{browserLabel(browser)}</span>
                  {owner ? (
                    <span className="hidden shrink-0 text-[10.5px] text-foreground-muted md:inline">
                      · {owner}
                    </span>
                  ) : null}
                </Button>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  disabled={closing}
                  aria-label={isZh ? "关闭标签页" : "Close tab"}
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeTab(browser);
                  }}
                  className="h-4 w-4 shrink-0 text-foreground-muted hover:text-foreground"
                >
                  <X size={11} />
                </IconButton>
              </div>
            );
          })}

          <IconButton
            variant="ghost"
            size="icon-xs"
            data-testid="agent-browser-new-tab"
            aria-label={isZh ? "打开新网页" : "Open new page"}
            title={isZh ? "打开新网页" : "Open new page"}
            onClick={() => {
              setError(null);
              setAdding((v) => !v);
            }}
          >
            <Plus size={14} />
          </IconButton>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            variant="ghost"
            size="icon-xs"
            data-testid="agent-browser-fullscreen"
            aria-pressed={fullscreen}
            aria-label={
              fullscreen
                ? isZh
                  ? "退出全屏"
                  : "Exit full screen"
                : isZh
                  ? "全屏"
                  : "Full screen"
            }
            title={
              fullscreen
                ? isZh
                  ? "退出全屏"
                  : "Exit full screen"
                : isZh
                  ? "全屏"
                  : "Full screen"
            }
            onClick={() => setFullscreen((on) => !on)}
          >
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </IconButton>
          {/* A phone has no room for the mini window beside anything else */}
          {selected && !isPhone ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              data-testid="agent-browser-minimize"
              aria-label={isZh ? "最小化为小窗" : "Minimize to mini window"}
              title={isZh ? "最小化为右下角小窗" : "Minimize to mini window"}
              onClick={onMinimize}
            >
              <PictureInPicture2 size={14} />
            </IconButton>
          ) : null}
          <IconButton
            variant="ghost"
            size="icon-xs"
            data-testid="agent-browser-close-overlay"
            aria-label={isZh ? "关闭窗口" : "Close window"}
            onClick={onClose}
          >
            <X size={14} />
          </IconButton>
        </div>
      </div>

      {/* Main body: either open-URL form or live browser pane */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
        {error ? (
          <div className="shrink-0 px-4 pt-3">
            <NoticeBanner
              tone="danger"
              title={isZh ? "操作失败" : "Error"}
              description={error}
            />
          </div>
        ) : null}

        {showForm ? (
          <form
            onSubmit={submit}
            className="mx-auto flex w-full max-w-[520px] flex-1 flex-col items-center justify-center gap-4 p-6"
          >
            <div className="flex flex-col items-center gap-1 text-center">
              <Globe size={28} className="text-brand" />
              <div className="text-sm font-semibold">
                {isZh ? "在电脑上打开新网页" : "Open a page on this computer"}
              </div>
              <div className="text-xs text-foreground-muted">
                {isZh
                  ? "打开后智能体和你都可以实时查看与接管操作"
                  : "Both you and your agents can view and drive the page live"}
              </div>
            </div>
            <div className="flex w-full items-center gap-2">
              <Input
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value);
                  setError(null);
                }}
                placeholder="https://example.com"
                autoFocus
                className="flex-1 font-mono text-xs"
                data-testid="agent-browser-new-url-input"
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={opening}
                data-testid="agent-browser-new-url-submit"
              >
                {opening
                  ? isZh
                    ? "打开中…"
                    : "Opening…"
                  : isZh
                    ? "打开"
                    : "Open"}
              </Button>
              {browsers.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAdding(false)}
                >
                  {isZh ? "取消" : "Cancel"}
                </Button>
              ) : null}
            </div>
          </form>
        ) : selected ? (
          <AgentBrowserPane
            key={selected.id}
            browser={selected}
            visible={mode === "expanded"}
            autoTakeOnHandoff
          />
        ) : null}
      </div>
    </Dialog>
  );
}
