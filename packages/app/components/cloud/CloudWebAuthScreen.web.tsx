import React, { useEffect, useRef, useState } from "react";
import { OFFDESK_SITE } from "@/lib/cloudEndpoints";
import { ArrowRight, CheckCircle2, KeyRound, Mail, Sparkles } from "lucide-react";
import {
  CloudWebApiError,
  type CloudAuthConfig,
  type CloudSocialProvider,
  type CloudWebClient,
  type CloudWebMe,
} from "@/lib/cloudWebApi";
import { useI18n } from "@/lib/i18n";
import {
  clearPendingInviteCode,
  extractInviteCode,
  readPendingInviteCode,
  savePendingInviteCode,
} from "@/lib/pendingInviteCode";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CardFrame,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  Input,
  Logo,
  SegmentedControl,
  SegmentedControlItem,
  Separator,
  StatusDot,
} from "@/components/odk-ui";

export interface CloudWebAuthScreenProps {
  client: CloudWebClient;
  authConfig: CloudAuthConfig;
  signedInMe: CloudWebMe | null;
  initialMode?: "sign-in" | "sign-up";
  nextPath?: string;
  onNavigate?: (path: string) => void;
  onAuthenticated: (nextPath?: string) => Promise<void> | void;
  onSignOut: () => Promise<void> | void;
}

