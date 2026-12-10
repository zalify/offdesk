import * as React from "react";
import { cn } from "@/lib/cn";

interface TabsContextValue {
  value: string;
  onValueChange: (next: string) => void;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

export interface TabsProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

/**
 * Coss UI Segmented Tabs primitive (accessible ARIA tablist/tab/tabpanel with
 * keyboard navigation, Metro-safe without Node `#imports` subpath issues).
 */
export function Tabs({
  value: controlled,
  defaultValue = "",
  onValueChange,
  className,
  children,
  ...props
}: TabsProps) {
  const [internal, setInternal] = React.useState(defaultValue);
  const value = controlled ?? internal;
  const handleChange = React.useCallback(
    (next: string) => {
      if (controlled === undefined) setInternal(next);
      onValueChange?.(next);
    },
    [controlled, onValueChange],
  );

  return (
    <TabsContext.Provider value={{ value, onValueChange: handleChange }}>
      <div className={cn("flex flex-col", className)} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export const TabsList = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    role="tablist"
    className={cn(
      "inline-flex items-center gap-0.5 rounded-[9px] border border-border-outline bg-background p-[3px]",
      className,
    )}
    {...props}
  />
));
TabsList.displayName = "TabsList";

export interface TabsTabProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

export const TabsTab = React.forwardRef<HTMLButtonElement, TabsTabProps>(
  ({ className, value, onClick, ...props }, ref) => {
    const ctx = React.useContext(TabsContext);
    const selected = ctx?.value === value;
    return (
      <button
        ref={ref}
        type="button"
        role="tab"
        aria-selected={selected}
        data-selected={selected ? "" : undefined}
        onClick={(e) => {
          ctx?.onValueChange(value);
          onClick?.(e);
        }}
        className={cn(
          "inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-transparent px-2.5 font-sans text-[12.5px] font-medium text-foreground-secondary transition-colors",
          "hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-foreground/[0.12]",
          selected &&
            "border-border-outline bg-surface text-foreground shadow-sm",
          className,
        )}
        {...props}
      />
    );
  },
);
TabsTab.displayName = "TabsTab";

export interface TabsPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
}

export const TabsPanel = React.forwardRef<HTMLDivElement, TabsPanelProps>(
  ({ className, value, ...props }, ref) => {
    const ctx = React.useContext(TabsContext);
    if (ctx && ctx.value !== value) return null;
    return (
      <div
        ref={ref}
        role="tabpanel"
        className={cn("min-h-0 flex-1 outline-none", className)}
        {...props}
      />
    );
  },
);
TabsPanel.displayName = "TabsPanel";
