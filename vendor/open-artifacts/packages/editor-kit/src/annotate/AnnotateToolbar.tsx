/**
 * The annotation toolbar: floats at the bottom centre of the surface while comment mode is on.
 *
 *   Comment | Pen | Shapes ▾ | Text | colour ▾ | width ▾ | Undo | Redo | Clear | Write comment | Close
 *
 * What shows follows what is under way:
 *
 * - With the comment pick in hand and nothing drawn: the tools and Close.
 * - With a drawing tool in hand, or marks drawn: the ink colour and the line width too (so ink is chosen before the
 *   first mark), and "Write comment".
 * - While there is anything to undo or redo (after Clear all too): Undo, Redo and Clear all.
 *
 * On a narrow surface the tools fold into one menu, then the colour and the width join them (toolbar-layout.ts). It
 * fades while a press draws (and takes no presses then, nor keys unless focus is in it), is one Tab stop whose
 * controls the arrows step through (use-toolbar.tsx), and asks before marks that are not posted are dropped. Its menus
 * open above it. Groups are set apart by the gap only.
 *
 * Keys with focus on it act as on the artifact, except those it uses itself (Left, Right, Home, End, Tab, Enter and
 * Space on a control, Up and Down on a menu button): the tool letters, undo and redo, Delete, Up and Down on the
 * selected mark, and Escape (a menu open: only the menu closes).
 */

import { ArrowRight, ArrowUpRight, Check, ChevronRight, Circle, MessageSquarePlus, Minus, PenLine, Redo2, Square, Trash2, Type, Undo2, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button, cn, MENU_ITEM, Menu, MenuPopup, panelClass, panelVars, Tooltip, useCdsRoot } from '../collab/cds/cds.tsx';
import { useLayerMenu } from '../collab/cds/comment-card.tsx';
import { CommentsLayer } from '../collab/cds/layer.tsx';
import type { CommentsController } from '../collab/comments.ts';
import { deepActive, enterToolbar, leaveToolbar, rememberCameFrom } from './toolbar-focus.ts';
import { f6EntersToolbar, routeToolbarKey } from './toolbar-keys.ts';
import { isApplePlatform, MOD, SHIFT } from '../keys.ts';
import { blockTrackpadZoom, passToolbarPinches } from '../wheel-zoom.ts';
import { TOOL_KEYS, type AnnotateController } from './controller.ts';
import { historyReport } from './model.ts';
import type { AnnotateShape, AnnotateToolName } from './surface.ts';
import { useToolbarLayout, useToolbarNavigation } from './use-toolbar.tsx';
import { ANNOTATE_COLORS, ANNOTATE_WIDTHS } from './types.ts';
import { annotateWord, type AnnotateWord } from './words.ts';

/** A step stamp's icon: a circled 1, drawn as lucide draws its icons (24 box, round caps and joins). */
function StepIcon({ size = 24, strokeWidth = 2 }: { size?: number; strokeWidth?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="m10 9.5 2.5-1.5v8" />
    </svg>
  );
}

type Glyph = LucideIcon | typeof StepIcon;
const TOOL_ICONS: Record<AnnotateToolName, Glyph> = { pick: MessageSquarePlus, pen: PenLine, line: Minus, arrow: ArrowUpRight, rect: Square, ellipse: Circle, step: StepIcon, text: Type };
/** The Shapes menu, in its order. */
const SHAPE_ORDER: readonly AnnotateShape[] = ['line', 'arrow', 'rect', 'ellipse', 'step'];
/** Every tool, as the folded tool menu lists them. */
const TOOL_ORDER: readonly AnnotateToolName[] = ['pick', 'pen', ...SHAPE_ORDER, 'text'];
const COLOR_WORDS: readonly AnnotateWord[] = ['red', 'orange', 'blue', 'green', 'black', 'white'];
const WIDTH_WORDS: readonly AnnotateWord[] = ['thin', 'medium', 'thick', 'extraThick'];
/** Keys that act on the selected mark which the toolbar's own navigation does not use (Left and Right step in it). */
const MARK_KEYS = new Set(['Delete', 'Backspace', 'ArrowUp', 'ArrowDown']);
/** Inside these the keys are their own. */
const OWN_KEYS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** Tooltips: after 350ms, 5px from the control, 232px at the widest. */
const TIP = { delay: 350, sideOffset: 5, maxWidth: 232 } as const;

