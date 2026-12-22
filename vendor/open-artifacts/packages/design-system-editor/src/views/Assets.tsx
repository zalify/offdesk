/**
 * Assets: logos, icons, imagery and other brand files in groups. Tiles can
 * be uploaded, dragged into a new order, renamed (double-click) and
 * removed; a group's README is its note.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Copy, Download, FileIcon, Info, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react';
import { assetGroupKey, type AssetItem, type TileSize } from '@openartifactsai/design-system-core';
import { Button, ConfirmDialog, Dialog, IconButton, MenuItem, MenuLabel, MenuSeparator, TextInput, cn, toast, blurredWithWindow, isComposingKey, isSelectAllLetter, shortcutLetter } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { create } from 'zustand';
import { useFiles } from '../state/files.ts';
import { useModel } from '../state/model.ts';
import { anchorId, useView } from '../state/view.ts';
import { useFileSource, useMediaUrl } from '../services/file-source.ts';
import { canSampleTone, sampleTone, toneFromName, type AssetTone } from '../lib/asset-tone.ts';
import { addAssetGroup, editIndex, editText, moveSelectedAssets, relocateAssets, removeAssets, renameAsset, reorderAssets, uploadAssets } from '../services/edit.ts';
import { announceRemoved } from '../services/announce.ts';
import { droppedBrandFiles } from '../lib/drop-files.ts';
import { EDGE_SCROLL, NO_SELECTION, adjacentTile, extendSelection, nextSurvivor, clickSelection, draggedTiles, edgePull, moveTiles, pruneSelection, type AssetSelection } from '../lib/asset-selection.ts';
import { useExportAllowed, useStillPicture } from '@openartifactsai/editor-kit/react';
import { maybeSession } from '../services/session.ts';
import { copyText, downloadFile } from '../services/downloads.ts';
import { CommentBadge } from '../components/Comments.tsx';
import { rowMenu } from './row-menu.ts';
import { ContextMenu, InlineText, PageHeader, counted, formatSize, useFocusProps } from './common.tsx';

/** Which tile is being renamed and which is shown in the details pane (`group/name` keys). */
interface AssetUi {
  renaming: string | null;
  details: string | null;
  removing: AssetItem[] | null;
  newGroup: AssetItem[] | null;
}
const useAssetUi = create<AssetUi>()(() => ({ renaming: null, details: null, removing: null, newGroup: null }));

const itemKey = (item: AssetItem): string => `${item.group}/${item.name}`;

/** Tile widths per size. */
const TILE: Record<TileSize, number> = { xl: 320, l: 240, m: 176, s: 128, xs: 96 };

/** Previewable images. */
const VIDEO = /\.(mp4|webm|mov|ogv)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i;

/** Pictures a browser does not draw: their bytes are kept and they show as files. */
const UNDRAWN_TYPE = /^image\/(?:tiff|heic|heif)$/i;
const UNDRAWN_NAME = /\.(?:tiff?|heic|heif)$/i;

/** Whether an asset is an SVG drawing, which may animate. */
function isSvg(item: AssetItem): boolean {
  return item.type === 'image/svg+xml' || /\.svg$/i.test(item.name);
}

function isImage(item: AssetItem): boolean {
  if (UNDRAWN_TYPE.test(item.type ?? '') || UNDRAWN_NAME.test(item.name)) return false;
  return (item.type ?? '').startsWith('image/') || IMAGE.test(item.name);
}

/** Checkerboard squares behind a picture: the page's own, or fixed ones a mark needs to show up. */
const CHECKER: Record<AssetTone | 'page', readonly [string, string]> = {
  page: ['var(--color-surface-2)', 'var(--color-surface)'],
  dark: ['#2a2a2e', '#1e1e21'],
  light: ['#ececee', '#ffffff'],
};

function checker(tone: AssetTone | null): string {
  const [a, b] = CHECKER[tone ?? 'page'];
  return `repeating-conic-gradient(${a} 0% 25%, ${b} 0% 50%) 50% / 16px 16px`;
}

/** The backdrop an asset's picture needs: from its name, else from its pixels once loaded. */
function useAssetTone(item: AssetItem, url: string | null): { tone: AssetTone | null; onLoad(event: SyntheticEvent<HTMLImageElement>): void } {
  const named = toneFromName(item.name);
  const [sampled, setSampled] = useState<AssetTone | null>(null);
  useEffect(() => setSampled(null), [url]);
  const sampleable = canSampleTone(item.name) && item.type !== 'image/jpeg';
  const vector = /\.svg$/i.test(item.name) || item.type === 'image/svg+xml';
  return {
    tone: named ?? sampled,
    onLoad: (event) => {
      if (!named && sampleable) setSampled(sampleTone(event.currentTarget, vector));
    },
  };
}

