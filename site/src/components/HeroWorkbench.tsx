"use client";

import * as React from "react";
import {
  Bot,
  Check,
  CheckCircle2,
  CheckSquare,
  FileCode2,
  FileText,
  FolderGit2,
  Hash,
  Layers,
  Lock,
  MessageSquare,
  Server,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardPanel } from "@/components/ui/card";
import { Frame, FrameFooter, FrameHeader, FramePanel } from "@/components/ui/frame";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";

export interface HeroWorkbenchLabels {
  tabs: {
    chat: string;
    tasks: string;
    docs: string;
    machines: string;
  };
  spaceName: string;
  online: string;
  approvePrompt: string;
  approveHint: string;
  approveBtn: string;
  approvedBtn: string;
  holdBtn: string;
  heldBtn: string;
}

function OffdeskMiniMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 160 160" fill="none" aria-hidden="true" className="shrink-0">
      <rect x="2" y="2" width="156" height="156" rx="38" fill="#18181B" />
      <rect x="3" y="3" width="154" height="154" rx="37" stroke="rgba(255,255,255,0.2)" strokeWidth="3" />
      <g transform="translate(22 22) scale(0.725)">
        <path d="M32 119H96A11 11 0 0 1 96 141H32A11 11 0 0 1 32 119Z" fill="#A4A4AE" />
        <path
          d="M96 17A43 43 0 1 1 96 103A43 43 0 1 1 96 17ZM96 41A19 19 0 1 0 96 79A19 19 0 1 0 96 41Z"
          fill="#FFFFFF"
          fillRule="evenodd"
        />
      </g>
    </svg>
  );
}

