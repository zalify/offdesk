/**
 * The Design inspector floats over the canvas, or opens as a bottom
 * sheet on narrow screens.
 *
 * - **Properties**: layers, alignment controls and sections for the
 *   selected element, artboard or note. Text settings come first.
 * - **Code**: the layers list, then the element's own inline CSS and
 *   attributes as editable text, and what it inherits from its ancestors.
 * - **Tweaks**: the artboard's declared props as live controls.
 * - **Theme**: the design systems installed on the canvas (ThemePanel.tsx).
 *
 * Fields show the element's own inline value; the rendered value (from the
 * board runtime) is the placeholder, so an empty field means "inherited or
 * from a stylesheet".
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { attributeBlock, linkBlock } from '../lib/link-edit.ts';
import { LINK_INVALID, linkAddress } from '../lib/link-address.ts';
import { hasTextControls, TEXT_PRESET_TAGS } from '../lib/text-controls.ts';
import { FontSizes } from './FontSizes.tsx';
import { TweakAsk } from './TweakAsk.tsx';
import { ElementTweaks } from './ElementTweaks.tsx';
import { boardTweaks } from '../services/tweaks.ts';
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
  AlignStartVertical,
  Ban,
  Blend,
  ArrowDown,
  ArrowRight,
  Bold,
  CaseSensitive,
  Expand,
  Italic,
  LetterSpacing,
  LineHeight,
  Maximize2,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Save,
  Scan,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  attributeValue,
  elementLabel,
  elementPath,
  hasDynamicStyle,
  parseDcDocument,
  parseStyle,
  resolveElement,
  serializeStyle,
  styleMap,
  tweakEntries,
  type ElementInspection,
  type HtmlElement,
  type PropSpec,
  type StylePatch,
  type TemplateModel,
} from '@openartifactsai/dc';
import { cleanNoteCss, SECTION_MIN, SECTION_MAX, sectionSide, isLockedObject, noteCssValue, NOTE_COLORS, type BoardEntry, type CanvasNote, type NoteSize } from '@openartifactsai/design-core';
import { LOCK_ATTRIBUTE, LOCKED_REASON } from '../lib/locks.ts';
import { useLockedWhy } from '../services/locks.ts';
import { GradientEditor, SliderInput, SwitchInput, cn, isComposingKey, toast, type SliderLook } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { boardApi } from '../services/frames.ts';
import { templateOf } from '../services/agent.ts';
import { alignMode, moveObjects, anyElementLocked, distributeSelection, edit, mixedComputed, runAlign, selectedElements, styleEach, styleMixed, styleSelection, updateBoard, type StyledElement } from '../services/commands.ts';
import { rememberRadius } from '../services/radius-memory.ts';
import { fitPatch, hasCssBorder, NOTE_RECT_RADIUS, shapeFill } from '../lib/note-look.ts';
import { ALIGN_ACTIONS, alignShortcut, alignTip, DISTRIBUTE, DISTRIBUTE_MIN, type AlignAction, type DistributeAxis } from '../lib/align.ts';
import { mixedElementKinds, mixedPaintValues, noteFillValues, paintMixed } from '../services/paint.ts';
import { changedBy, GUIDES_DIFFER, mixedRoles, MIXED_ACROSS, POSITION_ACROSS, positionBlocked, radiiAfter, radiusSaid, READ_SETTLE_MS, readingsDiffer, SIZED_BY_CONTENT, sharedGuides, sharedValue, typedChange, type PanelReading } from '../lib/mixed-panel.ts';
import { announce } from '../services/announce.ts';
import { MIXED, inspectorRoute, mergedValue, selectionCounts, type MixedSelection, type ObjectsSelection, type PaintRole } from '../lib/selection.ts';
import { zoomToBoards } from '../services/viewport.ts';
import { isPathNote, NOTE_PALETTE, noteStroke } from '../lib/notes.ts';
import { NOTE_SIZE_PRESETS } from '../lib/note-style.ts';
import { noteRect } from '../lib/scene.ts';
import { describeElement, detailOf, selectorOf } from '../lib/outline.ts';
import { MOD } from '@openartifactsai/editor-kit';
import { Tip } from '@openartifactsai/editor-kit/react';
import { GuideInspector } from './LayoutGuides.tsx';
import { Outline } from './Outline.tsx';
import { ALL_FONTS, familyCss, isFontAvailable } from '../lib/fonts.ts';
import { FONT_FILE_TYPES } from '../lib/font-files.ts';
import { addedFamilyNames, addFontFiles, copyInstalledFamily, fontFacesFor, isInstalledFamily, loadAddedFonts, showInstalledFonts, useAddedFonts } from '../services/added-fonts.ts';
import { matchSystemStyle, systemStylePatch, styleById, useDesignSystems, useSystemSwatches, useSystemTextStyles } from '../services/design-systems.ts';
import { ThemePanel } from './ThemePanel.tsx';
import { MediaSection } from './MediaSection.tsx';
import { NoteMediaSection, NotesVideoSection } from './NoteMediaSection.tsx';
import { ALT_LIMIT } from '../services/image-file.ts';
import { pickFile, replacePicture } from '../services/video-note.ts';
import { BorderAlignButton } from './BorderAlign.tsx';
import { readAlignment, SIDES_NEED_INSIDE, type BorderLook } from '../lib/border-align.ts';
import { editSelectedAlignedBorder } from '../services/border-align.ts';
import { BORDER_STYLES as ELEMENT_BORDER_STYLES, borderColorOf, borderColorPatch, borderSidesPatch, borderStyleOf, borderStylePatch, borderWidthPatch, borderWidthsOf, WIDTHS_DIFFER, type BorderStyle } from '../lib/border-fields.ts';
import { COLUMNS_TIP, MAX_TRACKS, readSpan, ROWS_TIP, spanValue, trackCount, tracksShown, tracksValue } from '../lib/grid-tracks.ts';
import { clipsToText, fillColorPatch, isClearColor, removableFill } from '../lib/paint.ts';
import { FILL_IS_TEXT, firstStopOf, initialGradient, solidTextPatch, textGradientOf, textGradientPatch } from '../lib/text-gradient.ts';
import { noteBend } from '../lib/line-route.ts';
import { LineRoute, PathRoute } from './LineRoute.tsx';
import { loneShapeOf } from '../lib/lone-shape.ts';
import { removeFill } from '../services/paint.ts';
import { boardBackgrounds, PAGE_UNREADABLE, setBoardBackground } from '../services/properties.ts';
import {
  PANEL_SLIDER,
  PButton,
  PColor,
  PIconButton,
  PInput,
  PNote,
  PRow,
  PSection,
  PSearchSelect,
  PSegments,
  type PSwatch,
  PSelect,
  PTipButton,
  isTransparent,
  roundPx,
  toHex,
  useDragResize,
  withoutUnit,
  type POption,
} from './fields.tsx';

import { SHEET_QUERY, isFixedPreset, nextPanelWidth, nextSheetHeight, sheetHeights, type PanelWidths } from '../lib/panel-width.ts';
import { shownStyle } from '../lib/css-vars.ts';
import { AdjustSliders, PictureTools } from './PhotoAdjust.tsx';

/** A computed px value as a number (one decimal), or undefined. */
const pxNumber = (value: string | undefined): number | undefined => {
  const n = Number.parseFloat(value ?? '');
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : undefined;
};

/* --------------------------------- storage -------------------------------- */

