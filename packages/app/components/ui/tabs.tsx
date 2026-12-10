import * as React from "react";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { cn } from "@/lib/cn";

/**
 * Coss UI Segmented Tabs primitive powered by `@base-ui/react/tabs`.
 */
export const Tabs = BaseTabs.Root;

export const TabsList = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof BaseTabs.List>
>(({ className, ...props }, ref) => (
  <BaseTabs.List
    ref={ref}
    className={cn(
      "inline-flex items-center gap-0.5 rounded-[9px] border border-border-outline bg-background p-[3px]",
      className,
    )}
    {...props}
  />
));
TabsList.displayName = "TabsList";

export const TabsTab = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof BaseTabs.Tab>
>(({ className, ...props }, ref) => (
  <BaseTabs.Tab
    ref={ref}
    className={cn(
      "inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-transparent px-2.5 font-sans text-[12.5px] font-medium text-foreground-secondary transition-colors",
      "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30",
      "data-[selected]:border-border-outline data-[selected]:bg-surface data-[selected]:text-foreground data-[selected]:shadow-sm",
      "aria-selected:border-border-outline aria-selected:bg-surface aria-selected:text-foreground aria-selected:shadow-sm",
      className,
    )}
    {...props}
  />
));
TabsTab.displayName = "TabsTab";

export const TabsPanel = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof BaseTabs.Panel>
>(({ className, ...props }, ref) => (
  <BaseTabs.Panel
    ref={ref}
    className={cn("min-h-0 flex-1 outline-none", className)}
    {...props}
  />
));
TabsPanel.displayName = "TabsPanel";
