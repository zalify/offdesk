import { videoFlags } from '../host/flags.ts';
import { FootageMenu } from '../footage/Links.tsx';
import { useLocalVideos } from '../clips/local-videos.ts';
import { ClipMusic, useHasClipMusic } from '../music/ClipMusic.tsx';
import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type WheelEvent } from 'react';
import { Grid2x2, LoaderCircle, Plus, RectangleHorizontal } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { Menu, MenuItem, MenuSeparator, Tooltip, cn } from '@openartifactsai/ui';
import { MOST_CUSTOM_RATIOS, filmViewKey, sameFilmView, sameShape, type FilmShapeId, type FilmViewTile, type RatioShape } from '@openartifactsai/motion-core';
import { coolView, warmView } from '../ratios/warm.ts';
import {
  addBlocked,
  askBlocked,
  askDifferentVersion,
  askRatios,
  askThreeVersions,
  askVariations,
  blankVersion,
  deleteFirstBlocked,
  deleteFirstVersion,
  deleteVersion,
  duplicateVersion,
  finishVersion,
  firstDeletable,
  moveBlocked,
  moveVersion,
  varyBlocked,
} from './actions.ts';
import { pickView } from './lens.ts';
import { currentIndex, gridOffered, MAKING_WIDTH, rovingIndex, stripShows, TILE_HEIGHT, tileWidth, type StripModel, type ViewGroup } from './model.ts';
import { openCustomRatio } from './CustomRatioDialog.tsx';
import { customRatiosFull, sizeLabel } from './custom-ratio.ts';
import { openRename } from './RenameDialog.tsx';
import { PageDestination, Pages } from './Pages.tsx';
import { useVersions } from './store.ts';
import { useViewStill, useViewWash } from './stills.ts';
import { washStyle, type FilmWash } from '../blank/wash.ts';
import { useHeld } from './held.ts';
import { useCanChange, useStrip } from './use-strip.ts';
import { useWorking } from '../stores/working.ts';
import * as words from './words.ts';

type AskShape = RatioShape & { id: FilmShapeId };

/** Where a group's options open: below the element pressed, or at the pointer for a right-click. */
type OpenMenu = (at: HTMLElement, point?: { x: number; y: number }) => void;

const tileShapeLabel = (tile: FilmViewTile): string => sizeLabel(tile.size);

function Tile({
  tile,
  at,
  label,
  checked,
  focusable,
  held,
  menu,
  onKey,
}: {
  tile: FilmViewTile;
  /** Its place along the strip, to vary where its wash glows. */
  at: number;
  label: string;
  checked: boolean;
  focusable: boolean;
  /** Why another view can't be shown now: this tile, unless open, waits. */
  held: string | null;
  menu: OpenMenu | null;
  onKey: (event: KeyboardEvent<HTMLButtonElement>) => void;
}): ReactElement {
  const still = useViewStill(tile.view);
  const colors = useViewWash(tile.view);
  const click = (event: MouseEvent<HTMLButtonElement>): void => {
    if (checked) return void menu?.(event.currentTarget);
    if (held === null) pickView(tile.view);
  };
  return (
    <Tooltip label={held !== null && !checked ? held : label}>
      <button
        type="button"
        role="radio"
        aria-checked={checked}
        aria-label={label}
        aria-disabled={(held !== null && !(checked && menu !== null)) || undefined}
        aria-keyshortcuts={checked && menu !== null ? 'Enter Shift+F10' : undefined}
        tabIndex={focusable ? 0 : -1}
        data-ratio-tile={tile.view.ratio ?? 'own'}
        data-version-tile={menu === null ? undefined : (tile.view.version ?? 'first')}
        onKeyDown={onKey}
        onClick={click}
        onContextMenu={
          menu === null
            ? undefined
            : (event) => {
                event.preventDefault();
                menu(event.currentTarget, { x: event.clientX, y: event.clientY });
              }
        }
        onPointerEnter={() => warmView(tile.view)}
        onFocus={() => warmView(tile.view)}
        onPointerLeave={coolView}
        onBlur={coolView}
        className="relative shrink-0 overflow-hidden rounded-[5px] bg-chrome-hover outline-none ring-offset-1 ring-offset-chrome transition-shadow aria-checked:ring-2 aria-checked:ring-chrome-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chrome-focus aria-disabled:opacity-60"
        style={{ width: tileWidth(tile.size), height: TILE_HEIGHT }}
      >
        <ViewWash colors={colors} at={at} state={still !== null ? 'gone' : 'still'} />
        <span aria-hidden="true" className="absolute inset-0 bg-cover bg-center" style={still === null ? undefined : { backgroundImage: `url("${still}")` }} />
      </button>
    </Tooltip>
  );
}

