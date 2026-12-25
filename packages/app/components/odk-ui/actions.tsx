"use client";

import * as React from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { nativePadsSafeArea } from "@/lib/usePhoneKeyboardOpen";
import { usePageFrame } from "./layout";
import {
  ActionSheet,
  ActionSheetItem,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "./overlays";

/** Where the press was: the menu opens there on the desktop. */
export interface ActionsAt {
  x: number;
  y: number;
}

interface ActionsFrame {
  touch: boolean;
  close: () => void;
  /** The group whose choices the sheet shows in place of the actions. */
  page: string | null;
  openPage: (id: string | null) => void;
}

const ActionsContext = React.createContext<ActionsFrame | null>(null);
/** The group an action is in. */
const ActionsGroupContext = React.createContext<string | null>(null);

function useActionsFrame(): ActionsFrame {
  const frame = React.useContext(ActionsContext);
  if (!frame) throw new Error("ActionsItem belongs in an ActionsMenu");
  return frame;
}

/**
 * Everything that can be done with one thing in a list: a sheet from the bottom after a long
 * press on a phone or a foldable, a menu at the pointer after a right click (or the row's ⋯) on
 * the desktop. Fill it with `ActionsItem`s and `ActionsGroup`s once, for every end.
 */
export function ActionsMenu({
  at,
  onClose,
  title,
  description,
  testId,
  children,
}: {
  /** `null` while it is closed. */
  at: ActionsAt | null;
  onClose: () => void;
  /** What it is about, over the sheet; the desktop's menu is right at the row. */
  title: string;
  description?: string;
  testId?: string;
  children?: React.ReactNode;
}) {
  const touch = usePageFrame().density === "touch";
  const [page, setPage] = React.useState<string | null>(null);
  const open = at !== null;
  // What it showed stays while it goes away
  const shown = React.useRef({ at, title, description, children });
  if (open) shown.current = { at, title, description, children };
  // It starts on the actions each time, but doesn't flip back to them while it goes away
  const [wasOpen, setWasOpen] = React.useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setPage(null);
  }
  const frame = React.useMemo(
    () => ({ touch, close: onClose, page, openPage: setPage }),
    [touch, onClose, page],
  );
  const content = <ActionsContext.Provider value={frame}>{shown.current.children}</ActionsContext.Provider>;
  if (touch) {
    return (
      <ActionSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        title={shown.current.title}
        description={shown.current.description}
        safeArea={!nativePadsSafeArea()}
        data-testid={testId}
      >
        {content}
      </ActionSheet>
    );
  }
  const point = shown.current.at ?? { x: 0, y: 0 };
  return (
    <Menu
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <MenuPopup
        anchor={{ getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) }}
        align="start"
        sideOffset={2}
        aria-label={shown.current.title}
        data-testid={testId}
        className="min-w-[196px]"
      >
        {content}
      </MenuPopup>
    </Menu>
  );
}

/** One action: an icon and a verb. `checked` marks the choice that is on, within a group. */
export function ActionsItem({
  icon,
  children,
  destructive = false,
  checked,
  disabled = false,
  testId,
  onSelect,
}: {
  icon?: React.ReactNode;
  children: string;
  /** Deletes or ends something: goes last. */
  destructive?: boolean;
  checked?: boolean;
  disabled?: boolean;
  testId?: string;
  onSelect: () => void;
}) {
  const { touch, close, page } = useActionsFrame();
  const group = React.useContext(ActionsGroupContext);
  const run = () => {
    close();
    onSelect();
  };
  if (touch) {
    if (group !== page) return null;
    return (
      <ActionSheetItem
        data-testid={testId}
        disabled={disabled}
        destructive={destructive}
        aria-pressed={checked}
        icon={icon}
        trailing={checked ? <Check size={17} strokeWidth={2} /> : null}
        onClick={run}
        className="[&>svg]:stroke-[1.8]"
      >
        {children}
      </ActionSheetItem>
    );
  }
  return (
    <MenuItem
      data-testid={testId}
      disabled={disabled}
      variant={destructive ? "destructive" : "default"}
      aria-current={checked ? "true" : undefined}
      onClick={run}
    >
      {icon}
      <span className="min-w-0 max-w-[220px] flex-1 truncate">{children}</span>
      {checked ? <Check aria-hidden="true" className="ml-3" /> : null}
    </MenuItem>
  );
}

/**
 * Actions behind one line (移入分组): the sheet shows them in place of the others, with a way
 * back; the desktop's menu opens them beside it.
 */
export function ActionsGroup({
  icon,
  label,
  value,
  testId,
  children,
}: {
  icon?: React.ReactNode;
  label: string;
  /** What is chosen now. */
  value?: string;
  testId?: string;
  children?: React.ReactNode;
}) {
  const { locale } = useI18n();
  const id = React.useId();
  const { touch, page, openPage } = useActionsFrame();
  const inside = <ActionsGroupContext.Provider value={id}>{children}</ActionsGroupContext.Provider>;
  if (!touch) {
    return (
      <MenuSub>
        <MenuSubTrigger data-testid={testId}>
          {icon}
          <span className="min-w-0 truncate">{label}</span>
        </MenuSubTrigger>
        <MenuSubPopup className="min-w-[176px]">{inside}</MenuSubPopup>
      </MenuSub>
    );
  }
  if (page === id) {
    return (
      <>
        <ActionSheetItem
          data-testid="actions-back"
          icon={<ChevronLeft strokeWidth={1.8} />}
          onClick={() => openPage(null)}
          className="text-muted-foreground"
          aria-label={locale === "zh-CN" ? `返回，${label}` : `Back, ${label}`}
        >
          {label}
        </ActionSheetItem>
        {inside}
      </>
    );
  }
  if (page !== null) return null;
  return (
    <ActionSheetItem
      data-testid={testId}
      icon={icon}
      trailing={
        <>
          {value ? <span className="min-w-0 truncate">{value}</span> : null}
          <ChevronRight size={16} strokeWidth={1.8} className="shrink-0" />
        </>
      }
      onClick={() => openPage(id)}
      className="[&>svg]:stroke-[1.8]"
    >
      {label}
    </ActionSheetItem>
  );
}

/** A line between kinds of actions; the sheet has room enough without it. */
export function ActionsDivider() {
  return useActionsFrame().touch ? null : <MenuSeparator />;
}
