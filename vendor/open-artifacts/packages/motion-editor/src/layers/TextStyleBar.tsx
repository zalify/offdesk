/**
 * The text styles of a line of words, on a bar that floats over the words: in full screen, where the Layers section
 * is not offered. Pressing a word on the picture (or its field under Text taking focus) opens it for the word's line.
 * The style chip (weight, size, line height, letter spacing), the color, Bold and Italic; the alignment; then Reset
 * and Close, which stay on the bar when the rest folds into More tools.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ALargeSmall, Bold, Check, ChevronDown, Italic, MoveHorizontal, RotateCcw, UnfoldVertical, X } from 'lucide-react';
import { announce, isApplePlatform } from '@openartifactsai/editor-kit';
import { ChromeButton, ChromeMenu, ChromeMenuItem, ChromePopover, FoldDivider, FoldGroup, FoldToolbar, TipButton, TipGroup, ToolButton, type FoldBand } from '@openartifactsai/editor-kit/react';
import { ColorPicker, NumberInput, SelectInput, Tabs, isComposingKey } from '@openartifactsai/ui';
import { LINE_FONT_WORDS, TEXT_ALIGNS, type TextBox } from '@openartifactsai/motion-core';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import type { StageOverlayContext } from '../player/overlays.ts';
import { useComments } from '../comments/comments.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { useEditableWords } from '../text/text-store.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { pickLayer } from './reader.ts';
import { useLayers } from './store.ts';
import { stretchTakesRetouch } from './stretch.ts';
import { closeTextBar, useTextBar } from './text-bar.ts';
import { alignKey, boldItalicKey, commonSizes, nextSizeStep, placeTextBar, sizeStepKey, styleChipLabel, textBarApplies, textRowForWord, wordEdges, type Edges, type TextBarPlace } from './text-bar-place.ts';
import { LineFontMenu } from './LineFontMenu.tsx';
import { loadBuiltinPreview, previewFontFamily, useFontPreviews } from '../style/font-previews.ts';
import { sizeRowPreviewPx } from './text-size-styles.ts';
import { TEXT_KEYS, useTextStyles, type TextStyleModel, type TypeNumberControl } from './text-style-model.ts';
import { ALIGN_ICONS } from './TextStyleGroup.tsx';
import { TextColorBox } from './TextColorBox.tsx';
import * as words from './words.ts';

/** Fields where typing is the field's own: Cmd+B and Cmd+I leave them alone, but for the words' own fields under Text. */
const OTHER_FIELD = 'input:not([type="range"]), textarea, select, [contenteditable="true"], [contenteditable=""]';
const WORD_FIELD = '[data-video-text]';
const OPEN_OVERLAY = '[role="dialog"]:not([data-toast]), [role="alertdialog"]:not([data-toast])';

/** Whether the bar may show, as the stores have it now. */
function useTextBarApplies(): boolean {
  const fullscreen = useUi((s) => s.fullscreen);
  const tweaksOpen = useUi((s) => s.panel === TWEAKS_PANEL);
  const ready = useFilm((s) => s.stage === 'ready');
  const playing = usePlayback((s) => s.playing);
  const commenting = useComments((s) => s.on);
  const readOnly = useWorking((s) => !editingShown(s));
  return textBarApplies({ fullscreen, tweaksOpen, ready, playing, commenting, readOnly });
}

const NO_BOXES: readonly TextBox[] = [];

/** The stage overlay: finds the line of the word the bar is for, picks its layer for its styles, and shows the bar. */
export function TextStyleBarOverlay({ box, scale }: StageOverlayContext): ReactElement | null {
  const on = useTextBarApplies();
  const id = useTextBar((s) => s.id);
  const { words: list } = useEditableWords();
  const boxes = (id === null ? undefined : list.find((word) => word.id === id)?.boxes) ?? NO_BOXES;
  const rows = useLayers((s) => s.report?.rows ?? null);
  const pickedId = useLayers((s) => s.pickedId);
  const stretch = useLayers((s) => s.stretch);
  const scenes = useFilm((s) => s.meta?.scenes ?? null);
  const row = useMemo(() => (on && id !== null ? textRowForWord(rows, boxes) : null), [on, id, rows, boxes]);

  useEffect(() => {
    if (row === null) return;
    if (useTextBar.getState().rowId !== row.id) useTextBar.setState({ rowId: row.id });
    if (pickedId !== row.id) pickLayer(row, 'keep');
  }, [row, pickedId]);

  const edges = useMemo(() => wordEdges(boxes, scale), [boxes, scale]);
  if (row === null || edges === null || pickedId !== row.id || stretch === null || !stretchTakesRetouch(stretch, scenes)) return null;
  return <TextStyleBar key={row.id} row={row} edges={edges} view={box} />;
}

