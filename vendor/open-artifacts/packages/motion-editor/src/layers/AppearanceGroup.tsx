/**
 * Appearance of the picked layer: its fill, an svg shape's fill and stroke, a drawing's colors set all at once, where
 * it stands (left, top, width, height, rotation), its scale and its corners, each with its own Reset. Shown on a film
 * not made of scenes, or a finished scene.
 */

import { useMemo, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { ColorPicker, IconButton, NumberInput, Row, SliderInput, type ColorSwatch } from '@openartifactsai/ui';
import { FoldSection } from '../panels/FoldSection.tsx';
import { scanFilmColors, type RetouchLayer, type RetouchProperty } from '@openartifactsai/motion-core';
import type { LayerLook, LayerRow } from '@openartifactsai/motion-stage/protocol';
import { useFilm } from '../stores/film.ts';
import { useFilmSize } from '../player/StageView.tsx';
import { boxAt, moveRoom, moveTo, placedOf, shownTurn, standOf, stretchTo, turnTo, SCALE_RANGE, writeMove, type FilmSize } from './place.ts';
import { placeChanges, placeReader } from './place-edit.ts';
import { entryCounts, opaqueHexColor, pickedColor, type EntryLook } from './entry.ts';
import { escapeToPickedRow } from './escape-to-row.ts';
import { cancelLive, commitLive, previewLayerProperties, rowEntry, setLayerProperties, shownValue, type LayerChange } from './retouch.ts';
import { useLayers } from './store.ts';
import { appearanceRow, collectLayerTints, type LayerTint } from './tints.ts';
import { layerSecondLabel } from './tree.ts';
import { lookSwatchNames } from '../colors/looks.ts';
import * as words from './words.ts';

/** Re-renders when a change by hand is made, dragged or read again. */
export function useRetouchState(): void {
  useLayers((s) => s.touched);
  useLayers((s) => s.seen);
  useLayers((s) => s.live);
  useFilm((s) => s.records.retouched);
}

/** The colors the film's code writes, as swatches. */
export function useFilmSwatches(): ColorSwatch[] {
  const film = useFilm((s) => s.film);
  return useMemo(() => {
    if (film === null) return [];
    const colors = scanFilmColors(film);
    const names = lookSwatchNames(colors.map((color) => color.hex));
    return colors.map((color, at) => ({ name: names[at]!, value: color.hex, group: words.IN_THIS_ANIMATION }));
  }, [film]);
}

export const countsIn = (look: EntryLook, property: RetouchProperty) => (entry: RetouchLayer): boolean =>
  entryCounts(entry, look, property, useLayers.getState().touched);

/** A property of a row is set by hand where it shows: Reset is offered. */
export function isSetByHand(row: LayerRow, look: EntryLook | null, property: RetouchProperty): boolean {
  if (look === null) return false;
  const entry = rowEntry(row, look);
  return entry !== null && entry[property] !== undefined && countsIn(look, property)(entry);
}

/** Esc in one of the picked layer's groups: back to the layer's row, dropping a preview still showing (as letting the pick go did). */
export function onGroupKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
  if (escapeToPickedRow(event)) cancelLive();
}

export function ResetButton({ what, onReset }: { what: string; onReset: (() => void) | null }): ReactElement {
  return (
    <span className={onReset === null ? 'invisible' : undefined} data-video-reset="">
      <IconButton size="sm" label={words.resetWhat(what)} icon={<RotateCcw className="size-3.5" />} onClick={() => onReset?.()} disabled={onReset === null} />
    </span>
  );
}

export function ColorRow({
  label,
  value,
  mixed = false,
  mixedColors,
  swatches,
  onLive,
  onCommit,
  onReset,
}: {
  label: string;
  value: string | null;
  mixed?: boolean;
  mixedColors?: readonly (string | null)[];
  swatches: readonly ColorSwatch[];
  onLive: (value: string) => void;
  onCommit: (value: string) => void;
  onReset: (() => void) | null;
}): ReactElement {
  return (
    <Row label={label}>
      <div className="min-w-0 flex-1">
        <ColorPicker aria-label={label} value={value} mixed={mixed} mixedColors={mixedColors} placeholder={mixed ? words.MIXED : undefined} alpha={false} swatches={swatches} onChange={onLive} onCommit={onCommit} />
      </div>
      <ResetButton what={label} onReset={onReset} />
    </Row>
  );
}