const PAGE_SIZE = 60;

function jumpToAsset(id?: string) {
  const view = useView.getState();
  if (view.section === 'files') return;
  view.setFocus(id ? { kind: 'asset', name: id } : null);
  requestAnimationFrame(() => {
    const target = id && document.getElementById(anchorId('asset', id));
    const node = target || document.getElementById('ds-page-assets');
    if (!node?.getClientRects().length) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'nearest' });
  });
}

/** One keyboard sequence across the groups. Dragging remains local to a group. */
function useAssetGrid(items: AssetItem[], editable: boolean) {
  const [picked, setSelection] = useState<AssetSelection>(NO_SELECTION);
  const focus = useView((s) => s.focus?.kind === 'asset' ? s.focus.name : undefined);
  const pending = useRef(false);
  const returnTo = useRef<HTMLElement | null>(null);
  const dropped = useRef(-Infinity);
  const order = items.map(itemKey);
  const selection = pruneSelection(picked, order);
  if (selection !== picked) setSelection(selection);
  const selected = new Set(selection.selected);
  const pickedItems = items.filter((entry) => selected.has(itemKey(entry)));
  const stop = focus && order.includes(focus) ? focus : selection.selected.at(-1) ?? order[0];
  const clear = () => setSelection(NO_SELECTION);
  const only = (id: string) => setSelection({ anchor: id, selected: [id] });

  async function move(batch: AssetItem[], to: string, create = false) {
    if (!editable || !batch.length || pending.current) return false;
    pending.current = true;
    try {
      if (!await moveSelectedAssets(batch, to, create)) return false;
      clear();
      returnTo.current = null;
      useAssetUi.setState({ newGroup: null, details: null });
      const first = batch.find((item) => item.group !== to);
      if (first) jumpToAsset(`${to}/${first.name}`);
      announce(uiFormat`Moved to ${to}`);
      return true;
    } finally {
      pending.current = false;
    }
  }

  async function remove(batch: AssetItem[]) {
    if (!editable || !batch.length || pending.current) return;
    pending.current = true;
    const next = nextSurvivor(order, new Set(batch.map(itemKey)));
    const undoable = batch.every((item) => !item.path);
    try {
      if (!await removeAssets(batch)) return;
      clear();
      useAssetUi.setState({ details: null });
      const label = batch.length === 1 ? batch[0]!.name : uiFormat`${batch.length} files`;
      if (undoable) announceRemoved(label);
      else toast.add({ title: uiFormat`Removed ${label}`, description: uiText('Files moved to archived/ cannot be restored with Undo.') });
      returnTo.current = null;
      jumpToAsset(next);
    } finally {
      pending.current = false;
    }
  }

  function requestRemoval(item: AssetItem, keyPress = false, batch = selected.has(itemKey(item)) ? pickedItems : [item]) {
    if (keyPress && batch.length === 1) void remove(batch);
    else {
      returnTo.current = document.activeElement?.closest('figure') ?? document.getElementById(anchorId('asset', itemKey(item)));
      useAssetUi.setState({ removing: batch });
    }
  }

  function select(event: MouseEvent<HTMLElement>, id: string) {
    if (performance.now() - dropped.current < 350 && event.detail) return;
    event.currentTarget.focus({ preventScroll: true });
    setSelection(clickSelection(selection, order, id, event));
    if (!editable && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) useAssetUi.setState({ details: id });
  }

  function keyDown(event: KeyboardEvent<HTMLElement>, item: AssetItem) {
    if (event.target !== event.currentTarget || event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
    const command = event.ctrlKey || event.metaKey;
    const id = itemKey(item);
    const key = event.key;
    if (command && !event.shiftKey && !event.altKey && isSelectAllLetter(event)) {
      setSelection({ anchor: id, selected: order });
      announce(uiFormat`${order.length} selected`);
    } else if (key === 'Enter' && !command) {
      // A held Enter opens the details once.
      if (!event.repeat) useAssetUi.setState({ details: id });
    } else if (key === ' ') {
      if (!event.repeat) setSelection(clickSelection(selection, order, id, { shiftKey: false, ctrlKey: true, metaKey: false, altKey: false }));
    } else if (key === 'Escape' && selected.size) {
      clear();
    } else if (!command && !event.altKey && (key === 'Backspace' || key === 'Delete')) {
      if (!editable) toast.add({ title: uiText('This design system is read-only.') });
      else if (!event.repeat && selected.size) requestRemoval(items.find((entry) => selected.has(itemKey(entry)))!, true);
    } else if (!command && !event.altKey && key.startsWith('Arrow')) {
      const next = adjacentTile(order, id, key, (name) => document.getElementById(anchorId('asset', name))?.getBoundingClientRect());
      if (event.shiftKey) setSelection(extendSelection(order, selection.anchor ?? id, next));
      else only(next);
      const tile = document.getElementById(anchorId('asset', next));
      if (tile) {
        tile.focus({ preventScroll: true });
        tile.scrollIntoView({ block: 'nearest' });
      } else jumpToAsset(next);
    } else return;
    event.preventDefault();
  }

  return { selected, pickedItems, stop, clear, only, move, remove, requestRemoval, select, keyDown, dropped, returnTo };
}

type AssetGrid = ReturnType<typeof useAssetGrid>;

interface TileProps {
  item: AssetItem;
  width: number;
  editable: boolean;
  dragging: boolean;
  selected: boolean;
  grid: AssetGrid;
  onDragStart(): void;
  onDragEnter(): void;
  onDragEnd(): void;
}

/** The context menu and details actions of an asset. */
function AssetActions({ item, editable, grid }: { item: AssetItem; editable: boolean; grid: AssetGrid }) {
  const canDownload = useExportAllowed(maybeSession()?.downloads);
  const source = useFileSource(item.path, item.blob);
  const { assets } = useModel();
  // Keep this menu's items and destinations fixed while open. Check them
  // against the live index again just before the move.
  const [batch] = useState(() => grid.selected.has(itemKey(item)) ? grid.pickedItems : [item]);
  const [destinations] = useState(() => assets.map((group) => group.name).filter((name) => batch.some((entry) => entry.group !== name)));
  const one = batch.length === 1;
  const why = one ? undefined : uiText('Works on one file at a time');
  const single = { disabled: !one, title: why, description: why };
  return (
    <>
      <MenuItem {...single} icon={<Info className="size-3.5" />} onSelect={() => useAssetUi.setState({ details: itemKey(item) })}>
        {uiText('Details')}
      </MenuItem>
      {source ? (
        <>
          <MenuItem {...single} disabled={!one || !canDownload} icon={<Download className="size-3.5" />} onSelect={() => void downloadFile(source, item.name.split('/').pop() ?? item.name)}>
            {uiText('Download')}
          </MenuItem>
          {typeof source === 'string' ? (
            <MenuItem {...single} icon={<Copy className="size-3.5" />} onSelect={() => void copyText(source, uiText('the URL'))}>
              {uiText('Copy URL')}
            </MenuItem>
          ) : null}
        </>
      ) : null}
      {item.path ? (
        <MenuItem {...single} icon={<Copy className="size-3.5" />} onSelect={() => void copyText(item.path!, uiText('the path'))}>
          {uiText('Copy path')}
        </MenuItem>
      ) : null}
      {editable ? (
        <>
          <MenuSeparator />
          <MenuItem {...single} icon={<Pencil className="size-3.5" />} onSelect={() => useAssetUi.setState({ renaming: itemKey(item) })}>
            {uiText('Rename')}
          </MenuItem>
          <MenuSeparator />
          <MenuLabel>{one ? uiText('Move to') : uiFormat`Move ${batch.length} files to`}</MenuLabel>
          {destinations.map((name) => <MenuItem key={name} onSelect={() => void grid.move(batch, name)}>{name}</MenuItem>)}
          <MenuItem icon={<Plus className="size-3.5" />} onSelect={() => {
            grid.returnTo.current = document.getElementById(anchorId('asset', itemKey(item)));
            // Let the menu finish returning focus before the name editor takes it.
            requestAnimationFrame(() => useAssetUi.setState({ newGroup: batch }));
          }}>
            {uiText('New group')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 className="size-3.5" />} danger onSelect={() => grid.requestRemoval(item, false, batch)}>
            {one ? uiText('Remove') : uiFormat`Delete ${batch.length} files`}
          </MenuItem>
        </>
      ) : null}
    </>
  );
}

function Tile({ item, width, editable, dragging, selected, grid, onDragStart, onDragEnter, onDragEnd }: TileProps) {
  const focus = useFocusProps({ kind: 'asset', name: itemKey(item) });
  const renaming = useAssetUi((s) => s.renaming === itemKey(item));
  const setRenaming = (on: boolean): void => useAssetUi.setState({ renaming: on ? itemKey(item) : null });
  const renamedByKey = useRef(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const source = useFileSource(item.path, item.blob);
  const revision = useFiles((s) => s.listing[item.path ?? '']?.hash);
  const url = useMediaUrl(isImage(item) || VIDEO.test(item.name) ? source : null, revision);
  const picture = useStillPicture(url, isSvg(item), { poster: true, revision });
  const size = item.size ?? useFiles.getState().listing[item.path ?? '']?.size;
  const { tone, onLoad } = useAssetTone(item, url);
  return (
    <figure
      id={anchorId('asset', itemKey(item))}
      {...focus}
      data-asset-tile={itemKey(item)}
      tabIndex={grid.stop === itemKey(item) ? 0 : -1}
      aria-label={selected ? uiFormat`${item.name}, selected` : item.name}
      onFocus={(event) => {
        if (event.currentTarget === event.target) focus.onClick();
      }}
      {...rowMenu((point) => {
        if (!selected) grid.only(itemKey(item));
        setMenu(point);
      }, (event) => grid.keyDown(event, item))}
      onClick={(event) => {
        if (event.target instanceof Element && (!event.currentTarget.contains(event.target) || event.target.closest('button, input, select'))) return;
        grid.select(event, itemKey(item));
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey) focus.onClick();
      }}
      onDoubleClick={() => useAssetUi.setState({ details: itemKey(item) })}
      draggable={editable && !renaming}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnter={onDragEnter}
      onDragEnd={onDragEnd}
      className={cn(
        'group relative flex flex-col overflow-hidden rounded-lg border border-line bg-surface data-[focused]:border-accent data-[focused]:ring-2 data-[focused]:ring-accent/30',
        selected && 'border-accent ring-2 ring-accent/30',
        dragging && 'opacity-40',
      )}
      style={{ width, maxWidth: '100%' }}
    >
      <div className="flex items-center justify-center bg-surface-2" data-tone={tone ?? undefined} style={{ height: width * 0.75, background: checker(tone) }}>
        {url && isImage(item) ? <img loading="lazy" src={picture ?? url} alt={item.name} draggable={false} className="max-h-full max-w-full object-contain p-3" onLoad={onLoad} /> : url && VIDEO.test(item.name) ? <video src={url} muted preload="metadata" className="max-h-full max-w-full" /> : <FileIcon className="size-8 text-fg-subtle" />}
      </div>
      <figcaption className="flex items-center gap-1 border-t border-line px-2 py-1.5">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <TextInput
              autoFocus
              defaultValue={item.name}
              // Select the name without its extension, as file managers do.
              onFocus={(event) => {
                const dot = event.target.value.lastIndexOf('.');
                event.target.setSelectionRange(0, dot > 0 ? dot : event.target.value.length);
              }}
              className="h-6 text-[12px]"
              onBlur={(event) => {
                if (blurredWithWindow(event.currentTarget)) return;
                const fromKeyboard = renamedByKey.current;
                renamedByKey.current = false;
                setRenaming(false);
                // Ended from the keyboard, focus stays on the file under its new name.
                void renameAsset(item, event.target.value).then((name) => { if (fromKeyboard) jumpToAsset(`${item.group}/${name}`); });
              }}
              onKeyDown={(event) => {
                if (isComposingKey(event.nativeEvent)) return;
                if (event.key === 'Enter' || ((event.metaKey || event.ctrlKey) && !event.altKey && shortcutLetter(event) === 's')) {
                  renamedByKey.current = true;
                  event.currentTarget.blur();
                }
                if (event.key === 'Escape') setRenaming(false);
              }}
            />
          ) : (
            <div
              className="truncate text-[12px] text-fg"
              title={editable ? uiFormat`${item.name} (double-click to rename)` : item.name}
              onDoubleClick={(event) => {
                if (!editable) return;
                event.stopPropagation();
                setRenaming(true);
              }}
            >
              {item.name}
            </div>
          )}
          <div className="truncate text-[11px] text-fg-subtle">{formatSize(size)}</div>
        </div>
        <CommentBadge focus={{ kind: 'asset', name: itemKey(item) }} />
        {editable ? (
          <IconButton label={uiFormat`Remove ${item.name}`} size="sm" className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" onClick={() => grid.requestRemoval(item)} icon={<Trash2 className="size-3.5" />} />
        ) : null}
      </figcaption>
      <ContextMenu at={menu} onClose={() => setMenu(null)}>
        <AssetActions item={item} editable={editable} grid={grid} />
      </ContextMenu>
    </figure>
  );
}