/** Icons are 20px, as the design system's medium size. */
const icon = (Shape: Glyph): ReactElement => <Shape size={20} strokeWidth={1.6} aria-hidden="true" />;

export interface AnnotateToolbarProps<A> {
  comments: CommentsController<A>;
  /** Keep the view still where the toolbar covers a fixed picture, such as a film frame. */
  fixedPicture?: boolean;
  /** Classes of its seat (default: across the bottom of the nearest positioned parent, 16px up, 10px in). */
  className?: string;
}

/** The annotation toolbar of an editor whose comments have an annotate surface; nothing otherwise. */
export function AnnotateToolbar<A>({ comments, className, fixedPicture }: AnnotateToolbarProps<A>): ReactNode {
  const annotate = comments.annotate;
  const on = comments.store((s) => s.on);
  const available = comments.store((s) => s.available);
  if (!annotate || !on || !available || !comments.canComment()) return null;
  return (
    <CommentsLayer
      className={className ?? 'pointer-events-none absolute inset-x-[10px] bottom-4 z-[5] flex justify-center'}
      mark="data-annotate-toolbar"
      onEscape={() => {
        if (annotate.escape()) return true;
        annotate.requestClose();
        return true;
      }}
    >
      <ToolbarBody comments={comments} annotate={annotate} fixedPicture={fixedPicture} />
    </CommentsLayer>
  );
}

/**
 * A key the editor keeps (a film's R) pressed on the toolbar: the comments layer keeps its keys from the page, so it is
 * handed on from outside the layer.
 */
function passOn(event: KeyboardEvent<HTMLElement>): void {
  const root = event.currentTarget.getRootNode();
  const host = root instanceof ShadowRoot ? root.host : null;
  const from = host?.parentElement;
  if (!from) return;
  const view = from.ownerDocument.defaultView;
  if (!view) return;
  const { key, code, location, repeat, ctrlKey, shiftKey, altKey, metaKey } = event;
  from.dispatchEvent(new view.KeyboardEvent('keydown', { key, code, location, repeat, ctrlKey, shiftKey, altKey, metaKey, bubbles: true, cancelable: true, composed: true }));
}

