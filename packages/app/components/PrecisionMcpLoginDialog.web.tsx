import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink } from "lucide-react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Spinner,
} from "@/components/odk-ui";
import { openMcpAuthPage, startMcpLoginRelay, type McpLoginRelay } from "@/lib/mcpLoginRelay";
import {
  findMcpCallback,
  finishMcpLogin,
  mcpErrorText,
  startMcpLogin,
  type McpLoginStarted,
  type McpServersSnapshot,
} from "@/lib/mcpServersApi";
import { isTauri } from "@/lib/platform";
import { readClipboardText } from "@/lib/readClipboardText";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";

type Phase = "starting" | "waiting" | "finishing" | "done" | "error";

/**
 * Signs a machine's Claude Code in to an OAuth MCP server from this device. The
 * machine runs `claude mcp login`; the page opens here; the browser comes back to
 * this device's localhost, where the Offdesk app catches it (mcpLoginRelay.ts) and
 * the machine finishes. In a browser, or when the app can't listen, the person pastes
 * the address instead (the app also spots it in the clipboard on coming back).
 */
export function PrecisionMcpLoginDialog({
  isZh,
  open,
  machineId,
  name,
  fresh = false,
  onClose,
  onSignedIn,
}: {
  isZh: boolean;
  open: boolean;
  machineId: string;
  name: string;
  /** Forget the stored sign-in first (an expired token, a changed address). */
  fresh?: boolean;
  onClose: () => void;
  onSignedIn: (snapshot: McpServersSnapshot) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>("starting");
  const [login, setLogin] = useState<McpLoginStarted | null>(null);
  const [relayOn, setRelayOn] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);
  const finishingRef = useRef(false);
  const loginRef = useRef<McpLoginStarted | null>(null);

  const finish = async (callbackUrl: string) => {
    const current = loginRef.current;
    if (!current || finishingRef.current) return;
    finishingRef.current = true;
    setPhase("finishing");
    setError(null);
    try {
      const snapshot = await finishMcpLogin(machineId, current.login_id, callbackUrl);
      onSignedIn(snapshot);
      setPhase("done");
    } catch (err) {
      setError(mcpErrorText(err, isZh));
      setPhase("error");
    } finally {
      finishingRef.current = false;
    }
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useDialogOpenInit(open, `${machineId}/${name}/${fresh ? "fresh" : "keep"}/${attempt}`, () => {
    let cancelled = false;
    let relay: McpLoginRelay | null = null;
    setPhase("starting");
    setLogin(null);
    loginRef.current = null;
    setRelayOn(false);
    setPasted("");
    setError(null);
    void (async () => {
      try {
        const started = (await startMcpLogin(machineId, "claude", name, fresh)).login;
        if (!started) throw new Error(isZh ? "电脑没有返回授权页" : "The computer gave no authorization page");
        if (cancelled) return;
        loginRef.current = started;
        setLogin(started);
        const startedAt = Date.now();
        setNow(startedAt);
        setDeadline(startedAt + started.expires_in * 1000);
        relay = await startMcpLoginRelay(started.port);
        if (cancelled) {
          relay?.stop();
          return;
        }
        setRelayOn(relay !== null);
        setPhase("waiting");
        // The app opens the page itself; a browser tab needs the person's tap
        if (isTauri()) void openMcpAuthPage(started.auth_url);
        void relay?.callback.then((url) => {
          if (!cancelled) void finishRef.current(url);
        });
      } catch (err) {
        if (cancelled) return;
        setError(mcpErrorText(err, isZh));
        setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
      relay?.stop();
    };
  });

  // Countdown while waiting
  useEffect(() => {
    if (!open || phase !== "waiting") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, phase]);

  // Coming back to the app with the address copied: finish without pasting
  useEffect(() => {
    if (!open || phase !== "waiting" || !login || !isTauri()) return;
    const port = login.port;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      void readClipboardText()
        .then((text) => {
          const found = findMcpCallback(text, port);
          if (found) void finishRef.current(found);
        })
        .catch(() => {});
    };
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [open, phase, login]);

  // Signed in: show it for a moment
  useEffect(() => {
    if (!open || phase !== "done") return;
    const timer = window.setTimeout(onClose, 1200);
    return () => window.clearTimeout(timer);
  }, [open, phase, onClose]);

  const left = Math.max(0, Math.round((deadline - now) / 1000));
  const expired = phase === "waiting" && deadline > 0 && left === 0;
  const pastedUrl = login ? findMcpCallback(pasted, login.port) : null;

  const pasteFromClipboard = async () => {
    try {
      const text = await readClipboardText();
      setPasted(text);
      const found = login ? findMcpCallback(text, login.port) : null;
      if (found) void finish(found);
    } catch {
      /* clipboard refused: type or long-press paste instead */
    }
  };

  const description =
    phase === "starting"
      ? isZh
        ? "正在电脑上发起登录…"
        : "Starting the sign-in on the computer…"
      : phase === "waiting"
        ? relayOn
          ? isZh
            ? "在打开的页面里授权，完成后会自动回到这里。"
            : "Authorize on the page that opened; it comes back here when done."
          : isZh
            ? "在浏览器里授权。授权后页面会跳到 localhost 打不开，复制地址栏里的地址，粘贴到下面。"
            : "Authorize in the browser. It then goes to a localhost page that won't load: copy that address and paste it below."
        : phase === "finishing"
          ? isZh
            ? "正在电脑上完成登录…"
            : "Finishing on the computer…"
          : phase === "done"
            ? isZh
              ? "已登录，新开的对话就能用。"
              : "Signed in. New sessions can use it."
            : isZh
              ? "登录没有完成。"
              : "The sign-in didn't finish.";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      maxWidth="sm"
      data-testid="precision-mcp-login-dialog"
    >
      <DialogHeader>
        <DialogTitle>{isZh ? `登录「${name}」` : `Sign in to ${name}`}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-3">
        {phase === "starting" || phase === "finishing" ? (
          <div className="flex items-center justify-center py-4">
            <Spinner className="size-5" />
          </div>
        ) : null}
        {phase === "done" ? (
          <div className="flex items-center justify-center gap-2 py-4 text-sm text-foreground">
            <CheckCircle2 className="size-5 text-success" />
            {isZh ? "已登录" : "Signed in"}
          </div>
        ) : null}
        {phase === "waiting" && login ? (
          <>
            <Button
              variant={isTauri() ? "outline" : "primary"}
              fullWidth
              data-testid="precision-mcp-login-open"
              onClick={() => void openMcpAuthPage(login.auth_url)}
            >
              <ExternalLink />
              {isZh ? "打开授权页" : "Open the authorization page"}
            </Button>
            {!relayOn ? (
              <div className="flex gap-2">
                <Input
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder={`http://localhost:${login.port}/callback?code=…`}
                  aria-label={isZh ? "授权后的地址" : "The address after authorizing"}
                  data-testid="precision-mcp-login-paste"
                />
                {pastedUrl ? (
                  <Button onClick={() => void finish(pastedUrl)}>{isZh ? "完成" : "Finish"}</Button>
                ) : (
                  <Button variant="outline" onClick={() => void pasteFromClipboard()}>
                    {isZh ? "粘贴" : "Paste"}
                  </Button>
                )}
              </div>
            ) : null}
            <p className="m-0 text-xs text-muted-foreground">
              {expired
                ? isZh
                  ? "已超时，重新开始一次。"
                  : "Timed out. Start again."
                : isZh
                  ? `电脑还会等 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
                  : `The computer waits ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} more`}
            </p>
          </>
        ) : null}
        {error ? <p className="m-0 text-xs break-words text-destructive">{error}</p> : null}
      </DialogBody>
      <DialogFooter>
        <Button size="sm" variant="outline" onClick={onClose}>
          {phase === "done" ? (isZh ? "关闭" : "Close") : isZh ? "取消" : "Cancel"}
        </Button>
        {phase === "error" || expired ? (
          <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
            {isZh ? "重新开始" : "Start again"}
          </Button>
        ) : null}
      </DialogFooter>
    </Dialog>
  );
}