/** The element that scrolls `element` into view: its closest scrolling ancestor, else the page. */
function scrollerOf(element: HTMLElement | null): HTMLElement {
  for (let at = element?.parentElement ?? null; at; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && at.scrollHeight > at.clientHeight) return at;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/**
 * While `active` (tiles are being dragged), a pointer that rests near the top or bottom of the view scrolls it, faster
 * the nearer it is to the edge.
 */
function useEdgeScroll(active: boolean, from: { current: HTMLElement | null }): void {
  useEffect(() => {
    if (!active) return;
    const scroller = scrollerOf(from.current);
    const page = scroller === document.scrollingElement || scroller === document.documentElement;
    let y: number | null = null;
    let near = 0;
    let last = performance.now();
    let frame = 0;
    const track = (event: globalThis.DragEvent): void => void (y = event.clientY);
    const step = (now: number): void => {
      const rect = page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      const pull = y === null ? 0 : edgePull(y, rect.top, rect.bottom);
      if (pull === 0) near = 0;
      else if (near === 0) near = now;
      else if (now - near >= EDGE_SCROLL.afterMs) scroller.scrollTop += (pull * EDGE_SCROLL.pxPerSecond * (now - last)) / 1000;
      last = now;
      frame = requestAnimationFrame(step);
    };
    document.addEventListener('dragover', track);
    frame = requestAnimationFrame(step);
    return () => {
      document.removeEventListener('dragover', track);
      cancelAnimationFrame(frame);
    };
  }, [active, from]);
}

function Group({ name, tile, items, editable, grid }: { name: string; tile: TileSize; items: AssetItem[]; editable: boolean; grid: AssetGrid }) {
  const key = name;
  const { index, assets } = useModel();
  const [expanded, setExpanded] = useState(false);
  const anchor = useView((s) => s.anchor);
  if (!expanded && items.slice(PAGE_SIZE).some((item) => {
    const id = itemKey(item);
    return grid.selected.has(id) || grid.stop === id || anchor === anchorId('asset', id);
  })) setExpanded(true);
  const [action, setAction] = useState<'rename' | 'remove' | null>(null);
  const [newName, setNewName] = useState(name);
  const [working, setWorking] = useState(false);
  const names = items.map((item) => item.name);
  const chosen = items.filter((item) => grid.selected.has(itemKey(item))).map((item) => item.name);
  const section = useRef<HTMLElement>(null);
  const move = async (to: string | null) => {
    setWorking(true);
    try {
      if (await relocateAssets(name, to)) {
        setAction(null);
        grid.clear();
      }
    } finally {
      setWorking(false);
    }
  };
  const notePath = `assets/${key}/README.md`;
  const note = useFiles((s) => s.texts[notePath]);
  const input = useRef<HTMLInputElement>(null);
  const originalOrder = useRef<string[]>([]);
  const [order, setOrder] = useState<string[] | null>(null);
  const [moving, setMoving] = useState<string[] | null>(null);
  const [dropping, setDropping] = useState(false);
  useEdgeScroll(moving !== null, section);

  // While dragging, tiles show in the provisional order.
  const sorted = order ? order.map((n) => items.find((item) => item.name === n)!).filter(Boolean) : items;
  const shown = expanded ? sorted : sorted.slice(0, PAGE_SIZE);
  useEffect(() => {
    if (!moving && !dropping) return;
    function cancel() {
      originalOrder.current = [];
      setMoving(null);
      setOrder(null);
      setDropping(false);
    }
    function abort(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') cancel();
    }
    window.addEventListener('keydown', abort, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('dragend', cancel);
    return () => {
      window.removeEventListener('keydown', abort, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('dragend', cancel);
    };
  }, [moving, dropping]);

  const dropFiles = (event: DragEvent): void => {
    setDropping(false);
    if (!editable) return;
    if (moving && order) {
      event.preventDefault();
      // Keep external additions, removals and reorders that happened during the gesture.
      const start = originalOrder.current;
      if (names.length === start.length && names.every((name, i) => name === start[i]) && names.some((name, i) => name !== order[i])) {
        reorderAssets(key, order);
      }
      return;
    }
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void droppedBrandFiles(event.dataTransfer).then((files) => uploadAssets(key, files, true)).catch(() => toast.add({ title: uiText('Could not read these files') }));
  };

  return (
    <section
      ref={section}
      id={anchorId('section', `assets/${key}`)}
      className={cn('mb-10 rounded-lg', dropping && 'outline-2 outline-dashed outline-accent')}
      onDragOver={(event) => {
        if (moving && editable) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
        } else if (event.dataTransfer.types.includes('Files') && editable) {
          event.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={dropFiles}
    >
      <div className="ds-asset-tools group mb-2 flex flex-wrap items-center gap-2">
        <h2 className="flex min-w-20 flex-1 items-center gap-2 text-[15px] wrap-anywhere font-semibold text-fg">
          {name} <span className="font-normal text-fg-subtle">{items.length}</span>
          <CommentBadge focus={{ kind: 'section', name: `assets/${key}` }} />
        </h2>
        {editable ? (
          <>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                if (event.target.files?.length) void uploadAssets(key, [...event.target.files]);
                event.target.value = '';
              }}
            />
            <select aria-label={uiFormat`Tile size for ${name}`} value={tile} className="rounded border border-line bg-surface px-1 text-xs"
              onChange={(event) => {
                const size = event.target.value as TileSize;
                const groupKey = assetGroupKey(index.assetGroups, name);
                editIndex((raw) => {
                  const groups = (raw.assetGroups ?? {}) as typeof index.assetGroups;
                  return { ...raw, assetGroups: { ...groups, [groupKey]: { ...(groups[groupKey] ?? { name, order: [], files: {} }), tile: size } } };
                });
              }}>
              {Object.keys(TILE).reverse().map((size) => <option key={size} value={size}>{size.toUpperCase()}</option>)}
            </select>
            <IconButton size="sm" label={uiFormat`Rename group ${name}`} icon={<Pencil className="size-3.5" />} onClick={() => { setNewName(name); setAction('rename'); }} />
            <IconButton size="sm" label={uiFormat`Remove group ${name}`} icon={<Trash2 className="size-3.5" />} onClick={() => setAction('remove')} />
            <Button size="sm" icon={<Upload className="size-3.5" />} onClick={() => input.current?.click()}>
              {uiText('Upload')}
            </Button>
          </>
        ) : null}
      </div>
      <div className="mb-3 max-w-2xl">
        <InlineText
          value={typeof note === 'string' ? note.trim() : ''}
          placeholder={uiText('Add a note: when to use these\u2026')}
          readOnly={!editable}
          multiline
          onCommit={(text) => editText(notePath, text.trim() ? `${text.trim()}\n` : null)}
        />
      </div>
      {editable && chosen.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <span>{uiFormat`${grid.pickedItems.length} selected`}</span>
        <select aria-label={uiText('Move selected files to group')} disabled={working} value="" className="rounded border border-line bg-surface p-1"
          onChange={(event) => { if (event.target.value) void grid.move(grid.pickedItems, event.target.value); }}>
          <option value="">{uiText('Move to group\u2026')}</option>
          {assets.filter((entry) => grid.pickedItems.some((item) => item.group !== entry.name)).map((entry) => <option key={entry.name}>{entry.name}</option>)}
        </select>
        <Button size="sm" onClick={grid.clear}>{uiText('Clear selection')}</Button>
      </div>}
      <Dialog open={action === 'rename'} onOpenChange={(open) => { if (!open) setAction(null); }} title={uiText('Rename asset group')}
        footer={<Button variant="primary" disabled={working || !newName.trim() || newName === name} onClick={() => void move(newName)}>{uiText('Rename')}</Button>}>
        <TextInput autoFocus aria-label={uiText('Group name')} value={newName} onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && !working && !isComposingKey(event.nativeEvent)) void move(newName); }} />
      </Dialog>
      <ConfirmDialog open={action === 'remove'} onOpenChange={(open) => { if (!open) setAction(null); }} title={uiFormat`Remove group ${name}?`}
        description={uiText('The group\'s files move to archived/ and its upload records are removed.')} confirmLabel={uiText('Remove group')} danger onConfirm={() => { if (!working) void move(null); }} />
      {shown.length ? (
        <div className="flex flex-wrap gap-3">
          {shown.map((item) => (
            <Tile
              key={item.name}
              item={item}
              width={TILE[tile]}
              editable={editable}
              dragging={moving?.includes(item.name) ?? false}
              selected={chosen.includes(item.name)}
              grid={grid}
              onDragStart={() => {
                // A drag from a picked tile carries every picked tile; from another, it picks that one and carries it.
                if (!chosen.includes(item.name)) grid.only(itemKey(item));
                setMoving(draggedTiles({ selected: chosen, anchor: null }, names, item.name));
                originalOrder.current = names;
                setOrder(names);
              }}
              onDragEnter={() => {
                if (!moving || !order || moving.includes(item.name)) return;
                setOrder(moveTiles(order, moving, item.name, order.indexOf(moving[0]!) < order.indexOf(item.name)));
              }}
              onDragEnd={() => {
                originalOrder.current = [];
                if (moving) grid.dropped.current = performance.now();
                setMoving(null);
                setOrder(null);
              }}
            />
          ))}
          {shown.length < sorted.length && (
            <div className="w-full">
              <Button onClick={() => {
                setExpanded(true);
                jumpToAsset(itemKey(sorted[shown.length]!));
                announce(uiFormat`Showing all ${sorted.length} files`);
              }}>{uiFormat`Show all ${sorted.length} files`}</Button>
            </div>
          )}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-line p-6 text-center text-[13px] text-fg-subtle">{editable ? uiText('Drop files here or use Upload.') : uiText('Empty.')}</p>
      )}
    </section>
  );
}

