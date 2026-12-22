import { announce } from '@openartifactsai/editor-kit';
import { Card, ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuSeparator, ChromeSubmenu, TipButton, useExportAllowed } from '@openartifactsai/editor-kit/react';
import { Button, Dialog, isComposingKey, toast } from '@openartifactsai/ui';
import { AlignCenter, AlignLeft, AlignRight, Copy, Download, Maximize2, MessageSquare, MoreHorizontal, Pencil, Sparkles, Table2, Trash2 } from 'lucide-react';
import { NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { Fragment, type PointerEvent as ReactPointerEvent, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { docClient } from '../app/doc-client.ts';
import { type SelectionActionKey, useSelectionActions } from '../app/selection-actions.ts';
import { maybeSession, session } from '../app/session.ts';
import { getDocs, useDocs } from '../app/store.ts';
import { commentOnSelection } from '../comments/actions.ts';
import { canComment } from '../comments/store.ts';
import { focusTextIfLost } from '../editor/focus-keys.ts';
import { useEditor } from '../editor/format.ts';
import { IMAGE_ALIGNS } from '../images/actions.ts';
import { IMAGE_SIZES, type ImageSize, sizeOf } from '../images/geometry.ts';
import { type MediaBox, useMediaBox } from '../images/useMediaBox.ts';
import { useProposedEdits } from '../suggest/mode.ts';
import { FROM_BLOCK_MENU } from '../suggest/whole-blocks.ts';
import { AnchoredMenu } from '../tables/AnchoredMenu.tsx';
import { mayExportDoc } from '../topbar/export.ts';
import { ChangeVisualDialog } from './ChangeVisualDialog.tsx';
import { EditDataDialog } from './EditDataDialog.tsx';
import { publicationData } from './data-edit.ts';
import { changeButtonLabel, visualKindOf } from './visual-change.ts';
import { type Publication, WIDE_WIDGET, isWide } from './model.ts';
import { type WidgetNoun, widgetNoun } from './noun.ts';
import { canCopyImages, copyWidgetPicture, downloadWidgetPicture } from './picture.ts';
import { type VisualView, views } from './view.ts';

interface Label {
  id: string;
  text: string;
  item: Publication;
}

function EditLabel({ label, close, refresh, writable }: { label: Label; close: () => void; refresh: () => void; writable: boolean }): ReactNode {
  const [value, setValue] = useState(label.text);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = writable && !busy && value.trim() && value !== label.text;
  const save = async () => {
    if (!allowed) return;
    setBusy(true);
    try {
      await docClient().call({
        member: {
          verb: 'update', ref: { object: 'node', id: label.item.id }, engine: 'widget',
          payload: { kind: 'text', id: label.id, value, basePub: label.item.pub },
        },
      });
      refresh();
      announce('Label updated');
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t update the label.');
      setBusy(false);
    }
  };
  return (
    <Dialog open title="Edit text" description="Change this label wherever the chart or diagram appears." onOpenChange={open => { if (!open) close(); }}
      footer={<>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={!allowed} onClick={() => void save()}>Save</Button>
      </>}>
      <input autoFocus aria-label="Label text" value={value} disabled={busy} maxLength={1024}
        className="block w-full rounded-control border border-line bg-surface-2 px-2 py-1.5 text-sm text-fg outline-none focus:border-accent"
        onFocus={event => event.currentTarget.select()}
        onChange={event => setValue(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || isComposingKey(event.nativeEvent)) return;
          event.preventDefault();
          void save();
        }} />
      {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
    </Dialog>
  );
}

const icons = { left: AlignLeft, center: AlignCenter, right: AlignRight };

const MIN_EMBED_WIDTH = 160;
const MAX_EMBED_WIDTH = WIDE_WIDGET;
const MIN_EMBED_HEIGHT = 120;
const MAX_EMBED_HEIGHT = 1200;

type Dimension = 'width' | 'height';
type HandleEvent = ReactPointerEvent<HTMLButtonElement>;

function EmbedResizeHandles({ box, drawing, data, onResize }: {
  box: MediaBox;
  drawing: VisualView;
  data: Record<string, unknown>;
  onResize: (key: Dimension, value: number, words: string) => void;
}): ReactNode {
  const drag = useRef<{ pointer: number; origin: number; size: number } | null>(null);
  useLayoutEffect(() => () => {
    if (drag.current) drawing.renderSize();
    drag.current = null;
  }, [drawing, data]);

  const handle = (axis: Dimension) => {
    const horizontal = axis === 'width';
    const position = (event: HandleEvent) => horizontal ? event.clientX : event.clientY;
    const measured = () => horizontal ? box.width : drawing.frameHeight;
    const limit = (value: number) => horizontal
      ? Math.min(MAX_EMBED_WIDTH, Math.max(MIN_EMBED_WIDTH, Math.round(value)))
      : Math.min(MAX_EMBED_HEIGHT, Math.max(MIN_EMBED_HEIGHT, Math.round(value)));
    const commit = (value: number) => onResize(axis, value, `Embed ${axis} ${value} pixels`);
    const finish = (event: HandleEvent) => {
      const start = drag.current;
      if (start?.pointer !== event.pointerId) return;
      drag.current = null;
      drawing.renderSize();
      if (event.type === 'pointerup' && position(event) !== start.origin)
        commit(limit(start.size + position(event) - start.origin));
    };
    const back = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const forward = horizontal ? 'ArrowRight' : 'ArrowDown';
    return (
      <button
        type="button"
        aria-label={`Resize embed ${axis}`}
        data-testid={`resize-embed-${axis}`}
        className={`doc-embed-resize doc-embed-resize-${axis}`}
        style={horizontal
          ? { left: box.left + box.width - 7, top: box.top + box.height / 2 - 20, height: 40 }
          : { left: box.left + box.width / 2 - 20, top: box.top + box.height - 7, width: 40 }}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointer: event.pointerId, origin: position(event), size: measured() };
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (start?.pointer === event.pointerId)
            drawing.renderSize({ ...data, [axis]: limit(start.size + position(event) - start.origin) });
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onKeyDown={event => {
          if (isComposingKey(event.nativeEvent) || (event.key !== back && event.key !== forward)) return;
          event.preventDefault();
          event.stopPropagation();
          const current = typeof data[axis] === 'number' ? data[axis] : measured();
          commit(limit(current + (event.key === forward ? 1 : -1) * (event.shiftKey ? 4 : 16)));
          event.currentTarget.focus({ preventScroll: true });
        }}
      />
    );
  };

  return <>{handle('width')}{handle('height')}</>;
}

/** Comment and React, as the selection toolbar offers them, for the whole widget. */
const WIDGET_ACTIONS: readonly SelectionActionKey[] = ['comment', 'react'];

interface WidgetMenuProps {
  drawing: VisualView;
  noun: WidgetNoun;
  /** What a reaction picker opens beside. */
  anchor: () => HTMLElement;
  /** Opens Edit data, for an owner of a widget with data of its own. */
  editData: (() => void) | null;
  /** Sizes, for someone editing the text. */
  size: { at: ImageSize | null; wide: boolean; set: (width: ImageSize) => void; toggleWide: () => void } | null;
  /** Deletes the widget, for someone who may change the text. */
  remove: (() => void) | null;
}

/**
 * The widget's menu, from its More actions button or its dots: Comment and React; Edit data and the picture of it;
 * its size; Delete.
 */
function WidgetMenuItems({ drawing, noun, anchor, editData, size, remove }: WidgetMenuProps): ReactNode {
  const actions = useSelectionActions(each => each.actions);
  const allowed = useExportAllowed(session().downloads);
  useStore(drawing.store);
  const drawn = drawing.drawn;
  const tabName = () => {
    const { project, activeTab } = getDocs();
    return project?.files.find(file => file.id === activeTab)?.name;
  };
  const groups: ReactNode[][] = [
    WIDGET_ACTIONS.flatMap(key => {
      const action = actions[key];
      if (!action?.available()) return [];
      const Icon = action.icon;
      return [<ChromeMenuItem key={key} icon={<Icon className="size-4" />} onSelect={() => action.run(anchor())}>{action.label}</ChromeMenuItem>];
    }),
    [
      editData && <ChromeMenuItem key="data" icon={<Table2 className="size-4" />} onSelect={editData}>Edit data</ChromeMenuItem>,
      canCopyImages() && (
        <ChromeMenuItem key="copy" icon={<Copy className="size-4" />} disabled={!drawn} onSelect={() => copyWidgetPicture(drawing.picture(), noun)}>
          Copy as image
        </ChromeMenuItem>
      ),
      allowed && mayExportDoc() && (
        <ChromeMenuItem key="download" icon={<Download className="size-4" />} disabled={!drawn} onSelect={() => downloadWidgetPicture(drawing.picture(), noun, tabName())}>
          Download as PNG
        </ChromeMenuItem>
      ),
    ].filter(Boolean),
    size
      ? [
          <ChromeSubmenu key="size" label={`Set ${noun} size`} icon={<Maximize2 className="size-4" />} mark="data-visual-bar">
            {IMAGE_SIZES.map(row => (
              <ChromeMenuItem key={row.width} checked={size.at === row.width} onSelect={() => size.set(row.width)}>
                {row.label}
              </ChromeMenuItem>
            ))}
          </ChromeSubmenu>,
          <ChromeMenuItem key="wide" checked={size.wide} onSelect={size.toggleWide}>Full page width</ChromeMenuItem>,
        ]
      : [],
    remove ? [<ChromeMenuItem key="delete" danger icon={<Trash2 className="size-4" />} onSelect={remove}>Delete {noun}</ChromeMenuItem>] : [],
  ];
  return groups.filter(group => group.length).map((group, index) => (
    <Fragment key={index}>
      {index ? <ChromeMenuSeparator /> : null}
      {group}
    </Fragment>
  ));
}

function Toolbar({ drawing, view, selected, box }: { drawing: VisualView; view: EditorView; selected: NodeSelection; box: MediaBox }): ReactNode {
  const { item, part, label, title, menuAt } = useStore(drawing.store);
  const writable = useDocs(state => state.writable) && view.editable && !selected.node.attrs.suggestId;
  const editing = !useProposedEdits() && writable;
  const [edit, setEdit] = useState<Label | null>(null);
  const [editData, setEditData] = useState<Publication | null>(null);
  const [change, setChange] = useState<Publication | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const ownsSource = editing && maybeSession()?.viewer.role === 'owner';
  const canSample = !!maybeSession()?.sample;
  const changeLabel = changeButtonLabel(visualKindOf(item?.visual));
  const noun = widgetNoun(item?.visual);
  const { data } = selected.node.attrs;
  const Align = data.align === 'center' ? icons.center : data.align === 'right' ? icons.right : icons.left;
  const wide = isWide(data.width);
  const size = wide ? null : (sizeOf(data.width) ?? 'full');
  const sourceLabel = part && 'row' in part ? label : null;
  const hasInlineData = useMemo(() => item && publicationData(item).length > 0, [item]);
  const toggleWide = () => (wide ? update('width', 'full', 'Full page width removed') : update('width', WIDE_WIDGET, 'Widget set to full page width'));
  const update = (key: 'width' | 'height' | 'align', value: string | number, words: string) => {
    const { selection, tr } = view.state;
    if (!editing || !(selection instanceof NodeSelection) || selection.node !== selected.node)
      return void toast.add({ title: 'The widget changed or was deleted.' });
    const pos = selection.from;
    if (data[key] !== value) {
      tr.setNodeAttribute(pos, 'data', { ...data, [key]: value });
      view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
      announce(words);
    }
    view.focus();
  };
  const remove = () => {
    const { selection, tr } = view.state;
    if (!writable || !(selection instanceof NodeSelection) || selection.node !== selected.node) return;
    const { $from } = selection;
    if ($from.parent.type.name === 'figure') tr.replaceWith($from.before(), $from.after(), $from.parent.children.slice(1));
    else tr.deleteSelection();
    view.dispatch(tr.setMeta(FROM_BLOCK_MENU, true).scrollIntoView());
    view.focus();
    announce(noun === 'chart' ? 'Chart deleted' : 'Widget deleted');
  };
  const menu = (anchor: () => HTMLElement) => (
    <WidgetMenuItems
      drawing={drawing}
      noun={noun}
      anchor={anchor}
      editData={ownsSource && item != null && hasInlineData ? () => setEditData(item) : null}
      size={editing ? { at: size, wide, set: width => update('width', width, `Size set to ${IMAGE_SIZES.find(row => row.width === width)!.label}`), toggleWide } : null}
      remove={writable ? remove : null}
    />
  );
  return (
    <>
      <Card ref={bar} role="toolbar" aria-label="Widget actions" data-visual-bar=""
        className="absolute z-30 flex max-w-[calc(100%-12px)] flex-col items-center gap-1 p-1"
        style={{ left: `clamp(min(50%, 136px), ${box.left + box.width / 2}px, max(50%, 100% - 136px))`, top: box.top - 8, transform: 'translate(-50%, -100%)' }}
        onMouseDown={event => event.preventDefault()}
        onKeyDown={event => { if (event.key === 'Escape') view.focus(); }}>
        {sourceLabel && <div className="max-w-60 truncate px-1 text-xs" title={sourceLabel}>{sourceLabel}</div>}
        <div className="flex items-center">
          {editing && item?.visual != null && part && 'text' in part && (
            <TipButton square tip="Edit text" aria-label="Edit text" onClick={() => setEdit({ id: part.text, text: label ?? '', item })}>
              <Pencil className="size-4" />
            </TipButton>
          )}
          {ownsSource && item != null && hasInlineData && (
            <TipButton square tip="Edit data" aria-label="Edit data" data-testid="visual-edit-data" onClick={() => setEditData(item)}>
              <Table2 className="size-4" />
            </TipButton>
          )}
          {ownsSource && item?.code && item.visual != null && canSample && (
            <TipButton square tip={changeLabel} aria-label={changeLabel} data-testid="visual-change" onClick={() => setChange(item)}>
              <Sparkles className="size-4 text-chrome-accent" />
            </TipButton>
          )}
          {editing && (
            <ChromeMenu mark="data-visual-bar" tip={{ label: 'Align' }} trigger={<ChromeButton square aria-label="Align"><Align className="size-4" /></ChromeButton>}>
              {IMAGE_ALIGNS.map(row => <ChromeMenuItem key={row.value} checked={(data.align ?? 'left') === row.value} onSelect={() => update('align', row.value, row.label)}>{row.label}</ChromeMenuItem>)}
            </ChromeMenu>
          )}
          {canComment() && <TipButton square tip="Comment" aria-label="Comment" onClick={() => void commentOnSelection()}><MessageSquare className="size-4" /></TipButton>}
          <ChromeMenu mark="data-visual-bar" align="end" tip={{ label: 'More actions' }} trigger={<ChromeButton square aria-label="More actions"><MoreHorizontal className="size-4" /></ChromeButton>}>
            {menu(() => bar.current ?? drawing.dom)}
          </ChromeMenu>
        </div>
      </Card>
      {menuAt && (
        <AnchoredMenu left={menuAt.left} top={menuAt.top} open mark="data-visual-bar" label="More actions"
          onClose={() => {
            drawing.store.setState({ menuAt: undefined });
            focusTextIfLost(view);
          }}>
          {menu(() => view.dom.ownerDocument.querySelector<HTMLElement>('[data-block-dots] button') ?? drawing.dom)}
        </AnchoredMenu>
      )}
      {editing && <EmbedResizeHandles box={box} drawing={drawing} data={data} onResize={update} />}
      {edit && <EditLabel label={edit} refresh={() => void drawing.load()} close={() => setEdit(null)} writable={editing} />}
      {editData && <EditDataDialog item={editData} title={title} writable={ownsSource} refresh={() => void drawing.load()} close={() => setEditData(null)} />}
      {change && <ChangeVisualDialog item={change} title={title} writable={ownsSource} refresh={() => void drawing.load()} close={() => setChange(null)} />}
    </>
  );
}

export function VisualLayer(): ReactNode {
  const view = useEditor(hold => hold.view);
  const selection = useEditor(hold => hold.state?.selection);
  const selected = selection instanceof NodeSelection && selection.node.type.name === 'embed' ? selection : null;
  const { box, element } = useMediaBox(view, selected?.from ?? null);
  const drawing = element && views.get(element);
  if (!view || !selected || !box || !drawing) return null;
  return <Toolbar key={selected.node.attrs.bid} drawing={drawing} view={view} selected={selected} box={box} />;
}