export function HeroWorkbench({
  labels,
}: {
  labels: HeroWorkbenchLabels;
}): React.ReactElement {
  const [decision, setDecision] = React.useState<"pending" | "approved" | "held">("pending");

  return (
    <div className="relative w-full">
      {/* Subtle Vercel/GitHub atmospheric prism aura behind the focal obsidian workbench */}
      <div
        aria-hidden="true"
        className="hero-prism pointer-events-none absolute -inset-x-6 -top-8 -bottom-6 rounded-[28px] opacity-90"
      />

      {/* Precision Dark Obsidian Coss UI Frame for high-contrast tech presence */}
      <div className="dark relative">
        <Frame className="w-full border border-white/12 bg-[#141418]/95 p-1.5 shadow-[0_28px_72px_-18px_rgba(0,0,0,0.42)] backdrop-blur-xl">
          <Tabs defaultValue="chat" className="gap-0">
            {/* Top Bar: Window dots + Space Telemetry + Symmetrical 2x2 Mobile / Inline Desktop Coss Tabs */}
            <FrameHeader className="flex flex-col gap-3 px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
              <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-2.5">
                <div className="flex items-center gap-2.5">
                  <div className="hidden items-center gap-1.5 sm:flex" aria-hidden="true">
                    <span className="size-2.5 rounded-full bg-white/15" />
                    <span className="size-2.5 rounded-full bg-white/15" />
                    <span className="size-2.5 rounded-full bg-white/15" />
                  </div>
                  <div className="hidden h-3.5 w-px bg-white/10 sm:block" aria-hidden="true" />
                  <OffdeskMiniMark size={20} />
                  <span className="font-semibold text-sm tracking-[-0.01em] text-foreground">
                    {labels.spaceName}
                  </span>
                </div>
                <Badge variant="success" size="sm" className="gap-1.5">
                  <span className="pulse-dot size-1.5 rounded-full bg-emerald-400" />
                  {labels.online}
                </Badge>
              </div>

              {/* 2x2 grid on mobile (zero clipping!), horizontal pill row on sm+ */}
              <TabsList
                size="sm"
                className="grid w-full grid-cols-2 gap-0.5 bg-white/[0.06] sm:flex sm:w-fit"
              >
                <TabsTab value="chat" className="gap-1.5 text-xs">
                  <MessageSquare className="size-3.5" />
                  <span className="truncate">{labels.tabs.chat}</span>
                </TabsTab>
                <TabsTab value="tasks" className="gap-1.5 text-xs">
                  <CheckSquare className="size-3.5" />
                  <span className="truncate">{labels.tabs.tasks}</span>
                </TabsTab>
                <TabsTab value="docs" className="gap-1.5 text-xs">
                  <FileText className="size-3.5" />
                  <span className="truncate">{labels.tabs.docs}</span>
                </TabsTab>
                <TabsTab value="machines" className="gap-1.5 text-xs">
                  <Server className="size-3.5" />
                  <span className="truncate">{labels.tabs.machines}</span>
                </TabsTab>
              </TabsList>
            </FrameHeader>

            {/* Tab 1: Agents & Chat */}
            <TabsPanel value="chat">
              <FramePanel className="overflow-hidden border-white/10 bg-[#0b0b0e] p-0">
                <div className="grid min-h-[376px] grid-cols-1 md:grid-cols-12">
                  {/* Left Sidebar (Desktop) */}
                  <aside className="hidden flex-col justify-between border-r border-white/[0.08] bg-[#0f1014] p-3.5 md:col-span-4 md:flex">
                    <div className="flex flex-col gap-3.5">
                      <div>
                        <div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                          <span>Agents</span>
                          <Kbd>⌘K</Kbd>
                        </div>
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between rounded-lg bg-white/[0.07] px-2.5 py-1.5 text-xs font-medium text-foreground">
                            <span className="flex items-center gap-2">
                              <span className="relative flex size-5 items-center justify-center rounded-md bg-white text-[10px] font-bold text-zinc-950">
                                O
                                <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-[#0f1014] bg-emerald-400" />
                              </span>
                              <span>@odk</span>
                            </span>
                            <Badge variant="outline" size="sm">Claude</Badge>
                          </div>
                          <div className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-muted-foreground">
                            <span className="flex items-center gap-2">
                              <span className="relative flex size-5 items-center justify-center rounded-md border border-white/15 bg-white/[0.04] text-[10px] font-semibold text-foreground">
                                P
                                <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-[#0f1014] bg-emerald-400" />
                              </span>
                              <span>@odk-pm</span>
                            </span>
                            <Badge variant="secondary" size="sm">Codex</Badge>
                          </div>
                        </div>
                      </div>

                      <Separator className="bg-white/[0.08]" />

                      <div>
                        <div className="mb-1.5 px-1.5 text-[11px] font-medium text-muted-foreground">
                          Active Threads
                        </div>
                        <div className="flex flex-col gap-0.5 text-xs">
                          <div className="flex items-center gap-1.5 rounded-lg bg-white/[0.07] px-2.5 py-1.5 font-medium text-foreground">
                            <Hash className="size-3 text-sky-400" />
                            <span className="truncate">v0.51.0 Multi-Platform Release</span>
                          </div>
                          <div className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-muted-foreground">
                            <Hash className="size-3 opacity-50" />
                            <span className="truncate">OFF-175 Direction C2 Brand</span>
                          </div>
                          <div className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-muted-foreground">
                            <Hash className="size-3 opacity-50" />
                            <span className="truncate">OFF-173 Coss UI Migration</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-white/[0.09] bg-white/[0.03] px-2.5 py-2 text-[11px] text-muted-foreground">
                      <span className="flex items-center gap-1.5 font-medium text-foreground">
                        <Sparkles className="size-3.5 text-indigo-400" />
                        Soul · Rules · Memory
                      </span>
                      <span className="font-mono text-[10px]">12 notes</span>
                    </div>
                  </aside>

                  {/* Main Thread + Interactive Nested Coss Decision Card */}
                  <div className="flex flex-col justify-between p-4 sm:p-5 md:col-span-8">
                    <div className="flex flex-col gap-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                        <div className="flex items-center gap-2">
                          <span className="flex size-6 items-center justify-center rounded-md bg-white text-zinc-950">
                            <Bot className="size-3.5" />
                          </span>
                          <span className="text-sm font-semibold text-foreground">@odk</span>
                          <Badge variant="outline" size="sm">mac-studio</Badge>
                        </div>
                        <Badge variant="secondary" size="sm" className="font-mono text-[10.5px]">
                          Soul · Rules · Memory
                        </Badge>
                      </div>

                      <div className="flex flex-col gap-2 text-xs text-muted-foreground">
                        <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2">
                          <CheckCircle2 className="size-3.5 shrink-0 text-emerald-400" />
                          <span className="min-w-0 truncate text-foreground">
                            Merged PR #1055 (Offdesk rebrand &amp; C2 assets)
                          </span>
                          <span className="ml-auto shrink-0 font-mono text-[11px] text-emerald-400">
                            16/16 CI
                          </span>
                        </div>
                        <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2">
                          <CheckCircle2 className="size-3.5 shrink-0 text-emerald-400" />
                          <span className="min-w-0 truncate text-foreground">
                            Signed DMG, TestFlight IPA &amp; Android APK verified
                          </span>
                          <span className="ml-auto shrink-0 font-mono text-[11px] text-sky-400">
                            30 assets
                          </span>
                        </div>
                      </div>

                      {/* Nested Coss Frame Decision Card */}
                      <Frame className="mt-0.5 border border-white/[0.09] bg-white/[0.04]">
                        <FramePanel className="flex flex-col gap-3 border-white/10 bg-[#121318] p-3.5 sm:p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex flex-col gap-1">
                              <span className="text-[13px] font-semibold text-foreground">
                                {labels.approvePrompt}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {labels.approveHint}
                              </span>
                            </div>
                            {decision === "pending" && (
                              <Badge variant="warning" size="sm">Action</Badge>
                            )}
                            {decision === "approved" && (
                              <Badge variant="success" size="sm">Approved</Badge>
                            )}
                            {decision === "held" && (
                              <Badge variant="outline" size="sm">On hold</Badge>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              variant={decision === "approved" ? "secondary" : "default"}
                              onClick={() => setDecision("approved")}
                            >
                              {decision === "approved" && <Check className="size-3.5" />}
                              <span>
                                {decision === "approved" ? labels.approvedBtn : labels.approveBtn}
                              </span>
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setDecision(decision === "held" ? "pending" : "held")}
                            >
                              {decision === "held" ? labels.heldBtn : labels.holdBtn}
                            </Button>
                          </div>
                        </FramePanel>
                      </Frame>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <Lock className="size-3 text-emerald-400" />
                        End-to-end encrypted · Local SQLite Hub
                      </span>
                      <span className="font-mono text-zinc-400">18ms · WebSocket</span>
                    </div>
                  </div>
                </div>
              </FramePanel>
            </TabsPanel>

            {/* Tab 2: Tasks & Boards */}
            <TabsPanel value="tasks">
              <FramePanel className="min-h-[376px] border-white/10 bg-[#0b0b0e] p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">Offdesk · Work Items</span>
                    <Badge variant="secondary" size="sm">4 active</Badge>
                  </div>
                  <Badge variant="outline" size="sm">Hub SQLite + Cloud Sync</Badge>
                </div>
                <Frame className="bg-white/[0.04]">
                  <Table variant="card">
                    <TableHeader>
                      <TableRow>
                        <TableHead>ID</TableHead>
                        <TableHead>Title</TableHead>
                        <TableHead>Agent</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow>
                        <TableCell className="font-mono text-xs text-muted-foreground">OFF-176</TableCell>
                        <TableCell className="font-medium text-foreground">Redesign offdesk.dev with Coss UI</TableCell>
                        <TableCell className="font-mono text-xs">@odk</TableCell>
                        <TableCell><Badge variant="info" size="sm">In Progress</Badge></TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-mono text-xs text-muted-foreground">OFF-175</TableCell>
                        <TableCell className="font-medium text-foreground">Direction C2 Floating-O brand identity</TableCell>
                        <TableCell className="font-mono text-xs">@odk</TableCell>
                        <TableCell><Badge variant="success" size="sm">Done</Badge></TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-mono text-xs text-muted-foreground">OFF-173</TableCell>
                        <TableCell className="font-medium text-foreground">Migrate legacy screens to Coss UI</TableCell>
                        <TableCell className="font-mono text-xs">@odk</TableCell>
                        <TableCell><Badge variant="success" size="sm">Done</Badge></TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-mono text-xs text-muted-foreground">OFF-178</TableCell>
                        <TableCell className="font-medium text-foreground">Mobile inline approval notifications</TableCell>
                        <TableCell className="font-mono text-xs">@odk-pm</TableCell>
                        <TableCell><Badge variant="outline" size="sm">Planned</Badge></TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </Frame>
              </FramePanel>
            </TabsPanel>

            {/* Tab 3: Docs & Live Canvas */}
            <TabsPanel value="docs">
              <FramePanel className="min-h-[376px] border-white/10 bg-[#0b0b0e] p-4 sm:p-5">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                  <div className="flex flex-col gap-3 md:col-span-6">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" size="sm">OFF-175</Badge>
                      <Badge variant="secondary" size="sm">Design Doc</Badge>
                    </div>
                    <h3 className="text-base font-semibold tracking-[-0.015em] text-foreground">
                      Offdesk Brand &amp; Visual Direction
                    </h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Unified Coss UI surface grammar with Direction C2 Floating-O geometry across Desktop, iOS, Android, and Web.
                    </p>
                    <div className="flex flex-col gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Surface system</span>
                        <span className="font-mono text-foreground">Coss UI Frame / Card</span>
                      </div>
                      <Separator className="bg-white/[0.08]" />
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Brand mark</span>
                        <span className="font-mono text-foreground">C2 · Floating O</span>
                      </div>
                      <Separator className="bg-white/[0.08]" />
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Sync target</span>
                        <span className="font-mono text-foreground">Hub SQLite · E2EE</span>
                      </div>
                    </div>
                  </div>

                  <div className="md:col-span-6">
                    <Frame className="h-full border border-white/[0.08] bg-white/[0.04]">
                      <FrameHeader className="flex-row items-center justify-between px-3.5 py-2">
                        <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                          <Layers className="size-3.5 text-sky-400" />
                          Interactive Canvas
                        </span>
                        <Badge variant="success" size="sm">Live</Badge>
                      </FrameHeader>
                      <FramePanel className="flex flex-col items-center justify-center gap-4 border-white/10 bg-[#121318] p-5">
                        <div className="flex items-center gap-4">
                          <div className="flex size-16 items-center justify-center rounded-2xl border border-white/15 bg-[#16161b] shadow-md">
                            <OffdeskMiniMark size={44} />
                          </div>
                          <div className="flex size-16 items-center justify-center rounded-2xl border border-white/15 bg-white shadow-md">
                            <svg width="42" height="42" viewBox="0 0 160 160" fill="none" aria-hidden="true">
                              <g transform="translate(22 22) scale(0.725)">
                                <path d="M32 119H96A11 11 0 0 1 96 141H32A11 11 0 0 1 32 119Z" fill="#A4A4AE" />
                                <path d="M96 17A43 43 0 1 1 96 103A43 43 0 1 1 96 17ZM96 41A19 19 0 1 0 96 79A19 19 0 1 0 96 41Z" fill="#111318" fillRule="evenodd" />
                              </g>
                            </svg>
                          </div>
                        </div>
                        <div className="flex flex-wrap justify-center gap-1.5 font-mono text-[11px]">
                          <Badge variant="outline" size="sm">#FFFFFF</Badge>
                          <Badge variant="outline" size="sm">#09090B</Badge>
                          <Badge variant="outline" size="sm">radius-2xl</Badge>
                        </div>
                      </FramePanel>
                    </Frame>
                  </div>
                </div>
              </FramePanel>
            </TabsPanel>

            {/* Tab 4: Machines & Files */}
            <TabsPanel value="machines">
              <FramePanel className="flex min-h-[376px] flex-col justify-between gap-4 border-white/10 bg-[#0b0b0e] p-4 sm:p-5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {[
                    { name: "mac-studio", role: "Local Hub", os: "macOS arm64", status: "Online", tone: "success" as const },
                    { name: "linux-nas", role: "Build Node", os: "Ubuntu x64", status: "Online", tone: "success" as const },
                    { name: "gpu-workstation", role: "Agent Node", os: "Debian arm64", status: "Standby", tone: "secondary" as const },
                  ].map((m) => (
                    <Card key={m.name} className="rounded-xl border-white/10 bg-[#121318]">
                      <CardPanel className="flex flex-col gap-1.5 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground">{m.name}</span>
                          <Badge variant={m.tone} size="sm">{m.status}</Badge>
                        </div>
                        <span className="text-[11px] text-muted-foreground">{m.role} · {m.os}</span>
                      </CardPanel>
                    </Card>
                  ))}
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
                  <div className="mb-2 flex items-center justify-between text-xs font-medium text-foreground">
                    <span className="flex items-center gap-1.5">
                      <FolderGit2 className="size-3.5 text-sky-400" />
                      workspaces/offdesk · main
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">Remote Files</span>
                  </div>
                  <div className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
                    <div className="flex items-center justify-between rounded-md bg-white/[0.06] px-2.5 py-1.5 text-foreground">
                      <span className="flex items-center gap-2 truncate"><FileCode2 className="size-3.5 shrink-0 text-sky-400" /><span className="truncate">packages/app/components/ui/frame.tsx</span></span>
                      <span className="ml-2 shrink-0 text-[11px] text-emerald-400">Coss UI</span>
                    </div>
                    <div className="flex items-center justify-between rounded-md px-2.5 py-1.5">
                      <span className="flex items-center gap-2 truncate"><FileCode2 className="size-3.5 shrink-0 opacity-60" /><span className="truncate">crates/hub/src/routes/spaces.rs</span></span>
                      <span className="ml-2 shrink-0 text-[11px]">Rust Hub</span>
                    </div>
                    <div className="flex items-center justify-between rounded-md px-2.5 py-1.5">
                      <span className="flex items-center gap-2 truncate"><FileCode2 className="size-3.5 shrink-0 opacity-60" /><span className="truncate">site/src/components/HeroWorkbench.tsx</span></span>
                      <span className="ml-2 shrink-0 text-[11px]">Live</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>Outbound WebSockets · Zero open router ports</span>
                  <span className="font-mono">tmux · worktrees</span>
                </div>
              </FramePanel>
            </TabsPanel>
          </Tabs>

          <FrameFooter className="flex items-center justify-between px-4 py-2 text-[11px] text-zinc-400">
            <span>Coss UI (@base-ui/react) · Direction C2</span>
            <span className="font-mono">offdesk.dev · v0.51</span>
          </FrameFooter>
        </Frame>
      </div>
    </div>
  );
}