function NewGroup({ grid }: { grid: AssetGrid }) {
  const batch = useAssetUi((s) => s.newGroup);
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [working, setWorking] = useState(false);
  const close = () => {
    useAssetUi.setState({ newGroup: null });
    setName('');
  };
  const create = async () => {
    if (!batch || working || !name.trim()) return;
    setWorking(true);
    try {
      if (batch.length ? await grid.move(batch, name.trim(), true) : addAssetGroup(name)) close();
    } finally {
      setWorking(false);
    }
  };
  return (
    <>
      <Button icon={<Plus className="size-3.5" />} onClick={(event) => {
        grid.returnTo.current = event.currentTarget;
        useAssetUi.setState({ newGroup: [] });
      }}>
        {uiText('New group')}
      </Button>
      <Dialog
        initialFocus={field}
        finalFocus={grid.returnTo}
        open={batch !== null}
        onOpenChange={(open) => { if (!open) close(); }}
        title={uiText('New asset group')}
        description={uiText('A folder under assets/, such as Logos, Icons or Photography.')}
        footer={
          <>
            <Button onClick={close}>{uiText('Cancel')}</Button>
            <Button variant="primary" onClick={() => void create()} disabled={working || !name.trim()}>
              {uiText('Create')}
            </Button>
          </>
        }
      >
        <TextInput ref={field} placeholder={uiText('Name')} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && !isComposingKey(event.nativeEvent) && void create()} />
      </Dialog>
    </>
  );
}