function ToolbarBody<A>({ comments, annotate, fixedPicture }: AnnotateToolbarProps<A> & { annotate: AnnotateController<A> }): ReactNode {
  const { dark } = useCdsRoot();
  const tool = annotate.store((s) => s.tool);
  const shape = annotate.store((s) => s.shape);
  const color = annotate.store((s) => s.color);
  const width = annotate.store((s) => s.width);
  const gesture = annotate.store((s) => s.gesture);
  const confirm = annotate.store((s) => s.confirm);
  annotate.store((s) => s.text);
  const report = historyReport(annotate.store((s) => s.history));
  // A label being typed counts as a mark: Undo drops it, Clear all clears it.
  const pending = annotate.labelPending();
  // Marks in another space (another slide) still wait: the tools show what to do with them.
  const marked = report.count > 0 || pending;
  const history = marked || report.canUndo || report.canRedo;
  const drawing = tool !== 'pick' || history;
  const { container, bar, row, layout } = useToolbarLayout(`${drawing}:${history}`);
  const navigate = useToolbarNavigation(bar);
  useEffect(() => {
    if (!bar.current) return;
    return fixedPicture ? blockTrackpadZoom(bar.current) : passToolbarPinches(bar.current);
  }, [bar, fixedPicture]);
  useF6(bar, comments);
  const [focusInside, setFocusInside] = useState(false);
  const ready = annotate.ready();
  const minimal = layout === 'minimal' && drawing;
  const reserved = (letter: string): boolean => annotate.reserved(letter);
  /** A tool's letter, unless the editor keeps it. */
  const letterOf = (name: AnnotateToolName): string | undefined => {
    const letter = Object.keys(TOOL_KEYS).find((key) => TOOL_KEYS[key] === name);
    return letter && !reserved(letter) ? letter.toUpperCase() : undefined;
  };
  /** Takes a tool, or puts it down when it is in hand. */
  const toggle = (next: AnnotateToolName): void => annotate.setTool(next === tool && next !== 'pick' ? 'pick' : next);
  const toolName = (name: AnnotateToolName): string => annotateWord(name);
  const colorName = (c: string): string => {
    const at = (ANNOTATE_COLORS as readonly string[]).indexOf(c);
    return at >= 0 ? annotateWord(COLOR_WORDS[at]!) : c;
  };
  const widthName = (w: number): string => {
    const at = (ANNOTATE_WIDTHS as readonly number[]).indexOf(w);
    return at >= 0 ? annotateWord(WIDTH_WORDS[at]!) : String(w);
  };
  const shapeArmed = tool !== 'pick' && tool !== 'pen' && tool !== 'text';
  const nothingHere = annotate.marks().length === 0;

  const colorRows = ANNOTATE_COLORS.map((each) => ({ value: each, label: colorName(each), leading: <Swatch color={each} dark={dark} /> }));
  const widthRows = ANNOTATE_WIDTHS.map((each) => ({ value: String(each), label: widthName(each), leading: <Weight width={each} /> }));

  return (
    <div ref={container} className="flex w-full min-w-0 flex-col items-center gap-sm" style={{ pointerEvents: 'none' }}>
      {confirm ? <DiscardQuestion comments={comments} annotate={annotate} /> : null}
      <div
        ref={bar}
        role="toolbar"
        aria-label={annotateWord('toolbar')}
        data-annotate-tools=""
        data-layout={layout}
        data-gesture={gesture || undefined}
        // Faded while a press draws: it takes no presses, and no keys unless focus is already in it.
        inert={gesture && !focusInside}
        className={cn(panelClass(true), 'flex w-fit max-w-full outline-none motion-reduce:transition-none')}
        style={{ ...panelVars(dark), pointerEvents: gesture ? 'none' : 'auto', opacity: gesture ? 0 : 1 }}
        onFocus={(event) => {
          setFocusInside(true);
          // Where the keyboard came from, for F6 to go back to.
          const from = event.relatedTarget;
          if (from instanceof HTMLElement && !event.currentTarget.contains(from)) rememberCameFrom(event.currentTarget, from);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusInside(false);
        }}
        onKeyDown={(event) => {
          const mod = isApplePlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
          const route = routeToolbarKey(event.nativeEvent, mod);
          // A key an input method composes with is its own.
          if (route === 'composing') return;
          // The tools' keys work here too (the layer keeps keys from the editor): letters, undo and redo.
          if (route === 'letter') {
            if (!mod && annotate.reserved(event.key, event.code)) {
              event.preventDefault();
              passOn(event);
              return;
            }
            if (annotate.key({ key: event.key, code: event.code, meta: mod, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat })) event.preventDefault();
            return;
          }
          if (route === 'leave') {
            // Back to where the keyboard came from (the artifact, by default).
            event.preventDefault();
            leaveToolbar(event.currentTarget);
            return;
          }
          navigate(event);
          // The keys that act on marks and that the toolbar and its controls leave alone (a menu button opens its menu
          // with Up and Down): they act on the selected mark as they do on the artifact.
          if (event.defaultPrevented || !MARK_KEYS.has(event.key) || (event.target instanceof Element && event.target.closest(OWN_KEYS))) return;
          if (annotate.key({ key: event.key, code: event.code, meta: mod, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat })) event.preventDefault();
        }}
      >
        <div ref={row} className="flex w-max items-center gap-1">
          {layout === 'full' ? (
            <div role="group" aria-label={annotateWord('tools')} data-annotate-tool-group="" className="flex items-center gap-1">
              <ToolButton label={toolName('pick')} detail={annotateWord(annotate.surface.areas === false ? 'pickDetailNoArea' : 'pickDetail')} shortcut={letterOf('pick')} pressed={tool === 'pick'} disabled={!ready} onClick={() => annotate.setTool('pick')}>
                {icon(TOOL_ICONS.pick)}
              </ToolButton>
              <ToolButton label={toolName('pen')} shortcut={letterOf('pen')} pressed={tool === 'pen'} disabled={!ready} onClick={() => toggle('pen')}>
                {icon(TOOL_ICONS.pen)}
              </ToolButton>
              <ToolMenu label={annotateWord('shapes')} current={toolName(shape)} glyph={icon(TOOL_ICONS[shape])} pressed={shapeArmed} disabled={!ready} name="shapes">
                <ToolRows tools={SHAPE_ORDER} tool={tool} letterOf={letterOf} onPick={toggle} />
              </ToolMenu>
              <ToolButton label={toolName('text')} shortcut={letterOf('text')} pressed={tool === 'text'} disabled={!ready} onClick={() => toggle('text')}>
                {icon(TOOL_ICONS.text)}
              </ToolButton>
            </div>
          ) : (
            <ToolMenu label={annotateWord('tool')} current={toolName(tool)} glyph={icon(TOOL_ICONS[tool])} pressed disabled={!ready} name="tool">
              <ToolRows tools={TOOL_ORDER} tool={tool} letterOf={letterOf} onPick={toggle} />
              {minimal ? (
                <>
                  <Menu.Separator className="mx-1 my-1 h-px bg-border" />
                  <Submenu label={annotateWord('color')} hint={colorName(color)} leading={<Swatch color={color} dark={dark} />} rows={colorRows} value={color} onPick={(value) => annotate.setColor(value)} />
                  <Submenu label={annotateWord('width')} hint={widthName(width)} leading={<Weight width={width} />} rows={widthRows} value={String(width)} onPick={(value) => annotate.setWidth(Number(value))} />
                </>
              ) : null}
            </ToolMenu>
          )}
          {drawing && !minimal ? (
            <>
              <ToolMenu label={annotateWord('color')} current={colorName(color)} glyph={<Slot><Swatch color={color} dark={dark} /></Slot>} name="color">
                <ChoiceRows rows={colorRows} value={color} onPick={(value) => annotate.setColor(value)} />
              </ToolMenu>
              <ToolMenu label={annotateWord('width')} current={widthName(width)} glyph={<Slot><Weight width={width} /></Slot>} name="width">
                <ChoiceRows rows={widthRows} value={String(width)} onPick={(value) => annotate.setWidth(Number(value))} />
              </ToolMenu>
            </>
          ) : null}
          {drawing && history ? (
            <>
              <ToolButton label={annotateWord('undo')} shortcut={`${MOD}Z`} disabledReason={report.canUndo || pending ? undefined : annotateWord('nothingToUndo')} onClick={() => annotate.undo()}>
                {icon(Undo2)}
              </ToolButton>
              <ToolButton label={annotateWord('redo')} shortcut={`${SHIFT}${MOD}Z`} disabledReason={report.canRedo && !pending ? undefined : annotateWord('nothingToRedo')} onClick={() => annotate.redo()}>
                {icon(Redo2)}
              </ToolButton>
              <ToolButton label={annotateWord('clear')} disabledReason={marked ? undefined : annotateWord('nothingToClear')} onClick={() => annotate.clear()}>
                {icon(Trash2)}
              </ToolButton>
            </>
          ) : null}
          {drawing ? (
            <WriteButton
              iconOnly={layout === 'minimal'}
              disabledReason={nothingHere && !pending ? annotateWord('nothingToWrite') : undefined}
              onClick={() => annotate.writeComment()}
            />
          ) : null}
          <ToolButton label={annotateWord('close')} onClick={() => annotate.requestClose()}>
            {icon(X)}
          </ToolButton>
        </div>
      </div>
    </div>
  );
}

