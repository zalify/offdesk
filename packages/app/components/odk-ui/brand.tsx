"use client";

import * as React from "react";
import {
  MARK_DESK_BAR,
  MARK_FLOATING_O,
  MARK_VIEWBOX,
} from "@/lib/brandMark";
import { cn } from "@/lib/cn";

/** Offdesk Precision Glass Bevel (Direction C2 · Floating O) brand mark. */
export function Logo({
  size = 28,
  title,
  className,
}: {
  size?: number;
  title?: string;
  className?: string;
}): React.ReactElement {
  const rawId = React.useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const isDetailed = size >= 40;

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
      <defs>
        <linearGradient id={`${uid}-bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#27272E" />
          <stop offset="45%" stopColor="#151518" />
          <stop offset="100%" stopColor="#0B0B0D" />
        </linearGradient>
        <linearGradient id={`${uid}-rim`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.46" />
          <stop offset="28%" stopColor="#FFFFFF" stopOpacity="0.16" />
          <stop offset="72%" stopColor="#FFFFFF" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.12" />
        </linearGradient>
        {isDetailed ? (
          <>
            <radialGradient id={`${uid}-spot`} cx="62%" cy="38%" r="54%">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.14" />
              <stop offset="55%" stopColor="#FFFFFF" stopOpacity="0.03" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`${uid}-inner`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#000000" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0.1" />
            </linearGradient>
            <linearGradient id={`${uid}-bar`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#A8A8B4" />
              <stop offset="100%" stopColor="#767682" />
            </linearGradient>
            <linearGradient id={`${uid}-bar-rim`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.58" />
              <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.04" />
            </linearGradient>
          </>
        ) : null}
      </defs>
      <rect
        x="2"
        y="2"
        width="156"
        height="156"
        rx="38"
        fill={`url(#${uid}-bg)`}
      />
      {isDetailed ? (
        <rect
          x="2"
          y="2"
          width="156"
          height="156"
          rx="38"
          fill={`url(#${uid}-spot)`}
        />
      ) : null}
      <rect
        x="3"
        y="3"
        width="154"
        height="154"
        rx="37"
        stroke={`url(#${uid}-rim)`}
        strokeWidth={isDetailed ? 2.2 : 3}
      />
      {isDetailed ? (
        <rect
          x="5.5"
          y="5.5"
          width="149"
          height="149"
          rx="34.5"
          stroke={`url(#${uid}-inner)`}
          strokeWidth="1"
        />
      ) : null}
      <g transform="translate(22, 22) scale(0.725)">
        <path
          d={MARK_DESK_BAR}
          fill={isDetailed ? `url(#${uid}-bar)` : "var(--odk-logo-upper, #A4A4AE)"}
        />
        {isDetailed ? (
          <rect
            x="21.9"
            y="119.9"
            width="84.2"
            height="20.2"
            rx="10.1"
            stroke={`url(#${uid}-bar-rim)`}
            strokeWidth="1.8"
          />
        ) : null}
        <path d={MARK_FLOATING_O} fill="#FFFFFF" fillRule="evenodd" />
      </g>
    </svg>
  );
}

/** Offdesk brand lockup (`Logo` + `Offdesk` heading wordmark). */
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
      aria-label="Offdesk"
    >
      <Logo size={Math.round(size * 1.75)} title="Offdesk" />
      <span
        aria-hidden="true"
        className="font-heading font-bold tracking-[-0.02em] text-foreground"
        style={{ fontSize: size }}
      >
        Offdesk
      </span>
    </div>
  );
}