/** The details of one asset: a larger preview, its facts and actions. */
function AssetDetails({ item, editable }: { item: AssetItem; editable: boolean }) {
  const canDownload = useExportAllowed(maybeSession()?.downloads);
  const source = useFileSource(item.path, item.blob);
  const revision = useFiles((s) => s.listing[item.path ?? '']?.hash);
  const url = useMediaUrl(isImage(item) || VIDEO.test(item.name) ? source : null, revision);
  const picture = useStillPicture(url, isSvg(item), { poster: true, revision });
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(null);
  const size = item.size ?? useFiles.getState().listing[item.path ?? '']?.size;
  useEffect(() => setDimensions(null), [url]);
  const { tone, onLoad } = useAssetTone(item, url);
  const fact = (label: string, value: string | null | undefined) =>
    value ? (
      <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2">
        <dt className="text-fg-subtle">{label}</dt>
        <dd className="truncate font-mono text-fg" title={value}>
          {value}
        </dd>
      </div>
    ) : null;
  return (
    <aside className="sticky top-4 flex w-64 max-w-full shrink-0 flex-col gap-3 self-start rounded-lg border border-line bg-surface p-3" aria-label={uiFormat`Details of ${item.name}`}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-fg">{item.name}</span>
        <CommentBadge focus={{ kind: 'asset', name: itemKey(item) }} className="opacity-100" />
        <IconButton size="sm" label={uiText('Close details')} icon={<X className="size-3.5" />} onClick={() => useAssetUi.setState({ details: null })} />
      </div>
      <div className="flex h-40 items-center justify-center rounded-md" data-tone={tone ?? undefined} style={{ background: checker(tone) }}>
        {url && isImage(item) ? (
          <img loading="lazy" src={picture ?? url} alt={item.name} className="max-h-full max-w-full object-contain p-2" onLoad={(event) => {
              setDimensions({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight });
              onLoad(event);
            }} />
        ) : url && VIDEO.test(item.name) ? (
          <video src={url} controls preload="metadata" className="max-h-full max-w-full" />
        ) : (
          <FileIcon className="size-10 text-fg-subtle" />
        )}
      </div>
      <dl className="flex flex-col gap-1 text-[11px]">
        {fact(uiText('Group'), item.group)}
        {fact(uiText('Path'), item.path ?? null)}
        {fact(uiText('Type'), item.type ?? item.name.split('.').pop()?.toUpperCase())}
        {fact(uiText('Size'), formatSize(size))}
        {fact(uiText('Pixels'), dimensions ? `${dimensions.w} \u00d7 ${dimensions.h}` : null)}
        {fact(uiText('Upload'), item.blob ?? null)}
      </dl>
      <div className="flex flex-wrap gap-1.5">
        {source ? (
          <>
            <Button disabled={!canDownload} size="sm" icon={<Download className="size-3.5" />} onClick={() => void downloadFile(source, item.name.split('/').pop() ?? item.name)}>
              {uiText('Download')}
            </Button>
            {typeof source === 'string' ? (
              <Button size="sm" icon={<Copy className="size-3.5" />} onClick={() => void copyText(source, uiText('the URL'))}>
                {uiText('Copy URL')}
              </Button>
            ) : null}
          </>
        ) : null}
        {editable ? (
          <>
            <Button size="sm" icon={<Pencil className="size-3.5" />} onClick={() => useAssetUi.setState({ renaming: itemKey(item) })}>
              {uiText('Rename')}
            </Button>
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => useAssetUi.setState({ removing: [item] })}>
              {uiText('Remove')}
            </Button>
          </>
        ) : null}
      </div>
    </aside>
  );
}