/**
 * F6 the editor leaves alone puts the keyboard on the toolbar (its own F6, where it has one, reaches the bar the toolbar
 * stands in for): the key goes from the artifact to its tools, as it does to the bottom bar outside comment mode.
 * Returns where the keyboard came from, which F6 on the toolbar goes back to.
 */
function useF6<A>(bar: RefObject<HTMLDivElement | null>, comments: CommentsController<A>): void {
  // The new comment's composer closed (Escape, Mark) with the keyboard left nowhere: back to the tools.
  useEffect(
    () =>
      comments.store.subscribe((next, prev) => {
        // Not after a post (the posted comment's card opens: `active`).
        if (prev.draft === null || next.draft !== null || next.active !== null || !next.on) return;
        const toolbar = bar.current;
        const view = toolbar?.ownerDocument.defaultView;
        if (!toolbar || !view) return;
        // The composer may stay through its closing transition with the field focused: wait (up to a second) until
        // the focus leaves it, and take it only if nothing else did.
        const field = deepActive(toolbar.ownerDocument);
        let frames = 60;
        // A press anywhere, or a new comment begun, decides where the focus goes instead.
        let pressed = false;
        const onPress = (): void => {
          pressed = true;
        };
        view.addEventListener('pointerdown', onPress, { capture: true, once: true });
        const check = (): void => {
          const state = comments.store.getState();
          const now = toolbar.isConnected && !pressed && state.on && state.draft === null && state.active === null ? deepActive(toolbar.ownerDocument) : undefined;
          if (now === undefined) return void view.removeEventListener('pointerdown', onPress, { capture: true });
          if (now === field && field?.isConnected && frames-- > 0) return void view.requestAnimationFrame(check);
          view.removeEventListener('pointerdown', onPress, { capture: true });
          if (now === null) enterToolbar(toolbar);
        };
        view.requestAnimationFrame(check);
      }),
    [bar, comments],
  );
  useEffect(() => {
    const view = bar.current?.ownerDocument.defaultView;
    if (!view) return;
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (!f6EntersToolbar(event)) return;
      const toolbar = bar.current;
      if (!toolbar || toolbar.inert) return;
      if (enterToolbar(toolbar)) event.preventDefault();
    };
    // Bubbling, after the editor's own keys: the editor's F6 goes first.
    view.addEventListener('keydown', onKey);
    return () => view.removeEventListener('keydown', onKey);
  }, [bar]);
}