export function NumberRow({
  label,
  shortLabel,
  value,
  min,
  max,
  step,
  unit,
  placeholder,
  onLive,
  onCommit,
  onReset,
  slider = true,
}: {
  label: string;
  /** Shown in place of `label` where the row's name column is too narrow for it. */
  shortLabel?: string;
  value: number | null;
  min: number;
  max: number;
  step: number;
  unit?: string;
  placeholder?: string;
  onLive: (value: number) => void;
  onCommit: (value: number | null) => void;
  onReset: (() => void) | null;
  slider?: boolean;
}): ReactElement {
  return (
    <Row label={shortLabel ?? label}>
      {slider ? (
        <div className="min-w-0 flex-1">
          <SliderInput aria-label={label} value={value ?? min} min={min} max={max} step={step} onChange={onLive} onCommit={(next) => onCommit(next)} />
        </div>
      ) : null}
      <NumberInput
        aria-label={label}
        className={slider ? 'w-[72px] shrink-0' : 'min-w-0 flex-1'}
        value={value}
        min={min}
        max={max}
        step={step}
        unit={unit}
        placeholder={placeholder}
        onCommit={onCommit}
      />
      <ResetButton what={label} onReset={onReset} />
    </Row>
  );
}

/** The property controls of one row's own look. */
function ownRows(target: LayerRow, look: LayerLook, swatches: readonly ColorSwatch[], inkAbove: boolean, film: FilmSize): ReactNode[] {
  const shown = (property: RetouchProperty) => shownValue(target, look, property, countsIn(look, property));
  const entryHas = (property: RetouchProperty): boolean => isSetByHand(target, look, property);
  const change = (property: RetouchProperty, v: string | number | null): LayerChange => ({ row: target, look, property, v });
  const colorValue = (property: RetouchProperty, picked: string): string | null =>
    pickedColor(picked, look[property as keyof LayerLook] as string | null, property === 'svgfill' || property === 'svgstroke');
  const colorRow = (property: 'fill' | 'svgfill' | 'svgstroke' | 'ink', label: string): ReactNode => {
    if (look[property] === null || look[property] === undefined) return null;
    return (
      <ColorRow
        key={property}
        label={label}
        value={opaqueHexColor(shown(property) as string | null) ?? null}
        swatches={swatches}
        onLive={(picked) => {
          const v = colorValue(property, picked);
          if (v !== null) previewLayerProperties([change(property, v)], words.undoLabel(label));
        }}
        onCommit={(picked) => {
          const v = colorValue(property, picked);
          if (v !== null) setLayerProperties([change(property, v)], words.undoLabel(label));
        }}
        onReset={entryHas(property) ? () => setLayerProperties([change(property, null)], words.UNDO_RESET) : null}
      />
    );
  };
  const size = look.size === null ? null : Math.round(((shown('size') as number | null) ?? look.size) * 100);
  const radiusShows = look.radius !== null && look.most >= 2;
  const radius = radiusShows ? Math.min(look.most, Math.round((shown('radius') as number | null) ?? look.radius ?? 0)) : null;
  return [
    colorRow('fill', words.FILL),
    colorRow('svgfill', words.FILL),
    colorRow('svgstroke', look.filled ? words.STROKE : words.COLOR),
    inkAbove ? null : colorRow('ink', words.COLOR),
    ...placeRows(target, look, film, entryHas),
    size === null ? null : (
      <NumberRow
        key="size"
        label={words.SCALE}
        value={size}
        min={Math.round(SCALE_RANGE[0] * 100)}
        max={Math.round(SCALE_RANGE[1] * 100)}
        step={1}
        unit="%"
        onLive={(value) => previewLayerProperties([change('size', value / 100)], words.undoLabel(words.SCALE))}
        onCommit={(value) => {
          if (value === null) commitLive();
          else setLayerProperties([change('size', Math.round(value) / 100)], words.undoLabel(words.SCALE));
        }}
        onReset={entryHas('size') ? () => setLayerProperties([change('size', null)], words.UNDO_RESET) : null}
      />
    ),
    radius === null ? null : (
      <NumberRow
        key="radius"
        label={words.RADIUS}
        value={radius}
        min={0}
        max={look.most}
        step={1}
        unit="px"
        onLive={(value) => previewLayerProperties([change('radius', Math.round(value))], words.undoLabel(words.RADIUS))}
        onCommit={(value) => {
          if (value === null) commitLive();
          else setLayerProperties([change('radius', Math.round(value))], words.undoLabel(words.RADIUS));
        }}
        onReset={entryHas('radius') ? () => setLayerProperties([change('radius', null)], words.UNDO_RESET) : null}
      />
    ),
  ];
}

const percent = (value: number): number => Math.round(value * 100) || 0;