/** A version's palette washed over its tile while it has no still: still, moving while it is made, gone once drawn. */
export function ViewWash({ colors, at, state }: { colors: FilmWash['colors']; at: number; state: 'still' | 'moving' | 'gone' }): ReactElement {
  return (
    <span
      aria-hidden="true"
      data-view-wash={state}
      className={cn('pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-300', state === 'gone' && 'opacity-0', state === 'moving' && 'animate-pulse motion-reduce:animate-none')}
    >
      <span className="absolute -inset-x-[20%] -inset-y-[40%] block" style={washStyle(colors, at)} />
    </span>
  );
}

function Placeholder({ label, width, spin, data, at, colors = null }: { label: string; width: number; spin: boolean; data: Record<string, string>; at: number; colors?: FilmWash['colors'] }): ReactElement {
  // Every tile still to come moves in its wash; only the first carries the spinner.
  return (
    <Tooltip label={label}>
      <span
        role="img"
        aria-label={label}
        {...data}
        className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-[5px] border border-dashed border-chrome-line text-chrome-muted"
        style={{ width, height: TILE_HEIGHT }}
      >
        <ViewWash colors={colors} at={at} state="moving" />
        {spin ? <LoaderCircle className="relative size-3.5 animate-spin" aria-hidden="true" /> : null}
      </span>
    </Tooltip>
  );
}