/** A tooltip's words: its name (and a longer line), or with the control off only why. */
function tipOf(label: string, detail: string | undefined, reason: string | undefined): ReactNode {
  if (reason) return reason;
  if (!detail) return label;
  return (
    <>
      <span className="block">{label}</span>
      <span className="block text-[calc(0.71875rem*var(--cds-rem-scale,1))] text-muted">{detail}</span>
    </>
  );
}

/**
 * An icon button with a tooltip (its name, a longer line, its key). `disabledReason`: it does nothing and its tooltip
 * says only why (it stays focusable, so the reason can be read).
 */
function ToolButton({
  label,
  detail,
  shortcut,
  pressed,
  disabled = false,
  disabledReason,
  onClick,
  children,
}: {
  label: string;
  detail?: string | undefined;
  shortcut?: string | undefined;
  pressed?: boolean;
  disabled?: boolean;
  disabledReason?: string | undefined;
  onClick(): void;
  children: ReactNode;
}): ReactNode {
  const off = disabled || disabledReason !== undefined;
  return (
    <Tooltip content={tipOf(label, detail, disabledReason)} shortcut={disabledReason ? undefined : shortcut} multiline={Boolean(detail && !disabledReason)} {...TIP}>
      <Button
        variant="ghost"
        iconOnly
        tooltip={false}
        aria-label={label}
        aria-pressed={pressed}
        aria-disabled={off || undefined}
        aria-description={disabledReason}
        data-annotate-button=""
        className={cn('shrink-0', off && 'opacity-disabled')}
        onClick={() => {
          if (!off) onClick();
        }}
        icon={<span className="inline-flex">{children}</span>}
      />
    </Tooltip>
  );
}

/**
 * "Write comment": the toolbar's primary action, an arrow alone on the narrowest surface. Pressed with the comment
 * already open (after more marks), it takes the new marks in and puts focus back in the comment's field, so the keys
 * typed next are words, not tool keys.
 */