export function CloudWebAuthScreen({
  client,
  authConfig,
  signedInMe,
  initialMode = "sign-in",
  nextPath = "/",
  onNavigate,
  onAuthenticated,
  onSignOut,
}: CloudWebAuthScreenProps) {
  const { locale, setLocalePreference } = useI18n();
  const isZh = locale === "zh-CN";

  const [mode, setMode] = useState<"sign-in" | "sign-up" | "waitlist">(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState(() => readPendingInviteCode() ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const needsInviteGate = Boolean(signedInMe && !signedInMe.accountId && !signedInMe.account?.id);
  // Someone invited to a team gets in with that invitation; they have no code to enter
  const asksInviteCode = mode === "sign-up" && !nextPath.startsWith("/invite/");

  const invalidCodeMessage = isZh
    ? "邀请码格式不正确，请粘贴完整的 64 位邀请码。"
    : "That isn't a complete invitation code. Paste all 64 characters.";

  /** Keeps the code entered at sign-up until they're signed in; false when it isn't one. */
  const keepInviteCode = (): boolean => {
    if (!asksInviteCode) return true;
    if (!inviteCode.trim()) {
      clearPendingInviteCode();
      return true;
    }
    const code = extractInviteCode(inviteCode);
    if (!code) {
      setError(invalidCodeMessage);
      return false;
    }
    savePendingInviteCode(code);
    return true;
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError(isZh ? "请输入有效的邮箱地址。" : "Please enter a valid email address.");
      return;
    }

    if (mode === "waitlist") {
      setBusy("waitlist");
      try {
        const res = await client.submitWaitlist({ email: trimmedEmail, lang: isZh ? "zh" : "en" });
        setEmail("");
        setNotice(
          res.already
            ? isZh
              ? "你已经在候补名单中了，新名额开放时我们会第一时间发邮件邀请你。"
              : "You're already on the waitlist—we'll email your invite as soon as a spot opens."
            : isZh
              ? "已加入 Offdesk Cloud 候补名单！名额开放时我们会第一时间发邮件邀请你。"
              : "You're on the waitlist! We'll email your invite as soon as a spot opens.",
        );
      } catch (err) {
        setError(
          err instanceof CloudWebApiError
            ? err.message
            : isZh
              ? "提交失败，请稍后再试。"
              : "Couldn't join right now. Please try again.",
        );
      } finally {
        setBusy(null);
      }
      return;
    }

    if (password.length < 8) {
      setError(isZh ? "密码至少需要 8 位字符。" : "Password must be at least 8 characters.");
      return;
    }

    if (!keepInviteCode()) return;

    setBusy("email");
    try {
      if (mode === "sign-up") {
        const trimmedName = name.trim();
        if (!trimmedName) {
          setError(isZh ? "请填写你的名字。" : "Please enter your name.");
          setBusy(null);
          return;
        }
        const res = await client.signUpEmail({
          name: trimmedName,
          email: trimmedEmail,
          password,
          callbackURL: nextPath,
        });
        if (res.redirect && res.url) {
          window.location.href = res.url;
          return;
        }
        if (authConfig.email) {
          setNotice(
            isZh
              ? "验证邮件已发出，请打开邮件中的确认链接完成注册。"
              : "Verification email sent. Open the link in it to finish creating your account.",
          );
          setMode("sign-in");
          return;
        }
        await onAuthenticated(nextPath);
      } else {
        const res = await client.signInEmail({
          email: trimmedEmail,
          password,
          callbackURL: nextPath,
        });
        if (res.redirect && res.url) {
          window.location.href = res.url;
          return;
        }
        await onAuthenticated(nextPath);
      }
    } catch (err) {
      if (err instanceof CloudWebApiError) {
        if (err.code === "EMAIL_NOT_VERIFIED") {
          setNotice(
            isZh
              ? "邮箱尚未验证，已重新发送确认邮件，请查收。"
              : "Your email isn't verified yet—we sent a fresh confirmation link.",
          );
        } else if (err.code === "INVALID_EMAIL_OR_PASSWORD") {
          setError(isZh ? "邮箱或密码不正确。" : "Incorrect email or password.");
        } else {
          setError(err.message);
        }
      } else {
        setError(isZh ? "登录失败，请稍后重试。" : "Sign in failed. Please try again.");
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSocial = async (provider: CloudSocialProvider) => {
    setError(null);
    if (!keepInviteCode()) return;
    setBusy(provider);
    try {
      const res = await client.signInSocial({
        provider,
        callbackURL: nextPath,
        errorCallbackURL: `/sign-in?next=${encodeURIComponent(nextPath)}`,
      });
      if (res.url) {
        window.location.href = res.url;
        return;
      }
      await onAuthenticated();
    } catch (err) {
      setError(
        err instanceof CloudWebApiError
          ? err.message
          : isZh
            ? "第三方登录未能完成，请重试。"
            : "Social sign-in couldn't complete. Please try again.",
      );
      setBusy(null);
    }
  };

  const redeemInvite = async (code: string) => {
    setError(null);
    setNotice(null);
    setBusy("invite");
    try {
      await client.redeemInvitation(code);
      clearPendingInviteCode();
      await onAuthenticated();
    } catch (err) {
      const refused =
        err instanceof CloudWebApiError && (err.code === "invalid_invitation" || err.code === "invitation_unavailable");
      if (refused) clearPendingInviteCode();
      setError(
        refused
          ? isZh
            ? "邀请码无效或已被使用。"
            : "That invitation code is invalid or already used."
          : err instanceof CloudWebApiError
            ? err.message
            : isZh
              ? "核销邀请码失败，请重试。"
              : "Couldn't redeem invitation code. Please try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRedeemInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteCode.trim()) {
      setError(isZh ? "请输入邀请码。" : "Please enter your invitation code.");
      return;
    }
    const code = extractInviteCode(inviteCode);
    if (!code) {
      setError(invalidCodeMessage);
      return;
    }
    await redeemInvite(code);
  };

  // Back from Google or the verification email with the code entered at sign-up: use it
  // once. If it fails, the form below has it filled in to try again.
  const autoRedeemed = useRef(false);
  useEffect(() => {
    if (!needsInviteGate || autoRedeemed.current) return;
    const code = readPendingInviteCode();
    if (!code) return;
    autoRedeemed.current = true;
    setInviteCode(code);
    void redeemInvite(code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsInviteGate]);

  return (
    <div className="h-dvh w-full overflow-x-hidden overflow-y-auto bg-background text-foreground">
      <div className="flex min-h-full w-full flex-col pb-[env(safe-area-inset-bottom)]">
        {/* Crisp 56px top bar matching the website */}
        <header className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
            <a href={isZh ? `${OFFDESK_SITE}/zh` : `${OFFDESK_SITE}/`} className="inline-flex items-center gap-2.5 text-foreground no-underline">
              <Logo size={26} />
              <span className="text-base font-semibold tracking-tight">Offdesk</span>
            </a>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setLocalePreference(isZh ? "en-US" : "zh-CN")}
            >
              {isZh ? "EN" : "中文"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => { window.location.href = "/download"; }}>
              {isZh ? "下载客户端" : "Download app"}
            </Button>
          </div>
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-[440px]">
          <div className="mb-6 text-center">
            <Badge variant="outline" size="default" className="mb-4">
              <StatusDot tone="ok" size="xs" />
              {isZh ? "Offdesk Cloud · 邀请制内测" : "Offdesk Cloud · Invite-only beta"}
            </Badge>
            <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
              {needsInviteGate ? (
                isZh ? "输入内测邀请码" : "Enter your invite code"
              ) : isZh ? (
                <>
                  AI 同事不用坐在电脑前。
                  <span className="block text-muted-foreground">你也不用。</span>
                </>
              ) : (
                <>
                  Your AI teammates don&apos;t sit at a desk.
                  <span className="block text-muted-foreground">Neither should you.</span>
                </>
              )}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {needsInviteGate
                ? isZh
                  ? `当前登录账号：${signedInMe?.user.email ?? ""}。验证邀请码后即可进入工作空间。`
                  : `Signed in as ${signedInMe?.user.email ?? ""}. Redeem your invite code to open your workspace.`
                : isZh
                  ? "登录你的 Offdesk Cloud 账号，或先加入候补名单获取内测名额。"
                  : "Sign in to your Offdesk Cloud workspace, or join the waitlist for early access."}
            </p>
          </div>

          <CardFrame>
            {needsInviteGate ? (
              <CardPanel className="space-y-4 p-5">
                <form onSubmit={handleRedeemInvite} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-foreground">
                      {isZh ? "内测邀请码" : "Invitation code"}
                    </label>
                    <Input
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder={isZh ? "粘贴 64 位邀请码…" : "Paste your invitation code…"}
                      autoComplete="off"
                    />
                  </div>
                  {error && (
                    <Alert variant="error">
                      <AlertDescription>{error}</AlertDescription>
                    </Alert>
                  )}
                  <Button type="submit" variant="primary" fullWidth disabled={busy !== null}>
                    <KeyRound className="size-4" />
                    {busy === "invite"
                      ? isZh
                        ? "验证中…"
                        : "Verifying…"
                      : isZh
                        ? "开启 Offdesk Cloud"
                        : "Unlock Offdesk Cloud"}
                  </Button>
                </form>
                <Separator />
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{isZh ? "还没有邀请码？" : "Need an invite?"}</span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        window.location.href = `${OFFDESK_SITE}${isZh ? "/zh" : "/"}#waitlist`;
                      }}
                    >
                      {isZh ? "加入 Waitlist" : "Join waitlist"}
                    </Button>
                    <Button variant="outline" size="xs" onClick={() => void onSignOut()}>
                      {isZh ? "切换账号" : "Sign out"}
                    </Button>
                  </div>
                </div>
              </CardPanel>
            ) : (
              <>
                <CardFrameHeader className="pb-2">
                  <SegmentedControl className="w-full">
                    <SegmentedControlItem
                      aria-pressed={mode === "sign-in"}
                      onClick={() => {
                        setMode("sign-in");
                        setError(null);
                        setNotice(null);
                      }}
                      className="flex-1"
                    >
                      {isZh ? "登录" : "Sign in"}
                    </SegmentedControlItem>
                    <SegmentedControlItem
                      aria-pressed={mode === "sign-up"}
                      onClick={() => {
                        setMode("sign-up");
                        setError(null);
                        setNotice(null);
                      }}
                      className="flex-1"
                    >
                      {isZh ? "注册" : "Create account"}
                    </SegmentedControlItem>
                    <SegmentedControlItem
                      aria-pressed={mode === "waitlist"}
                      onClick={() => {
                        setMode("waitlist");
                        setError(null);
                        setNotice(null);
                      }}
                      className="flex-1"
                    >
                      {isZh ? "Waitlist" : "Waitlist"}
                    </SegmentedControlItem>
                  </SegmentedControl>
                </CardFrameHeader>

                <CardPanel className="space-y-4 p-5">
                  {asksInviteCode && (
                    <div className="space-y-1.5">
                      <label htmlFor="sign-up-invite-code" className="text-xs font-medium text-foreground">
                        {isZh ? "邀请码" : "Invitation code"}
                      </label>
                      <Input
                        id="sign-up-invite-code"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder={isZh ? "粘贴 64 位邀请码" : "Paste your invitation code"}
                        autoComplete="off"
                      />
                    </div>
                  )}

                  {mode !== "waitlist" && authConfig.providers.length > 0 && (
                    <>
                      <div className="grid gap-2">
                        {authConfig.providers.map((provider) => (
                          <Button
                            key={provider}
                            type="button"
                            variant="outline"
                            fullWidth
                            disabled={busy !== null}
                            onClick={() => void handleSocial(provider)}
                          >
                            <Sparkles className="size-3.5" />
                            {provider === "google"
                              ? isZh
                                ? "使用 Google 继续"
                                : "Continue with Google"
                              : isZh
                                ? "使用 GitHub 继续"
                                : "Continue with GitHub"}
                          </Button>
                        ))}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        <Separator className="flex-1" />
                        <span>{isZh ? "或使用邮箱" : "or with email"}</span>
                        <Separator className="flex-1" />
                      </div>
                    </>
                  )}

                  <form onSubmit={handleEmailAuth} className="space-y-3.5">
                    {mode === "sign-up" && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-foreground">
                          {isZh ? "你的名字" : "Name"}
                        </label>
                        <Input
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder={isZh ? "例如：林晓" : "Alex Chen"}
                          autoComplete="name"
                        />
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">
                        {isZh ? "邮箱" : "Email"}
                      </label>
                      <Input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          mode === "waitlist"
                            ? isZh
                              ? "输入你的邮箱，接收内测邀请…"
                              : "Enter your email for early access…"
                            : "you@company.com"
                        }
                        autoComplete="email"
                      />
                    </div>

                    {mode !== "waitlist" && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-medium text-foreground">
                            {isZh ? "密码" : "Password"}
                          </label>
                          {mode === "sign-in" && (
                            <Button
                              variant="ghost"
                              size="xs"
                              className="h-auto px-1 py-0 text-xs text-muted-foreground"
                              onClick={() => {
                                if (onNavigate) onNavigate("/forgot-password");
                                else window.location.href = "/forgot-password";
                              }}
                            >
                              {isZh ? "忘记密码？" : "Forgot password?"}
                            </Button>
                          )}
                        </div>
                        <Input
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={isZh ? "至少 8 位字符" : "At least 8 characters"}
                          autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
                        />
                      </div>
                    )}

                    {error && (
                      <Alert variant="error">
                        <AlertDescription>{error}</AlertDescription>
                      </Alert>
                    )}

                    {notice && (
                      <Alert variant="success">
                        <CheckCircle2 className="size-4" />
                        <AlertDescription>{notice}</AlertDescription>
                      </Alert>
                    )}

                    <Button type="submit" variant="primary" fullWidth disabled={busy !== null}>
                      {mode === "waitlist" ? (
                        <>
                          <Mail className="size-4" />
                          {busy === "waitlist"
                            ? isZh
                              ? "提交中…"
                              : "Joining…"
                            : isZh
                              ? "加入 Offdesk Cloud Waitlist"
                              : "Join Offdesk Cloud waitlist"}
                        </>
                      ) : (
                        <>
                          <span>
                            {busy === "email"
                              ? isZh
                                ? "请稍候…"
                                : "Working…"
                              : mode === "sign-up"
                                ? isZh
                                  ? "创建账号"
                                  : "Create account"
                                : isZh
                                  ? "登录工作空间"
                                  : "Sign in"}
                          </span>
                          <ArrowRight className="size-4" />
                        </>
                      )}
                    </Button>
                  </form>

                  <p className="m-0 text-center text-xs leading-relaxed text-muted-foreground">
                    {mode === "waitlist"
                      ? isZh
                        ? "我们每周按批次开放内测名额，绝不发送垃圾邮件。"
                        : "We onboard teams in weekly batches. No spam."
                      : asksInviteCode
                        ? isZh
                          ? "没有邀请码也可以先注册，或切换到 Waitlist 排队。"
                          : "No code yet? You can still create an account, or join the waitlist."
                        : isZh
                          ? "Offdesk Cloud 目前为邀请制内测；登录后可输入邀请码，或直接切换到 Waitlist 排队。"
                          : "Offdesk Cloud is currently invite-only. Redeem your invite after signing in, or join the waitlist."}
                  </p>
                </CardPanel>
              </>
            )}
          </CardFrame>

          <CardFrameDescription className="mt-5 text-center text-xs text-muted-foreground">
            {isZh
              ? "只需要在本地使用？可以直接下载桌面端（macOS / Windows / Linux），免 Cloud 账号即可连接本地 AI。"
              : "Using Offdesk locally? Download the desktop app for macOS, Windows, or Linux."}
          </CardFrameDescription>
        </div>
      </main>
      </div>
    </div>
  );
}