export function Assets() {
  const { assets } = useModel();
  const editable = !useFiles((s) => s.readOnly);
  const details = useAssetUi((s) => s.details);
  const removing = useAssetUi((s) => s.removing);
  const focus = useView((s) => s.focus);
  const items = assets.flatMap((group) => group.items);
  const grid = useAssetGrid(items, editable);
  const count = items.length;
  // The details pane follows the focused tile once open.
  const wanted = details && focus?.kind === 'asset' ? focus.name : details;
  const shown = wanted ? items.find((item) => itemKey(item) === wanted) : undefined;
  return (
    <div className="flex flex-col gap-6 xl:flex-row" onPointerDown={(event) => {
      const target = event.target;
      if (event.button === 0 && target instanceof Element && event.currentTarget.contains(target)
        && !target.closest('figure, button, select, input, a, label, textarea, [role], [contenteditable=true]')) grid.clear();
    }}>
      <div className="min-w-0 flex-1">
        <PageHeader title={uiText('Assets')} description={uiFormat`${counted(count, 'file')} in ${counted(assets.length, 'group')}.`} actions={editable ? <NewGroup grid={grid} /> : null} />
        {assets.length ? (
          assets.map((group) => <Group key={group.items[0]?.group ?? group.name} name={group.name} tile={group.tile} items={group.items} editable={editable} grid={grid} />)
        ) : (
          <p className="text-[13px] text-fg-subtle">{uiText('No assets yet.')} {editable ? uiText('Make a group, then upload logos, icons or imagery.') : ''}</p>
        )}
      </div>
      {shown ? <AssetDetails item={shown} editable={editable} /> : null}
      <ConfirmDialog
        initialFocus="cancel"
        guardEarlyPress
        finalFocus={grid.returnTo}
        open={removing !== null}
        onOpenChange={(open) => !open && useAssetUi.setState({ removing: null })}
        title={removing && removing.length > 1 ? uiFormat`Delete ${removing.length} files?` : uiFormat`Remove ${removing?.[0]?.name ?? ''}?`}
        description={removing?.some((item) => item.path) ? uiText('Files move to archived/ in the project. Selected uploads leave this design system.') : uiText('Selected uploads leave this design system.')}
        confirmLabel={removing && removing.length > 1 ? uiText('Delete') : uiText('Remove')}
        danger
        onConfirm={() => {
          if (removing) void grid.remove(removing);
          useAssetUi.setState({ removing: null });
        }}
      />
    </div>
  );
}
