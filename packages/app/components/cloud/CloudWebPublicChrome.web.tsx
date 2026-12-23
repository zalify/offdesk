import React, { type ReactNode } from "react";
import { OFFDESK_SITE } from "@/lib/cloudEndpoints";
import { useI18n } from "@/lib/i18n";
import { Button, Logo } from "@/components/odk-ui";

export interface CloudWebPublicChromeProps {
  children: ReactNode;
  onNavigate?: (path: string) => void;
  showDownloadAction?: boolean;
  showSignInAction?: boolean;
  centered?: boolean;
}

export function CloudWebPublicChrome({
  children,
  onNavigate,
  showDownloadAction = true,
  showSignInAction = false,
  centered = false,
}: CloudWebPublicChromeProps) {
  const { locale, setLocalePreference } = useI18n();
  const isZh = locale === "zh-CN";

  const go = (path: string) => {
    if (onNavigate) {
      onNavigate(path);
    } else {
      window.location.href = path;
    }
  };

  return (
    <div className="odk-selectable h-dvh w-full overflow-x-hidden overflow-y-auto bg-background text-foreground">
      <div className="flex min-h-full w-full flex-col">
        <header className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
            <a
              href={isZh ? `${OFFDESK_SITE}/zh` : `${OFFDESK_SITE}/`}
              className="inline-flex items-center gap-2.5 text-foreground no-underline"
            >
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
            {showSignInAction && (
              <Button variant="ghost" size="sm" onClick={() => go("/sign-in")}>
                {isZh ? "登录" : "Sign in"}
              </Button>
            )}
            {showDownloadAction && (
              <Button variant="outline" size="sm" onClick={() => go("/download")}>
                {isZh ? "下载客户端" : "Download app"}
              </Button>
            )}
          </div>
        </div>
      </header>

      <main
        className={
          centered
            ? "flex flex-1 flex-col items-center justify-center px-4 py-12"
            : "flex-1"
        }
      >
        {children}
      </main>

      <footer className="border-t border-border bg-muted/30 pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-muted-foreground sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <span>{isZh ? "Zalify 出品" : "Made by Zalify"}</span>
            <a href={`${OFFDESK_SITE}/privacy`} className="text-muted-foreground no-underline hover:text-foreground">
              {isZh ? "隐私政策" : "Privacy"}
            </a>
            <a href={`${OFFDESK_SITE}/terms`} className="text-muted-foreground no-underline hover:text-foreground">
              {isZh ? "服务条款" : "Terms"}
            </a>
          </div>
          <div className="flex items-center gap-4">
            <a
              href="https://discord.gg/aFUu6VMzc"
              target="_blank"
              rel="noreferrer"
              className="text-muted-foreground no-underline hover:text-foreground"
            >
              Discord
            </a>
            <a
              href="https://github.com/zalify/Offdesk"
              target="_blank"
              rel="noreferrer"
              className="text-muted-foreground no-underline hover:text-foreground"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
      </div>
    </div>
  );
}