function stored(key: string, fallback: number): number {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(Math.round(value)));
  } catch {
    /* storage may be unavailable */
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/* --------------------------------- helpers -------------------------------- */

function updateNote(id: string, patch: Partial<CanvasNote>): void {
  useDocument.getState().updateCanvas((canvas) => {
    const note = canvas.notes[id];
    if (!note) return canvas;
    if (note.kind === 'section' && (patch.x !== undefined || patch.y !== undefined)) {
      return moveObjects(canvas, [], [id], (patch.x ?? note.x) - note.x, (patch.y ?? note.y) - note.y);
    }
    const next: CanvasNote = { ...note, ...patch };
    for (const [key, value] of Object.entries(patch)) if (value === undefined) delete next[key];
    return { ...canvas, notes: { ...canvas.notes, [id]: next } };
  }, patch.name !== undefined ? uiText('Section name') : undefined);
}

const num = (text: string) => Number.parseFloat(text);
const ICON = { className: 'size-4', strokeWidth: 1.5 } as const;

/** Show optional fields without writing a style until a field is changed. */
function SectionToggle({ name, open, onChange }: { name: string; open: boolean; onChange(open: boolean): void }) {
  const label = open ? uiFormat`Hide ${name}` : uiFormat`Show ${name}`;
  const Icon = open ? Minus : Plus;
  return (
    <PTipButton label={label} tip={label} aria-expanded={open} onClick={() => onChange(!open)}>
      <Icon className="size-3.5" strokeWidth={1.5} />
    </PTipButton>
  );
}

/** What every element section reads. */
export interface ElementContext {
  board: string;
  model: TemplateModel;
  element: HtmlElement;
  /** The element's own style as written. */
  inline: Record<string, string>;
  /** The element's own style as the fields show it: values written with variables are resolved. */
  shown: Record<string, string>;
  /** The written value of each property shown resolved from variables. */
  varSources: Record<string, string>;
  computed: Record<string, string>;
  inspection: ElementInspection | null;
  locked: boolean;
  /**
   * Why the selection's size and position can't change (it is locked), or
   * `null`. Separate from `locked`: everything else stays editable.
   */
  lockedWhy: string | null;
  /** Writes to the selection; edits with the same `coalesce` key are one undo step (a slider drag). */
  set(patch: StylePatch, options?: { coalesce?: string; fontFaces?: string[] }): void;
  /** Several elements are selected: the fields show what they share, and read `Mixed` where they differ. */
  many: boolean;
  /** Each selected element when several are (else empty). */
  readings: readonly PanelReading[];
  /** True when several elements are selected and they differ in one of `props`. */
  mixed(...props: string[]): boolean;
  /** Writes a patch made for each selected element from its own style, as one undo step. */
  setEach(make: (element: StyledElement) => StylePatch, options?: { coalesce?: string }): void;
}

/* ---------------------------------- size ---------------------------------- */

type Sizing = 'hug' | 'fixed' | 'fill';
const SIZING: POption[] = [
  { value: 'hug', label: uiText('Hug') },
  { value: 'fixed', label: uiText('Fixed') },
  { value: 'fill', label: uiText('Fill') },
];

function sizingOf(value: string | undefined): Sizing {
  if (!value || value === 'auto' || value === 'fit-content' || value === 'max-content') return 'hug';
  if (value === '100%' || value === 'stretch') return 'fill';
  return 'fixed';
}

function SizeRow({ ctx, axis }: { ctx: ElementContext; axis: 'width' | 'height' }) {
  const value = ctx.shown[axis];
  const mode = sizingOf(value);
  const rendered = Math.round(ctx.inspection?.rect[axis] ?? num(ctx.computed[axis] ?? '0'));
  // Several selected: sizes that differ read Mixed, and so do sizing modes that differ.
  const mixed = ctx.mixed(axis);
  const modes = new Set(ctx.readings.map((reading) => sizingOf(reading.shown[axis])));
  return (
    <PRow label={axis === 'width' ? uiText('Width') : uiText('Height')} title={mixed ? MIXED_ACROSS : undefined}>
      <PInput
        aria-label={axis}
        name={axis === 'width' ? uiText('Width') : uiText('Height')}
        size
        value={mode === 'fixed' && !mixed ? withoutUnit(value) : ''}
        placeholder={mixed ? MIXED : String(rendered)}
        unit="px"
        disabled={ctx.locked}
        source={mixed ? undefined : ctx.varSources[axis]}
        onCommit={(next) => ctx.set({ [axis]: next || null })}
      />
      <PSelect
        aria-label={axis === 'width' ? uiText('width sizing') : uiText('height sizing')}
        value={modes.size > 1 ? '' : mode}
        placeholder={MIXED}
        options={SIZING}
        disabled={ctx.locked}
        className="w-[81px] shrink-0"
        // Fixed keeps each element at the size it is drawn at.
        onChange={(next) => (next === 'fixed' ? ctx.setEach((one) => ({ [axis]: `${Math.round(one.rect?.[axis] ?? num(one.computed[axis] ?? '0'))}px` })) : ctx.set({ [axis]: next === 'hug' ? null : '100%' }))}
      />
    </PRow>
  );
}

const SELF_ALIGN: Record<'align-self' | 'justify-self', { label: string; options: POption[] }> = {
  'align-self': {
    label: uiText('Align self'),
    options: [
      { value: 'auto', label: uiText('Auto') },
      { value: 'flex-start', label: uiText('Start') },
      { value: 'center', label: uiText('Center') },
      { value: 'flex-end', label: uiText('End') },
      { value: 'stretch', label: uiText('Stretch') },
    ],
  },
  'justify-self': {
    label: uiText('Justify self'),
    options: [
      { value: 'auto', label: uiText('Auto') },
      { value: 'start', label: uiText('Start') },
      { value: 'center', label: uiText('Center') },
      { value: 'end', label: uiText('End') },
      { value: 'stretch', label: uiText('Stretch') },
    ],
  },
};

const POSITIONS: POption[] = [
  { value: 'static', label: uiText('Inline') },
  { value: 'relative', label: uiText('Relative') },
  { value: 'absolute', label: uiText('Absolute') },
  { value: 'fixed', label: uiText('Fixed') },
  { value: 'sticky', label: uiText('Sticky position') },
];

function SizeSection({ ctx }: { ctx: ElementContext }) {
  const position = ctx.inline.position ?? ctx.computed.position ?? 'static';
  const parentFlex = (ctx.inspection?.parentDisplay ?? '').includes('flex');
  const parentGrid = (ctx.inspection?.parentDisplay ?? '').includes('grid');
  // A piece's element is placed by the piece itself.
  const piece = useDocument((s) => s.canvas.boards[ctx.board]?.frameless === true);
  const [limits, setLimits] = useState<boolean | null>(null);
  const expanded = limits ?? ['min-width', 'min-height', 'max-width', 'max-height'].some((prop) => ctx.inline[prop] || ctx.mixed(prop));
  return (
    <PSection title={uiText("Size")} action={<SectionToggle name={`${uiText('Min')} / ${uiText('Max')}`} open={expanded} onChange={setLimits} />}>
      <SizeRow ctx={ctx} axis="width" />
      <SizeRow ctx={ctx} axis="height" />
      <PRow label={uiText("Position")}>
        <PSelect aria-label={uiText("Position")} value={ctx.mixed('position') ? '' : position} placeholder={MIXED} options={POSITIONS} disabled={ctx.locked || piece} onChange={(next) => ctx.set({ position: next === 'static' ? null : next })} />
      </PRow>
      {position !== 'static' ? (
        <PRow label={uiText("Offsets")} className="items-start py-1">
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
            {(['left', 'top', 'right', 'bottom'] as const).map((side) => (
              <PInput
                key={side}
                aria-label={side}
                prefix={side[0]!.toUpperCase()}
                value={withoutUnit(ctx.inline[side])}
                placeholder={ctx.computed[side] === 'auto' ? 'auto' : roundPx(ctx.computed[side])}
                unit="px"
                disabled={ctx.locked}
                onCommit={(next) => ctx.set({ [side]: next || null })}
              />
            ))}
          </div>
        </PRow>
      ) : null}
      {parentFlex ? (
        <PRow label={uiText("Grow")}>
          <PInput aria-label={uiText("Flex grow")} name={uiText('Grow')} min={0} numeric source={ctx.mixed('flex-grow') ? undefined : ctx.varSources['flex-grow']} value={ctx.mixed('flex-grow') ? '' : (ctx.shown['flex-grow'] ?? '')} placeholder={ctx.mixed('flex-grow') ? MIXED : (ctx.computed['flex-grow'] ?? '0')} disabled={ctx.locked} onCommit={(next) => ctx.set({ 'flex-grow': next || null })} />
        </PRow>
      ) : null}
      {parentGrid ? (
        <PRow label={uiText("Span")}>
          {(['grid-column', 'grid-row'] as const).map((prop) => {
            const name = prop === 'grid-column' ? uiText('Column span') : uiText('Row span');
            const mixed = ctx.mixed(prop);
            const span = mixed ? null : readSpan(ctx.inline[prop]).span;
            // A placement with no span to show (`1 / -1`) is shown as written, not as auto.
            const written = !mixed && span === null && ctx.inline[prop]?.trim() && ctx.inline[prop]!.trim() !== 'auto' ? ctx.inline[prop]!.trim() : null;
            return (
              <Tip key={prop} label={name} side="top">
                <span className="min-w-0 flex-1">
                  <PInput aria-label={name} prefix={prop === 'grid-column' ? '↔' : '↕'} min={1} max={MAX_TRACKS} numeric value={span === null ? '' : String(span)} placeholder={mixed ? MIXED : (written ?? readSpan(ctx.computed[prop]).span?.toString() ?? 'auto')} disabled={ctx.locked}
                    onCommit={(next) => ctx.setEach((one) => ({ [prop]: spanValue(one.inline[prop], next) }))} />
                </span>
              </Tip>
            );
          })}
        </PRow>
      ) : null}
      {expanded && (['min', 'max'] as const).map((bound) => (
        <PRow key={bound} label={bound === 'min' ? uiText('Min') : uiText('Max')}>
          {(['width', 'height'] as const).map((axis) => {
            const prop = `${bound}-${axis}`;
            const shown = ctx.computed[prop];
            const mixed = ctx.mixed(prop);
            return (
              <PInput key={prop} aria-label={`${bound === 'min' ? uiText('Min') : uiText('Max')} ${axis}`} prefix={axis === 'width' ? 'W' : 'H'} min={0} unit="px" source={mixed ? undefined : ctx.varSources[prop]}
                value={mixed ? '' : withoutUnit(ctx.shown[prop])} placeholder={mixed ? MIXED : !shown || shown === 'none' || shown === 'auto' ? (bound === 'min' ? '0' : uiText('None')) : roundPx(shown)} disabled={ctx.locked}
                onCommit={(next) => ctx.set({ [prop]: next || null })} />
            );
          })}
        </PRow>
      ))}
      {/* Self alignment has no row of its own: it shows only once the element's style sets it. */}
      {(['align-self', 'justify-self'] as const).map((prop) => {
        const written = ctx.inline[prop]?.trim() ?? '';
        if (!written && !ctx.readings.some((reading) => reading.shown[prop]?.trim())) return null;
        const { label, options } = SELF_ALIGN[prop];
        const known = !written || options.some((option) => option.value === written);
        return (
          <PRow key={prop} label={label}>
            <PSelect aria-label={label} value={ctx.mixed(prop) ? '' : written} placeholder={MIXED} options={known ? options : [...options, { value: written, label: written }]} disabled={ctx.locked} onChange={(next) => ctx.set({ [prop]: next })} />
          </PRow>
        );
      })}
    </PSection>
  );
}

/* --------------------------------- layout --------------------------------- */

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** Expands a 1–4 value shorthand into top/right/bottom/left. */
function expandSides(value: string | undefined): [string, string, string, string] | null {
  if (!value) return null;
  const parts = value.trim().split(/\s+/);
  const [a, b = a, c = a, d = b] = parts as [string, string?, string?, string?];
  return [a, b!, c!, d!];
}

/** Props of {@link SidesField}. */
interface SidesFieldProps {
  label: string;
  /** The one field's name; each side's is `sideName(side)`. */
  name: string;
  sideName: (side: (typeof SIDES)[number]) => string;
  written: string[];
  rendered: string[];
  min?: number;
  disabled: boolean;
  /** The toggle's name, collapsed and expanded. */
  toggle: [string, string];
  /** Why the sides can't be set one by one, when they can't. */
  toggleWhy?: string | null;
  /** Shown in the one field while the sides differ. */
  differ?: string;
  /** Starts again (collapsed or not) when this changes. */
  resetKey: unknown;
  /** The written value when the shared value comes from a variable. */
  source?: string;
  onOne: (value: string) => void;
  onSides: (values: string[]) => void;
}

/** One value for all four sides, or a field per side behind a toggle; open while the sides differ. */
function SidesField({ label, name, sideName, written, rendered, min, disabled, toggle: [expand, collapse], toggleWhy, differ, resetKey, source, onOne, onSides }: SidesFieldProps) {
  const uniform = written.every((v) => v === written[0]) && (written[0] !== '' || rendered.every((v) => v === rendered[0]));
  const [open, setOpen] = useState(!uniform && !toggleWhy);
  useEffect(() => setOpen(!uniform && !toggleWhy), [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const split = open && !toggleWhy;
  const limits = min === undefined ? {} : { min };
  const tip = toggleWhy ?? (split ? collapse : expand);
  const button = (
    <Tip label={tip} side="top">
      <span className="inline-flex">
        <PIconButton label={expand === uiText('Individual sides') ? expand : split ? collapse : expand} pressed={split} disabled={disabled || Boolean(toggleWhy)} onClick={() => setOpen(!split)}>
          <Scan {...ICON} />
        </PIconButton>
      </span>
    </Tip>
  );
  if (!split) {
    return (
      <PRow label={label}>
        <PInput aria-label={name} {...limits} value={uniform ? withoutUnit(written[0]) : ''} placeholder={uniform ? rendered[0] : (differ ?? rendered[0])} unit="px" disabled={disabled} source={source} onCommit={onOne} />
        {button}
      </PRow>
    );
  }
  return (
    <PRow label={label} className="items-start py-1">
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
        {SIDES.map((side, i) => (
          <PInput
            key={side}
            aria-label={sideName(side)}
            {...limits}
            prefix={side[0]!.toUpperCase()}
            value={withoutUnit(written[i])}
            placeholder={rendered[i]}
            unit="px"
            disabled={disabled}
            onCommit={(next) => onSides(written.map((v, j) => (j === i ? next : v)))}
          />
        ))}
      </div>
      {button}
    </PRow>
  );
}

function SidesRow({ ctx, prop, label }: { ctx: ElementContext; prop: 'padding' | 'margin'; label: string }) {
  const short = expandSides(ctx.shown[prop]);
  const written = SIDES.map((side, i) => ctx.shown[`${prop}-${side}`] ?? short?.[i] ?? '');
  const rendered = SIDES.map((side) => roundPx(ctx.computed[`${prop}-${side}`]));
  return (
    <SidesField
      label={label}
      name={label}
      sideName={(side) => `${label} ${side}`}
      written={written}
      rendered={rendered}
      // Padding takes no negative numbers; margin does.
      {...(prop === 'padding' ? { min: 0 } : {})}
      disabled={ctx.locked}
      toggle={[uiText('Individual sides'), uiText('Same on all sides')]}
      resetKey={ctx.element}
      source={ctx.varSources[prop]}
      onOne={(next) => {
        const patch: Record<string, string | null> = { [prop]: next || null };
        for (const side of SIDES) patch[`${prop}-${side}`] = null;
        ctx.set(patch);
      }}
      onSides={(values) => {
        const patch: Record<string, string | null> = { [prop]: null };
        SIDES.forEach((side, i) => (patch[`${prop}-${side}`] = values[i] || null));
        ctx.set(patch);
      }}
    />
  );
}

const DISPLAYS: POption[] = [
  { value: 'block', label: uiText('Block') },
  { value: 'flex', label: uiText('Flex') },
  { value: 'grid', label: uiText('Grid') },
  { value: 'inline', label: uiText('Inline') },
  { value: 'inline-block', label: uiText('Inline block') },
  { value: 'inline-flex', label: uiText('Inline flex') },
  { value: 'none', label: uiText('Hidden') },
];
const JUSTIFY: POption[] = [
  { value: 'flex-start', label: uiText('Start') },
  { value: 'center', label: uiText('Center') },
  { value: 'flex-end', label: uiText('End') },
  { value: 'space-between', label: uiText('Space between') },
  { value: 'space-around', label: uiText('Space around') },
  { value: 'space-evenly', label: uiText('Space evenly') },
];
const ALIGN_ITEMS: POption[] = [
  { value: 'stretch', label: uiText('Stretch') },
  { value: 'flex-start', label: uiText('Start') },
  { value: 'center', label: uiText('Center') },
  { value: 'flex-end', label: uiText('End') },
  { value: 'baseline', label: uiText('Baseline') },
];
const normalAlign = (value: string | undefined) => (value === 'normal' ? 'stretch' : value === 'start' ? 'flex-start' : value === 'end' ? 'flex-end' : value ?? null);

const ALIGN_ICONS: Record<AlignAction, ReactNode> = {
  left: <AlignStartVertical {...ICON} />,
  hcenter: <AlignCenterVertical {...ICON} />,
  right: <AlignEndVertical {...ICON} />,
  top: <AlignStartHorizontal {...ICON} />,
  vcenter: <AlignCenterHorizontal {...ICON} />,
  bottom: <AlignEndHorizontal {...ICON} />,
};

/**
 * The align row: several positioned elements line up with each other;
 * otherwise offsets (positioned) or auto margins (in the flow) line the
 * selection up inside its parent. Each action also has its ⌥-letter.
 */
function ElementAlignmentRow() {
  const selection = useView((s) => s.selection);
  useView((s) => s.layoutTick);
  useDocument((s) => selection.kind === 'elements' ? s.boards[selection.board]?.source : null);
  const readOnly = useDocument((s) => s.readOnly);
  const locked = useLockedWhy();
  if (selection.kind !== 'elements') return null;
  const blocked = readOnly ? uiText('Read-only selection') : locked ?? (selectedElements()?.elements.some(hasDynamicStyle) ? uiText('This element\u2019s style comes from code') : null);
  const mode = alignMode(blocked);
  if (!mode) return null;
  return (
    <div role="group" aria-label={uiText("Align items")} className="flex h-[37px] shrink-0 items-center border-b border-chrome-sep px-1 [&>span]:flex-1 [&_button]:w-full [&_button:disabled]:opacity-55 [&_svg]:size-3.5">
      {ALIGN_ACTIONS.map(({ action, label }) => {
        const state = mode.kind === 'parent' ? mode.actions[action] : null;
        const reason = state?.reason ?? blocked;
        return (
          <PTipButton
            key={action}
            tip={reason ? alignTip(action, reason) : label}
            shortcut={reason ? undefined : alignShortcut(action)}
            label={label}
            pressed={state?.on ?? false}
            disabled={reason !== null}
            onClick={() => runAlign(action)}
          >
            {ALIGN_ICONS[action]}
          </PTipButton>
        );
      })}
      {mode.kind === 'each-other' && !blocked && selection.items.length >= DISTRIBUTE_MIN
        ? (['x', 'y'] as const).map((axis) => (
            <PTipButton key={axis} tip={DISTRIBUTE[axis].label} label={DISTRIBUTE[axis].label} pressed={false} disabled={false} onClick={() => distributeSelection(axis)}>
              {DISTRIBUTE_ICONS[axis]}
            </PTipButton>
          ))
        : null}
    </div>
  );
}

const DISTRIBUTE_ICONS: Record<DistributeAxis, ReactNode> = {
  x: <AlignHorizontalSpaceBetween {...ICON} />,
  y: <AlignVerticalSpaceBetween {...ICON} />,
};

function LayoutSection({ ctx, text }: { ctx: ElementContext; text: boolean }) {
  const display = ctx.inline.display ?? ctx.computed.display ?? 'block';
  const flex = display.includes('flex');
  const grid = display.includes('grid');
  const clipMixed = ctx.mixed('overflow');
  const [more, setMore] = useState(false);
  const simple = text && !flex && !grid && !ctx.inline.display && !ctx.inline.overflow && !ctx.mixed('display') && !clipMixed;
  const direction = (ctx.inline['flex-direction'] ?? ctx.computed['flex-direction'] ?? 'row').startsWith('column') ? 'column' : 'row';
  return (
    <PSection title={uiText("Layout")} action={simple ? <SectionToggle name={uiText('Display')} open={more} onChange={setMore} /> : null}>
      <SidesRow ctx={ctx} prop="padding" label={uiText("Padding")} />
      <SidesRow ctx={ctx} prop="margin" label={uiText("Margin")} />
      {!simple || more ? (
        <PRow label={uiText("Display")}>
          <PSelect aria-label={uiText("Display")} value={DISPLAYS.some((d) => d.value === display) ? display : null} placeholder={display} options={DISPLAYS} disabled={ctx.locked} onChange={(next) => ctx.set({ display: next })} />
        </PRow>
      ) : null}
      {flex ? (
        <>
          <PRow label={uiText("Direction")}>
            <PSegments
              value={direction}
              disabled={ctx.locked}
              className="flex-1"
              options={[
                { value: 'row', label: uiText('Row'), icon: <ArrowRight className="size-3.5" /> },
                { value: 'column', label: uiText('Column'), icon: <ArrowDown className="size-3.5" /> },
              ]}
              onChange={(next) => ctx.set({ 'flex-direction': next === 'row' ? null : next })}
            />
            <PSelect
              aria-label={uiText("Wrap")}
              value={(ctx.inline['flex-wrap'] ?? ctx.computed['flex-wrap']) === 'wrap' ? 'wrap' : 'nowrap'}
              options={[
                { value: 'nowrap', label: uiText('No wrap') },
                { value: 'wrap', label: uiText('Wrap') },
              ]}
              disabled={ctx.locked}
              className="w-[92px] shrink-0"
              onChange={(next) => ctx.set({ 'flex-wrap': next === 'wrap' ? 'wrap' : null })}
            />
          </PRow>
          <PRow label={uiText("Justify")}>
            <PSelect aria-label={uiText("Justify content")} value={normalAlign(ctx.inline['justify-content'] ?? ctx.computed['justify-content'])} options={JUSTIFY} disabled={ctx.locked} onChange={(next) => ctx.set({ 'justify-content': next })} />
          </PRow>
          <PRow label={uiText("Align")}>
            <PSelect aria-label={uiText("Align items")} value={normalAlign(ctx.inline['align-items'] ?? ctx.computed['align-items'])} options={ALIGN_ITEMS} disabled={ctx.locked} onChange={(next) => ctx.set({ 'align-items': next })} />
          </PRow>
        </>
      ) : null}
      {grid ? (
        <>
          {(['grid-template-columns', 'grid-template-rows'] as const).map((prop) => {
            const columns = prop === 'grid-template-columns';
            const shown = ctx.computed[prop];
            const count = trackCount(shown);
            return (
              <PRow key={prop} label={columns ? uiText('Columns') : uiText('Rows')}>
                <Tip label={columns ? COLUMNS_TIP : ROWS_TIP} side="top">
                  <span className="min-w-0 flex-1">
                    <PInput aria-label={columns ? uiText('Grid columns') : uiText('Grid rows')} mono value={tracksShown(ctx.inline[prop])}
                      placeholder={!shown || shown === 'none' ? (columns ? '1' : uiText('Auto')) : count === null ? shown.split(' ').length.toString() : String(count)}
                      disabled={ctx.locked} onCommit={(next) => ctx.set({ [prop]: tracksValue(next) })} />
                  </span>
                </Tip>
              </PRow>
            );
          })}
        </>
      ) : null}
      {flex || grid ? (
        <PRow label={uiText("Gap")}>
          <PInput aria-label={uiText("Gap")} min={0} source={ctx.varSources.gap} value={withoutUnit(ctx.shown.gap)} placeholder={roundPx(ctx.computed['row-gap'] ?? ctx.computed.gap)} unit="px" disabled={ctx.locked} onCommit={(next) => ctx.set({ gap: next || null })} />
        </PRow>
      ) : null}
      {!simple || more ? (
        <PRow label={uiText("Clip")} title={clipMixed ? MIXED_ACROSS : undefined}>
          <PSelect
            aria-label={uiText("Overflow")}
            value={clipMixed ? '' : (ctx.inline.overflow ?? ctx.computed.overflow ?? 'visible').split(' ')[0]!}
            placeholder={MIXED}
            options={[
              { value: 'visible', label: uiText('Show overflow') },
              { value: 'hidden', label: uiText('Clip content') },
              { value: 'auto', label: uiText('Scroll') },
            ]}
            disabled={ctx.locked}
            onChange={(next) => ctx.set({ overflow: next === 'visible' ? null : next })}
          />
        </PRow>
      ) : null}
    </PSection>
  );
}

/* ---------------------------------- text ---------------------------------- */

const WEIGHTS: POption[] = [
  ['100', uiText('Thin')],
  ['200', uiText('Extra light')],
  ['300', uiText('Light')],
  ['400', uiText('Regular')],
  ['500', uiText('Medium')],
  ['600', uiText('Semibold')],
  ['700', uiText('Bold')],
  ['800', uiText('Extra bold')],
  ['900', uiText('Black')],
].map(([value, label]) => ({ value: value!, label: label! }));

const normalWeight = (value: string | undefined) => (value === 'normal' ? '400' : value === 'bold' ? '700' : value ?? null);


const FONT_FOOT_ITEM = 'flex w-full cursor-default flex-col items-start gap-0.5 rounded-[8px] px-2.5 py-1.5 text-left outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover';

/** Text matched as itself inside a regular expression. */
const literalPattern = (text: string): string => [...text].map((letter) => ('\\^$.*+?()[]{}|/'.includes(letter) ? `\\${letter}` : letter)).join('');

/** Whether the artboard loads this family itself (a font stylesheet or its own `@font-face`). */
const loadsWebFont = (source: string, name: string) => {
  const plus = name.replace(/ /g, '+').toLowerCase();
  const text = source.toLowerCase();
  return text.includes(`family=${plus}`) || new RegExp(`@font-face\\s*\\{[^}]*font-family:\\s*["']?${literalPattern(name.toLowerCase())}["']?\\s*;`).test(text);
};

/** The first family of a font-family list, unquoted. */
const firstFamily = (value: string | undefined) => (value ?? '').split(',')[0]!.trim().replace(/^["']|["']$/g, '');

/** Font stacks written anywhere in the artboard. */
function fontsInDesign(source: string): string[] {
  const out = new Map<string, string>();
  for (const match of source.matchAll(/font-family\s*:\s*([^;"}]+|"[^"]*"[^;}]*)/gi)) {
    const css = match[1]!.trim().replace(/&quot;/g, '"');
    const name = firstFamily(css);
    if (name && !out.has(name)) out.set(name, css);
  }
  return [...out.values()];
}

/** Text styles of the artboard: the rendered size and font of the first of each tag. */
function useTextPresets(ctx: ElementContext): { name: string; tag: string; size: string; family: string }[] {
  const tick = useView((s) => s.layoutTick);
  return useMemo(() => {
    const api = boardApi(ctx.board);
    const out: { name: string; tag: string; size: string; family: string }[] = [];
    for (const [tag, name] of TEXT_PRESET_TAGS) {
      const element = ctx.model.elements.find((e) => e.tag === tag);
      if (!element) continue;
      const computed = api?.inspect(ctx.model.tidOf.get(element)!)?.computed;
      if (computed?.['font-size']) out.push({ name, tag, size: computed['font-size'], family: computed['font-family'] ?? '' });
    }
    return out;
  }, [ctx.board, ctx.model, tick]);
}

function TextSection({ ctx, source }: { ctx: ElementContext; source: string }) {
  const presets = useTextPresets(ctx);
  const swatches = useSystemSwatches();
  const systemStyles = useSystemTextStyles();
  const systems = useDesignSystems((s) => s.systems);
  const size = ctx.computed['font-size'];
  const [extra, setExtra] = useState<boolean | null>(null);
  const emphasis = ctx.shown['font-style'] ?? ctx.computed['font-style'] ?? 'normal';
  const expanded = extra ?? (emphasis !== 'normal' || ctx.mixed('font-style'));
  const lineHeight = ctx.computed['line-height'];
  const spacing = ctx.computed['letter-spacing'];
  const family = ctx.inline['font-family'] ?? ctx.computed['font-family'] ?? '';
  const systemStyle = ctx.inline['font-size'] ? matchSystemStyle(systems, ctx.inline) : undefined;
  const preset = systemStyle
    ? undefined
    : (presets.find((p) => p.tag === ctx.element.tag && !ctx.inline['font-size'] && !ctx.inline['font-family']) ??
      presets.find((p) => p.size === size && firstFamily(p.family) === firstFamily(family)));
  const styleOptions: POption[] = [
    ...presets.map((p) => ({ value: p.name, label: `${p.name} \u00b7 ${roundPx(p.size)}`, ...(systemStyles.length ? { group: uiText('In this artboard') } : {}) })),
    ...systemStyles.map((style) => ({ value: style.id, label: `${style.name} · ${roundPx(style.declarations['font-size'])}`, group: style.system })),
    ...(preset || systemStyle ? [] : [{ value: 'custom', label: uiText('Custom') }]),
  ];

  const designFonts = useMemo(() => fontsInDesign(source), [source]);
  const added = useAddedFonts((s) => s.faces);
  const installed = useAddedFonts((s) => s.installed);
  const access = useAddedFonts((s) => s.access);
  useEffect(() => void loadAddedFonts(), []);
  const addedNames = addedFamilyNames(added);
  const shared = new Set([...designFonts.map(firstFamily), ...addedNames].map((name) => name.toLowerCase()));
  const notShared = { text: uiText('Not shared'), tip: uiText('Only people who have this font will see it. To share it, add its file.') };
  // Installed here but not carried by the design: others see a substitute.
  const localOnly = (name: string) =>
    isInstalledFamily(name) && !addedNames.some((one) => one.toLowerCase() === name.toLowerCase()) && !ALL_FONTS.some(([known]) => known.toLowerCase() === name.toLowerCase()) && !loadsWebFont(source, name);
  const fontOption = (name: string, css: string, group: string, local: boolean): POption & { css: string } => ({
    value: name,
    label: name,
    css,
    group,
    style: { fontFamily: css },
    ...(local ? { detail: notShared } : {}),
  });
  const offered = new Set(shared);
  const fontOptions: (POption & { css: string })[] = [
    ...designFonts.map((css) => fontOption(firstFamily(css), css, uiText('In this design'), localOnly(firstFamily(css)))),
    ...addedNames.filter((name) => !designFonts.some((css) => firstFamily(css).toLowerCase() === name.toLowerCase())).map((name) => fontOption(name, familyCss(name, 'sans-serif'), uiText('In this design'), false)),
    ...[...ALL_FONTS.filter(([name]) => isFontAvailable(name)), ...installed.map((name): [string, string] => [name, 'sans-serif'])]
      .filter(([name]) => !offered.has(name.toLowerCase()) && offered.add(name.toLowerCase()))
      .map(([name, fallback]) => fontOption(name, familyCss(name, fallback), uiText('All fonts'), false)),
  ];
  const currentFont = firstFamily(family);
  const pickFont = async (name: string) => {
    const css = fontOptions.find((f) => f.value === name)?.css ?? familyCss(name, 'sans-serif');
    if (localOnly(name)) await copyInstalledFamily(name);
    ctx.set({ 'font-family': css }, { fontFaces: fontFacesFor(name) });
  };
  const fontFiles = useRef<HTMLInputElement>(null);

  return (
    <PSection title={uiText("Text")} action={<SectionToggle name={uiText('Italic')} open={expanded} onChange={setExtra} />}>
      <PRow label={uiText("Text style")}>
        <PSelect
          aria-label={uiText("Text style")}
          icon={<CaseSensitive strokeWidth={1.5} />}
          displayValue={systemStyle?.name ?? preset?.name}
          value={systemStyle?.id ?? preset?.name ?? 'custom'}
          options={styleOptions}
          disabled={ctx.locked || (!presets.length && !systemStyles.length)}
          onChange={(name) => {
            const fromSystem = styleById(systems, name);
            if (fromSystem) {
              ctx.set(systemStylePatch(fromSystem));
              return;
            }
            const picked = presets.find((p) => p.name === name);
            if (picked) ctx.set({ 'font-size': picked.size, 'font-family': picked.family || null, 'line-height': null, 'letter-spacing': null, 'font-weight': null, 'font-style': null });
          }}
        />
      </PRow>
      <PRow label={uiText("Font")}>
        <PSearchSelect
          aria-label={uiText("Font")}
          searchLabel={uiText("Search fonts")}
          value={fontOptions.some((f) => f.value === currentFont) ? currentFont : null}
          placeholder={currentFont || uiText('Default')}
          options={fontOptions}
          disabled={ctx.locked}
          noMatches={access === 'granted' ? uiText('No matches') : uiText('No matches. To find an installed font, type its full name.')}
          foundFor={(typed) => (isFontAvailable(typed) ? fontOption(typed, familyCss(typed, 'sans-serif'), uiText('All fonts'), false) : null)}
          onChange={(name) => void pickFont(name)}
          footer={
            ctx.locked ? null : (
              <div data-testid="font-menu-foot" className="-mx-1.5 mt-1.5 flex flex-col border-t border-chrome-border px-1.5 pt-1.5">
                <button type="button" className={FONT_FOOT_ITEM} onClick={() => fontFiles.current?.click()}>
                  {uiText('Add font file')}
                </button>
                {access === 'prompt' ? (
                  <button type="button" className={FONT_FOOT_ITEM} onClick={() => void showInstalledFonts()}>
                    <span>{uiText('Show all installed fonts')}</span>
                    <span className="text-[11px] text-chrome-muted">{uiText('Fonts you use are saved with the design, so everyone sees them.')}</span>
                  </button>
                ) : null}
              </div>
            )
          }
        />
        <input
          ref={fontFiles}
          type="file"
          accept={FONT_FILE_TYPES}
          multiple
          hidden
          data-testid="font-file-input"
          onChange={(event) => {
            const files = [...(event.currentTarget.files ?? [])];
            event.currentTarget.value = '';
            if (!files.length) return;
            void addFontFiles(files, fontOptions.map((f) => f.value)).then((families) => {
              if (families.length === 1) void pickFont(families[0]!);
            });
          }}
        />
      </PRow>
      <PRow label={uiText("Weight")}>
        <PSelect aria-label={uiText("Font weight")} source={ctx.varSources['font-weight']} value={normalWeight(ctx.shown['font-weight'] ?? ctx.computed['font-weight'])} options={WEIGHTS} disabled={ctx.locked} onChange={(next) => ctx.set({ 'font-weight': next })} />
      </PRow>
      <PRow label={uiText("Size")}>
        <span className="flex min-w-0 flex-1 items-center rounded-[8px] bg-chrome-hover pr-2 [&_svg]:size-3">
          <PInput aria-label={uiText("Font size")} min={1} max={400} className="bg-transparent! pr-0!" source={ctx.varSources['font-size']} value={withoutUnit(ctx.shown['font-size'])} placeholder={roundPx(size)} unit="px" disabled={ctx.locked} onCommit={(next) => ctx.set({ 'font-size': next || null })} />
          <FontSizes current={pxNumber(size)} min={1} max={400} disabled={ctx.locked} onPick={(next) => ctx.set({ 'font-size': `${next}px` })} />
        </span>
      </PRow>
      <PRow label={uiText("Spacing")}>
        <Tip label={uiText("Line height")} side="top">
          <span className="min-w-0 flex-1">
            {/* A unitless line height is a multiplier. Never turn a typed 1.5 into 1.5px. */}
            <PInput aria-label={uiText("Line height")} prefix={<LineHeight className="size-3.5" />} min={0} step={0.05} source={ctx.varSources['line-height']} value={ctx.shown['line-height'] ?? ''} placeholder={lineHeight === 'normal' ? uiText('Auto') : lineHeight} disabled={ctx.locked} onCommit={(next) => ctx.set({ 'line-height': next || null })} />
          </span>
        </Tip>
        <Tip label={uiText("Letter spacing")} side="top">
          <span className="min-w-0 flex-1">
            <PInput aria-label={uiText("Letter spacing")} prefix={<LetterSpacing className="size-3.5" />} step={0.1} source={ctx.varSources['letter-spacing']} value={ctx.shown['letter-spacing'] ?? ''} placeholder={spacing} disabled={ctx.locked} onCommit={(next) => ctx.set({ 'letter-spacing': /^-?\d*\.?\d+$/.test(next) ? `${next}px` : next || null })} />
          </span>
        </Tip>
      </PRow>
      <TextColorRows ctx={ctx} swatches={swatches} />
      <PRow label={uiText("Align")}>
        <PSegments
          className="flex-1"
          disabled={ctx.locked}
          value={(ctx.inline['text-align'] ?? ctx.computed['text-align'] ?? 'left').replace('start', 'left').replace('end', 'right')}
          options={[
            { value: 'left', label: uiText('Left'), icon: <AlignLeft className="size-3.5" /> },
            { value: 'center', label: uiText('Center'), icon: <AlignCenter className="size-3.5" /> },
            { value: 'right', label: uiText('Right'), icon: <AlignRight className="size-3.5" /> },
            { value: 'justify', label: uiText('Justify'), icon: <AlignJustify className="size-3.5" /> },
          ]}
          onChange={(next) => ctx.set({ 'text-align': next })}
        />
      </PRow>
      {expanded ? (
        <PRow label={uiText("Style")}>
          <PSegments
            className="flex-1"
            value={ctx.mixed('font-style') ? null : emphasis}
            disabled={ctx.locked}
            options={[
              { value: 'normal', label: uiText('Regular'), icon: <CaseSensitive className="size-4" /> },
              { value: 'italic', label: uiText('Italic'), icon: <Italic className="size-3.5" /> },
            ]}
            onChange={(next) => ctx.set({ 'font-style': next })}
          />
        </PRow>
      ) : null}
    </PSection>
  );
}

/**
 * Text › Color: a solid color, or a gradient painted through the glyphs
 * (the background clipped to the text). Picking the gradient starts from
 * the one used last, else from the text's color.
 */
function TextColorRows({ ctx, swatches }: { ctx: ElementContext; swatches: readonly PSwatch[] }) {
  const clipped = clipsToText(ctx.inline, ctx.computed);
  const gradient = textGradientOf(ctx.inline, ctx.computed);
  const drag = useRef<string | null>(null);
  // The gradient this element had, so going back to Gradient after Solid brings it back; another element starts afresh.
  const last = useRef<{ key: string; gradient: string } | null>(null);
  const key = `${ctx.board}:${ctx.model.tidOf.get(ctx.element)}`;
  if (gradient) last.current = { key, gradient };
  const paint = (css: string, coalesce?: string) => ctx.set(textGradientPatch(ctx.inline, css), coalesce ? { coalesce } : {});
  const pick = (kind: 'solid' | 'gradient') => {
    if (kind === (clipped ? 'gradient' : 'solid')) return;
    if (kind === 'gradient') {
      const before = last.current?.key === key ? last.current.gradient : null;
      paint(initialGradient({ inline: ctx.inline.color, computed: ctx.computed.color }, true, before));
      return;
    }
    const color = ctx.inline.color ?? (gradient ? firstStopOf(gradient) : null) ?? null;
    ctx.set(solidTextPatch(ctx.inline, color));
  };
  return (
    <>
      <PRow label={uiText("Color")}>
        <div className="flex min-w-0 flex-1 items-center rounded-[8px] bg-chrome-hover">
          {clipped ? (
            <span className="min-w-0 flex-1 truncate pl-2 font-mono text-[11px] text-chrome-muted">{gradient ?? uiText('Background')}</span>
          ) : (
            <PColor aria-label={uiText("Text color")} inputClassName="bg-transparent!" swatches={swatches} value={ctx.inline.color ?? ''} resolved={ctx.shown.color} source={ctx.varSources.color} placeholder={ctx.computed.color} disabled={ctx.locked} onCommit={(next) => ctx.set({ color: next || null })} />
          )}
          <PTipButton
            tip={clipped ? uiText("Solid color") : uiText("Gradient")}
            label={clipped ? uiText("Solid color") : uiText("Gradient")}
            pressed={clipped}
            disabled={ctx.locked}
            onClick={() => pick(clipped ? 'solid' : 'gradient')}
          >
            <Blend className="size-3.5" strokeWidth={1.5} />
          </PTipButton>
        </div>
      </PRow>
      {clipped && !ctx.locked ? (
        <div className="px-3 pb-2">
          <GradientEditor
            aria-label={uiText("Text gradient")}
            value={gradient ?? ctx.inline.background ?? ctx.inline['background-image'] ?? ''}
            swatches={swatches.map((swatch) => ({ name: swatch.label, value: swatch.color, group: swatch.group, css: swatch.value }))}
            onChange={(css) => {
              drag.current ??= `text-gradient-${++dragSerial}`;
              paint(css, drag.current);
            }}
            onCommit={(css) => {
              paint(css, drag.current ?? undefined);
              drag.current = null;
            }}
          />
        </div>
      ) : null}
    </>
  );
}

/* ------------------------------- appearance ------------------------------- */

/** Remove fill: shown while there is a fill to remove (a shape's or a single-shape graphic's too). */
function RemoveFillButton({ ctx }: { ctx: ElementContext }) {
  const subject = ctx.element.tag === 'svg' ? (loneShapeOf(ctx.element) ?? ctx.element) : ctx.element;
  if (ctx.locked || !removableFill(subject, ctx.computed)) return null;
  return (
    <PTipButton tip={uiText("Remove fill")} label={uiText("Remove fill")} onClick={() => removeFill()}>
      <Ban className="size-3.5" strokeWidth={1.75} />
    </PTipButton>
  );
}

/** The button at the end of a row that takes its value off. */
function RemoveRowButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <PTipButton tip={label} label={label} disabled={disabled} onClick={onClick}>
      <X className="size-3.5" strokeWidth={1.75} />
    </PTipButton>
  );
}

/** The image layers of a background (a gradient or picture), as written: the shorthand, or `background-image`. */
function LayersRow({ ctx }: { ctx: ElementContext }) {
  const background = ctx.inline.background;
  const layered = (value: string | undefined) => value !== undefined && /gradient|url\(/.test(value);
  const mixed = ctx.mixed('background', 'background-image');
  if (layered(background)) {
    return (
      <PRow label={uiText("Background")}>
        <PInput aria-label={uiText("Background")} mono value={mixed ? '' : background!} placeholder={mixed ? MIXED : undefined} disabled={ctx.locked} onCommit={(next) => ctx.set({ background: next || null })} />
      </PRow>
    );
  }
  const image = ctx.inline['background-image'];
  if (!layered(image)) return null;
  return (
    <PRow label={uiText("Background")}>
      <PInput aria-label={uiText("Background image")} mono value={mixed ? '' : image!} placeholder={mixed ? MIXED : undefined} disabled={ctx.locked} onCommit={(next) => ctx.set({ 'background-image': next || null, ...(next ? {} : { 'background-size': null }) })} />
      {/url\(/.test(image!) ? <RemoveRowButton label={uiText("Remove image")} disabled={ctx.locked} onClick={() => ctx.set({ 'background-image': null, 'background-size': null })} /> : null}
    </PRow>
  );
}

const BORDER_STYLE_OPTIONS = ELEMENT_BORDER_STYLES.map((value) => ({
  value,
  label: value === 'none' ? uiText('No border') : value[0]!.toUpperCase() + value.slice(1),
  icon: value === 'none' ? <Ban className="size-3.5" strokeWidth={1.75} /> : <span aria-hidden className="block h-0 w-4" style={{ borderTop: `${value === 'double' ? 3 : 2}px ${value} currentColor` }} />,
}));

/**
 * The border: its style as segments (with the alignment button), then its
 * color and width once it has a style. Each side's width is set only on a
 * border aligned inside. An aligned border shows (and edits) the outline
 * that draws it.
 */
function BorderRows({ ctx }: { ctx: ElementContext }) {
  const swatches = useSystemSwatches();
  // An aligned border is one element's own: with several selected, each border is read as it is written.
  const { look } = ctx.many ? { look: null } : readAlignment(ctx.inline, ctx.computed);
  const styleMixed = ctx.mixed('border-style', ...SIDES.map((side) => `border-${side}-style`));
  const colorMixed = ctx.mixed('border-color', ...SIDES.map((side) => `border-${side}-color`));
  const widthMixed = ctx.mixed('border-width', ...SIDES.map((side) => `border-${side}-width`));
  const style = look?.style ?? borderStyleOf(ctx.inline, ctx.computed);
  const styled = styleMixed || (style !== 'none' && style !== 'hidden');
  const aligned = (change: Partial<BorderLook>) => editSelectedAlignedBorder(change);
  const written = widthMixed ? ['', '', '', ''] : look ? [look.width, look.width, look.width, look.width] : borderWidthsOf(ctx.inline);
  const rendered = SIDES.map((side) => (widthMixed ? MIXED : roundPx(ctx.computed[`border-${side}-width`])));
  const computedColor = ctx.computed['border-top-color'];
  return (
    <>
      <PRow label={uiText('Border')}>
        <PSegments
          className="flex-1"
          value={!styleMixed && (ELEMENT_BORDER_STYLES as readonly string[]).includes(style) ? (style as BorderStyle) : null}
          options={styled ? BORDER_STYLE_OPTIONS : BORDER_STYLE_OPTIONS.filter(({ value }) => value !== 'double')}
          disabled={ctx.locked}
          onChange={(next) => (look ? aligned({ style: next }) : ctx.setEach((one) => borderStylePatch(one.inline, one.computed, next)))}
        />
        {styled && !ctx.many ? <BorderAlignButton element={ctx.element} computed={ctx.computed} disabled={ctx.locked} /> : null}
      </PRow>
      {styled ? (
        <>
          <PRow label={uiText("Color")} title={colorMixed ? MIXED_ACROSS : undefined}>
            <PColor aria-label={uiText("Border color")} swatches={swatches} value={colorMixed ? '' : (look?.color ?? borderColorOf(ctx.inline))} {...(look || colorMixed ? {} : { resolved: borderColorOf(ctx.shown), source: ctx.varSources['border-color'] ?? ctx.varSources.border })} placeholder={colorMixed ? MIXED : (toHex(computedColor) ?? computedColor ?? '')} disabled={ctx.locked}
              onCommit={(next) => (look ? aligned({ color: next }) : ctx.setEach((one) => borderColorPatch(one.inline, next)))} />
          </PRow>
          <SidesField
            label={uiText("Width")}
            name={uiText('Border width')}
            sideName={(side) => uiFormat`Width ${side}`}
            written={written}
            rendered={rendered}
            min={0}
            disabled={ctx.locked}
            toggle={[uiText('Edit width per side'), uiText('Hide width per side')]}
            toggleWhy={look ? SIDES_NEED_INSIDE : null}
            differ={WIDTHS_DIFFER}
            resetKey={ctx.element}
            onOne={(next) => (look ? aligned({ width: next }) : ctx.setEach((one) => borderWidthPatch(one.inline, next)))}
            // Widths that differ show no side's value: a side typed changes that side, each element keeps its others.
            onSides={(values) => ctx.setEach((one) => borderSidesPatch(one.inline, widthMixed ? values.map((value, i) => value || borderWidthsOf(one.inline)[i]!) : values))}
          />
        </>
      ) : null}
    </>
  );
}


/** A drag's edits share one key, so the drag is one undo step. */
let dragSerial = 0;

/** Opacity: a percentage field and a slider; a drag writes as it goes and is one undo step. */
/** The rendered opacity of each selected element of the artboard, when several are selected. */
function useSelectedOpacities(ctx: ElementContext): number[] {
  const selection = useView((s) => s.selection);
  const tick = useView((s) => s.layoutTick);
  const source = useDocument((s) => s.boards[ctx.board]?.source);
  return useMemo(() => {
    if (selection.kind !== 'elements' || selection.items.length < 2) return [];
    const api = boardApi(ctx.board);
    return selection.items.map(({ tid }) => Math.round(num(api?.inspect(tid)?.computed.opacity ?? '1') * 100));
  }, [selection, tick, source, ctx.board]); // eslint-disable-line react-hooks/exhaustive-deps
}

function OpacityRow({ ctx, opacity }: { ctx: ElementContext; opacity: string | undefined }) {
  const all = useSelectedOpacities(ctx);
  // Several elements with different opacities: the field is empty and says so; a value typed or dragged goes to all of them.
  const mixed = all.some((value) => value !== all[0]);
  const shown = Math.round(num(opacity ?? ctx.computed.opacity ?? '1') * 100);
  const drag = useRef<string | null>(null);
  const write = (value: number, coalesce?: string) => ctx.set({ opacity: value >= 100 ? null : String(Math.max(0, value) / 100) }, coalesce ? { coalesce } : {});
  return (
    <PRow label={uiText("Opacity")}>
      <PInput
        aria-label={uiText("Opacity")}
        className="w-[68px] shrink-0"
        min={0}
        max={100}
        numeric
        value={mixed || opacity === undefined ? '' : String(shown)}
        placeholder={mixed ? uiText('Mixed') : String(shown)}
        source={mixed ? undefined : ctx.varSources.opacity}
        unit="%"
        disabled={ctx.locked}
        onCommit={(next) => {
          const value = num(next);
          ctx.set({ opacity: !next || !Number.isFinite(value) || value >= 100 ? null : String(Math.max(0, value) / 100) });
        }}
      />
      <SliderInput
        aria-label={uiText("Opacity slider")}
        look={PANEL_SLIDER}
        thumbAlignment="edge-client-only"
        unit="%"
        min={0}
        max={100}
        value={shown}
        mixed={mixed}
        disabled={ctx.locked}
        onChange={(value) => {
          drag.current ??= `opacity-drag-${++dragSerial}`;
          write(value, drag.current);
        }}
        onCommit={(value) => {
          write(value, drag.current ?? undefined);
          drag.current = null;
        }}
      />
    </PRow>
  );
}

/** A single radius or edits to individual corners, clockwise in the CSS shorthand. */
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;
const CORNER_KEYS = CORNERS.map((corner) => `border-${corner}-radius`);

function RadiusRow({ ctx }: { ctx: ElementContext }) {
  const mixed = ctx.mixed('border-radius', ...CORNER_KEYS);
  const rendered = CORNER_KEYS.map((key) => ctx.computed[key] ?? '0px');
  const different = rendered.some((value) => value !== rendered[0]);
  const [split, setSplit] = useState(!mixed && different);
  const toggle = split ? uiText('One radius for every corner') : uiText('Individual corners');
  return (
    <PRow label={uiText("Radius")} title={mixed ? MIXED_ACROSS : undefined}>
      {split ? (
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5 py-1">
          {[0, 1, 3, 2].map((index) => {
            const prop = CORNER_KEYS[index]!;
            const differs = ctx.mixed(prop);
            return (
              <PInput
                key={prop}
                aria-label={uiFormat`${CORNERS[index]} radius`}
                prefix={['TL', 'TR', 'BR', 'BL'][index]}
                min={0}
                unit="px"
                value={differs ? '' : withoutUnit(ctx.shown[prop])}
                placeholder={differs ? MIXED : roundPx(rendered[index])}
                source={differs ? undefined : ctx.varSources[prop]}
                disabled={ctx.locked}
                onCommit={(next) => {
                  // The longhand overrides only this corner, keeping every other corner on each selected element.
                  ctx.set({ [prop]: next || null });
                  if (next && !mixed) rememberRadius(rendered.map((value, i) => i === index ? next : value));
                }}
              />
            );
          })}
        </div>
      ) : (
        <PInput aria-label={uiText("Corner radius")} min={0} source={mixed ? undefined : ctx.varSources['border-radius']} value={mixed || different ? '' : withoutUnit(ctx.shown['border-radius'])} placeholder={mixed || different ? MIXED : roundPx(rendered[0])} unit="px" disabled={ctx.locked} onCommit={(next) => {
          ctx.set({ 'border-radius': next || null, ...Object.fromEntries(CORNER_KEYS.map((key) => [key, null])) });
          if (next) rememberRadius(next);
        }} />
      )}
      <PTipButton label={toggle} tip={toggle} pressed={split} onClick={() => setSplit(!split)}>
        <Expand className="size-3.5" strokeWidth={1.5} />
      </PTipButton>
    </PRow>
  );
}

function AppearanceSection({ ctx }: { ctx: ElementContext }) {
  const swatches = useSystemSwatches();
  const background = ctx.inline.background;
  const plainBackground = background !== undefined && !/gradient|url\(/.test(background);
  const fill = ctx.inline['background-color'] ?? (plainBackground ? background : '') ?? '';
  const computedFill = isTransparent(ctx.computed['background-color']) ? undefined : ctx.computed['background-color'];
  const opacity = ctx.shown.opacity;
  // The background paints the text: it is the text's color, edited under Text › Color.
  const textFill = clipsToText(ctx.inline, ctx.computed);
  const fillMixed = !textFill && ctx.mixed('background-color');
  return (
    <PSection title={uiText("Appearance")}>
      <PRow label={uiText("Fill")} title={textFill ? FILL_IS_TEXT : fillMixed ? MIXED_ACROSS : undefined}>
        <span className="contents" data-reason={textFill ? 'fill' : undefined} title={textFill ? FILL_IS_TEXT : undefined}>
          <PColor
            aria-label={uiText("Fill")}
            swatches={swatches}
            value={textFill || fillMixed || isClearColor(fill) ? '' : fill}
            resolved={fillMixed ? undefined : (ctx.shown['background-color'] ?? (plainBackground ? ctx.shown.background : undefined)) || undefined}
            source={textFill || fillMixed ? undefined : (ctx.varSources['background-color'] ?? (plainBackground ? ctx.varSources.background : undefined))}
            placeholder={textFill ? uiText('Text') : fillMixed ? MIXED : (computedFill ?? uiText('None'))}
            disabled={ctx.locked || textFill}
            onCommit={(next) => ctx.setEach((one) => fillColorPatch(one.inline, one.computed, next || null))}
          />
        </span>
        <RemoveFillButton ctx={ctx} />
      </PRow>
      {textFill ? <PNote className="pt-0">{FILL_IS_TEXT}</PNote> : <LayersRow ctx={ctx} />}
      <OpacityRow ctx={ctx} opacity={opacity} />
      <RadiusRow ctx={ctx} />
      <BorderRows ctx={ctx} />
    </PSection>
  );
}

function EffectsSection({ ctx }: { ctx: ElementContext }) {
  const shadow = ctx.computed['box-shadow'];
  const shadowMixed = ctx.mixed('box-shadow');
  const transformMixed = ctx.mixed('transform');
  const anyShadow = Boolean(ctx.inline['box-shadow']) || ctx.readings.some((reading) => reading.shown['box-shadow']);
  const [extra, setExtra] = useState(false);
  const showShadow = extra || shadowMixed || anyShadow || (shadow && shadow !== 'none');
  const showTransform = extra || transformMixed || ctx.inline.transform || (ctx.computed.transform && ctx.computed.transform !== 'none');
  return (
    <PSection title={uiText("Effects")} action={extra || !showShadow || !showTransform ? <SectionToggle name={uiText("Effects")} open={extra} onChange={setExtra} /> : null}>
      {showShadow ? (
        <PRow label={uiText("Shadow")} title={shadowMixed ? MIXED_ACROSS : undefined}>
          <PInput aria-label={uiText("Shadow")} value={shadowMixed ? '' : (ctx.inline['box-shadow'] ?? '')} placeholder={shadowMixed ? MIXED : !shadow || shadow === 'none' ? uiText('None') : shadow} disabled={ctx.locked} onCommit={(next) => ctx.set({ 'box-shadow': next || null })} />
          <RemoveRowButton label={uiText("Remove shadow")} disabled={ctx.locked || !anyShadow} onClick={() => ctx.set({ 'box-shadow': null })} />
        </PRow>
      ) : null}
      {showTransform ? (
        <PRow label={uiText("Transform")} title={ctx.lockedWhy ?? (transformMixed ? MIXED_ACROSS : undefined)}>
          <PInput aria-label={uiText("Transform")} value={transformMixed ? '' : (ctx.inline.transform ?? '')} placeholder={transformMixed ? MIXED : !ctx.computed.transform || ctx.computed.transform === 'none' ? uiText('None') : ctx.computed.transform} disabled={ctx.locked || ctx.lockedWhy !== null} onCommit={(next) => ctx.set({ transform: next || null })} />
        </PRow>
      ) : null}
    </PSection>
  );
}

/** Edit a link on the selected text, including one wrapped around its contents by the toolbar. */
function LinkSection({ ctx, readOnly }: { ctx: ElementContext; readOnly: boolean }) {
  const { element, model } = ctx;
  const content = element.children.filter((child) => child.type === 'element' || (child.type === 'text' && child.value.trim()));
  const child = content.length === 1 ? content[0] : null;
  const anchor = element.tag === 'a' ? element : child?.type === 'element' && child.tag === 'a' ? child : null;
  const href = anchor ? attributeValue(anchor, 'href') ?? '' : '';
  const reason = linkBlock(anchor ?? element, true) ?? (!anchor && element.closeStart <= element.openEnd ? uiText('This element has no text to link') : null);
  const [invalid, setInvalid] = useState(false);
  const commit = (value: string) => {
    const next = linkAddress(value);
    setInvalid(Boolean(value && !next));
    if (readOnly || reason || (value && !next)) return;
    const node = anchor ?? element;
    const target = { tid: model.tidOf.get(node)!, path: elementPath(model, node) };
    if (anchor) edit(ctx.board, { kind: 'attr', target, name: 'href', value: next });
    else if (next) edit(ctx.board, { kind: 'linkText', target, href: next });
  };
  return (
    <PSection title={uiText("Link")}>
      <PRow label="URL" title={reason ?? undefined}>
        <PInput aria-label={uiText("Link address")} value={href} placeholder={uiText("Paste a link")} disabled={readOnly || Boolean(reason)}
          onCommit={commit} onDraftChange={() => setInvalid(false)} />
        {href ? (
          <PTipButton label={uiText("Remove link")} tip={uiText("Remove the link")} disabled={readOnly || Boolean(reason)} onClick={() => commit('')}>
            <Unlink className="size-3.5" />
          </PTipButton>
        ) : null}
      </PRow>
      {reason || invalid ? <PNote>{reason ?? LINK_INVALID}</PNote> : null}
    </PSection>
  );
}

function AttributesSection({ ctx, many, readOnly }: { ctx: ElementContext; many: boolean; readOnly: boolean }) {
  const { element } = ctx;
  const media = element.tag === 'img' || element.tag === 'video' || element.tag === 'svg';
  const names = element.tag === 'img' ? ['src', 'alt'] : element.tag === 'a' ? ['href'] : [];
  if (element.tag === 'iframe' && attributeValue(element, 'srcdoc') !== undefined) names.push('srcdoc');
  const target = { tid: ctx.model.tidOf.get(element)!, path: elementPath(ctx.model, element) };
  return (
    <PSection title={uiText("Attributes")}>
      {[...names, 'id', 'class'].map(name => {
        const reason = attributeBlock(element, name);
        const value = attributeValue(element, name) ?? '';
        return (
          <PRow key={name} label={name} title={reason ?? undefined}>
            <PInput aria-label={name} mono value={value} disabled={readOnly || many || !!reason}
              onCommit={text => edit(ctx.board, { kind: 'attr', target, name, value: text || null })} />
          </PRow>
        );
      })}
      {names.map(name => {
        const reason = attributeBlock(element, name);
        return reason ? <PNote key={name}>{reason}</PNote> : null;
      })}
      {media ? <PNote>{linkBlock(element)}</PNote> : null}
    </PSection>
  );
}

/* ------------------------------ element context ---------------------------- */

/** Resolves the first selected element and what the sections need. */
function useElementContext(board: string): (ElementContext & { dynamic: boolean; source: string }) | null {
  const selection = useView((s) => s.selection);
  const layoutTick = useView((s) => s.layoutTick);
  const source = useDocument((s) => s.boards[board]?.source ?? null);
  const readOnly = useDocument((s) => s.readOnly);
  const first = selection.kind === 'elements' ? selection.items[0] : undefined;
  const model = useMemo(() => (source ? templateOf(source) : null), [source]);
  const element = useMemo(() => (model && first ? resolveElement(model, first.tid, first.path) : null), [model, first]);
  const inspection = useMemo(() => (first ? (boardApi(board)?.inspect(first.tid) ?? null) : null), [board, first, source, layoutTick]); // eslint-disable-line react-hooks/exhaustive-deps
  // Several selected: each one read, so a field shows what they share and reads Mixed where they differ.
  const readings = useMemo(() => {
    if (!model || selection.kind !== 'elements' || selection.items.length < 2) return [];
    const api = boardApi(board);
    return selection.items.flatMap(({ tid, path }): PanelReading[] => {
      const one = resolveElement(model, tid, path);
      if (!one) return [];
      const read = api?.inspect(tid) ?? null;
      return [{ shown: shownStyle(styleMap(attributeValue(one, 'style') ?? ''), read?.vars ?? {}).shown, computed: read?.computed ?? {}, rect: read?.rect ?? null }];
    });
  }, [board, model, selection, layoutTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const lockedWhy = useLockedWhy();
  if (!element || !model || !source || selection.kind !== 'elements') return null;
  const dynamic = hasDynamicStyle(element);
  const locked = dynamic || readOnly;
  const authored = styleMap(attributeValue(element, 'style') ?? '');
  const { shown, sources } = shownStyle(authored, inspection?.vars ?? {});
  return {
    board,
    model,
    element,
    source,
    inline: authored,
    shown,
    varSources: sources,
    computed: inspection?.computed ?? {},
    inspection,
    locked,
    lockedWhy,
    dynamic,
    many: selection.items.length > 1,
    readings,
    mixed: (...props) => readingsDiffer(readings, props),
    set: (patch, options) => {
      if (!locked) styleSelection(patch, options);
    },
    setEach: (make, options) => {
      if (!locked) styleEach(make, options);
    },
  };
}

function ElementInspector({ board }: { board: string }) {
  const ctx = useElementContext(board);
  const readOnly = useDocument((s) => s.readOnly);
  const key = useView((s) => s.selection.kind === 'elements' ? s.selection.items.map((item) => `${item.tid}:${item.instance}`).join(',') : '');
  const editing = useView((s) => s.textEdit?.board === board && s.selection.kind === 'elements' && s.textEdit.tid === s.selection.items[0]?.tid);
  const body = useRef<HTMLDivElement>(null);
  // The panel stays mounted while a different element is selected. Edits to the current one keep its scroll position.
  useLayoutEffect(() => {
    const panel = body.current?.closest('[role="tabpanel"]');
    if (panel) panel.scrollTop = 0;
  }, [key]);
  if (!ctx) return <PNote>{uiText("The element was not found. It may have been removed by another change.")}</PNote>;
  // A grid of sibling spans is a layout even though its markup can also be edited as rich text.
  const texty = editing || hasTextControls(ctx.element, ctx.computed.display ?? ctx.inline.display);
  const layout = ctx.lockedWhy ? { ...ctx, locked: true } : ctx;
  return (
    <div key={key} ref={body}>
      {ctx.dynamic ? <PNote className="mx-3 mt-2 rounded-[8px] bg-chrome-hover text-chrome-secondary">{uiText("This element\u2019s style comes from code. Change it in Tweaks, or ask the agent.")}</PNote> : null}
      {ctx.lockedWhy ? <PNote className="mx-3 mt-2 rounded-[8px] bg-chrome-hover text-chrome-secondary">{uiFormat`${ctx.lockedWhy}: its size, position and layout stay as they are.`}</PNote> : null}
      {texty ? <TextSection ctx={ctx} source={ctx.source} /> : null}
      {/* Locked: the size and layout rows are disabled, the rest stays editable. */}
      <SizeSection ctx={layout} />
      <LayoutSection ctx={layout} text={texty} />
      {ctx.element.tag === 'img' || ctx.element.tag === 'video' ? <MediaSection ctx={ctx} readOnly={readOnly} /> : null}
      {ctx.element.tag === 'img' ? (
        <PSection title={uiText("Photo")}>
          <PictureTools target={{ board: ctx.board, tid: ctx.model.tidOf.get(ctx.element)!, path: elementPath(ctx.model, ctx.element) }} blocked={readOnly || ctx.locked || ctx.lockedWhy !== null} />
          <AdjustSliders className="px-3" filter={ctx.inline.filter} disabled={readOnly || ctx.locked} onWrite={(filter, coalesce) => ctx.set({ filter }, coalesce ? { coalesce } : {})} />
        </PSection>
      ) : null}
      <PathRoute ctx={ctx} />
      <AppearanceSection ctx={ctx} />
      <EffectsSection ctx={ctx} />
      {texty && !ctx.many ? <LinkSection ctx={ctx} readOnly={readOnly} /> : null}
      <AttributesSection ctx={ctx} many={ctx.many} readOnly={readOnly} />
    </div>
  );
}

/* ------------------------------ board inspector ---------------------------- */

function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange(on: boolean): void; disabled?: boolean; label: string }) {
  return (
    <span className="flex flex-1 justify-end">
      <SwitchInput aria-label={label} checked={checked} disabled={disabled} onChange={onChange} />
    </span>
  );
}

function BoardInspector({ path }: { path: string }) {
  const entry = useDocument((s) => s.canvas.boards[path]);
  const pages = useDocument((s) => s.canvas.pages);
  const readOnly = useDocument((s) => s.readOnly);
  const focus = useView((s) => s.focus);
  const focusRequest = useView((s) => s.focusRequest);
  const nameRow = useRef<HTMLDivElement>(null);
  // A new artboard placed from the keyboard: its name field takes focus.
  useEffect(() => {
    if (focusRequest !== `board-name:${path}`) return;
    const input = nameRow.current?.querySelector('input');
    if (!input) return;
    input.focus();
    input.select();
    useView.getState().requestFocus(null);
  }, [focusRequest, path, entry !== undefined]);
  if (!entry) return null;
  const lockedWhy = isLockedObject(entry) ? LOCKED_REASON : undefined;
  const number = (key: 'x' | 'y' | 'w' | 'h', label: string) => (
    <PInput
      aria-label={label}
      prefix={label}
      value={String(entry[key])}
      disabled={readOnly || Boolean(lockedWhy)}
      onCommit={(value) => {
        const n = num(value);
        if (Number.isFinite(n)) updateBoard(path, { [key]: Math.round(n) });
      }}
    />
  );
  return (
    <>
      <PSection title={uiText("Artboard")}>
        <div ref={nameRow} className="contents">
          <PRow label={uiText("Name")}>
            <PInput aria-label={uiText("Artboard name")} value={entry.title ?? ''} placeholder={path} disabled={readOnly} onCommit={(value) => updateBoard(path, { title: value.trim() || undefined })} />
          </PRow>
        </div>
        <PRow label={uiText("Position")} title={lockedWhy}>
          {number('x', 'X')}
          {number('y', 'Y')}
        </PRow>
        <PRow label={uiText("Size")} title={lockedWhy}>
          {number('w', 'W')}
          {number('h', 'H')}
        </PRow>
        {pages.length > 1 ? (
          <PRow label={uiText("Page")}>
            <PSelect
              aria-label={uiText("Page")}
              value={entry.page ?? pages[0]!.id}
              options={pages.map((p) => ({ value: p.id, label: p.name }))}
              disabled={readOnly}
              onChange={(value) => updateBoard(path, { page: value === pages[0]!.id ? undefined : value })}
            />
          </PRow>
        ) : null}
      </PSection>
      <PSection title={uiText("Appearance")}>
        {entry.frameless ? null : <BoardBackgroundRow paths={[path]} readOnly={readOnly} />}
        <PRow label={uiText("Radius")}>
          <PInput aria-label={uiText("Corner radius")} min={0} value={entry.radius ? String(entry.radius) : ''} placeholder="0" unit="px" disabled={readOnly} onCommit={(value) => updateBoard(path, { radius: num(value) ? Math.round(num(value)) : undefined })} />
        </PRow>
      </PSection>
      <GuideInspector guides={entry.guides} readOnly={readOnly} change={guides => updateBoard(path, { guides: guides.length ? guides : undefined })} />
      <PSection title={uiText("Prototype")}>
        <PRow label={uiText("Interactive")}>
          <Switch label={uiText("Interactive")} checked={Boolean(entry.is_interactive)} disabled={readOnly} onChange={(on) => updateBoard(path, { is_interactive: on || undefined })} />
        </PRow>
        <PRow label={uiText("Fill window")}>
          <Switch label={uiText("Fill the window when opened")} checked={entry.expand === 'fill'} disabled={readOnly} onChange={(on) => updateBoard(path, { expand: on ? 'fill' : undefined })} />
        </PRow>
        <div className="flex gap-1.5 px-3 pt-1.5">
          <PButton onClick={() => focus(path)}>
            <Play className="size-3.5" /> {uiText("Open")}
          </PButton>
          <PButton onClick={() => zoomToBoards([path])}>
            <Maximize2 className="size-3.5" /> {uiText("Zoom to")}
          </PButton>
        </div>
      </PSection>
      <PNote className="font-mono text-[11px]">project/{path}</PNote>
    </>
  );
}

/**
 * The page background of the selected framed artboards (the `body` rule of
 * each page's stylesheet): a color, a gradient or a picture. Artboards that
 * differ read `Mixed`; a page that isn't loaded turns the row off.
 */
function BoardBackgroundRow({ paths, readOnly }: { paths: readonly string[]; readOnly: boolean }) {
  const swatches = useSystemSwatches();
  const sources = useDocument((s) => paths.map((path) => s.boards[path]?.source ?? '').join('\u0000'));
  const key = paths.join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const values = useMemo(() => boardBackgrounds(paths), [sources, key]);
  if (!paths.length) return null;
  const value = values ? sharedValue(values, (each) => each) : '';
  return (
    <PRow label={uiText("Background")} title={values ? (value === MIXED ? MIXED_ACROSS : undefined) : PAGE_UNREADABLE}>
      <PColor
        aria-label={uiText("Background")}
        swatches={swatches}
        value={value === MIXED ? '' : value}
        placeholder={value === MIXED ? MIXED : undefined}
        disabled={readOnly || !values}
        onCommit={(next) => setBoardBackground(paths, next)}
      />
    </PRow>
  );
}

/** Changes several artboards' entries as one step. */
function updateBoards(change: (entry: BoardEntry) => Partial<BoardEntry>, paths: readonly string[]): void {
  useDocument.getState().updateCanvas((canvas) => {
    const boards = { ...canvas.boards };
    for (const path of paths) {
      const entry = boards[path];
      if (!entry) continue;
      const patch = change(entry);
      const next: BoardEntry = { ...entry, ...patch };
      for (const [key, value] of Object.entries(patch)) if (value === undefined) delete next[key];
      boards[path] = next;
    }
    return { ...canvas, boards };
  });
}

/**
 * Several artboards: the rows they share. A value they differ in reads
 * `Mixed`; a number typed goes to each (a signed one, `+4`, changes each
 * from its own value). Position is off: canvas objects are placed by
 * dragging them.
 */
function BoardsInspector({ paths }: { paths: readonly string[] }) {
  const boards = useDocument((s) => s.canvas.boards);
  const pages = useDocument((s) => s.canvas.pages);
  const readOnly = useDocument((s) => s.readOnly);
  const entries = paths.flatMap((path) => (boards[path] ? [boards[path]] : []));
  if (!entries.length) return null;
  const lockedWhy = entries.some((entry) => isLockedObject(entry)) ? LOCKED_REASON : undefined;
  const sizeWhy = entries.some((entry) => entry.frameless) ? SIZED_BY_CONTENT : lockedWhy;
  const shown = (values: readonly (number | string | undefined)[], none = '') => sharedValue(values, (value) => (value === undefined ? none : String(value)));
  const mixedTitle = (value: string, why?: string) => why ?? (value === MIXED ? MIXED_ACROSS : undefined);
  const numberField = (key: 'x' | 'y' | 'w' | 'h', label: string, why: string | undefined) => {
    const value = shown(entries.map((entry) => entry[key]));
    return (
      <PInput
        aria-label={label}
        prefix={label}
        value={value === MIXED ? '' : value}
        placeholder={value === MIXED ? MIXED : undefined}
        disabled={readOnly || Boolean(why)}
        onCommit={(text) => {
          const change = typedChange(text);
          if (change) updateBoards((entry) => ({ [key]: changedBy(entry[key], change, key === 'w' || key === 'h' ? 1 : -Infinity) }), paths);
        }}
      />
    );
  };
  const page = shown(entries.map((entry) => entry.page ?? pages[0]?.id));
  const radius = shown(entries.map((entry) => entry.radius), '0');
  const sizes = [shown(entries.map((entry) => entry.w)), shown(entries.map((entry) => entry.h))];
  const guides = sharedGuides(entries);
  const interactive = shown(entries.map((entry) => String(Boolean(entry.is_interactive))));
  const fill = shown(entries.map((entry) => String(entry.expand === 'fill')));
  return (
    <>
      <PSection title={uiFormat`${entries.length} artboards`}>
        <PRow label={uiText("Position")} title={POSITION_ACROSS}>
          {numberField('x', 'X', POSITION_ACROSS)}
          {numberField('y', 'Y', POSITION_ACROSS)}
        </PRow>
        <PRow label={uiText("Size")} title={mixedTitle(sizes.includes(MIXED) ? MIXED : '', sizeWhy)}>
          {numberField('w', 'W', sizeWhy)}
          {numberField('h', 'H', sizeWhy)}
        </PRow>
        {pages.length > 1 ? (
          <PRow label={uiText("Page")} title={mixedTitle(page)}>
            <PSelect
              aria-label={uiText("Page")}
              value={page === MIXED ? '' : page}
              placeholder={MIXED}
              options={pages.map((p) => ({ value: p.id, label: p.name }))}
              disabled={readOnly}
              onChange={(value) => value && updateBoards(() => ({ page: value === pages[0]!.id ? undefined : value }), paths)}
            />
          </PRow>
        ) : null}
      </PSection>
      <PSection title={uiText("Appearance")}>
        <BoardBackgroundRow paths={paths.filter((path) => boards[path] && !boards[path]!.frameless)} readOnly={readOnly} />
        <PRow label={uiText("Radius")} title={mixedTitle(radius)}>
          <PInput
            aria-label={uiText("Corner radius")}
            value={radius === MIXED || radius === '0' ? '' : radius}
            placeholder={radius === MIXED ? MIXED : '0'}
            unit="px"
            disabled={readOnly}
            onCommit={(text) => {
              const change = typedChange(text || '0');
              if (!change) return;
              const after = radiiAfter(entries.map((entry) => entry.radius), change);
              updateBoards((entry) => ({ radius: after[entries.indexOf(entry)] }), paths);
              announce(radiusSaid(after));
            }}
          />
        </PRow>
      </PSection>
      {guides ? (
        <GuideInspector guides={guides} readOnly={readOnly} change={(next) => updateBoards(() => ({ guides: next.length ? next : undefined }), paths)} />
      ) : (
        <PSection title={uiText("Layout guides")}>
          <PNote className="py-1">{GUIDES_DIFFER}</PNote>
        </PSection>
      )}
      <PSection title={uiText("Prototype")}>
        <PRow label={uiText("Interactive")} title={mixedTitle(interactive)}>
          <Switch label={uiText("Interactive")} checked={interactive === 'true'} disabled={readOnly} onChange={(on) => updateBoards(() => ({ is_interactive: on || undefined }), paths)} />
        </PRow>
        <PRow label={uiText("Fill window")} title={mixedTitle(fill)}>
          <Switch label={uiText("Fill the window when opened")} checked={fill === 'true'} disabled={readOnly} onChange={(on) => updateBoards(() => ({ expand: on ? 'fill' : undefined }), paths)} />
        </PRow>
        <div className="flex gap-1.5 px-3 pt-1.5">
          <PButton onClick={() => zoomToBoards([...paths])}>
            <Maximize2 className="size-3.5" /> {uiText("Zoom to")}
          </PButton>
        </div>
      </PSection>
    </>
  );
}

/* ------------------------------- note inspector ---------------------------- */

const SIZES: { value: Exclude<NoteSize, number>; label: string }[] = NOTE_SIZE_PRESETS.map((preset) => ({ value: preset.key, label: preset.key.toUpperCase() }));

function Swatches({ selected, onPick, disabled, ring, colorOf }: { selected?: string; onPick(color: string): void; disabled: boolean; ring?: boolean; colorOf(color: (typeof NOTE_COLORS)[number]): string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {NOTE_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          aria-label={color}
          title={color}
          disabled={disabled}
          onClick={() => onPick(color)}
          className={cn('size-[18px] rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.1)]', ring && 'border-[3px] bg-transparent', selected === color && 'outline-2 outline-offset-1 outline-chrome-accent')}
          style={ring ? { borderColor: colorOf(color) } : { background: colorOf(color) }}
        />
      ))}
    </div>
  );
}

function NoteInspector({ id }: { id: string }) {
  const note = useDocument((s) => s.canvas.notes[id]);
  const readOnly = useDocument((s) => s.readOnly);
  if (!note) return null;
  const textual = !note.kind || note.kind === 'sticky' || note.kind === 'title1' || note.kind === 'rect' || note.kind === 'oval';
  const shape = note.kind === 'rect' || note.kind === 'oval';
  const stroked = note.kind === 'section' || note.kind === 'title1' || note.kind === 'arrow' || note.kind === 'line' || note.kind === 'pen';
  const sticky = !note.kind || note.kind === 'sticky';
  const colorKey = shape || sticky ? 'fill' : 'color';
  const title = note.kind === 'title1' ? uiText('Text') : note.kind === 'pen' ? uiText('Drawing') : note.video ? uiText('Video') : note.kind ? uiText(note.kind[0]!.toUpperCase() + note.kind.slice(1)) : uiText('Sticky note');
  return (
    <>
    <PSection title={title}>
      {note.kind === 'section' && (
        <PRow label={uiText("Name")}>
          <PInput aria-label={uiText("Section name")} value={note.name ?? ''} disabled={readOnly || isLockedObject(note)}
            onCommit={name => { if (name.trim()) updateNote(id, { name: name.trim() }); }} />
        </PRow>
      )}
      <PRow label={shape ? uiText('Fill') : uiText('Color')}>
        <Swatches
          selected={note[colorKey]}
          disabled={readOnly}
          colorOf={(color) => (stroked ? NOTE_PALETTE[color].stroke : NOTE_PALETTE[color].sticky)}
          onPick={(color) => updateNote(id, { [colorKey]: note[colorKey] === color ? undefined : color })}
        />
      </PRow>
      {sticky ? (
        <PRow label={uiText("Ink")}>
          <Swatches ring selected={note.color} disabled={readOnly} colorOf={(color) => NOTE_PALETTE[color].stroke} onPick={(color) => updateNote(id, { color: note.color === color ? undefined : color })} />
        </PRow>
      ) : null}
      {shape ? (
        <PRow label={uiText("Stroke")}>
          <Swatches ring selected={note.color} disabled={readOnly} colorOf={(color) => NOTE_PALETTE[color].stroke} onPick={(color) => updateNote(id, { color: note.color === color ? undefined : color })} />
        </PRow>
      ) : null}
      {(note.kind === 'line' || note.kind === 'arrow') && (
        <LineRoute bend={noteBend(note)} disabled={readOnly || isLockedObject(note)}
          change={bend => updateNote(id, { bendU: bend?.bendU, bendV: bend?.bendV })} />
      )}
      {note.kind === 'line' || note.kind === 'arrow' ? (['headStart', 'headEnd'] as const).map(key => (
        <PRow key={key} label={key === 'headStart' ? uiText('Start') : uiText('End')}>
          <PSelect aria-label={key === 'headStart' ? uiText('Start arrowhead') : uiText('End arrowhead')} value={note[key] ?? (key === 'headEnd' && note.kind === 'arrow' ? 'filled' : 'none')}
            disabled={readOnly} options={['none', 'open', 'filled'].map(value => ({ value, label: value }))}
            onChange={value => updateNote(id, { [key]: value })} />
        </PRow>
      )) : null}
      {textual ? (
        <>
          <PRow label={uiText("Size")}>
            <PSegments
              className="flex-1"
              disabled={readOnly}
              value={typeof note.size === 'string' ? note.size : note.size ? null : note.kind === 'title1' ? 'xl' : 's'}
              options={SIZES.map((s) => ({ value: s.value, label: s.label, icon: <span className="text-[12px]">{s.label}</span> }))}
              onChange={(value) => updateNote(id, { size: value })}
            />
          </PRow>
          <PRow label={uiText("Style")}>
            <PIconButton label={uiText("Bold")} pressed={note.bold ?? note.kind === 'title1'} disabled={readOnly} onClick={() => updateNote(id, { bold: !(note.bold ?? note.kind === 'title1') })}>
              <Bold className="size-3.5" />
            </PIconButton>
            <PIconButton label={uiText("Italic")} pressed={Boolean(note.italic)} disabled={readOnly} onClick={() => updateNote(id, { italic: note.italic ? undefined : true })}>
              <Italic className="size-3.5" />
            </PIconButton>
          </PRow>
        </>
      ) : null}
      {note.kind === 'link' ? (
        <PRow label="URL">
          <PInput aria-label={uiText("Link")} value={note.href ?? ''} disabled={readOnly} onCommit={(value) => updateNote(id, { href: value.trim() || undefined })} />
        </PRow>
      ) : null}
    </PSection>
    {note.kind === 'image' ? note.video ? <NoteMediaSection id={id} note={note} readOnly={readOnly} /> : <NoteImageSection id={id} note={note} readOnly={readOnly} /> : null}
    <NoteSizeSection id={id} note={note} readOnly={readOnly} />
    {shape || note.kind === 'image' || (stroked && note.kind !== 'title1') ? <NoteStyleSection id={id} note={note} readOnly={readOnly} /> : null}
    </>
  );
}

/** Why a field of a canvas object is off, when it is: the file is view only, or the object is locked. */
export const VIEW_ONLY_REASON = uiText('View only \u2014 you can inspect this design but not change it');
export const NOTE_REASONS = {
  position: uiText('Canvas objects are placed freely on the canvas'),
  sizing: uiText('A canvas object has a fixed size \u2014 there is no parent to hug or fill'),
  sticky: uiText('A note grows with its text, then scrolls when out of space'),
  title: uiText('A title is as wide and tall as its text, up to its max width and height'),
  link: uiText('A link card is always this size'),
  oval: uiText('An ellipse is always round'),
  outsideImage: uiText('A canvas image shows an uploaded file or a project image, not an outside address.'),
} as const;

/**
 * A canvas object's size and place. Its width and height are fixed (no
 * parent to hug or fill), a sticky's height follows its text, a title is
 * as big as its text (up to its max width and height), a link card has one
 * size; lines and drawings have no width or height rows. The position
 * mode is off: canvas objects are placed freely.
 */
function NoteSizeSection({ id, note, readOnly }: { id: string; note: CanvasNote; readOnly: boolean }) {
  const locked = isLockedObject(note) ? LOCKED_REASON : undefined;
  const off = readOnly ? VIEW_ONLY_REASON : locked;
  const rect = noteRect(note);
  const sticky = !note.kind || note.kind === 'sticky';
  const fixedWhy = (axis: 'w' | 'h'): string | undefined =>
    note.kind === 'title1' ? NOTE_REASONS.title : note.kind === 'link' ? NOTE_REASONS.link : sticky && axis === 'h' ? NOTE_REASONS.sticky : undefined;
  const sizeRow = (axis: 'w' | 'h') => {
    const why = fixedWhy(axis);
    return (
      <PRow key={axis} label={axis === 'w' ? uiText('Width') : uiText('Height')} title={off ?? why}>
        <PInput
          aria-label={axis === 'w' ? 'width' : 'height'}
          min={note.kind === 'section' ? SECTION_MIN : 1}
          max={note.kind === 'section' ? SECTION_MAX : undefined}
          numeric
          unit="px"
          value={why || note[axis] === undefined ? '' : String(Math.round(note[axis]!))}
          placeholder={String(Math.round(rect[axis]))}
          disabled={Boolean(off ?? why)}
          onCommit={(value) => {
            const n = num(value);
            if (Number.isFinite(n) && n >= 1) updateNote(id, { [axis]: note.kind === 'section' ? sectionSide(n, 1200) : Math.round(n) });
          }}
        />
        <span title={off ?? NOTE_REASONS.sizing} className="w-[72px] shrink-0">
          <PSelect aria-label={axis === 'w' ? uiText('width sizing') : uiText('height sizing')} value="fixed" options={SIZING} disabled onChange={() => undefined} />
        </span>
      </PRow>
    );
  };
  const maxRow = (key: 'maxW' | 'maxH', label: string, fallback: string) => (
    <PRow key={key} label={label} title={off}>
      <PInput
        aria-label={label}
        min={1}
        numeric
        unit="px"
        value={note[key] === undefined ? '' : String(note[key])}
        placeholder={fallback}
        disabled={Boolean(off)}
        onCommit={(value) => updateNote(id, { [key]: value && num(value) >= 1 ? Math.round(num(value)) : undefined })}
      />
    </PRow>
  );
  return (
    <PSection title={uiText("Size")}>
      {isPathNote(note) ? null : (['w', 'h'] as const).map(sizeRow)}
      {note.kind === 'title1' ? [maxRow('maxW', uiText('Max width'), '1200'), maxRow('maxH', uiText('Max height'), uiText('None'))] : null}
      <PRow label={uiText("Position")} title={off ?? NOTE_REASONS.position}>
        <PSelect aria-label={uiText("Position")} value="absolute" options={POSITIONS} disabled onChange={() => undefined} />
      </PRow>
      <PRow label={uiText("Place")} title={off}>
        {(['x', 'y'] as const).map((key) => (
          <PInput
            key={key}
            aria-label={key.toUpperCase()}
            prefix={key.toUpperCase()}
            value={String(Math.round(note[key]))}
            disabled={Boolean(off)}
            onCommit={(value) => Number.isFinite(num(value)) && updateNote(id, { [key]: Math.round(num(value)) })}
          />
        ))}
      </PRow>
    </PSection>
  );
}

const OBJECT_FITS: POption[] = ['fill', 'contain', 'cover', 'none', 'scale-down'].map((value) => ({ value, label: value === 'scale-down' ? uiText('Scale down') : value[0]!.toUpperCase() + value.slice(1) }));

/** An image note's picture: where it comes from (an upload or a project image), how it fits its box and where it sits. */
function NoteImageSection({ id, note, readOnly }: { id: string; note: CanvasNote; readOnly: boolean }) {
  const css = note.css ?? {};
  const off = readOnly ? VIEW_ONLY_REASON : undefined;
  return (
    <PSection title={uiText("Image")}>
      <PRow label={uiText("Source")} title={off}>
        <PInput
          aria-label={uiText("Image source")}
          mono
          value={note.src ?? ''}
          placeholder={uiText("None")}
          disabled={readOnly}
          onCommit={(value) => {
            const next = value.trim();
            if (/^([a-z][\w+.-]*:|\/\/)/i.test(next) && !/^data:image\//i.test(next)) {
              toast.add({ title: NOTE_REASONS.outsideImage });
              return;
            }
            if (next && next !== note.src) updateNote(id, { src: next, crop: undefined, cutout: undefined });
          }}
        />
      </PRow>
      <PRow label={uiText("Alt text")} title={off}>
        <PInput
          aria-label={uiText("Alt text")}
          value={note.alt ?? ''}
          disabled={readOnly}
          onCommit={(value) => {
            const characters = Array.from(value);
            const alt = characters.slice(0, ALT_LIMIT).join('');
            if (alt !== note.alt) updateNote(id, { alt });
            announce(characters.length > ALT_LIMIT ? uiFormat`Alt text updated, cut to ${ALT_LIMIT} characters` : uiText('Alt text updated'));
          }}
        />
      </PRow>
      <PRow label="" title={off}>
        <PButton disabled={readOnly} onClick={() => pickFile('image/*', (file) => void replacePicture(id, file))}>
          <Upload className="size-3.5" /> {uiText("Replace\u2026")}
        </PButton>
      </PRow>
      <PRow label={uiText("Fit")} title={off}>
        <PSelect
          aria-label={uiText("Object fit")}
          value={css['object-fit'] ?? 'fill'}
          options={OBJECT_FITS}
          disabled={readOnly}
          onChange={(value) => {
            // A crop goes with any fit but cover, in the same undo step.
            const patch = fitPatch(note, value);
            if (patch) updateNote(id, patch);
          }}
        />
      </PRow>
      <PRow label={uiText("Position")} title={off}>
        <PInput aria-label={uiText("Object position")} value={css['object-position'] ?? ''} placeholder="center" disabled={readOnly} onCommit={(value) => setNoteCss(id, note, { 'object-position': value || null })} />
      </PRow>
    </PSection>
  );
}

/** Said when a fill a canvas object cannot take (an image) is typed. */
export const NOTE_FILL_REFUSED = uiText('A canvas object takes a color or gradient fill. To add an image, drag or paste it onto the canvas.');

/** Writes `key` of a note's css (null: removes it); a value the note does not take changes nothing and says false. */
function setNoteCss(id: string, note: CanvasNote, patch: Record<string, string | null>): boolean {
  const next: Record<string, string> = { ...note.css };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value.trim() === '') delete next[key];
    else if (noteCssValue(key, value) === null) return false;
    else next[key] = value.trim();
  }
  updateNote(id, { css: cleanNoteCss(next) });
  return true;
}

const BORDER_STYLES: POption[] = ['none', 'solid', 'dashed', 'dotted', 'double'].map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }));
const BORDER_POSITIONS: POption[] = [
  { value: 'inside', label: uiText('Inside') },
  { value: 'center', label: uiText('Center') },
  { value: 'outside', label: uiText('Outside') },
];