/** The bar over one line's words. */
function TextStyleBar({ row, edges, view }: { row: LayerRow; edges: Edges; view: { width: number; height: number } }): ReactElement | null {
  const { model } = useTextStyles(row);
  const bar = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<TextBarPlace | null>(null);
  const [band, setBand] = useState<FoldBand | undefined>(undefined);
  const latest = useRef(model);
  latest.current = model;

  // Placed once its size is known, and again as it or the picture changes size.
  useLayoutEffect(() => {
    const element = bar.current;
    if (element === null) return;
    const measure = (): void => {
      const next = placeTextBar(view, { width: element.offsetWidth, height: element.offsetHeight }, edges);
      setPlace((was) => (was !== null && (Object.keys(next) as (keyof TextBarPlace)[]).every((key) => was[key] === next[key]) ? was : next));
      // The More tools card opens inside the player, which cuts off what goes past it.
      const area = element.closest('[data-video-player-area]')?.getBoundingClientRect();
      setBand((was) => (area === undefined || (was?.top === area.top && was.bottom === area.bottom) ? was : { top: area.top, bottom: area.bottom }));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [model !== null, view.width, view.height, edges.left, edges.top, edges.right, edges.bottom]);

  // Cmd+B and Cmd+I toggle Bold and Italic while the bar shows.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const apple = isApplePlatform();
      const key = boldItalicKey(event, apple);
      const step = sizeStepKey(event, apple);
      const side = alignKey(event, apple);
      if ((key === null && step === null && side === null) || event.defaultPrevented || isComposingKey(event)) return;
      const target = event.target instanceof Element ? event.target : null;
      if ((target?.matches(OTHER_FIELD) === true && target.closest(WORD_FIELD) === null) || document.querySelector(OPEN_OVERLAY) !== null) return;
      const now = latest.current;
      if (now === null) return;
      // Alignment keys are the words' own only while their field has the focus.
      const aligns = side !== null && now.align !== null && target?.closest(WORD_FIELD) !== null && target?.matches('textarea') === true;
      const px = now.px;
      if (key === null && !aligns && (step === null || px === null || px.value === null)) return;
      event.preventDefault();
      if (event.repeat) return;
      if (aligns && side !== null) return now.setAlign(side);
      if (step !== null && px !== null && px.value !== null) return px.commit(nextSizeStep(px.value, step, px.min, px.max));
      if (key === null) return;
      const toggle = key === 'b' ? boldPress(now) : italicPress(now);
      if (toggle !== null) toggle();
      else announce(key === 'b' ? boldNote(now) : italicNote(now));
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  if (model === null) return null;
  const reset = model.reset(...TEXT_KEYS);
  const bold = boldPress(model);
  const italic = italicPress(model);
  const align = model.align;
  return (
    <TipGroup>
      <FoldToolbar
        ref={bar}
        aria-label={words.TEXT_STYLES_TITLE}
        data-video-text-bar=""
        className="absolute z-[8]"
        style={place === null ? { left: 0, top: 0, visibility: 'hidden' } : { left: place.left, top: place.top }}
        fold
        foldKey={row.id}
        placed={place?.placed ?? 'above'}
        limit={place?.most ?? Math.max(0, view.width - 16)}
        band={band}
      >
        <FoldGroup>
          {hasStyleFields(model) ? <StyleChip model={model} /> : null}
          {model.ink !== null ? (
            <ColorPicker
              aria-label={words.TEXT_COLOR}
              value={model.ink.value}
              mixed={model.ink.mixed.length > 0}
              mixedColors={model.ink.mixed}
              alpha={false}
              swatches={model.swatches}
              side="top"
              onChange={model.ink.live}
              onCommit={model.ink.commit}
              trigger={
                <ChromeButton square aria-label={words.TEXT_COLOR} title={words.TEXT_COLOR}>
                  <TextColorBox ink={model.ink.value} colors={model.ink.mixed} />
                </ChromeButton>
              }
            />
          ) : null}
          <TipButton square tip={boldNote(model)} aria-label={words.BOLD} pressed={bold === null ? undefined : model.bold?.pressed} disabled={bold === null} onClick={() => bold?.()}>
            <Bold className="size-4" />
          </TipButton>
          <TipButton square tip={italicNote(model)} aria-label={words.ITALIC} pressed={italic === null ? undefined : model.italic === true} disabled={italic === null} onClick={() => italic?.()}>
            <Italic className="size-4" />
          </TipButton>
        </FoldGroup>
        {align !== null ? (
          <>
            <FoldDivider />
            <FoldGroup>
              <ChromeMenu
                side="top"
                tip={{ label: words.alignedTo(words.ALIGN_LABELS[align]) }}
                trigger={
                  <ChromeButton square aria-label={words.alignedTo(words.ALIGN_LABELS[align])}>
                    {ALIGN_ICONS[align]}
                  </ChromeButton>
                }
              >
                {TEXT_ALIGNS.map((side) => (
                  <ChromeMenuItem key={side} checked={side === align} icon={ALIGN_ICONS[side]} onSelect={() => model.setAlign(side)}>
                    {words.ALIGN_LABELS[side]}
                  </ChromeMenuItem>
                ))}
              </ChromeMenu>
            </FoldGroup>
          </>
        ) : null}
        <FoldDivider />
        <FoldGroup tail>
          <TipButton square tip={reset === null ? words.NOTHING_TO_RESET : words.RESET_TEXT_STYLES} aria-label={words.RESET} data-video-text-bar-reset="" disabled={reset === null} onClick={() => reset?.()}>
            <RotateCcw className="size-4" />
          </TipButton>
          <ToolButton size="md" label={words.CLOSE} icon={<X />} onClick={() => closeTextBar(true)} />
        </FoldGroup>
      </FoldToolbar>
    </TipGroup>
  );
}

/** Whether the chip has fields to hold: weight, size, line height or letter spacing. */
const hasStyleFields = (model: TextStyleModel): boolean => model.font !== null || weightOffered(model) || model.px !== null || model.leading !== null || model.tracking !== null;

const weightOffered = (model: TextStyleModel): boolean => model.weight !== null && model.weights.length > 0 && !model.owns('weight');

const boldPress = (model: TextStyleModel): (() => void) | null => {
  const bold = model.bold;
  return bold === null || model.owns('weight') ? null : () => model.setWeight(bold.to);
};

const italicPress = (model: TextStyleModel): (() => void) | null => {
  const italic = model.italic;
  return italic === null || model.owns('italic') ? null : () => model.setItalic(!italic);
};

/** What Bold says: its name, or why it is off. */
function boldNote(model: TextStyleModel): string {
  if (model.owns('weight')) return words.OWN_STYLE_REASON;
  if (model.weight === null) return words.WEIGHT_FIXED;
  if (model.bold !== null) return words.BOLD;
  return model.weights.length < 2 ? words.ONE_WEIGHT : words.NO_BOLD_WEIGHT;
}

function italicNote(model: TextStyleModel): string {
  if (model.owns('italic')) return words.OWN_STYLE_REASON;
  return model.italic === null ? words.ITALIC_FIXED : words.ITALIC;
}

/** The chip that shows the style the words wear, and opens the film's own sizes and the fields that set them. */
function StyleChip({ model }: { model: TextStyleModel }): ReactElement {
  const [open, setOpen] = useState(false);
  const [pane, setPane] = useState<'styles' | 'custom'>('styles');
  const weightText = weightOffered(model) && model.weight !== null ? (model.italic === true ? words.italicName(words.weightName(model.weight)) : words.weightName(model.weight)) : null;
  const sizes = model.sizes;
  const label =
    model.mixedWeight || model.px?.mixed
      ? words.MIXED
      : sizes?.worn != null
        ? words.SIZE_STYLE_NAMES[sizes.worn]
        : styleChipLabel(weightText, model.px?.value ?? null, model.font !== null ? LINE_FONT_WORDS.label : words.SPACING);
  const fields = <StyleFields model={model} />;
  return (
    <ChromePopover
      side="top"
      label={words.TEXT_STYLE}
      className={sizes === null ? 'w-60 p-3' : 'w-60 p-0'}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <ChromeButton aria-label={`${words.TEXT_STYLE}: ${label}`} title={words.TEXT_STYLE} className="max-w-48">
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-chrome-muted" />
        </ChromeButton>
      }
    >
      {sizes === null ? (
        fields
      ) : (
        <Tabs
          label={words.STYLE_SOURCE}
          value={pane}
          onChange={setPane}
          items={[
            { value: 'styles', label: words.STYLES_PANE, content: <SizeStyleList model={model} close={() => setOpen(false)} /> },
            { value: 'custom', label: words.CUSTOM_PANE, content: <div className="p-3">{fields}</div> },
          ]}
        />
      )}
    </ChromePopover>
  );
}

/** The film's own sizes, each drawn as it sets words, after the line's own style where it wears none of them. */
function SizeStyleList({ model, close }: { model: TextStyleModel; close: () => void }): ReactElement | null {
  const sizes = model.sizes;
  const loaded = useFontPreviews((state) => state.loaded);
  useEffect(() => {
    for (const size of sizes?.rows ?? []) if (size.drawn !== null) loadBuiltinPreview(size.drawn);
  }, [sizes?.rows]);
  if (sizes === null) return null;
  const px = model.px?.value ?? null;
  const own = sizes.worn === null && !model.owns('px');
  const row = (key: string, checked: boolean, name: ReactElement, hint: string | null, pick: () => void): ReactElement => (
    <button
      key={key}
      type="button"
      aria-pressed={checked}
      className="flex h-8 w-full items-baseline gap-1 rounded-md px-2 text-left text-chrome-fg outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover aria-pressed:font-medium"
      onClick={() => {
        close();
        pick();
      }}
    >
      <span className="flex size-4 shrink-0 items-center justify-center self-center">{checked ? <Check className="size-3.5" /> : null}</span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {hint !== null ? <span className="shrink-0 text-[11px] text-chrome-muted tabular-nums">{hint}</span> : null}
    </button>
  );
  return (
    <div role="group" aria-label={words.TEXT_STYLE} className="flex max-h-64 flex-col overflow-y-auto p-1" data-video-text-sizes="">
      {own ? row('own', true, <span>{model.look.family || words.CUSTOM_PANE}</span>, px === null ? null : String(Math.round(px)), () => undefined) : null}
      {sizes.rows.map((size) =>
        row(
          size.name,
          sizes.worn === size.name,
          <span
            style={{
              fontSize: sizeRowPreviewPx(size.px),
              fontWeight: size.weight,
              fontStyle: size.italic === 1 ? 'italic' : undefined,
              fontFamily: size.drawn === null ? undefined : previewFontFamily(loaded, { face: size.drawn, google: false, name: size.drawn.name }),
            }}
          >
            {words.SIZE_STYLE_NAMES[size.name]}
          </span>,
          String(Math.round(size.px)),
          () => sizes.pick(size.name),
        ),
      )}
    </div>
  );
}

/** The fields of the Custom pane: font, weight, size, line height and letter spacing. */
function StyleFields({ model }: { model: TextStyleModel }): ReactElement {
  return (
    <div className="grid grid-cols-2 gap-2" data-video-text-bar-fields="" aria-label={model.sizes === null ? undefined : words.CUSTOM_TEXT_STYLE}>
      {model.font !== null ? (
        <div className="col-span-2 flex">
          <LineFontMenu font={model.font} />
        </div>
      ) : null}
      {weightOffered(model) && model.weight !== null ? (
        <SelectInput
          aria-label={words.WEIGHT}
          className="col-span-2"
          value={model.mixedWeight ? '' : String(model.weight)}
          placeholder={words.MIXED}
          options={model.weights.map((weight) => ({ value: String(weight), label: words.weightName(weight) }))}
          onChange={(value) => model.setWeight(Number(value))}
        />
      ) : null}
      {model.px !== null ? (
        <NumberInput
          aria-label={words.FONT_SIZE}
          label={<ALargeSmall className="size-3.5" />}
          unit="px"
          value={model.px.mixed ? null : model.px.value}
          placeholder={model.px.mixed ? words.MIXED : undefined}
          min={model.px.min}
          max={model.px.max}
          step={model.px.step}
          onCommit={model.px.commit}
          caret={<CommonSizes px={model.px} />}
        />
      ) : null}
      {model.leading !== null ? (
        <NumberInput
          aria-label={words.LINE_HEIGHT}
          label={<UnfoldVertical className="size-3.5" />}
          placeholder={words.AUTO}
          value={model.leading.value}
          min={model.leading.min}
          max={model.leading.max}
          step={model.leading.step}
          onCommit={model.leading.commit}
        />
      ) : null}
      {model.tracking !== null ? (
        <NumberInput
          aria-label={words.LETTER_SPACING}
          label={<MoveHorizontal className="size-3.5" />}
          unit="px"
          value={model.tracking.value}
          min={model.tracking.min}
          max={model.tracking.max}
          step={model.tracking.step}
          onCommit={model.tracking.commit}
        />
      ) : null}
    </div>
  );
}

/** The size field's caret: a menu of the common sizes, the line's own among them. */
function CommonSizes({ px }: { px: TypeNumberControl }): ReactElement {
  const current = px.value;
  return (
    <ChromeMenu
      side="bottom"
      align="end"
      trigger={
        <button type="button" tabIndex={-1} aria-label={words.COMMON_SIZES} title={words.COMMON_SIZES} className="flex h-full shrink-0 items-center pr-1.5 pl-0.5 text-fg-subtle outline-none hover:text-fg">
          <ChevronDown className="size-3.5" />
        </button>
      }
    >
      {commonSizes(current, px.min, px.max).map((size) => (
        <ChromeMenuItem key={size} checked={size === current} onSelect={() => (size === current ? undefined : px.commit(size))}>
          {String(size)}
        </ChromeMenuItem>
      ))}
    </ChromeMenu>
  );
}