function WriteButton({ iconOnly, disabledReason, onClick }: { iconOnly: boolean; disabledReason: string | undefined; onClick(): void }): ReactNode {
  const label = annotateWord('write');
  const off = disabledReason !== undefined;
  const tip = disabledReason ?? (iconOnly ? label : undefined);
  return (
    <Tooltip content={tip} {...TIP}>
      <Button
        variant="primary"
        data-annotate-write=""
        data-annotate-button=""
        iconOnly={iconOnly}
        tooltip={false}
        aria-label={iconOnly ? label : undefined}
        aria-disabled={off || undefined}
        aria-description={disabledReason}
        icon={iconOnly ? icon(ArrowRight) : undefined}
        onClick={() => {
          if (!off) onClick();
        }}
        className={cn('shrink-0', disabledReason !== undefined && 'opacity-disabled')}
      >
        {iconOnly ? null : label}
      </Button>
    </Tooltip>
  );
}

/** A 20px box a control's picture sits in. */
function Slot({ children }: { children: ReactNode }): ReactNode {
  return <span className="flex size-5 shrink-0 items-center justify-center">{children}</span>;
}

/**
 * A menu button of the toolbar: its icon shows the current choice (`current`, also its accessible description). Its
 * menu opens above it, from its start edge.
 */
function ToolMenu({ label, current, glyph, pressed, disabled = false, name, children }: { label: string; current?: string; glyph: ReactElement; pressed?: boolean; disabled?: boolean; name: string; children: ReactNode }): ReactNode {
  const [open, setOpen] = useLayerMenu();
  return (
    <Menu.Root open={open} onOpenChange={setOpen} modal={false} disabled={disabled}>
      <Tooltip content={label} disabled={open} {...TIP}>
        <Menu.Trigger
          render={
            <Button
              variant="ghost"
              iconOnly
              tooltip={false}
              aria-label={label}
              aria-description={current}
              aria-pressed={pressed}
              data-annotate-button=""
              data-annotate-menu={name}
              icon={<span className="inline-flex">{glyph}</span>}
              className="shrink-0"
            />
          }
        />
      </Tooltip>
      <MenuPopup side="top" align="start">
        {children}
      </MenuPopup>
    </Menu.Root>
  );
}

const ROW = cn(MENU_ITEM, 'text-primary data-[highlighted]:bg-fill-ghost-hover data-[popup-open]:bg-fill-ghost-hover');

/** The check a menu row carries when it is the current one: accent, at the row's end. */
function CheckSlot({ on }: { on: boolean }): ReactNode {
  return <span className="ms-auto flex w-8 shrink-0 justify-end text-accent">{on ? <Check size={16} strokeWidth={2} aria-hidden="true" /> : null}</span>;
}

/** Tools as menu rows: the one in hand is checked, and choosing it again puts it down. */
function ToolRows({ tools, tool, letterOf, onPick }: { tools: readonly AnnotateToolName[]; tool: AnnotateToolName; letterOf(tool: AnnotateToolName): string | undefined; onPick(tool: AnnotateToolName): void }): ReactNode {
  return (
    <>
      {tools.map((each) => (
        <Menu.CheckboxItem key={each} checked={each === tool} closeOnClick className={ROW} data-annotate-tool={each} onClick={() => onPick(each)}>
          <Slot>{icon(TOOL_ICONS[each])}</Slot>
          <span className="min-w-0 flex-1 truncate">{annotateWord(each)}</span>
          {letterOf(each) ? <span className="shrink-0 ps-4 text-muted">{letterOf(each)}</span> : null}
          <CheckSlot on={each === tool} />
        </Menu.CheckboxItem>
      ))}
    </>
  );
}

interface Choice {
  value: string;
  label: string;
  leading: ReactNode;
}

/** Colours or widths as menu rows, the current one checked. */
function ChoiceRows({ rows, value, onPick }: { rows: readonly Choice[]; value: string; onPick(value: string): void }): ReactNode {
  return (
    <Menu.RadioGroup value={value} onValueChange={(next: string) => onPick(next)}>
      {rows.map((row) => (
        <Menu.RadioItem key={row.value} value={row.value} closeOnClick className={ROW}>
          <Slot>{row.leading}</Slot>
          <span className="min-w-0 flex-1 truncate">{row.label}</span>
          <CheckSlot on={row.value === value} />
        </Menu.RadioItem>
      ))}
    </Menu.RadioGroup>
  );
}