/**
 * The style rows of a shape or image note, written to its `css`: fill,
 * border and where it sits, radius, effects and opacity. A line takes
 * its width, dash and opacity.
 */
function NoteStyleSection({ id, note, readOnly }: { id: string; note: CanvasNote; readOnly: boolean }) {
  const css = note.css ?? {};
  const set = (patch: Record<string, string | null>) => setNoteCss(id, note, patch);
  const line = isPathNote(note);
  const opacity = css.opacity === undefined ? '' : String(Math.round((css.opacity.endsWith('%') ? Number.parseFloat(css.opacity) / 100 : Number(css.opacity)) * 100));
  const opacityRow = (
    <PRow label={uiText("Opacity")}>
      <PInput aria-label={uiText("Object opacity")} name={uiText('Opacity')} className="w-[68px] shrink-0" numeric min={0} max={100} unit="%" value={opacity} placeholder="100" disabled={readOnly}
        onCommit={(next) => set({ opacity: !next || num(next) >= 100 ? null : String(num(next) / 100) })} />
    </PRow>
  );
  if (line) {
    return (
      <PSection title={uiText("Stroke")}>
        <PRow label={uiText("Width")}>
          <PInput aria-label={uiText("Stroke width")} name={uiText('Width')} min={0} max={100} numeric unit="px" value={note.stroke === undefined ? '' : String(note.stroke)} placeholder={String(noteStroke(note).width)} disabled={readOnly}
            onCommit={(next) => updateNote(id, { stroke: next ? num(next) : undefined })} />
        </PRow>
        <PRow label={uiText("Dash")}>
          <PSelect aria-label={uiText("Dash")} value={note.dash ?? 'solid'} disabled={readOnly} options={[{ value: 'solid', label: uiText('Solid') }, { value: 'dashed', label: uiText('Dashed') }, { value: 'dotted', label: uiText('Dotted') }]}
            onChange={(value) => updateNote(id, { dash: value === 'solid' ? undefined : (value as 'dashed' | 'dotted') })} />
        </PRow>
        {opacityRow}
      </PSection>
    );
  }
  const oval = note.kind === 'oval';
  const image = note.kind === 'image';
  const position = css['border-position'] ?? 'inside';
  // An image has no border until one is given; a shape draws its palette stroke.
  const drawn = image ? Boolean(css['border-width']) : !hasCssBorder(css);
  return (
    <>
    <PSection title={uiText("Appearance")}>
      <PRow label={uiText("Fill")}>
        <PInput aria-label={uiText("Object fill")} mono value={css.background ?? css['background-color'] ?? ''} placeholder={note.fill ? shapeFill(note) : uiText('None')} disabled={readOnly}
          onCommit={(next) => {
            if (/url\(/i.test(next)) {
              toast.add({ title: NOTE_FILL_REFUSED });
              return;
            }
            const key = /gradient\(/i.test(next) ? 'background' : 'background-color';
            set({ background: null, 'background-color': null, ...(next ? { [key]: next } : {}) });
          }} />
      </PRow>
      <PRow label={uiText("Border")}>
        <PInput aria-label={uiText("Border width")} name={uiText('Border width')} className="w-[60px] shrink-0" min={0} unit="px" value={withoutUnit(css['border-width'])} placeholder={image ? '0' : hasCssBorder(css) ? '' : '3'} disabled={readOnly}
          onCommit={(next) => set({ 'border-width': next || null, ...(next && !css['border-style'] ? { 'border-style': 'solid' } : {}) })} />
        <PSelect aria-label={uiText("Border style")} className="w-[84px] shrink-0" value={css['border-style'] ?? (drawn ? 'solid' : 'none')} options={BORDER_STYLES} disabled={readOnly} onChange={(value) => set({ 'border-style': value })} />
        <PInput aria-label={uiText("Border color")} mono value={css['border-color'] ?? ''} placeholder={image || hasCssBorder(css) ? 'currentcolor' : uiText('Palette')} disabled={readOnly} onCommit={(next) => set({ 'border-color': next || null })} />
      </PRow>
      <PRow label={uiText("Alignment")}>
        <PSelect aria-label={uiText("Border alignment")} value={position} options={BORDER_POSITIONS} disabled={readOnly} onChange={(value) => set({ 'border-position': value === 'inside' ? null : value })} />
      </PRow>
      <PRow label={uiText("Radius")}>
        {oval ? (
          <span className="text-[12px] text-chrome-muted" data-reason="radius">{NOTE_REASONS.oval}</span>
        ) : (
          <PInput aria-label={uiText("Object radius")} name={uiText('Radius')} min={0} max={400} unit="px" value={withoutUnit(css['border-radius'])} placeholder={image ? '0' : String(NOTE_RECT_RADIUS)} disabled={readOnly}
            onCommit={(next) => {
              set({ 'border-radius': next || null });
              if (note.kind === 'rect') rememberRadius(next || `${NOTE_RECT_RADIUS}px`);
            }} />
        )}
      </PRow>
      {opacityRow}
    </PSection>
    <PSection title={uiText("Effects")}>
      <PRow label={uiText("Shadow")}>
        <PInput aria-label={uiText("Object shadow")} value={css['box-shadow'] ?? ''} placeholder={uiText("None")} disabled={readOnly} onCommit={(next) => set({ 'box-shadow': next || null })} />
      </PRow>
      <PRow label={uiText("Filter")}>
        <PInput aria-label={uiText("Object filter")} value={css.filter ?? ''} placeholder={uiText("None")} disabled={readOnly} onCommit={(next) => set({ filter: next || null })} />
      </PRow>
      <PRow label={uiText("Backdrop")}>
        <PInput aria-label={uiText("Backdrop blur")} name={uiText('Backdrop blur')} min={0} numeric unit="px" value={/^blur\((\d*\.?\d+)px\)$/.exec(css['backdrop-filter'] ?? '')?.[1] ?? ''} placeholder="0" disabled={readOnly}
          onCommit={(next) => set({ 'backdrop-filter': next && num(next) > 0 ? `blur(${num(next)}px)` : null })} />
      </PRow>
    </PSection>
    </>
  );
}

/* -------------------------------- canvas info ------------------------------ */

function CanvasInspector() {
  const canvas = useDocument((s) => s.canvas);
  const readOnly = useDocument((s) => s.readOnly);
  const launch = canvas.launch?.view === 'focused' ? canvas.launch.file : '';
  return (
    <>
      <PSection title={uiText("Design")}>
        <PRow label={uiText("Opens")}>
          <PSelect
            aria-label={uiText("What opens first")}
            value={launch}
            options={[{ value: '', label: uiText('The canvas') }, ...canvas.order.map((path) => ({ value: path, label: canvas.boards[path]?.title || path }))]}
            disabled={readOnly}
            onChange={(value) => useDocument.getState().updateCanvas((c) => ({ ...c, launch: value ? { view: 'focused', file: value } : { view: 'canvas' } }))}
          />
        </PRow>
        <PNote className="py-1">
          {canvas.order.length === 1 ? uiText('1 artboard') : uiFormat`${canvas.order.length} artboards`}{' \u00b7 '}{Object.keys(canvas.notes).length === 1 ? uiText('1 note') : uiFormat`${Object.keys(canvas.notes).length} notes`}
          {canvas.pages.length > 0 && <>{' \u00b7 '}{canvas.pages.length === 1 ? uiText('1 page') : uiFormat`${canvas.pages.length} pages`}</>}
        </PNote>
      </PSection>
      <PSection>
        <PNote>{uiText("Click an artboard to select an element in it, or its name to select the whole artboard. Double-click text to edit it. Drag on empty canvas to select several.")}</PNote>
      </PSection>
    </>
  );
}

const MIXED_ROW_LABELS: Record<PaintRole, string> = { text: uiText('Text color'), fill: uiText('Fill'), stroke: uiText('Stroke') };

/**
 * A count that moves on once these inputs have stayed the same for a
 * moment: merged rows read the artboards again then, not on every render.
 */
function useSettledTick(inputs: readonly unknown[]): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setTick((count) => count + 1), READ_SETTLE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, inputs);
  return tick;
}

