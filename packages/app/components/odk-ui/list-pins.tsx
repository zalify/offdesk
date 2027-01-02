"use client";

/** What the person keeps at hand, as pictures over a list. The catalogue is in docs/STYLEGUIDE.md. */
import * as React from "react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useMobileBackHandler } from "@/lib/mobileBackNavigation";
import {
  dragTargetIndex,
  dragTileOffset,
  moveItemInList,
  type DragTileRect,
} from "@/lib/pinnedOrder";
import { ListCount, useActionsPress, usePageFrame } from "./layout";
import { UnstyledAction } from "./patterns";

export interface ListPin {
  id: string;
  title: string;
  /** A `ListAvatar` of size `lg`. */
  picture: React.ReactNode;
  /** How many are new. */
  count?: number;
  /** For screen readers: 3 条未读. */
  countLabel?: string;
  /** What it is doing or waiting for (工作中, 等你确认): dots, or a dot, at the picture's corner, which say this. */
  status?: string;
  /** `live`: at work; `attention`: it waits for the person. */
  statusTone?: "live" | "attention";
  /** The one that is open. */
  active?: boolean;
  /** Away or asleep: its picture is faint. */
  dim?: boolean;
}

/** Something to do from the unfolded pins: 新智能体. */
export interface ListPinAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

/** With the button that unfolds them, one row. */
const FOLDED_PINS = 4;
/** How far a mouse moves before it is a drag and not a click. */
const DRAG_START_PX = 6;

/**
 * Pinned things in rows of five: a picture with its name. Folded, the first four and a button;
 * unfolded, every pin, then `others` (what could be pinned as well) and `actions`. Pins move
 * by dragging: with a mouse at any time, on touch while `sorting`, and with the arrow keys then.
 */
