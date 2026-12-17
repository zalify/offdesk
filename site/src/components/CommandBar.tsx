"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

export interface CommandBarProps {
  command: string;
  copyLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
  ariaLabel: string;
  multiline?: boolean;
  className?: string;
}

export function CommandBar({
  command,
  copyLabel,
  copiedLabel,
  copyFailedLabel,
  ariaLabel,
  multiline = false,
  className,
}: CommandBarProps): React.ReactElement {
  const [status, setStatus] = React.useState<"idle" | "copied" | "failed">("idle");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
    window.setTimeout(() => setStatus("idle"), 1600);
  };

  const lines = command.split("\n");

  return (
    <div
      className={cn(
        "relative flex w-full min-w-0 max-w-full gap-2 overflow-hidden rounded-xl border bg-background bg-clip-padding px-3 py-2 font-mono text-[12.5px] leading-[20px] text-foreground shadow-xs/5 before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-xl)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
        multiline ? "items-start" : "items-center",
        className,
      )}
      lang="en"
    >
      <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <code>
          {lines.map((line, idx) => (
            <span className="block" key={idx}>
              {!line.startsWith(" ") && !line.startsWith("#") ? (
                <span className="select-none text-muted-foreground">$ </span>
              ) : null}
              {line}
            </span>
          ))}
        </code>
      </pre>
      <Button
        aria-label={ariaLabel}
        className="shrink-0"
        onClick={handleCopy}
        size="xs"
        variant="outline"
      >
        {status === "copied" ? (
          <Check className="size-3.5 text-success-foreground" />
        ) : (
          <Copy className="size-3.5" />
        )}
        <span>
          {status === "copied"
            ? copiedLabel
            : status === "failed"
              ? copyFailedLabel
              : copyLabel}
        </span>
      </Button>
    </div>
  );
}
