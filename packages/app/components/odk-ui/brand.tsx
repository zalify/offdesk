"use client";

import * as React from "react";
import {
  MARK_LOWER_ARC,
  MARK_UPPER_ARC,
  MARK_VIEWBOX,
} from "@/lib/brandMark";
import { cn } from "@/lib/cn";

/** Offdesk Precision v3 Offset O (Plan B squircle) brand mark. */
export function Logo({
  size = 28,
  title,
  className,
}: {
  size?: number;
  title?: string;
  className?: string;
}): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox={MARK_VIEWBOX}
      fill="none"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("shrink-0", className)}
    >
      <rect
        x="2"
        y="2"
        width="156"
        height="156"
        rx="38"
        fill="var(--odk-logo-bg, #18181B)"
        stroke="var(--odk-logo-border, transparent)"
        strokeWidth="4"
      />
      <g transform="translate(24, 24) scale(0.7)">
        <path d={MARK_UPPER_ARC} fill="var(--odk-logo-upper, #A1A1AA)" />
        <path d={MARK_LOWER_ARC} fill="#FFFFFF" />
      </g>
    </svg>
  );
}

/** ODK brand lockup (`Logo` + `ODK` heading wordmark). */
export function Wordmark({
  size = 16,
  className,
}: {
  size?: number;
  className?: string;
}): React.ReactElement {
  return (
    <div
      className={cn("inline-flex items-center gap-2.5 select-none", className)}
      role="img"
      aria-label="ODK"
    >
      <Logo size={Math.round(size * 1.75)} title="ODK" />
      <span
        aria-hidden="true"
        className="font-heading font-bold tracking-[0.04em] text-foreground"
        style={{ fontSize: size }}
      >
        ODK
      </span>
    </div>
  );
}