/** Left, Top, Width, Height and Rotation, in parts of the picture and degrees; shown where the layer can be moved. */
function placeRows(target: LayerRow, look: LayerLook, film: FilmSize, entryHas: (property: RetouchProperty) => boolean): ReactNode[] {
  const placed = placedOf(target, film);
  if (placed === null || !placed.moves) return [];
  const stand = standOf(target, placed, placeReader(target));
  const box = boxAt(placed, stand);
  const change = (property: RetouchProperty, v: string | number | null): LayerChange => ({ row: target, look, property, v });
  const edge = (axis: 'x' | 'y'): number => percent(box[axis] / (axis === 'x' ? film.width : film.height));
  const position = (axis: 'x' | 'y', label: string): ReactNode => {
    const span = axis === 'x' ? film.width : film.height;
    const [low, high] = moveRoom(axis === 'x' ? box.w : box.h, span);
    const now = edge(axis);
    return (
      <NumberRow
        key={label}
        label={label}
        value={now}
        min={Math.min(now, Math.ceil((low / span) * 100))}
        max={Math.max(now, Math.floor((high / span) * 100))}
        step={1}
        unit="%"
        slider={false}
        onLive={() => undefined}
        onCommit={(value) => {
          if (value === null || value === now) return;
          const to = moveTo(placed, stand, axis === 'x' ? (value / 100) * span : box.x, axis === 'y' ? (value / 100) * span : box.y, film);
          setLayerProperties([change('move', writeMove(to.by))], words.undoLabel(words.POSITION));
        }}
        onReset={entryHas('move') ? () => setLayerProperties([change('move', null)], words.UNDO_RESET) : null}
      />
    );
  };
  const extent = (axis: 'x' | 'y'): number => percent(axis === 'x' ? box.w / film.width : box.h / film.height);
  const stretch = (axis: 'x' | 'y', label: string): ReactNode => {
    if (!placed.stretches) return null;
    const now = extent(axis);
    return (
      <NumberRow
        key={label}
        label={label}
        value={now}
        min={Math.min(1, now)}
        max={Math.max(300, now)}
        step={1}
        unit="%"
        slider={false}
        onLive={() => undefined}
        onCommit={(value) => {
          if (value === null || value === now) return;
          const to = stretchTo(placed, stand, axis === 'x' ? 'e' : 's', (value / 100) * (axis === 'x' ? film.width : film.height), film);
          setLayerProperties(placeChanges(target, placed, axis === 'x' ? 'e' : 's', to), words.undoLabel(words.PROPORTIONS));
        }}
        onReset={entryHas('tall') ? () => setLayerProperties([change('tall', null), change('size', null)], words.UNDO_RESET) : null}
      />
    );
  };
  const turn = placed.turns ? shownTurn(placed, stand.turn) : null;
  return [
    position('x', words.LEFT),
    position('y', words.TOP),
    stretch('x', words.WIDTH),
    stretch('y', words.HEIGHT),
    turn === null ? null : (
      <NumberRow
        key="turn"
        label={words.ROTATION}
        value={turn}
        min={-180}
        max={180}
        step={1}
        unit="°"
        slider={false}
        onLive={() => undefined}
        onCommit={(value) => {
          if (value === null || value === turn) return;
          setLayerProperties([change('turn', turnTo(placed, stand, value).turn)], words.undoLabel(words.ROTATION));
        }}
        onReset={entryHas('turn') ? () => setLayerProperties([change('turn', null)], words.UNDO_RESET) : null}
      />
    ),
  ];
}

function TintRow({ tint, label, swatches }: { tint: LayerTint; label: string; swatches: readonly ColorSwatch[] }): ReactElement {
  const values = tint.at.map(({ row, key }) => (row.look === null ? null : (shownValue(row, row.look, key, countsIn(row.look, key)) as string | null)));
  const first = opaqueHexColor(values[0]) ?? null;
  const mixed = values.some((value) => (opaqueHexColor(value) ?? null) !== first);
  const changes = (picked: string | null): LayerChange[] =>
    tint.at.flatMap(({ row, key, was }) => {
      if (row.look === null) return [];
      const v = picked === null ? null : pickedColor(picked, was, true);
      return picked !== null && v === null ? [] : [{ row, look: row.look, property: key, v }];
    });
  const changed = values.some((value, index) => value !== tint.at[index]!.was);
  return (
    <ColorRow
      label={label}
      value={mixed ? tint.hue : first}
      mixed={mixed}
      mixedColors={values}
      swatches={swatches}
      onLive={(picked) => previewLayerProperties(changes(picked), words.undoLabel(label))}
      onCommit={(picked) => setLayerProperties(changes(picked), words.undoLabel(label))}
      onReset={changed ? () => setLayerProperties(changes(null), words.UNDO_RESET) : null}
    />
  );
}

/** One colour of a layer as a swatch on the picture: its picker opens from it. */
function PictureSwatch({ label, value, mixedColors, swatches, onLive, onCommit }: { label: string; value: string | null; mixedColors?: readonly (string | null)[]; swatches: readonly ColorSwatch[]; onLive: (picked: string) => void; onCommit: (picked: string) => void }): ReactElement {
  return (
    <ColorPicker
      aria-label={label}
      trigger="swatch"
      side="top"
      value={value}
      mixed={mixedColors !== undefined}
      mixedColors={mixedColors}
      alpha={false}
      swatches={swatches}
      onChange={onLive}
      onCommit={onCommit}
    />
  );
}