/** A version the agent is still making: its options open from it, as from a version's tiles. */
function MakingTile({ label, version, menu, at }: { label: string; version: string | null; menu: OpenMenu | null; at: number }): ReactElement {
  if (menu === null) return <Placeholder label={label} width={MAKING_WIDTH} spin at={at} data={{ 'data-version-making': version ?? 'first' }} />;
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-keyshortcuts="Shift+F10"
        data-version-making={version ?? 'first'}
        className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-[5px] border border-dashed border-chrome-line text-chrome-muted outline-none hover:bg-chrome-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chrome-focus"
        style={{ width: MAKING_WIDTH, height: TILE_HEIGHT }}
        onClick={(event) => menu(event.currentTarget)}
        onContextMenu={(event) => {
          event.preventDefault();
          menu(event.currentTarget, { x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
            event.preventDefault();
            menu(event.currentTarget);
          }
        }}
      >
        <ViewWash colors={null} at={at} state="moving" />
        <LoaderCircle className="relative size-3.5 animate-spin" aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

/** Rows asking for another version: three, a different one, a copy of the one open, or a blank one; renaming and deleting it too. */
export function VersionAskItems({ version, name, own }: { version: string | null; name: string; own: boolean }): ReactElement {
  const full = addBlocked();
  const blocked = askBlocked() ?? full;
  const held = useHeld();
  const copyHeld = held ?? full;
  const versions = useVersions((s) => s.versions);
  const deletable = version !== null || firstDeletable(versions);
  const deleteHeld = version === null ? deleteFirstBlocked() : held;
  return (
    <>
      <MenuItem onSelect={() => void askThreeVersions()} disabled={blocked !== null} title={blocked ?? undefined}>
        {words.ASK_THREE}
      </MenuItem>
      <MenuItem onSelect={() => void askDifferentVersion()} disabled={blocked !== null} title={blocked ?? undefined}>
        {words.ASK_DIFFERENT}
      </MenuItem>
      <MenuItem onSelect={() => duplicateVersion(version)} disabled={copyHeld !== null} title={copyHeld ?? undefined}>
        {words.DUPLICATE}
      </MenuItem>
      <MenuItem data-version-ask="blank" onSelect={() => blankVersion()} disabled={copyHeld !== null} title={copyHeld ?? undefined}>
        {words.BLANK_VERSION}
      </MenuItem>
      {own ? <MenuItem onSelect={() => openRename(version, name)}>{words.RENAME}</MenuItem> : null}
      {own && deletable ? (
        <MenuItem danger onSelect={() => (version === null ? deleteFirstVersion() : deleteVersion(version))} disabled={deleteHeld !== null} title={deleteHeld ?? undefined}>
          {words.DELETE}
        </MenuItem>
      ) : null}
    </>
  );
}

/**
 * Rows for one version: ask the agent to finish it or for variations of it, then rename, duplicate, move and delete
 * (the first is deleted only when another whole version can take its place).
 */
export function VersionGroupItems({ group, order }: { group: ViewGroup; order: ReadonlyArray<string | null> }): ReactElement {
  const { version, name } = group;
  const held = useHeld();
  const copyHeld = held ?? addBlocked();
  const versions = useVersions((s) => s.versions);
  const working = useWorking((s) => s.activity === 'working');
  // What the menu offers is fixed as it opens: the agent finishing as it shows doesn't change the rows under the pointer.
  const [offer] = useState(() => ({
    finish: version !== null && !working && (group.making || group.vary),
    vary: !group.making && !group.vary && !group.blank,
    at: order.indexOf(version),
  }));
  const ask = askBlocked();
  const varyOff = varyBlocked(version);
  const moveOff = moveBlocked();
  const deletable = version !== null || firstDeletable(versions);
  const deleteHeld = version === null ? deleteFirstBlocked() : held;
  const moves = (
    [
      [-1, words.MOVE_LEFT],
      [1, words.MOVE_RIGHT],
    ] as const
  ).filter(([by]) => offer.at >= 0 && offer.at + by >= 0 && offer.at + by < order.length);
  return (
    <>
      {offer.finish && version !== null ? (
        <MenuItem data-version-row="finish" onSelect={() => void finishVersion(version)} disabled={ask !== null} title={ask ?? undefined}>
          {words.ASK_FINISH}
        </MenuItem>
      ) : null}
      {offer.vary ? (
        <>
          <MenuItem data-version-row="vary" onSelect={() => void askVariations(version)} disabled={varyOff !== null} title={varyOff ?? undefined}>
            {words.ASK_VARIATIONS}
          </MenuItem>
          <MenuSeparator />
        </>
      ) : null}
      <MenuItem data-version-row="rename" onSelect={() => openRename(version, name)}>
        {words.RENAME}
      </MenuItem>
      <MenuItem data-version-row="duplicate" onSelect={() => duplicateVersion(version)} disabled={copyHeld !== null} title={copyHeld ?? undefined}>
        {words.DUPLICATE}
      </MenuItem>
      {version && videoFlags().pages ? <PageDestination version={version} /> : null}
      {moves.map(([by, label]) => (
        <MenuItem key={by} data-version-row={by < 0 ? 'earlier' : 'later'} onSelect={() => moveVersion(version, by)} disabled={moveOff !== null} title={moveOff ?? undefined}>
          {label}
        </MenuItem>
      ))}
      {deletable ? (
        <MenuItem data-version-row="delete" danger onSelect={() => (version === null ? deleteFirstVersion() : deleteVersion(version))} disabled={deleteHeld !== null} title={deleteHeld ?? undefined}>
          {words.DELETE}
        </MenuItem>
      ) : null}
    </>
  );
}

/** Rows asking the agent to lay the film out in more shapes: all at once, one, or one typed in. */
export function RatioAskItems({ picks, waiting, tiles, all }: { picks: readonly AskShape[]; waiting: readonly RatioShape[]; tiles: readonly FilmViewTile[]; all: boolean }): ReactElement {
  const blocked = askBlocked();
  const isWaiting = (shape: RatioShape): boolean => waiting.some((one) => sameShape(one, shape));
  const open = picks.filter((shape) => !isWaiting(shape));
  const full = customRatiosFull(tiles, waiting);
  return (
    <>
      {all && open.length > 1 ? (
        <>
          <MenuItem onSelect={() => void askRatios(open)} disabled={blocked !== null} title={blocked ?? undefined}>
            {words.askRatiosLabel(open.length)}
          </MenuItem>
          <MenuSeparator />
        </>
      ) : null}
      {picks.map((shape) => {
        const asked = isWaiting(shape);
        return (
          <MenuItem key={shape.id} onSelect={() => void askRatios([shape])} disabled={asked || blocked !== null} title={asked ? words.ON_ITS_WAY : (blocked ?? undefined)}>
            {words.shapeLabel(shape.id, shape.ratio)}
            {asked ? <span className="ml-auto pl-4 text-chrome-muted">{words.ON_ITS_WAY}</span> : null}
          </MenuItem>
        );
      })}
      <MenuItem
        data-ratio-ask="custom"
        onSelect={() => openCustomRatio(document.activeElement instanceof HTMLElement ? document.activeElement : null)}
        disabled={full || blocked !== null}
        title={full ? words.customRatioLimit(MOST_CUSTOM_RATIOS) : (blocked ?? undefined)}
      >
        {words.CUSTOM_RATIO}
      </MenuItem>
    </>
  );
}

/** Single view or side by side. */
export function GridToggle({ className }: { className?: string }): ReactElement {
  const grid = useVersions((s) => s.grid);
  const set = (next: boolean): void => useVersions.setState({ grid: next });
  return (
    <div role="group" aria-label={words.LAYOUT} data-grid-toggle="" className={`flex items-center gap-0.5 rounded-[10px] bg-chrome-hover p-0.5 ${className ?? ''}`}>
      <ToolButton size="md" label={words.ONE_AT_A_TIME} tipSide="bottom" icon={<RectangleHorizontal />} aria-pressed={!grid} pressed={!grid} onClick={() => set(false)} />
      <ToolButton size="md" label={words.SIDE_BY_SIDE} tipSide="bottom" icon={<Grid2x2 />} aria-pressed={grid} pressed={grid} onClick={() => set(true)} />
    </div>
  );
}

function shownLabel(model: StripModel, tile: FilmViewTile): string {
  const group = model.groups?.find((one) => one.version === tile.view.version);
  return group === undefined ? tileShapeLabel(tile) : words.versionAtRatio(group.name, tileShapeLabel(tile));
}

/** The row over the stage: a tile for each version and aspect ratio, the "+" that asks for more, the layout toggle. */
export function ViewStrip({ inset }: { inset: number | undefined }): ReactElement | null {
  const model = useStrip();
  const view = useVersions((s) => s.view);
  const waiting = useVersions((s) => s.waiting);
  const openColors = useViewWash(view);
  const canChange = useCanChange();
  const localFiles = useLocalVideos((s) => s.rows.length > 0);
  const music = useHasClipMusic() && canChange;
  const multiplePages = useVersions((s) => videoFlags().versions && videoFlags().pages && s.versions.records.some((record) => !!record.page));
  const held = useHeld();
  const working = useWorking((s) => s.activity === 'working');
  const root = useRef<HTMLDivElement>(null);
  const [options, setOptions] = useState<{
    group: ViewGroup;
    at: DOMRect;
    /** A right-click's point: the menu opens there. */
    point: { x: number; y: number } | null;
  } | null>(null);
  const versionsOn = model.groups !== null;
  const picks = model.missing.filter((shape) => !waiting.some((one) => sameShape(one, shape)));
  const canAdd = canChange && (versionsOn || videoFlags().ratios);
  if (!localFiles && !multiplePages && !music && !stripShows(model, waiting, canAdd)) return null;
  const openGroup = model.groups?.find((group) => group.version === view.version) ?? null;

  const menuFor = (group: ViewGroup | null): OpenMenu | null =>
    group === null || !canChange
      ? null
      : (at, point) =>
          setOptions({
            group,
            at: at.getBoundingClientRect(),
            point: point ?? null,
          });

  // The menu leaves the page as it is (not modal): a wheel over it closes it and turns the strip, or what is under it.
  const passWheel = (event: WheelEvent<HTMLDivElement>): void => {
    const popup = event.currentTarget;
    const under = document.elementsFromPoint(event.clientX, event.clientY).find((element) => !popup.contains(element)) ?? null;
    setOptions(null);
    const strip = root.current;
    if (strip !== null && under !== null && strip.contains(under)) {
      if (strip.scrollWidth > strip.clientWidth) strip.scrollBy({ left: event.deltaX !== 0 ? event.deltaX : event.deltaY });
      return;
    }
    under?.dispatchEvent(new globalThis.WheelEvent('wheel', event.nativeEvent));
  };

  const onKey = (tiles: readonly FilmViewTile[], index: number, group: ViewGroup | null) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const checked = sameFilmView(tiles[index]!.view, view);
    const menu = menuFor(group);
    if (menu !== null && ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu' || (checked && event.key === 'Enter'))) {
      event.preventDefault();
      return menu(event.currentTarget);
    }
    const next = rovingIndex(event.key, index, tiles.length);
    if (next === null) return;
    event.preventDefault();
    if (tiles.length < 2) return;
    const radios = event.currentTarget.closest('[role=radiogroup]')?.querySelectorAll<HTMLElement>('[role=radio]');
    const target = tiles[next]!;
    const among = tiles.some((tile) => sameFilmView(tile.view, view));
    // While another view can't be shown, the arrows stay on the open one.
    if (among && held !== null) return;
    if (among) {
      pickView(target.view);
      announce(words.showing(shownLabel(model, target)));
    }
    radios?.[next]?.focus();
  };

  const tilesOf = (tiles: readonly FilmViewTile[], group: ViewGroup | null, label: (tile: FilmViewTile) => string): ReactElement[] => {
    const at = currentIndex(tiles, view);
    return tiles.map((tile, index) => (
      <Tile
        key={filmViewKey(tile.view)}
        tile={tile}
        at={index}
        label={label(tile)}
        checked={sameFilmView(tile.view, view)}
        focusable={index === at}
        held={held}
        menu={menuFor(group)}
        onKey={onKey(tiles, index, group)}
      />
    ));
  };

  // Keep multi-version and footage controls on their own line, with the full width for their tiles.
  const inline = inset !== undefined && !localFiles && !multiplePages && !gridOffered(model) && waiting.length === 0;
  return (
    <div
      ref={root}
      data-ratio-strip=""
      style={inline ? { gridArea: '1 / 1', marginInline: inset } : undefined}
      className="flex h-12 items-center justify-center-safe gap-2.5 overflow-x-auto px-3"
    >
      {versionsOn && videoFlags().pages ? <Pages editable={canChange} /> : null}
      {localFiles && <FootageMenu />}
      {music && <ClipMusic />}
      {gridOffered(model) ? <GridToggle className="mr-2" /> : null}
      {model.groups === null ? (
        <div role="radiogroup" aria-label={words.ASPECT_RATIOS} className="flex items-center gap-2.5">
          {tilesOf(model.tiles, null, tileShapeLabel)}
        </div>
      ) : (
        <div role="group" aria-label={words.VERSIONS} className="flex items-center gap-4">
          {model.groups.map((group) =>
            group.making ? (
              <MakingTile
                key={group.version ?? 'first'}
                at={0}
                label={working ? words.versionMaking(group.name) : words.versionNotFinished(group.name)}
                version={group.version}
                menu={menuFor(group)}
              />
            ) : (
              <div key={group.version ?? 'first'} role="radiogroup" aria-label={group.name} data-version-group={group.version ?? 'first'} className="flex items-center gap-1.5">
                {tilesOf(group.tiles, group, (tile) =>
                  (group.vary && working ? words.versionAtRatioMaking : words.versionAtRatio)(group.name, tileShapeLabel(tile)),
                )}
              </div>
            ),
          )}
        </div>
      )}
      {waiting.map((shape, index) => (
        <Placeholder
          key={`waiting-${shape.ratio}`}
          label={words.ratioWaiting(sizeLabel(shape))}
          width={tileWidth(shape)}
          spin={index === 0}
          at={model.tiles.length + index}
          colors={openColors}
          data={{ 'data-ratio-waiting': shape.id === 'custom' ? shape.ratio : shape.id }}
        />
      ))}
      {canAdd ? (
        <span data-ratio-add="" className="inline-flex shrink-0">
          <Menu side="bottom" align="start" trigger={<ToolButton size="md" label={versionsOn ? words.NEW_VERSION : words.ADD_RATIO} tipSide="bottom" icon={<Plus />} />}>
            {versionsOn ? <VersionAskItems version={view.version} name={openGroup?.name ?? ''} own={false} /> : null}
            {versionsOn && videoFlags().ratios ? <MenuSeparator /> : null}
            {videoFlags().ratios && <RatioAskItems picks={model.missing} waiting={waiting} tiles={openGroup?.tiles ?? model.tiles} all={!versionsOn} />}
          </Menu>
        </span>
      ) : null}
      {options !== null ? (
        <Menu
          open
          onOpenChange={(next) => {
            if (next) return;
            setOptions(null);
            // Back to the open tile, unless what was chosen opened a dialog of its own.
            requestAnimationFrame(() => {
              if (document.activeElement?.closest('[role="dialog"]')) return;
              root.current?.querySelector<HTMLElement>('[role=radio][aria-checked="true"]')?.focus();
            });
          }}
          side="bottom"
          align={options.point === null ? 'center' : 'start'}
          modal={false}
          {...(options.point === null ? {} : { at: options.point })}
          onPopupWheel={passWheel}
          trigger={
            <span
              aria-hidden="true"
              tabIndex={-1}
              aria-label={words.optionsFor(options.group.name)}
              className="pointer-events-none fixed size-px opacity-0"
              style={{
                left: options.at.left + options.at.width / 2,
                top: options.at.bottom,
              }}
            />
          }
        >
          <VersionGroupItems group={options.group} order={model.groups?.map((group) => group.version) ?? [null]} />
        </Menu>
      ) : null}
    </div>
  );
}
