import * as React from "react";
import { Badge } from "@/components/ui/badge";

/**
 * Animated Vercel/GitHub-style distributed Hub topology diagram:
 * Desktop + Phone <-> Local Rust Hub (SQLite + E2EE) <-> Multi-Machine Nodes.
 */
export function HubTopologyVisual(): React.ReactElement {
  return (
    <div className="dark relative overflow-hidden rounded-xl border border-white/10 bg-[#0b0b0e] p-5 sm:p-7">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-50"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px)",
          backgroundSize: "32px 32px",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(45% 60% at 50% 50%, rgba(56,189,248,0.14), transparent 72%)",
        }}
      />

      <div className="relative grid grid-cols-1 items-center gap-6 md:grid-cols-12">
        {/* Left: Clients */}
        <div className="flex flex-col gap-2.5 md:col-span-3">
          {[
            { label: "Desktop App", meta: "macOS · Win · Linux" },
            { label: "Mobile App", meta: "iOS · Android · E2EE" },
          ].map((c) => (
            <div
              key={c.label}
              className="flex flex-col gap-0.5 rounded-xl border border-white/10 bg-[#121318]/90 px-3.5 py-2.5"
            >
              <span className="text-xs font-semibold text-zinc-100">{c.label}</span>
              <span className="font-mono text-[10.5px] text-zinc-400">{c.meta}</span>
            </div>
          ))}
        </div>

        {/* Left Animated Encrypted Beam (Desktop SVG) */}
        <div className="hidden md:col-span-2 md:block" aria-hidden="true">
          <svg viewBox="0 0 120 110" className="h-24 w-full" fill="none">
            <path d="M0 28 C 46 28, 60 55, 120 55" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
            <path d="M0 28 C 46 28, 60 55, 120 55" stroke="#38bdf8" strokeWidth="1.5" className="flow-dash" />
            <path d="M0 82 C 46 82, 60 55, 120 55" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
            <path d="M0 82 C 46 82, 60 55, 120 55" stroke="#34d399" strokeWidth="1.5" className="flow-dash" />
          </svg>
        </div>

        {/* Center: Rust Hub Core */}
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-sky-400/25 bg-[#12141c] px-4 py-4 text-center shadow-[0_0_40px_-10px_rgba(56,189,248,0.35)] md:col-span-2">
          <svg width="34" height="34" viewBox="0 0 160 160" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="156" height="156" rx="38" fill="#18181B" />
            <rect x="3" y="3" width="154" height="154" rx="37" stroke="rgba(255,255,255,0.3)" strokeWidth="3" />
            <g transform="translate(22 22) scale(0.725)">
              <path d="M32 119H96A11 11 0 0 1 96 141H32A11 11 0 0 1 32 119Z" fill="#A4A4AE" />
              <path d="M96 17A43 43 0 1 1 96 103A43 43 0 1 1 96 17ZM96 41A19 19 0 1 0 96 79A19 19 0 1 0 96 41Z" fill="#FFFFFF" fillRule="evenodd" />
            </g>
          </svg>
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold text-white">offdesk-hub</span>
            <span className="font-mono text-[10px] text-sky-300">Rust · SQLite · E2EE</span>
          </div>
        </div>

        {/* Right Animated Outbound WebSocket Beams */}
        <div className="hidden md:col-span-2 md:block" aria-hidden="true">
          <svg viewBox="0 0 120 130" className="h-28 w-full" fill="none">
            <path d="M0 65 C 55 65, 65 20, 120 20" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
            <path d="M0 65 C 55 65, 65 20, 120 20" stroke="#818cf8" strokeWidth="1.5" className="flow-dash" />
            <path d="M0 65 L 120 65" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
            <path d="M0 65 L 120 65" stroke="#38bdf8" strokeWidth="1.5" className="flow-dash" />
            <path d="M0 65 C 55 65, 65 110, 120 110" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
            <path d="M0 65 C 55 65, 65 110, 120 110" stroke="#34d399" strokeWidth="1.5" className="flow-dash" />
          </svg>
        </div>

        {/* Right: Self-Hosted Machine Nodes */}
        <div className="flex flex-col gap-2 md:col-span-3">
          {[
            { name: "mac-studio", tag: "Claude Code · Files", dot: "bg-emerald-400" },
            { name: "linux-server", tag: "Codex · Docker", dot: "bg-sky-400" },
            { name: "home-nas", tag: "Gemini · Worktrees", dot: "bg-indigo-400" },
          ].map((node) => (
            <div
              key={node.name}
              className="flex items-center justify-between rounded-xl border border-white/10 bg-[#121318]/90 px-3 py-2"
            >
              <div className="flex flex-col">
                <span className="font-mono text-[11.5px] font-medium text-zinc-100">{node.name}</span>
                <span className="font-mono text-[10px] text-zinc-400">{node.tag}</span>
              </div>
              <span className={`pulse-dot size-2 rounded-full ${node.dot}`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Miniature technical artifact inside each of the 3 Core Pillar Bento Cards.
 */
export function PillarVisual({ index }: { index: number }): React.ReactElement {
  if (index === 0) {
    return (
      <div className="mb-2 flex items-center justify-between rounded-xl border bg-sidebar/80 px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary font-mono text-xs font-semibold text-primary-foreground">
            @
          </span>
          <div className="flex flex-col">
            <span className="font-mono text-xs font-semibold text-foreground">@odk</span>
            <span className="text-[10.5px] text-muted-foreground">Space: Offdesk</span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Badge variant="outline" size="sm">Soul</Badge>
          <Badge variant="outline" size="sm">Rules</Badge>
          <Badge variant="secondary" size="sm">Memory</Badge>
        </div>
      </div>
    );
  }
  if (index === 1) {
    return (
      <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border bg-sidebar/80 px-3.5 py-3">
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-xs font-medium text-foreground">Deploy v0.51.0?</span>
          <span className="font-mono text-[10.5px] text-muted-foreground">16/16 checks green</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-md bg-primary px-2 py-1 text-[10.5px] font-medium text-primary-foreground">
            Approve
          </span>
          <span className="rounded-md border bg-background px-2 py-1 text-[10.5px] text-muted-foreground">
            Hold
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border bg-sidebar/80 px-3.5 py-3">
      <div className="flex items-center gap-1.5 font-mono text-[11px]">
        <Badge variant="info" size="sm">Doc</Badge>
        <Badge variant="success" size="sm">Canvas</Badge>
        <Badge variant="outline" size="sm">Board</Badge>
      </div>
      <span className="font-mono text-[10.5px] text-muted-foreground">SQLite Sync</span>
    </div>
  );
}