export function ListPins({
  testId,
  label,
  pins,
  others = [],
  actions = [],
  expanded,
  onToggle,
  onOpen,
  onOpenActions,
  onReorder,
  sorting = false,
  onSortingChange,
}: {
  /** Prefix: `<testId>`, `<testId>-<id>`, `<testId>-toggle`, `<testId>-action-<id>`. */
  testId: string;
  label: string;
  pins: readonly ListPin[];
  others?: readonly ListPin[];
  actions?: readonly ListPinAction[];
  expanded: boolean;
  onToggle: () => void;
  onOpen: (id: string) => void;
  onOpenActions?: (id: string, at: { x: number; y: number }) => void;
  /** The pins that show, in their new order. */
  onReorder?: (ids: string[]) => void;
  sorting?: boolean;
  onSortingChange?: (next: boolean) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const touch = usePageFrame().density === "touch";
  const open = expanded || sorting;
  // Nothing pinned yet: the row shows who there is instead
  const lead = pins.length > 0 ? pins : others;
  const rest = pins.length > 0 ? others : [];
  // A row that isn't full has room for what can be done: no button to unfold it for that
  const roomy = lead.length <= FOLDED_PINS && rest.length === 0;
  const folds = !roomy;
  const first = lead.slice(0, FOLDED_PINS);
  const more = open ? lead.slice(FOLDED_PINS) : [];
  const shown = [...first, ...more];
  const canSort = Boolean(onReorder) && pins.length > 1;
  const drag = usePinDrag({
    ids: shown.map((pin) => pin.id),
    enabled: canSort,
    sorting,
    onReorder,
  });
  const stopSorting = () => onSortingChange?.(false);
  useMobileBackHandler(sorting, stopSorting);
  React.useEffect(() => {
    if (!sorting) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSortingChange?.(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sorting, onSortingChange]);

  if (lead.length === 0 && actions.length === 0) return null;

  const tile = (pin: ListPin, index: number) => (
    <PinTile
      key={pin.id}
      testId={`${testId}-${pin.id}`}
      pin={pin}
      sorting={sorting}
      drag={canSort ? drag.tile(pin.id, index) : undefined}
      onOpen={() => {
        if (!drag.justDragged()) onOpen(pin.id);
      }}
      onOpenActions={onOpenActions ? (at) => onOpenActions(pin.id, at) : undefined}
      onMove={(step) => {
        const to = index + step;
        if (to < 0 || to >= shown.length) return;
        onReorder?.(moveItemInList(shown.map((p) => p.id), index, to));
      }}
    />
  );
  const toggle = sorting ? (
    <ActionTile
      testId={`${testId}-sorted`}
      label={isZh ? "完成" : "Done"}
      icon={<Check />}
      strong
      onSelect={stopSorting}
    />
  ) : folds ? (
    <ActionTile
      testId={`${testId}-toggle`}
      label={open ? (isZh ? "收起" : "Less") : isZh ? "展开" : "More"}
      icon={open ? <ChevronUp /> : <ChevronDown />}
      expanded={open}
      onSelect={onToggle}
    />
  ) : null;
  return (
    <div
      role="group"
      aria-label={label}
      data-testid={testId}
      data-sorting={sorting ? "" : undefined}
      className={cn(
        "grid shrink-0 grid-cols-5 gap-x-0.5 gap-y-1 pb-1",
        touch ? "px-2" : "px-1",
      )}
    >
      {first.map(tile)}
      {toggle}
      {more.map((pin, index) => tile(pin, FOLDED_PINS + index))}
      {open && !sorting
        ? rest.map((pin) => (
            <PinTile
              key={pin.id}
              testId={`${testId}-${pin.id}`}
              pin={pin}
              onOpen={() => onOpen(pin.id)}
              onOpenActions={onOpenActions ? (at) => onOpenActions(pin.id, at) : undefined}
            />
          ))
        : null}
      {(open || roomy) && !sorting
        ? actions.map((action) => (
            <ActionTile key={action.id} testId={`${testId}-action-${action.id}`} {...action} />
          ))
        : null}
    </div>
  );
}

const TILE =
  "relative flex min-w-0 flex-col items-center gap-1 rounded-xl pt-1.5 pb-[5px] text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const TILE_NAME = "w-full truncate px-0.5 text-tiny leading-[1.35] text-muted-foreground";

interface TileDrag {
  ref: (el: HTMLElement | null) => void;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  dragging: boolean;
  settling: boolean;
  offset: { x: number; y: number };
}

function PinTile({
  testId,
  pin,
  sorting = false,
  drag,
  onOpen,
  onOpenActions,
  onMove,
}: {
  testId: string;
  pin: ListPin;
  sorting?: boolean;
  drag?: TileDrag;
  onOpen: () => void;
  onOpenActions?: (at: { x: number; y: number }) => void;
  onMove?: (step: -1 | 1) => void;
}) {
  const { locale } = useI18n();
  const press = useActionsPress(onOpen, sorting ? undefined : onOpenActions);
  const touch = usePageFrame().density === "touch";
  const count = pin.count ?? 0;
  return (
    <div
      ref={drag?.ref}
      onPointerDownCapture={drag?.onPointerDown}
      data-dragging={drag?.dragging ? "" : undefined}
      style={
        drag && (drag.offset.x || drag.offset.y)
          ? { transform: `translate3d(${drag.offset.x}px, ${drag.offset.y}px, 0)` }
          : undefined
      }
      className={cn(
        "relative min-w-0",
        sorting && "cursor-grab touch-none",
        drag?.settling && "transition-transform duration-150 ease-out",
        drag?.dragging && "z-20 cursor-grabbing",
      )}
    >
      <UnstyledAction
        data-testid={testId}
        data-active={pin.active ? "" : undefined}
        title={pin.status ? `${pin.title} · ${pin.status}` : pin.title}
        aria-label={
          sorting
            ? locale === "zh-CN"
              ? `移动「${pin.title}」，用方向键`
              : `Move ${pin.title} with the arrow keys`
            : undefined
        }
        {...(sorting ? {} : press)}
        onDragStart={(e: React.DragEvent) => e.preventDefault()}
        onKeyDown={
          sorting
            ? (e: React.KeyboardEvent) => {
                const step =
                  e.key === "ArrowLeft" || e.key === "ArrowUp"
                    ? -1
                    : e.key === "ArrowRight" || e.key === "ArrowDown"
                      ? 1
                      : null;
                if (step === null) return;
                e.preventDefault();
                onMove?.(step);
              }
            : undefined
        }
        className={cn(
          TILE,
          "w-full select-none [-webkit-touch-callout:none]",
          sorting ? "cursor-[inherit] bg-accent" : "hover:bg-accent active:bg-accent",
          pin.active && !sorting && "bg-accent",
          drag?.dragging && "bg-card shadow-md/5 ring-1 ring-border",
        )}
      >
        <span className={cn("relative", pin.dim && !pin.active && "opacity-50")}>
          {pin.picture}
          {sorting ? null : pin.status && pin.statusTone === "attention" ? (
            <span
              className={cn(
                "absolute top-0 -right-1 size-2.5 rounded-full bg-amber-600 ring-2 dark:bg-amber-400",
                touch ? "ring-canvas" : "ring-background",
              )}
            />
          ) : count > 0 ? (
            <span
              className={cn(
                "absolute -top-1 -right-1.5 flex rounded-full ring-2",
                touch ? "ring-canvas" : "ring-background",
              )}
            >
              <ListCount quiet count={count} label={pin.countLabel} />
            </span>
          ) : pin.status ? (
            <span aria-hidden="true" className="odk-working-dots absolute top-0.5 left-full -ml-2">
              <i />
              <i />
              <i />
            </span>
          ) : null}
        </span>
        <span className={cn(TILE_NAME, pin.active && "font-medium text-foreground")}>
          {pin.title}
        </span>
        {pin.status && !sorting ? <span className="sr-only">{pin.status}</span> : null}
      </UnstyledAction>
    </div>
  );
}

function ActionTile({
  testId,
  label,
  icon,
  strong = false,
  expanded,
  onSelect,
}: {
  testId: string;
  label: string;
  icon: React.ReactNode;
  strong?: boolean;
  expanded?: boolean;
  onSelect: () => void;
}) {
  const touch = usePageFrame().density === "touch";
  return (
    <UnstyledAction
      data-testid={testId}
      aria-expanded={expanded}
      onClick={onSelect}
      className={cn(TILE, "hover:bg-accent active:bg-accent")}
    >
      <span
        className={cn(
          "flex shrink-0 items-center justify-center [&_svg]:size-5.5 [&_svg]:stroke-[1.5]",
          touch ? "h-11.5" : "h-10",
          strong ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {icon}
      </span>
      <span className={TILE_NAME}>{label}</span>
    </UnstyledAction>
  );
}

interface DragSession {
  pointerId: number;
  index: number;
  target: number;
  start: { x: number; y: number };
  rects: DragTileRect[];
  active: boolean;
  stop: () => void;
}

/** Dragging one tile over the others, which step aside; the new order counts once it is let go. */
function usePinDrag({
  ids,
  enabled,
  sorting,
  onReorder,
}: {
  ids: string[];
  enabled: boolean;
  sorting: boolean;
  onReorder?: (ids: string[]) => void;
}) {
  const tiles = React.useRef(new Map<string, HTMLElement>());
  const session = React.useRef<DragSession | null>(null);
  const draggedAt = React.useRef(0);
  const latest = React.useRef({ ids, onReorder });
  latest.current = { ids, onReorder };
  const [held, setHeld] = React.useState<{
    index: number;
    target: number;
    delta: { x: number; y: number };
    rects: DragTileRect[];
  } | null>(null);

  React.useEffect(() => () => session.current?.stop(), []);

  const start = (e: React.PointerEvent<HTMLElement>, index: number) => {
    if (!enabled || session.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    // Without `sorting` a finger scrolls the list
    if (!sorting && e.pointerType !== "mouse") return;
    const rects: DragTileRect[] = [];
    for (const id of ids) {
      const box = tiles.current.get(id)?.getBoundingClientRect();
      if (!box) return;
      rects.push({ left: box.left, top: box.top, width: box.width, height: box.height });
    }
    const order = [...ids];
    const current: DragSession = {
      pointerId: e.pointerId,
      index,
      target: index,
      start: { x: e.clientX, y: e.clientY },
      rects,
      active: false,
      stop: () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        window.removeEventListener("keydown", escape, true);
        session.current = null;
        setHeld(null);
      },
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== current.pointerId) return;
      const delta = { x: ev.clientX - current.start.x, y: ev.clientY - current.start.y };
      if (!current.active) {
        if (Math.hypot(delta.x, delta.y) < DRAG_START_PX) return;
        current.active = true;
      }
      ev.preventDefault();
      current.target = dragTargetIndex(rects, index, delta);
      setHeld({ index, target: current.target, delta, rects });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== current.pointerId) return;
      const { active, target } = current;
      current.stop();
      if (!active) return;
      draggedAt.current = Date.now();
      if (target !== index) latest.current.onReorder?.(moveItemInList(order, index, target));
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === current.pointerId) current.stop();
    };
    const escape = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !current.active) return;
      ev.stopPropagation();
      draggedAt.current = Date.now();
      current.stop();
    };
    session.current = current;
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
  };

  return {
    /** The click that ends a drag opens nothing. */
    justDragged: () => Date.now() - draggedAt.current < 250,
    tile: (id: string, index: number): TileDrag => ({
      ref: (el) => {
        if (el) tiles.current.set(id, el);
        else tiles.current.delete(id);
      },
      onPointerDown: (e) => start(e, index),
      dragging: held?.index === index,
      settling: held !== null && held.index !== index,
      offset: !held
        ? { x: 0, y: 0 }
        : held.index === index
          ? held.delta
          : dragTileOffset(held.rects, index, held.index, held.target),
    }),
  };
}
