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
    <Frame className="w-full shadow-sm">
      <Tabs defaultValue="chat" className="gap-0">
        {/* Top Coss Frame Header with Space Identity + Real Sliding Tabs */}
        <FrameHeader className="flex-row flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4">
          <div className="flex items-center gap-2.5">
            <OffdeskMiniMark size={20} />
            <span className="font-semibold text-sm tracking-[-0.01em] text-foreground">
              {labels.spaceName}
            </span>
            <Badge variant="success" size="sm" className="gap-1.5">
              <span className="size-1.5 rounded-full bg-success" />
              {labels.online}
            </Badge>
          </div>

          <TabsList size="sm" className="w-full max-w-full justify-start overflow-x-auto sm:w-fit sm:justify-center [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <TabsTab value="chat" className="gap-1.5">
              <MessageSquare className="size-3.5" />
              <span>{labels.tabs.chat}</span>
            </TabsTab>
            <TabsTab value="tasks" className="gap-1.5">
              <CheckSquare className="size-3.5" />
              <span>{labels.tabs.tasks}</span>
            </TabsTab>
            <TabsTab value="docs" className="gap-1.5">
              <FileText className="size-3.5" />
              <span>{labels.tabs.docs}</span>
            </TabsTab>
            <TabsTab value="machines" className="gap-1.5">
              <Server className="size-3.5" />
              <span>{labels.tabs.machines}</span>
            </TabsTab>
          </TabsList>
        </FrameHeader>

        {/* Tab 1: Agents & Chat (Real Offdesk Workbench Experience) */}
        <TabsPanel value="chat">
          <FramePanel className="overflow-hidden p-0">
            <div className="grid min-h-[372px] grid-cols-1 md:grid-cols-12">
              {/* Mini Sidebar */}
              <aside className="hidden flex-col justify-between border-r bg-sidebar p-3 md:col-span-4 md:flex">
                <div className="flex flex-col gap-3.5">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                      <span>Agents</span>
                      <Kbd>⌘K</Kbd>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center justify-between rounded-lg bg-accent px-2 py-1.5 text-xs font-medium text-foreground">
                        <span className="flex items-center gap-2">
                          <span className="relative flex size-5 items-center justify-center rounded-md bg-primary text-[10px] font-semibold text-primary-foreground">
                            O
                            <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-sidebar bg-success" />
                          </span>
                          <span>@odk</span>
                        </span>
                        <Badge variant="outline" size="sm">Claude</Badge>
                      </div>
                      <div className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs text-muted-foreground">
                        <span className="flex items-center gap-2">
                          <span className="relative flex size-5 items-center justify-center rounded-md border bg-background text-[10px] font-semibold text-foreground">
                            P
                            <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-sidebar bg-success" />
                          </span>
                          <span>@odk-pm</span>
                        </span>
                        <Badge variant="secondary" size="sm">Codex</Badge>
                      </div>
                    </div>
                  </div>

                  <Separator />

                  <div>
                    <div className="mb-1.5 px-1.5 text-[11px] font-medium text-muted-foreground">
                      Active Threads
                    </div>
                    <div className="flex flex-col gap-0.5 text-xs">
                      <div className="flex items-center gap-1.5 rounded-lg bg-accent px-2 py-1.5 font-medium text-foreground">
                        <Hash className="size-3 text-muted-foreground" />
                        <span className="truncate">v0.51.0 Multi-Platform Release</span>
                      </div>
                      <div className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-muted-foreground">
                        <Hash className="size-3 opacity-60" />
                        <span className="truncate">OFF-175 Direction C2 Brand</span>
                      </div>
                      <div className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-muted-foreground">
                        <Hash className="size-3 opacity-60" />
                        <span className="truncate">OFF-173 Coss UI Migration</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-lg border bg-background px-2.5 py-2 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1.5 font-medium text-foreground">
                    <Sparkles className="size-3.5 text-muted-foreground" />
                    Soul · Rules · Memory
                  </span>
                  <span className="font-mono text-[10px]">12 notes</span>
                </div>
              </aside>

              {/* Main Conversation & Decision Pane */}
              <div className="flex flex-col justify-between p-4 sm:p-5 md:col-span-8">
                <div className="flex flex-col gap-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                    <div className="flex items-center gap-2">
                      <span className="flex size-6 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
                        <Bot className="size-3.5" />
                      </span>
                      <span className="text-sm font-semibold text-foreground">@odk</span>
                      <Badge variant="outline" size="sm">mac-studio</Badge>
                    </div>
                    <Badge variant="secondary" size="sm">Soul · Rules · Memory</Badge>
                  </div>

                  {/* Structured Agent Steps */}
                  <div className="flex flex-col gap-2 text-xs text-muted-foreground">
                    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
                      <CheckCircle2 className="size-3.5 shrink-0 text-success-foreground" />
                      <span className="text-foreground">Merged PR #1055 (Offdesk rebrand &amp; C2 assets)</span>
                      <span className="ml-auto font-mono text-[11px]">16/16 CI</span>
                    </div>
                    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
                      <CheckCircle2 className="size-3.5 shrink-0 text-success-foreground" />
                      <span className="text-foreground">Built signed DMG, TestFlight IPA &amp; Android APK</span>
                      <span className="ml-auto font-mono text-[11px]">30 assets</span>
                    </div>
                  </div>

                  {/* Nested Coss Frame Inline Decision Card */}
                  <Frame className="mt-0.5">
                    <FramePanel className="flex flex-col gap-3 p-3.5">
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

                <div className="mt-4 flex items-center justify-between border-t pt-3 text-[11.5px] text-muted-foreground">
                  <span>Synced to Desktop, iPhone &amp; Android via local SQLite Hub</span>
                  <span className="font-mono">E2EE</span>
                </div>
              </div>
            </div>
          </FramePanel>
        </TabsPanel>

        {/* Tab 2: Tasks & Boards (Real Coss Table variant="card") */}
        <TabsPanel value="tasks">
          <FramePanel className="min-h-[372px] p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-foreground">Offdesk · Work Items</span>
                <Badge variant="secondary" size="sm">4 active</Badge>
              </div>
              <Badge variant="outline" size="sm">Hub SQLite + Cloud Sync</Badge>
            </div>
            <Frame>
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
          <FramePanel className="min-h-[372px] p-4 sm:p-5">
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
                <div className="flex flex-col gap-1.5 rounded-xl border bg-muted/40 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Surface system</span>
                    <span className="font-mono text-foreground">Coss UI Frame / Card</span>
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Brand mark</span>
                    <span className="font-mono text-foreground">C2 · Floating O</span>
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Sync target</span>
                    <span className="font-mono text-foreground">Hub SQLite · E2EE</span>
                  </div>
                </div>
              </div>

              <div className="md:col-span-6">
                <Frame className="h-full">
                  <FrameHeader className="flex-row items-center justify-between px-3.5 py-2">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <Layers className="size-3.5 text-muted-foreground" />
                      Interactive Canvas
                    </span>
                    <Badge variant="success" size="sm">Live</Badge>
                  </FrameHeader>
                  <FramePanel className="flex flex-col items-center justify-center gap-4 p-5">
                    <div className="flex items-center gap-4">
                      <div className="flex size-16 items-center justify-center rounded-2xl border bg-[#141416] shadow-sm">
                        <OffdeskMiniMark size={44} />
                      </div>
                      <div className="flex size-16 items-center justify-center rounded-2xl border bg-white shadow-xs">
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
                      <Badge variant="outline" size="sm">#111318</Badge>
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
          <FramePanel className="flex min-h-[372px] flex-col justify-between gap-4 p-4 sm:p-5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {[
                { name: "mac-studio", role: "Local Hub", os: "macOS arm64", status: "Online", tone: "success" as const },
                { name: "linux-nas", role: "Build Node", os: "Ubuntu x64", status: "Online", tone: "success" as const },
                { name: "gpu-workstation", role: "Agent Node", os: "Debian arm64", status: "Standby", tone: "secondary" as const },
              ].map((m) => (
                <Card key={m.name} className="rounded-xl">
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

            <div className="rounded-xl border bg-muted/40 p-3">
              <div className="mb-2 flex items-center justify-between text-xs font-medium text-foreground">
                <span className="flex items-center gap-1.5">
                  <FolderGit2 className="size-3.5 text-muted-foreground" />
                  workspaces/offdesk · main
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">Remote Files</span>
              </div>
              <div className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
                <div className="flex items-center justify-between rounded-md bg-background px-2.5 py-1.5 text-foreground">
                  <span className="flex items-center gap-2"><FileCode2 className="size-3.5 text-muted-foreground" />packages/app/components/ui/frame.tsx</span>
                  <span className="text-[11px] text-success-foreground">Coss UI</span>
                </div>
                <div className="flex items-center justify-between rounded-md px-2.5 py-1.5">
                  <span className="flex items-center gap-2"><FileCode2 className="size-3.5 opacity-70" />crates/hub/src/routes/spaces.rs</span>
                  <span className="text-[11px]">Rust Hub</span>
                </div>
                <div className="flex items-center justify-between rounded-md px-2.5 py-1.5">
                  <span className="flex items-center gap-2"><FileCode2 className="size-3.5 opacity-70" />site/src/components/HeroWorkbench.tsx</span>
                  <span className="text-[11px]">Live</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>Outbound WebSockets · Zero open router ports</span>
              <span className="font-mono">tmux · worktrees</span>
            </div>
          </FramePanel>
        </TabsPanel>
      </Tabs>

      <FrameFooter className="flex items-center justify-between px-4 py-2 text-[11.5px] text-muted-foreground">
        <span>Built with Coss UI (@base-ui/react)</span>
        <span className="font-mono">offdesk.dev · v0.51</span>
      </FrameFooter>
    </Frame>
  );
}
