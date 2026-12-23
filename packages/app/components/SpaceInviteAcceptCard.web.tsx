import React, { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, Users } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Input,
  Wordmark,
} from "@/components/odk-ui";
import {
  acceptSpaceInvite,
  previewSpaceInvite,
  type SpaceInvitePreview,
} from "@/lib/spaceMembersApi";
import { setPendingJoinedSpaceId } from "@/lib/chatSenderAttribution";
import { useAuth } from "@/lib/auth";
import { getServerUrl, setServerUrl } from "@/lib/serverUrl";

export interface SpaceInviteAcceptCardProps {
  token: string;
  /** Explicit Hub origin when joining from Desktop/Mobile paste link; defaults to current origin. */
  hubOrigin?: string | null;
  onCancel?: () => void;
  onAccepted?: (spaceId: string) => void;
}

export function SpaceInviteAcceptCard({
  token,
  hubOrigin,
  onCancel,
  onAccepted,
}: SpaceInviteAcceptCardProps) {
  const { user, isAuthenticated, loginWithToken } = useAuth();
  const [preview, setPreview] = useState<SpaceInvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const effectiveOrigin =
    hubOrigin?.trim() ||
    (typeof window !== "undefined" &&
    window.location.origin.startsWith("http")
      ? window.location.origin
      : getServerUrl());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    previewSpaceInvite(token, effectiveOrigin)
      .then((res) => {
        if (cancelled) return;
        setPreview(res);
        if (res.revoked) {
          setError("该邀请链接已被创建者撤销。");
        } else if (res.expired) {
          setError("该邀请链接已过期，请联系创建者重新生成。");
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, effectiveOrigin]);

  const handleJoin = async () => {
    if (submitting || !preview?.valid) return;
    if (!isAuthenticated && !displayName.trim()) {
      setError("请先填写你的名字，这样同事和 Agent 都能认出是你发的消息。");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await acceptSpaceInvite(
        token,
        isAuthenticated ? undefined : displayName.trim(),
        effectiveOrigin,
      );
      setPendingJoinedSpaceId(res.space_id);
      if (effectiveOrigin) {
        setServerUrl(effectiveOrigin);
      }
      // Clean ?space_invite= from URL so reload doesn't re-open the invite card.
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (url.searchParams.has("space_invite")) {
          url.searchParams.delete("space_invite");
          window.history.replaceState(
            {},
            "",
            url.pathname + url.search + url.hash,
          );
        }
      }
      await loginWithToken(effectiveOrigin, res.token);
      onAccepted?.(res.space_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <div
      className="flex min-h-screen flex-1 flex-col overflow-auto bg-background font-sans text-foreground"
      data-testid="space-invite-accept-card"
    >
      <div className="mx-auto my-auto w-full max-w-[460px] px-4 py-10 sm:px-6">
        <div className="flex flex-col gap-5 sm:rounded-2xl sm:border sm:border-border sm:bg-card sm:p-7 sm:shadow-xs/5">
          <div className="flex items-center justify-between gap-2">
            <Wordmark size={16} />
            {onCancel ? (
              <Button variant="ghost" size="sm" onClick={onCancel}>
                <ArrowLeft size={14} aria-hidden="true" />
                <span>返回</span>
              </Button>
            ) : (
              <Badge variant="brand">Space 邀请</Badge>
            )}
          </div>

          {loading ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              正在读取邀请信息…
            </div>
          ) : preview ? (
            <>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Users size={14} />
                  <span>{preview.owner_name} 邀请你加入</span>
                </div>
                <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
                  {preview.space_name}
                </h1>
                <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                  加入后可直接使用该 Space 里的 Agent、对话、文档和任务，无需安装本地工具或配置 API Key。
                </p>
              </div>

              {error ? (
                <Alert variant="error">
                  <AlertCircle aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}

              {preview.valid ? (
                <CardFrame>
                  <CardPanel className="flex flex-col gap-3">
                    {isAuthenticated && user ? (
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">当前账号</span>
                        <span className="font-medium text-foreground">
                          {user.displayName}
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="space-invite-display-name"
                          className="text-xs font-medium text-foreground"
                        >
                          你的名字（将显示在群聊消息上）
                        </label>
                        <Input
                          id="space-invite-display-name"
                          type="text"
                          value={displayName}
                          onChange={(e) => {
                            setDisplayName(e.target.value);
                            setError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleJoin();
                          }}
                          placeholder="例如：小王 / Mia"
                          autoFocus
                          data-testid="space-invite-name-input"
                        />
                      </div>
                    )}

                    <Button
                      variant="primary"
                      size="lg"
                      fullWidth
                      disabled={
                        submitting || (!isAuthenticated && !displayName.trim())
                      }
                      onClick={() => void handleJoin()}
                      data-testid="space-invite-submit-btn"
                    >
                      {submitting
                        ? "正在加入…"
                        : isAuthenticated
                          ? `加入「${preview.space_name}」`
                          : `以「${displayName.trim() || "成员"}」加入 Space`}
                    </Button>
                  </CardPanel>
                </CardFrame>
              ) : null}
            </>
          ) : (
            <Alert variant="error">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>
                {error || "邀请链接无效或不存在。"}
              </AlertDescription>
            </Alert>
          )}
        </div>
      </div>
    </div>
  );
}