/**
 * Up to three of the picked layer's colours (else its fill, stroke and ink) as swatches above it on the picture.
 * `null` when it has none.
 */
export function PictureSwatches({ layer }: { layer: LayerRow }): ReactElement | null {
  useRetouchState();
  const swatches = useFilmSwatches();
  const tints = useMemo(() => collectLayerTints(layer), [layer]);
  const target = appearanceRow(layer);
  const look = target.look !== null && target.look.kin !== null && !/[+*]/.test(target.id) ? target.look : null;
  const items: ReactElement[] =
    tints.length > 0
      ? tints.slice(0, 3).map((tint, index) => {
          const label = tints.length === 1 ? words.COLOR : words.colorN(index + 1);
          const values = tint.at.map(({ row, key }) => (row.look === null ? null : (shownValue(row, row.look, key, countsIn(row.look, key)) as string | null)));
          const first = opaqueHexColor(values[0]) ?? null;
          const mixed = values.some((value) => (opaqueHexColor(value) ?? null) !== first);
          const changes = (picked: string): LayerChange[] =>
            tint.at.flatMap(({ row, key, was }) => {
              const v = row.look === null ? null : pickedColor(picked, was, true);
              return row.look === null || v === null ? [] : [{ row, look: row.look, property: key, v }];
            });
          return (
            <PictureSwatch
              key={tint.hue}
              label={label}
              value={mixed ? null : first}
              mixedColors={mixed ? values : undefined}
              swatches={swatches}
              onLive={(picked) => previewLayerProperties(changes(picked), words.undoLabel(label))}
              onCommit={(picked) => setLayerProperties(changes(picked), words.undoLabel(label))}
            />
          );
        })
      : look === null
        ? []
        : (['fill', 'svgfill', 'svgstroke', 'ink'] as const).flatMap((property) => {
            if (look[property] === null || look[property] === undefined) return [];
            const label = property === 'ink' ? words.COLOR : property === 'svgstroke' ? (look.filled ? words.STROKE : words.COLOR) : words.FILL;
            const value = (picked: string): LayerChange[] => {
              const v = pickedColor(picked, look[property] ?? null, property === 'svgfill' || property === 'svgstroke');
              return v === null ? [] : [{ row: target, look, property, v }];
            };
            return [
              <PictureSwatch
                key={property}
                label={label}
                value={opaqueHexColor(shownValue(target, look, property, countsIn(look, property)) as string | null) ?? null}
                swatches={swatches}
                onLive={(picked) => previewLayerProperties(value(picked), words.undoLabel(label))}
                onCommit={(picked) => setLayerProperties(value(picked), words.undoLabel(label))}
              />,
            ];
          });
  if (items.length === 0) return null;
  return (
    <div role="group" aria-label={words.APPEARANCE_TITLE} data-picture-swatches="" className="pointer-events-auto flex items-center gap-1 rounded-lg bg-chrome p-1 shadow-chrome">
      {items}
    </div>
  );
}

/** "Appearance", and what the layer is in quieter text. */
function AppearanceTitle({ row }: { row: LayerRow }): ReactElement {
  const second = layerSecondLabel(row);
  return second === null ? (
    <>{words.APPEARANCE_TITLE}</>
  ) : (
    <>
      {words.APPEARANCE_TITLE} <span className="ms-1 font-normal text-fg-muted" data-appearance-kind="">{second}</span>
    </>
  );
}

/** Appearance for the picked layer; null where nothing of its look can be changed. `inkAbove`: text styles show its ink. */
export function AppearanceGroup({ layer, inkAbove }: { layer: LayerRow; inkAbove: boolean }): ReactElement | null {
  useRetouchState();
  const swatches = useFilmSwatches();
  const film = useFilmSize();
  const tints = useMemo(() => collectLayerTints(layer), [layer]);
  const target = appearanceRow(layer);
  const look = target.look !== null && target.look.kin !== null && !/[+*]/.test(target.id) ? target.look : null;
  const own = look === null ? [] : ownRows(target, look, swatches, inkAbove, film).filter((node) => node !== null);
  if (tints.length === 0 && own.length === 0) return null;
  return (
    <div onKeyDown={onGroupKeyDown}>
      <FoldSection fold="look" title={<AppearanceTitle row={layer} />}>
        {tints.map((tint, index) => (
          <TintRow key={tint.hue} tint={tint} label={tints.length === 1 ? words.COLOR : words.colorN(index + 1)} swatches={swatches} />
        ))}
        {own}
      </FoldSection>
    </div>
  );
}