/**
 * A selection across files, or artboards with notes: the rows every
 * member has, showing their one value or `Mixed`; a change goes to each
 * member (one undo step). Notes join the Fill row when they are shapes;
 * artboards have no color rows. Position is off with canvas objects or
 * pieces in the selection, and for locked elements.
 */
function MixedInspector({ selection }: { selection: MixedSelection | ObjectsSelection }) {
  const readOnly = useDocument((s) => s.readOnly);
  const canvas = useDocument((s) => s.canvas);
  // Re-read once the artboards settle after a change or a re-render.
  const boards = useDocument((s) => s.boards);
  const layoutTick = useView((s) => s.layoutTick);
  const settled = useSettledTick([boards, layoutTick]);
  const elements = selection.kind === 'mixed' ? selection.elements : [];
  const across = { elements, notes: selection.notes };
  const counts = selectionCounts(selection);
  const notes = selection.notes.flatMap((id) => (canvas.notes[id] ? [canvas.notes[id]] : []));
  const pieces = elements.filter((group) => canvas.boards[group.board]?.frameless).length;
  const rows = useMemo(
    () =>
      mixedRoles(mixedElementKinds(across), notes, selection.boards.length).map((role) => ({
        role,
        value: mergedValue([...mixedPaintValues(across, role), ...(role === 'fill' ? noteFillValues(selection.notes) : [])]),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selection, canvas.notes, settled],
  );
  const position = useMemo(
    () => (elements.length ? { value: mergedValue(mixedComputed(elements, 'position')), locked: anyElementLocked(elements) } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selection, settled],
  );
  const positionWhy = positionBlocked({ objects: counts.objects, pieces }) ? POSITION_ACROSS : position?.locked ? LOCKED_REASON : undefined;
  const parts = counts.elements ? [`${counts.elements} ${counts.elements === 1 ? 'element' : 'elements'}`] : [];
  if (counts.elementBoards > 1) parts.push(`on ${counts.elementBoards} artboards`);
  if (selection.boards.length) parts.push(`${parts.length ? 'and ' : ''}${selection.boards.length} ${selection.boards.length === 1 ? 'artboard' : 'artboards'}`);
  if (selection.notes.length) parts.push(`${parts.length ? 'and ' : ''}${selection.notes.length} ${selection.notes.length === 1 ? 'note' : 'notes'}`);
  const videos = !elements.length && !selection.boards.length && notes.length > 1 && notes.every((note) => note.kind === 'image' && note.video);
  return (
    <>
    {videos ? <NotesVideoSection ids={selection.notes} notes={notes} readOnly={readOnly} /> : null}
    <PSection title={uiFormat`${counts.elements + counts.objects} selected`}>
      <PNote className="py-1">{parts.join(' ')}</PNote>
      {position ? (
        <PRow label={uiText("Position")} title={positionWhy ?? (position.value === MIXED ? MIXED_ACROSS : undefined)}>
          <PSelect
            aria-label={uiText("Position")}
            value={position.value === MIXED ? '' : position.value || 'static'}
            placeholder={MIXED}
            options={POSITIONS}
            disabled={readOnly || Boolean(positionWhy)}
            onChange={(next) => next && styleMixed(elements, { position: next === 'static' ? null : next })}
          />
        </PRow>
      ) : null}
      {rows.map(({ role, value }) => (
        <PRow key={role} label={MIXED_ROW_LABELS[role]} title={value === MIXED ? MIXED_ACROSS : undefined}>
          <PColor
            aria-label={MIXED_ROW_LABELS[role]}
            value=""
            placeholder={value === MIXED ? MIXED : value || undefined}
            disabled={readOnly}
            onCommit={(next) => paintMixed(across, role, next || null)}
          />
        </PRow>
      ))}
    </PSection>
    </>
  );
}

function PropertiesBody() {
  const selection = useView((s) => s.selection);
  if (selection.kind === 'elements') return <ElementInspector key={selection.board} board={selection.board} />;
  if (selection.kind === 'mixed') return <MixedInspector selection={selection} />;
  if (selection.kind === 'objects') {
    const route = inspectorRoute(selection);
    if (route === 'board') return <BoardInspector path={selection.boards[0]!} />;
    if (route === 'note') return <NoteInspector id={selection.notes[0]!} />;
    if (route === 'boards') return <BoardsInspector paths={selection.boards} />;
    return <MixedInspector selection={selection} />;
  }
  return <CanvasInspector />;
}

/* ----------------------------------- code ---------------------------------- */

const INHERITED = ['font', 'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform'];
const looksLikeColor = (value: string) => /^(#|rgb|hsl|oklch|oklab|lab\(|lch\(|color\()/i.test(value.trim());

/** The editable text of an element: its declarations, then `@attr: value` lines. */
function codeOf(element: HtmlElement): { css: string; attrs: Map<string, string | null>; text: string } {
  const css = attributeValue(element, 'style') ?? '';
  const lines = parseStyle(css).map((d) => `${d.property}: ${d.value}${d.important ? ' !important' : ''};`);
  const attrs = new Map<string, string | null>();
  for (const attr of element.attrs) {
    const name = attr.name.toLowerCase();
    // The lock marker is not edited here (its own command sets and clears it).
    if (name === 'style' || name === LOCK_ATTRIBUTE || name.startsWith('data-dc') || name.startsWith('sc-')) continue;
    attrs.set(attr.name, attr.value);
  }
  const attrLines = [...attrs].map(([name, value]) => (value === null ? `@${name}` : `@${name}: ${value}`));
  return { css, attrs, text: [lines.join('\n'), attrLines.join('\n')].filter(Boolean).join('\n\n') };
}

/** Parses the Code tab's text back into a style string and attributes. */
function parseCode(text: string): { css: string; attrs: Map<string, string | null> } {
  const attrs = new Map<string, string | null>();
  const css: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('@')) {
      const colon = trimmed.indexOf(':');
      const name = (colon < 0 ? trimmed.slice(1) : trimmed.slice(1, colon)).trim();
      if (/^[A-Za-z_:][-A-Za-z0-9_:.]*$/.test(name)) attrs.set(name, colon < 0 ? null : trimmed.slice(colon + 1).trim());
    } else css.push(line);
  }
  return { css: serializeStyle(parseStyle(css.join('\n'))), attrs };
}

function CodeBody() {
  const selection = useView((s) => s.selection);
  const board = selection.kind === 'elements' ? selection.board : '';
  const ctx = useElementContext(board);
  const readOnly = useDocument((s) => s.readOnly);
  const code = useMemo(() => (ctx ? codeOf(ctx.element) : null), [ctx?.element]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(code?.text ?? '');
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(code?.text ?? '');
  }, [code, focused]);

  if (selection.kind !== 'elements' || !ctx || !code) {
    return (
      <div className="flex flex-col items-center px-6 py-10 text-center">
        <div className="text-[13px] font-medium text-chrome-fg">{uiText("Nothing selected")}</div>
        <div className="mt-1 text-[12px] leading-[1.45] text-chrome-muted">{uiText("Click any element in the design to edit its code here.")}</div>
      </div>
    );
  }
  const target = { tid: ctx.model.tidOf.get(ctx.element)!, path: elementPath(ctx.model, ctx.element) };
  const editable = !readOnly && !ctx.dynamic && !ctx.many;

  const commit = () => {
    if (!editable || draft === code.text) return;
    const next = parseCode(draft);
    if (next.css !== serializeStyle(parseStyle(code.css))) edit(ctx.board, { kind: 'attr', target, name: 'style', value: next.css || null });
    for (const [name, value] of next.attrs) if (!code.attrs.has(name) || code.attrs.get(name) !== value) edit(ctx.board, { kind: 'attr', target, name, value: value ?? '' });
    for (const name of code.attrs.keys()) if (!next.attrs.has(name)) edit(ctx.board, { kind: 'attr', target, name, value: null });
  };

  // What the element inherits from ancestors' inline styles.
  const seen = new Set(Object.keys(ctx.inline));
  const groups: { element: HtmlElement; rows: [string, string][] }[] = [];
  for (let parent = ctx.element.parent; parent; parent = parent.parent) {
    const map = styleMap(attributeValue(parent, 'style') ?? '');
    const rows: [string, string][] = [];
    for (const name of INHERITED) {
      const value = map[name];
      if (!value || seen.has(name) || /^(inherit|unset|initial|revert)$/.test(value) || value.includes('{{')) continue;
      seen.add(name);
      rows.push([name, value]);
    }
    if (rows.length) groups.push({ element: parent, rows });
  }
  const selectElement = (element: HtmlElement) =>
    useView.getState().select({ kind: 'elements', board: ctx.board, items: [{ tid: ctx.model.tidOf.get(element)!, path: elementPath(ctx.model, element), instance: 0 }] });

  const { name } = describeElement(ctx.element);
  return (
    <div className="flex flex-col">
      <div className="truncate px-3.5 pt-2.5 font-mono text-[11px] text-chrome-muted">
        &lt;{ctx.element.tag}&gt;
        <span className="ml-2 font-sans">
          {name} {detailOf(ctx.element)}
        </span>
      </div>
      <textarea
        aria-label={uiText("Inline CSS and attributes")}
        value={draft}
        readOnly={!editable}
        spellCheck={false}
        placeholder={uiText('Nothing set on this element yet.\nType  color: red;  to style it.')}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (isComposingKey(event.nativeEvent)) return;
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape') {
            setDraft(code.text);
            event.currentTarget.blur();
          }
        }}
        rows={Math.max(4, draft.split('\n').length + 1)}
        className="w-full resize-none bg-transparent px-3.5 py-3 font-mono text-[11.5px] leading-[1.55] text-chrome-fg outline-none placeholder:whitespace-pre placeholder:text-chrome-muted"
      />
      {ctx.dynamic ? <PNote className="pt-0">{uiText("This element\u2019s style comes from code. Change it in Tweaks, or ask the agent.")}</PNote> : null}
      {groups.map((group) => (
        <div key={ctx.model.tidOf.get(group.element)} className="border-t border-chrome-sep px-3.5 pb-3 pt-2.5 text-[12px]">
          <div className="mb-1 flex items-center gap-1.5 text-chrome-muted">
            {uiText("From")}
            <button type="button" onClick={() => selectElement(group.element)} className="rounded-[4px] px-1 font-mono text-[11.5px] text-chrome-secondary hover:bg-chrome-hover hover:text-chrome-fg">
              {selectorOf(group.element)}
            </button>
          </div>
          {group.rows.map(([prop, value]) => (
            <div key={prop} className="group flex h-6 items-center gap-1.5 rounded-[6px] pl-2 font-mono text-[11.5px] hover:bg-chrome-hover">
              <span className="w-[100px] shrink-0 truncate text-chrome-muted">{prop}</span>
              {looksLikeColor(value) ? <span className="size-3 shrink-0 rounded-[3px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.1)]" style={{ background: value }} /> : null}
              <span className="min-w-0 flex-1 truncate text-chrome-secondary" title={value}>
                {value}
              </span>
              {editable ? (
                <Tip label={uiText("Set on this element")} side="left">
                  <PIconButton label={uiText("Set on this element")} className="size-5 opacity-0 group-hover:opacity-100" onClick={() => ctx.set({ [prop]: value })}>
                    <Plus className="size-3.5" />
                  </PIconButton>
                </Tip>
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------- tweaks --------------------------------- */

/** The artboard Tweaks applies to. */
function useTweakBoard(): string | null {
  const selection = useView((s) => s.selection);
  const focused = useView((s) => s.focused);
  if (focused) return focused;
  if (selection.kind === 'elements') return selection.board;
  if (selection.kind === 'objects' && selection.boards.length === 1) return selection.boards[0]!;
  return null;
}

function TweakControl({ board, name, spec, value }: { board: string; name: string; spec: PropSpec; value: unknown }) {
  const set = (next: unknown) => useView.getState().setOverride(board, name, next);
  switch (spec.editor) {
    case 'boolean':
      return <Switch label={name} checked={Boolean(value)} onChange={set} />;
    case 'color':
      return <PColor aria-label={name} value={typeof value === 'string' ? value : ''} onCommit={set} />;
    case 'enum':
      return (
        <PSelect
          aria-label={name}
          value={value === undefined ? null : String(value)}
          options={(spec.options ?? []).map((o) => ({ value: String(o), label: String(o) }))}
          onChange={(picked) => set((spec.options ?? []).find((o) => String(o) === picked) ?? picked)}
        />
      );
    case 'range':
      return (
        <>
          <PInput
            aria-label={uiFormat`${name} value`}
            name={name}
            className="w-[68px] shrink-0"
            numeric
            min={spec.min ?? 0}
            max={spec.max ?? 100}
            step={spec.step ?? 1}
            unit={spec.unit}
            value={value === undefined || value === null ? '' : String(value)}
            onCommit={(next) => {
              const n = num(next);
              if (Number.isFinite(n)) set(n);
            }}
          />
          {/* A range with no step drags in a thousand steps; its keys still move by the field's step. */}
          <SliderInput aria-label={name} look={PANEL_SLIDER} thumbAlignment="edge-client-only" unit={spec.unit} min={spec.min ?? 0} max={spec.max ?? 100}
            step={spec.step ?? ((spec.max ?? 100) - (spec.min ?? 0)) / 1000} {...(spec.step === undefined ? { keyStep: 1 } : {})}
            value={Number(value ?? spec.min ?? 0)} onChange={set} />
        </>
      );
    case 'int':
    case 'float':
      return (
        <PInput
          aria-label={name}
          value={typeof value === 'number' ? String(value) : ''}
          unit={spec.unit}
          onCommit={(next) => {
            const n = num(next);
            if (!Number.isFinite(n)) return;
            const clamped = clamp(n, spec.min ?? -Infinity, spec.max ?? Infinity);
            set(spec.editor === 'int' ? Math.round(clamped) : clamped);
          }}
        />
      );
    default:
      return <PInput aria-label={name} value={value === undefined || value === null ? '' : String(value)} onCommit={set} />;
  }
}

/** The element tweaks on an artboard, each a way to its element. */
function BoardTweakList({ board, source }: { board: string; source: string }) {
  const listed = useMemo(() => boardTweaks(board), [board, source]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!listed.length) return null;
  const model = templateOf(source);
  return (
    <div data-board-tweaks="">
      <PSection title={uiText("On this artboard")}>
        <div className="flex flex-col items-start gap-0.5">
          {listed.flatMap(({ address, names }) => {
            const element = resolveElement(model, address.tid, address.path);
            const where = element ? (elementLabel(element) ?? describeElement(element).name) : '';
            return names.map((name, at) => (
              <button
                key={`${address.tid}:${at}`}
                type="button"
                className="flex max-w-full items-center gap-2 rounded-[6px] px-1.5 py-1 text-left text-[12px] text-chrome-fg hover:bg-chrome-hover"
                onClick={() => useView.getState().select({ kind: 'elements', board, items: [{ ...address, instance: 0 }] })}
              >
                <span className="shrink-0">{name}</span>
                <span className="min-w-0 truncate text-chrome-muted">{where}</span>
              </button>
            ));
          })}
        </div>
      </PSection>
    </div>
  );
}

function TweaksBody() {
  const board = useTweakBoard();
  const source = useDocument((s) => (board ? (s.boards[board]?.source ?? null) : null));
  const readOnly = useDocument((s) => s.readOnly);
  const overrides = useView((s) => (board ? s.overrides[board] : undefined));
  const selection = useView((s) => s.selection);
  const doc = useMemo(() => (source ? parseDcDocument(source) : null), [source]);

  const empty = (text: string) => <div className="px-6 py-10 text-center text-[11.5px] leading-[1.5] text-chrome-muted">{text}</div>;
  if (!board) return empty(uiText('Select an artboard to see its tweakable controls.'));
  if (!doc) return null;
  // One element selected: its own tweaks come first, above the artboard's.
  const item = selection.kind === 'elements' && selection.board === board && selection.items.length === 1 && !readOnly ? selection.items[0]! : null;
  const seat = item ? <ElementTweaks key={`${item.tid}:${item.path.join('.')}`} target={{ board, tid: item.tid, path: item.path }} /> : null;
  if (doc.propsError) return <>{seat}<PNote className="text-danger">{doc.propsError}</PNote></>;
  const entries = tweakEntries(doc.props);
  if (!entries.length) {
    return (
      <>
        {seat ?? <TweakAsk disabled={readOnly} />}
        {seat ? null : <BoardTweakList board={board} source={source!} />}
        {seat ? null : empty(uiText('This design has no tweaks yet. Ask the agent in chat to add some, and they show up here.'))}
      </>
    );
  }
  const groups = new Map<string, [string, PropSpec][]>();
  for (const entry of entries) {
    const key = entry[1].section ?? '';
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const changed = Boolean(overrides && Object.keys(overrides).length > 0);
  return (
    <div className="flex min-h-full flex-col">
      {seat ?? <TweakAsk disabled={readOnly} />}
      {seat ? <div className="border-t border-chrome-sep px-3 pt-3 text-[11px] font-medium text-chrome-muted">{uiText("Whole artboard")}</div> : null}
      <div className="flex-1">
        {[...groups].map(([section, list]) => (
          <PSection key={section || '_'} title={section || undefined}>
            {list.map(([name, spec]) => (
              <PRow key={name} label={spec.label ?? name} title={name}>
                <TweakControl board={board} name={name} spec={spec} value={overrides && name in overrides ? overrides[name] : spec.default} />
              </PRow>
            ))}
          </PSection>
        ))}
        {seat ? null : <BoardTweakList board={board} source={source!} />}
      </div>
      <div className="sticky bottom-0 flex justify-end gap-1.5 border-t border-chrome-sep bg-chrome px-2 py-3">
        <PButton disabled={!changed} onClick={() => useView.getState().clearOverrides(board)}>
          <RotateCcw className="size-3.5" /> {uiText("Reset")}
        </PButton>
        {readOnly ? null : (
          <PButton
            primary
            disabled={!changed}
            onClick={() => {
              if (edit(board, { kind: 'props', values: overrides! })) useView.getState().clearOverrides(board);
            }}
          >
            <Save className="size-3.5" /> {uiText("Save as defaults")}
          </PButton>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------- panel --------------------------------- */

const WIDTH_KEY = 'mc-side/width';
const OUTLINE_KEY = 'mc-side/outline';
const maxWidth = () => Math.min(560, window.innerWidth - 120);

const CUSTOM_WIDTH_KEY = 'mc-side/custom-width';
const DEFAULT_WIDTH = 336;
const MIN_WIDTH = 285;
/** Pointer travel before a press on the grip resizes. */
const RESIZE_AFTER = 3;
/** Pointer travel after which a press is no click. */
const CLICK_SLOP = 8;
/** A click waits this long, so a double click does nothing. */
const CLICK_DELAY = 500;

/**
 * The panel's resize grip. Dragging sets the width (a width that is no
 * preset is kept as the custom one); a click or Enter steps through the
 * presets (see `nextPanelWidth`).
 */
function PanelGrip({ width, onWidth }: { width: number; onWidth(width: number): void }) {
  const press = useRef<{ x: number; y: number; start: number; resizing: boolean; click: boolean; last: number } | null>(null);
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pending.current), []);
  const widths = (): PanelWidths => ({ default: DEFAULT_WIDTH, min: MIN_WIDTH, max: maxWidth(), custom: stored(CUSTOM_WIDTH_KEY, 0) || null });
  const step = (): void => {
    const next = nextPanelWidth(width, widths());
    onWidth(next);
    store(WIDTH_KEY, next);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={uiText("Resize panel")}
      aria-valuenow={Math.round(width)}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={Math.round(maxWidth())}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        press.current = { x: event.clientX, y: event.clientY, start: width, resizing: false, click: true, last: width };
      }}
      onPointerMove={(event) => {
        const current = press.current;
        if (!current) return;
        const dx = event.clientX - current.x;
        if (Math.hypot(dx, event.clientY - current.y) > CLICK_SLOP) current.click = false;
        if (!current.resizing && Math.abs(dx) <= RESIZE_AFTER) return;
        current.resizing = true;
        current.click = false;
        current.last = clamp(current.start - dx, MIN_WIDTH, maxWidth());
        onWidth(current.last);
      }}
      onPointerUp={(event) => {
        const current = press.current;
        if (!current) return;
        press.current = null;
        event.currentTarget.releasePointerCapture(event.pointerId);
        if (current.resizing) {
          store(WIDTH_KEY, current.last);
          if (!isFixedPreset(current.last, { default: DEFAULT_WIDTH, min: MIN_WIDTH, max: maxWidth() })) store(CUSTOM_WIDTH_KEY, current.last);
          return;
        }
        if (!current.click) return;
        window.clearTimeout(pending.current);
        pending.current = window.setTimeout(step, CLICK_DELAY);
      }}
      onDoubleClick={() => window.clearTimeout(pending.current)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation();
        step();
      }}
      className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize outline-none focus-visible:bg-chrome-accent/40"
    />
  );
}

/** The layers list with its bottom resize handle. */
function OutlinePane() {
  const [height, setHeight] = useState(() => clamp(stored(OUTLINE_KEY, 180), 72, 480));
  const [start, setStart] = useState(height);
  const drag = useDragResize(
    ({ dy }) => setHeight(clamp(start + dy, 72, 480)),
    () => setStart((h) => (store(OUTLINE_KEY, height), height ?? h)),
  );
  return (
    <div className="relative max-h-[45%] shrink-0 border-b border-chrome-sep" style={{ height }}>
      <Outline />
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={uiText("Resize layers list")}
        {...drag}
        onPointerDown={(event) => {
          setStart(height);
          drag.onPointerDown(event);
        }}
        className="absolute inset-x-0 -bottom-1 z-10 h-2 cursor-row-resize"
      />
    </div>
  );
}

const SHEET_KEY = 'mc-side/sheet-height';

/** Room the sheet keeps at its foot for the canvas tools, which stay over it. */
export const SHEET_FOOT = 64;

/** Whether the window is narrow enough for the panel to be a bottom sheet. */
export function useSheetLayout(): boolean {
  const [narrow, setNarrow] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(SHEET_QUERY).matches);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const query = matchMedia(SHEET_QUERY);
    const change = (): void => setNarrow(query.matches);
    query.addEventListener('change', change);
    change();
    return () => query.removeEventListener('change', change);
  }, []);
  return narrow;
}

/** The sheet's heights in this window: it never covers the top bar. */
const currentSheetHeights = () => sheetHeights(window.innerHeight, SHEET_FOOT, Math.max(160, window.innerHeight - 56));

/**
 * The grip along the top of the bottom sheet: drag it, or use the arrow keys
 * (Home and End go to the shortest and the tallest); a click or Enter steps
 * between the opening height, the tallest and the shortest.
 */
function SheetGrip({ height, onHeight }: { height: number; onHeight(height: number): void }) {
  const press = useRef<{ y: number; start: number; last: number; moved: boolean } | null>(null);
  const heights = currentSheetHeights();
  const set = (next: number, keep = true): void => {
    const value = Math.round(clamp(next, heights.min, heights.max));
    onHeight(value);
    if (keep) store(SHEET_KEY, value);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={uiText("Resize sheet")}
      aria-valuemin={heights.min}
      aria-valuemax={heights.max}
      aria-valuenow={Math.round(height)}
      aria-valuetext={uiFormat`${Math.round(height)} pixels tall`}
      className="flex h-4 shrink-0 cursor-row-resize touch-none items-center justify-center outline-none focus-visible:bg-chrome-accent/20"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        press.current = { y: event.clientY, start: height, last: height, moved: false };
      }}
      onPointerMove={(event) => {
        const current = press.current;
        if (!current) return;
        const dy = event.clientY - current.y;
        if (!current.moved && Math.abs(dy) < 4) return;
        current.moved = true;
        current.last = clamp(current.start - dy, heights.min, heights.max);
        set(current.last, false);
      }}
      onPointerUp={(event) => {
        const current = press.current;
        press.current = null;
        if (!current) return;
        event.currentTarget.releasePointerCapture(event.pointerId);
        set(current.moved ? current.last : nextSheetHeight(height, heights));
      }}
      onKeyDown={(event) => {
        const by = event.shiftKey ? 64 : 16;
        const next =
          event.key === 'ArrowUp' ? height + by : event.key === 'ArrowDown' ? height - by : event.key === 'Home' ? heights.min : event.key === 'End' ? heights.max : event.key === 'Enter' ? nextSheetHeight(height, heights) : null;
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        set(next);
      }}
    >
      <span aria-hidden className="h-1 w-9 rounded-full bg-chrome-line" />
    </div>
  );
}

const TAB = 'h-7 shrink-0 rounded-lg px-2 text-[13px] font-control text-chrome-secondary outline-none transition-colors hover:text-chrome-fg data-[active]:bg-chrome-selected data-[active]:text-chrome-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-chrome-accent';

export function PropertiesPanel() {
  const panel = useView((s) => s.panel);
  const setPanel = useView((s) => s.setPanel);
  const togglePanel = useView((s) => s.togglePanel);
  const [width, setWidth] = useState(() => clamp(stored(WIDTH_KEY, DEFAULT_WIDTH), MIN_WIDTH, maxWidth()));
  // A narrower window narrows the panel with it.
  useEffect(() => {
    const fit = () => setWidth((current) => clamp(current, MIN_WIDTH, maxWidth()));
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const sheet = useSheetLayout();
  const [sheetHeight, setSheetHeight] = useState(() => {
    if (typeof window === 'undefined') return 384;
    const heights = currentSheetHeights();
    return clamp(stored(SHEET_KEY, heights.home), heights.min, heights.max);
  });
  // A shorter window shortens the sheet with it.
  useEffect(() => {
    if (!sheet) return;
    const fit = () => setSheetHeight((current) => {
      const heights = currentSheetHeights();
      return clamp(current, heights.min, heights.max);
    });
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [sheet]);

  return (
    <aside
      data-properties-panel
      data-sheet={sheet ? '' : undefined}
      className={
        sheet
          ? 'fixed inset-x-0 bottom-0 z-40 flex flex-col rounded-t-[14px] bg-chrome text-chrome-fg shadow-chrome-popup'
          : 'relative z-10 mb-2 mr-2 mt-14 flex min-h-0 shrink-0 flex-col rounded-xl bg-chrome text-chrome-fg shadow-chrome'
      }
      style={sheet ? { height: sheetHeight, paddingBottom: SHEET_FOOT } : { width }}
    >
      {sheet ? <SheetGrip height={sheetHeight} onHeight={setSheetHeight} /> : <PanelGrip width={width} onWidth={setWidth} />}
      <BaseTabs.Root value={panel} onValueChange={(value) => setPanel(value as typeof panel)} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
        <div className="flex shrink-0 items-center gap-1 p-2">
          <BaseTabs.List className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none]">
            <BaseTabs.Tab value="properties" className={TAB}>
              {uiText("Properties")}
            </BaseTabs.Tab>
            <BaseTabs.Tab value="code" className={TAB}>
              {uiText("Code")}
            </BaseTabs.Tab>
            <BaseTabs.Tab value="tweaks" className={TAB}>
              {uiText("Tweaks")}
            </BaseTabs.Tab>
            <BaseTabs.Tab value="theme" className={TAB}>
              {uiText("Theme")}
            </BaseTabs.Tab>
          </BaseTabs.List>
          <Tip label={uiText("Close")} shortcut={`${MOD}\\`}>
            <button type="button" aria-label={uiText("Close panel")} onClick={togglePanel} className="flex size-7 shrink-0 items-center justify-center rounded-lg hover:bg-chrome-hover">
              <X className="size-4" strokeWidth={1.6} />
            </button>
          </Tip>
        </div>
        <div className="flex min-h-0 flex-1 flex-col border-t border-chrome-sep">
          {panel !== 'tweaks' && panel !== 'theme' ? <OutlinePane /> : null}
          {panel === 'properties' ? <ElementAlignmentRow /> : null}
          <BaseTabs.Panel value="properties" className="min-h-0 flex-1 overflow-y-auto outline-none [scrollbar-width:thin]">
            <PropertiesBody />
          </BaseTabs.Panel>
          <BaseTabs.Panel value="code" className="min-h-0 flex-1 overflow-y-auto outline-none">
            <CodeBody />
          </BaseTabs.Panel>
          <BaseTabs.Panel value="tweaks" className="min-h-0 flex-1 overflow-y-auto outline-none">
            <TweaksBody />
          </BaseTabs.Panel>
          <BaseTabs.Panel value="theme" className="min-h-0 flex-1 overflow-y-auto outline-none">
            <ThemePanel />
          </BaseTabs.Panel>
        </div>
      </BaseTabs.Root>
    </aside>
  );
}
