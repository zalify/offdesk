"use client";

import * as React from "react";
import {
  Check,
  CheckCircle2,
  CheckSquare,
  FileText,
  Hash,
  Layers,
  MessageSquare,
  Smartphone,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Frame, FrameFooter, FrameHeader, FramePanel } from "@/components/ui/frame";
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
  chatMsg1: string;
  chatMsg1Tag: string;
  chatMsg2: string;
  chatMsg2Tag: string;
  sidebarSpaces: string;
  sidebarTeammates: string;
  roleProduct: string;
  roleDesign: string;
  roleEng: string;
  tasksHeader: string;
  task1: string;
  task2: string;
  task3: string;
  task4: string;
  docTitle: string;
  docSummary: string;
  canvasTitle: string;
  mobileTitle: string;
  mobileCardTitle: string;
  mobileCardHint: string;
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
  const [mobileApproved, setMobileApproved] = React.useState(false);

  return (
    <div className="relative w-full">
      {/* Soft warm atmospheric glow behind the Notion/Slack Light Coss UI Frame */}
      <div
        aria-hidden="true"
        className="hero-prism pointer-events-none absolute -inset-x-6 -top-6 -bottom-6 rounded-[28px] opacity-65"
      />

      {/* Authentic Light-first (Dark-adaptive) Coss UI Frame */}
      <Frame className="relative w-full border bg-muted/80 p-1.5 shadow-[0_24px_64px_-20px_rgba(15,17,21,0.14)] dark:shadow-[0_28px_72px_-18px_rgba(0,0,0,0.55)]">
        <Tabs defaultValue="chat" className="gap-0">
          {/* Header: Space title + online badge + symmetrical 2x2 mobile / inline desktop Coss Tabs */}
          <FrameHeader className="flex flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
            <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-2.5">
              <div className="flex items-center gap-2">
                <OffdeskMiniMark size={20} />
                <span className="font-semibold text-sm tracking-[-0.01em] text-foreground">
                  {labels.spaceName}
                </span>
              </div>
              <Badge variant="success" size="sm" className="gap-1.5">
                <span className="size-1.5 rounded-full bg-success" />
                {labels.online}
              </Badge>
            </div>

            <TabsList
              size="sm"
              className="grid w-full grid-cols-2 gap-0.5 sm:flex sm:w-fit"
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
                <Smartphone className="size-3.5" />
                <span className="truncate">{labels.tabs.machines}</span>
              </TabsTab>
            </TabsList>
          </FrameHeader>

          {/* Tab 1: Team Chat (Slack + Notion warmth) */}
          <TabsPanel value="chat">
            <FramePanel className="overflow-hidden p-0">
              <div className="grid min-h-[372px] grid-cols-1 md:grid-cols-12">
                {/* Clean Light Workspace Sidebar */}
                <aside className="hidden flex-col justify-between border-r bg-sidebar p-3.5 md:col-span-4 md:flex">
                  <div className="flex flex-col gap-4">
                    <div>
                      <div className="mb-1.5 px-2 text-[11px] font-medium text-muted-foreground">
                        {labels.sidebarSpaces}
                      </div>
                      <div className="flex flex-col gap-0.5 text-xs">
                        <div className="flex items-center gap-2 rounded-lg bg-accent px-2.5 py-1.5 font-medium text-foreground">
                          <Hash className="size-3.5 text-muted-foreground" />
                          <span>{labels.spaceName}</span>
                        </div>
                        <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-muted-foreground">
                          <Hash className="size-3.5 opacity-60" />
                          <span>Design Studio</span>
                        </div>
                        <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-muted-foreground">
                          <Hash className="size-3.5 opacity-60" />
                          <span>Weekly Ops</span>
                        </div>
                      </div>
                    </div>

                    <Separator />

                    <div>
                      <div className="mb-1.5 px-2 text-[11px] font-medium text-muted-foreground">
                        {labels.sidebarTeammates}
                      </div>
                      <div className="flex flex-col gap-1">
                        {[
                          { name: "Maya", initial: "M", role: labels.roleProduct, tone: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300", active: true },
                          { name: "Mia", initial: "M", role: labels.roleDesign, tone: "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300", active: false },
                          { name: "Alex", initial: "A", role: labels.roleEng, tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300", active: false },
                        ].map((m) => (
                          <div
                            key={m.name}
                            className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-xs ${
                              m.active ? "bg-accent font-medium text-foreground" : "text-muted-foreground"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <span className={`relative flex size-5 items-center justify-center rounded-full text-[10px] font-semibold ${m.tone}`}>
                                {m.initial}
                                <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-sidebar bg-success" />
                              </span>
                              <span>{m.name}</span>
                            </span>
                            <Badge variant="outline" size="sm">{m.role}</Badge>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-lg border bg-background px-2.5 py-2 text-[11px] text-muted-foreground">
                    <span className="flex items-center gap-1.5 font-medium text-foreground">
                      <Sparkles className="size-3.5 text-amber-500" />
                      Role · Rules · Memory
                    </span>
                    <span>Synced</span>
                  </div>
                </aside>

                {/* Main Conversation Pane */}
                <div className="flex flex-col justify-between p-4 sm:p-5 md:col-span-8">
                  <div className="flex flex-col gap-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex size-7 items-center justify-center rounded-full bg-amber-100 text-xs font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                          M
                        </span>
                        <div className="flex flex-col">
                          <span className="text-sm font-semibold text-foreground">Maya</span>
                          <span className="text-[11px] text-muted-foreground">{labels.roleProduct} · {labels.spaceName}</span>
                        </div>
                      </div>
                      <Badge variant="secondary" size="sm">AI Teammate</Badge>
                    </div>

                    {/* Clean Human Update Messages */}
                    <div className="flex flex-col gap-2.5 text-[13px]">
                      <div className="flex items-start gap-2.5 rounded-xl border bg-sidebar/60 px-3.5 py-2.5">
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-foreground" />
                        <div className="min-w-0 flex-1 text-foreground">{labels.chatMsg1}</div>
                        <Badge variant="outline" size="sm" className="shrink-0">{labels.chatMsg1Tag}</Badge>
                      </div>
                      <div className="flex items-start gap-2.5 rounded-xl border bg-sidebar/60 px-3.5 py-2.5">
                        <Layers className="mt-0.5 size-4 shrink-0 text-info-foreground" />
                        <div className="min-w-0 flex-1 text-foreground">{labels.chatMsg2}</div>
                        <Badge variant="info" size="sm" className="shrink-0">{labels.chatMsg2Tag}</Badge>
                      </div>
                    </div>

                    {/* Interactive Nested Coss Frame Decision Card */}
                    <Frame className="mt-0.5">
                      <FramePanel className="flex flex-col gap-3 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-col gap-1">
                            <span className="text-[13.5px] font-semibold text-foreground">
                              {labels.approvePrompt}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {labels.approveHint}
                            </span>
                          </div>
                          {decision === "pending" && <Badge variant="warning" size="sm">Waiting</Badge>}
                          {decision === "approved" && <Badge variant="success" size="sm">Done</Badge>}
                          {decision === "held" && <Badge variant="outline" size="sm">Draft</Badge>}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant={decision === "approved" ? "secondary" : "default"}
                            onClick={() => setDecision("approved")}
                          >
                            {decision === "approved" && <Check className="size-3.5" />}
                            <span>{decision === "approved" ? labels.approvedBtn : labels.approveBtn}</span>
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

                  <div className="mt-4 flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                    <span>Synced across Mac, iPhone, Android &amp; Web</span>
                    <span>Private on your computer</span>
                  </div>
                </div>
              </div>
            </FramePanel>
          </TabsPanel>

          {/* Tab 2: Tasks (Notion-style clean Coss Table) */}
          <TabsPanel value="tasks">
            <FramePanel className="min-h-[372px] p-4 sm:p-5">
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{labels.tasksHeader}</span>
                  <Badge variant="secondary" size="sm">4</Badge>
                </div>
                <Badge variant="outline" size="sm">Updated just now</Badge>
              </div>
              <Frame>
                <Table variant="card">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Task</TableHead>
                      <TableHead>Owner</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell className="font-medium text-foreground">{labels.task1}</TableCell>
                      <TableCell className="text-muted-foreground">Maya · {labels.roleProduct}</TableCell>
                      <TableCell><Badge variant="info" size="sm">In Progress</Badge></TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium text-foreground">{labels.task2}</TableCell>
                      <TableCell className="text-muted-foreground">Mia · {labels.roleDesign}</TableCell>
                      <TableCell><Badge variant="warning" size="sm">In Review</Badge></TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium text-foreground">{labels.task3}</TableCell>
                      <TableCell className="text-muted-foreground">Maya · {labels.roleProduct}</TableCell>
                      <TableCell><Badge variant="success" size="sm">Done</Badge></TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium text-foreground">{labels.task4}</TableCell>
                      <TableCell className="text-muted-foreground">Alex · {labels.roleEng}</TableCell>
                      <TableCell><Badge variant="outline" size="sm">Next up</Badge></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </Frame>
            </FramePanel>
          </TabsPanel>

          {/* Tab 3: Docs & Visual Canvas */}
          <TabsPanel value="docs">
            <FramePanel className="min-h-[372px] p-4 sm:p-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="flex flex-col gap-3 md:col-span-6">
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" size="sm">{labels.spaceName}</Badge>
                    <Badge variant="outline" size="sm">Shared Doc</Badge>
                  </div>
                  <h3 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
                    {labels.docTitle}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {labels.docSummary}
                  </p>
                  <div className="flex flex-col gap-2 rounded-xl border bg-sidebar/70 p-3.5 text-xs">
                    <div className="flex items-center gap-2 text-foreground">
                      <CheckCircle2 className="size-3.5 text-success-foreground" />
                      <span>{labels.task1}</span>
                    </div>
                    <div className="flex items-center gap-2 text-foreground">
                      <CheckCircle2 className="size-3.5 text-success-foreground" />
                      <span>{labels.task3}</span>
                    </div>
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <span className="size-3.5 rounded-full border border-input" />
                      <span>{labels.task4}</span>
                    </div>
                  </div>
                </div>

                <div className="md:col-span-6">
                  <Frame className="h-full">
                    <FrameHeader className="flex-row items-center justify-between px-3.5 py-2">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                        <Layers className="size-3.5 text-muted-foreground" />
                        {labels.canvasTitle}
                      </span>
                      <Badge variant="success" size="sm">Live</Badge>
                    </FrameHeader>
                    <FramePanel className="flex flex-col items-center justify-center gap-4 p-5">
                      <div className="grid w-full grid-cols-2 gap-3">
                        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border bg-sidebar/70 p-4">
                          <OffdeskMiniMark size={38} />
                          <span className="text-[11px] font-medium text-foreground">App Icon</span>
                        </div>
                        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border bg-background p-4 shadow-xs/5">
                          <div className="flex gap-1.5">
                            <span className="size-5 rounded-full bg-amber-200" />
                            <span className="size-5 rounded-full bg-sky-200" />
                            <span className="size-5 rounded-full bg-emerald-200" />
                          </div>
                          <span className="text-[11px] font-medium text-foreground">Calm Palette</span>
                        </div>
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        Updated by Mia · Interactive canvas preview
                      </span>
                    </FramePanel>
                  </Frame>
                </div>
              </div>
            </FramePanel>
          </TabsPanel>

          {/* Tab 4: On the Go (Phone Sync Experience) */}
          <TabsPanel value="machines">
            <FramePanel className="min-h-[372px] p-4 sm:p-6">
              <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-12">
                <div className="flex flex-col gap-3 md:col-span-6">
                  <Badge variant="success" size="sm" className="self-start gap-1.5">
                    <span className="size-1.5 rounded-full bg-success" />
                    {labels.mobileTitle}
                  </Badge>
                  <h3 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
                    {labels.mobileCardTitle}
                  </h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {labels.docSummary}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Badge variant="outline" size="sm">iPhone &amp; iPad</Badge>
                    <Badge variant="outline" size="sm">Android</Badge>
                    <Badge variant="secondary" size="sm">End-to-End Encrypted</Badge>
                  </div>
                </div>

                <div className="flex justify-center md:col-span-6">
                  <div className="w-full max-w-[270px] rounded-[24px] border bg-sidebar p-2.5 shadow-md">
                    <div className="flex flex-col gap-3 rounded-[18px] border bg-background p-3.5">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                          <OffdeskMiniMark size={16} />
                          Offdesk
                        </span>
                        <span>9:41</span>
                      </div>
                      <div className="rounded-xl border bg-sidebar/70 p-3">
                        <div className="text-xs font-semibold text-foreground">
                          {labels.mobileCardTitle}
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          {labels.mobileCardHint}
                        </div>
                        <div className="mt-3 flex gap-1.5">
                          <Button
                            size="xs"
                            variant={mobileApproved ? "secondary" : "default"}
                            onClick={() => setMobileApproved(!mobileApproved)}
                          >
                            {mobileApproved && <Check className="size-3" />}
                            <span>{mobileApproved ? labels.approvedBtn : labels.approveBtn}</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </FramePanel>
          </TabsPanel>
        </Tabs>

        <FrameFooter className="flex items-center justify-between px-4 py-2 text-[11.5px] text-muted-foreground">
          <span>Offdesk Workspace · Mac, iPhone, Android &amp; Web</span>
          <span>Private &amp; Local-First</span>
        </FrameFooter>
      </Frame>
    </div>
  );
}