/** The colour or the width as a submenu of the folded tool menu, on the narrowest surface. */
function Submenu({ label, hint, leading, rows, value, onPick }: { label: string; hint: string; leading: ReactNode; rows: readonly Choice[]; value: string; onPick(value: string): void }): ReactNode {
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className={ROW} aria-description={hint}>
        <Slot>{leading}</Slot>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" className="ms-auto shrink-0 text-muted" />
      </Menu.SubmenuTrigger>
      <MenuPopup side="right" align="start">
        <ChoiceRows rows={rows} value={value} onPick={onPick} />
      </MenuPopup>
    </Menu.SubmenuRoot>
  );
}

/**
 * A 16px swatch of a colour. Only white is ringed on a light surface, and only black on a dark one, so each shows
 * against the toolbar.
 */
function Swatch({ color, dark }: { color: string; dark: boolean }): ReactNode {
  const lower = color.toLowerCase();
  const ring = !dark && (lower === '#ffffff' || lower === '#fff') ? '#14131170' : dark && isDark(lower) ? '#ffffff70' : null;
  return <span aria-hidden="true" data-annotate-swatch="" className="block size-4 shrink-0 rounded-full forced-colors:outline forced-colors:outline-1 forced-colors:-outline-offset-1" style={{ background: color, boxShadow: ring ? `inset 0 0 0 1px ${ring}` : undefined, forcedColorAdjust: 'none' }} />;
}

/** A colour too dark to show on a dark surface without a ring. */
function isDark(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/.exec(hex);
  if (!m) return false;
  const n = Number.parseInt(m[1]!, 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum < 0.2;
}

/** A width as a 16px-wide rounded bar as thick as the line (2, 4, 8 or 12px), so each one differs. */
function Weight({ width }: { width: number }): ReactNode {
  return <span aria-hidden="true" data-annotate-weight="" className="block w-4 shrink-0 rounded-full bg-current" style={{ height: Math.min(width, 16) }} />;
}

/**
 * "Discard your marks?" above the toolbar: Keep editing (focused) or Discard. It names what would go: the marks, the
 * composer's words, or both. Keep editing puts focus back where it was.
 */
function DiscardQuestion<A>({ comments, annotate }: { comments: CommentsController<A>; annotate: AnnotateController<A> }): ReactNode {
  const { dark } = useCdsRoot();
  const keep = useRef<HTMLButtonElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const report = historyReport(annotate.store((s) => s.history));
  const marks = report.count > 0 || annotate.labelPending();
  const words = comments.store((s) => s.draftText.trim() !== '');
  const [title, body] = marks && words ? (['discardBothTitle', 'discardBothBody'] as const) : words ? (['discardWordsTitle', 'discardWordsBody'] as const) : (['discardTitle', 'discardBody'] as const);
  useEffect(() => {
    const button = keep.current;
    if (!button) return;
    const doc = button.ownerDocument;
    before.current = deepActive(doc);
    button.focus({ preventScroll: true });
    // Closed (Keep editing, Escape) with focus left nowhere: back where it was, if that is still there.
    return () => {
      const back = before.current;
      if (back?.isConnected && deepActive(doc) === null) back.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      role="alertdialog"
      aria-labelledby="annotate-discard-title"
      aria-describedby="annotate-discard-body"
      data-annotate-discard=""
      className={cn(panelClass(true), 'flex max-w-[320px] flex-col gap-sm p-lg font-sans text-body text-primary')}
      style={{ ...panelVars(dark), pointerEvents: 'auto' }}
    >
      <span id="annotate-discard-title" className="font-medium">
        {annotateWord(title)}
      </span>
      <span id="annotate-discard-body" className="text-secondary">
        {annotateWord(body)}
      </span>
      <div className="flex justify-end gap-sm">
        <Button ref={keep} variant="secondary" onClick={() => annotate.keepEditing()}>
          {annotateWord('keepEditing')}
        </Button>
        <Button variant="danger" onClick={() => annotate.discard()}>
          {annotateWord('discard')}
        </Button>
      </div>
    </div>
  );
}
