"use client";

import * as React from "react";
import { Shield, Terminal, Wrench } from "lucide-react";
import { CommandBar } from "./CommandBar";
import { Badge } from "@/components/ui/badge";
import { Frame, FrameHeader, FramePanel } from "@/components/ui/frame";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";

export interface DeveloperTabsProps {
  installCmd: string;
  tunnelCmd: string;
  cliCmd: string;
  joinCmd: string;
  copyLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
  copyInstallAria: string;
  copyTunnelAria: string;
  copyCliAria: string;
  homeTitle: string;
  homeBodyHtml: string;
  homeAfterHtml: string;
  cliTitle: string;
  cliLeadHtml: string;
  cliBodyHtml: string;
  machinesTitle: string;
  machinesBodyHtml: string;
}

export function DeveloperTabs(props: DeveloperTabsProps): React.ReactElement {
  return (
    <Frame className="w-full">
      <Tabs defaultValue="install" className="gap-0">
        <FrameHeader className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList size="sm" className="grid w-full grid-cols-3 sm:flex sm:w-fit">
            <TabsTab value="install" className="gap-1.5 text-xs">
              <Terminal className="size-3.5" />
              <span className="truncate">Server &amp; Nodes</span>
            </TabsTab>
            <TabsTab value="tunnel" className="gap-1.5 text-xs">
              <Shield className="size-3.5" />
              <span className="truncate">Tunnel</span>
            </TabsTab>
            <TabsTab value="cli" className="gap-1.5 text-xs">
              <Wrench className="size-3.5" />
              <span className="truncate">CLI &amp; MCP</span>
            </TabsTab>
          </TabsList>
          <Badge variant="outline" size="sm" className="self-start font-mono sm:self-auto">
            MIT Rust Engine
          </Badge>
        </FrameHeader>

        <TabsPanel value="install">
          <FramePanel className="flex flex-col gap-4 p-5">
            <div className="flex flex-col gap-1.5">
              <h3 className="text-sm font-semibold text-foreground">Linux / macOS one-line server</h3>
              <CommandBar
                command={props.installCmd}
                copyLabel={props.copyLabel}
                copiedLabel={props.copiedLabel}
                copyFailedLabel={props.copyFailedLabel}
                ariaLabel={props.copyInstallAria}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <h3 className="text-sm font-semibold text-foreground" dangerouslySetInnerHTML={{ __html: props.machinesTitle }} />
              <p className="text-xs text-muted-foreground" dangerouslySetInnerHTML={{ __html: props.machinesBodyHtml }} />
              <CommandBar
                command={props.joinCmd}
                copyLabel={props.copyLabel}
                copiedLabel={props.copiedLabel}
                copyFailedLabel={props.copyFailedLabel}
                ariaLabel={props.copyInstallAria}
                multiline
              />
            </div>
          </FramePanel>
        </TabsPanel>

        <TabsPanel value="tunnel">
          <FramePanel className="flex flex-col gap-3 p-5">
            <h3 className="text-sm font-semibold text-foreground" dangerouslySetInnerHTML={{ __html: props.homeTitle }} />
            <p className="text-xs text-muted-foreground" dangerouslySetInnerHTML={{ __html: props.homeBodyHtml }} />
            <CommandBar
              command={props.tunnelCmd}
              copyLabel={props.copyLabel}
              copiedLabel={props.copiedLabel}
              copyFailedLabel={props.copyFailedLabel}
              ariaLabel={props.copyTunnelAria}
              multiline
            />
            <p className="text-xs text-muted-foreground" dangerouslySetInnerHTML={{ __html: props.homeAfterHtml }} />
          </FramePanel>
        </TabsPanel>

        <TabsPanel value="cli">
          <FramePanel className="flex flex-col gap-3 p-5">
            <h3 className="text-sm font-semibold text-foreground" dangerouslySetInnerHTML={{ __html: props.cliTitle }} />
            <p className="text-xs leading-relaxed text-muted-foreground" dangerouslySetInnerHTML={{ __html: props.cliLeadHtml }} />
            <CommandBar
              command={props.cliCmd}
              copyLabel={props.copyLabel}
              copiedLabel={props.copiedLabel}
              copyFailedLabel={props.copyFailedLabel}
              ariaLabel={props.copyCliAria}
              multiline
            />
            <p className="text-xs text-muted-foreground" dangerouslySetInnerHTML={{ __html: props.cliBodyHtml }} />
          </FramePanel>
        </TabsPanel>
      </Tabs>
    </Frame>
  );
}
