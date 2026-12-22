/**
 * The Layers tab in the right-hand properties panel.
 *
 * Displays the slide's element hierarchy in visual stacking order (front to
 * back), with hover highlighting on the stage, expand/collapse for groups,
 * lock/unlock controls, reordering of sibling rows, and a resizable list area.
 */

import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Lock, Unlock } from 'lucide-react';
import {
  isLocked,
  nodeAt,
  pathKey,
  reorderNode,
  samePath,
  setLocked,
  type NodePath,
  type Slide,
  type SlideNode,
} from '@openartifactsai/slides-core';
import { toast } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { uiFormat, uiText } from '../../i18n/locale.ts';
import { objectName } from '../../lib/object-names.ts';
import { changeCurrent } from '../../services/commands.ts';
import { useView } from '../../state/view.ts';
import { IconButton, Note, Section } from './kit.tsx';
import { type Target } from './shared.tsx';

interface LayerRowProps {
  slide: Slide;
  node: SlideNode;
  path: NodePath;
  depth: number;
  siblingCount: number;
  selectedPaths: readonly NodePath[];
  collapsed: ReadonlySet<string>;
  onToggleCollapse: (key: string) => void;
  onMove: (path: NodePath, delta: -1 | 1) => void;
  onToggleLock: (path: NodePath, lock: boolean) => void;
}

function LayerRow({
  slide,
  node,
  path,
  depth,
  siblingCount,
  selectedPaths,
  collapsed,
  onToggleCollapse,
  onMove,
  onToggleLock,
}: LayerRowProps): ReactNode {
  const key = pathKey(path);
  const locked = isLocked(slide, path);
  const name = objectName(node, null, locked);
  const selected = selectedPaths.some((p) => samePath(p, path));
  const hasChildren = node.kind === 'box' && node.children.length > 0;
  const isCollapsed = collapsed.has(key);
  const index = path[path.length - 1]!;
  // Front-to-back display: higher DOM index sits visually higher in the list.
  const canMoveUp = index < siblingCount - 1;
  const canMoveDown = index > 0;

  return (
    <>
      <div
        role="treeitem"
        aria-selected={selected}
        aria-expanded={hasChildren ? !isCollapsed : undefined}
        className={`group flex h-7 items-center gap-1 rounded px-1.5 text-xs ${
          selected ? 'bg-chrome-accent/15 text-chrome-fg' : 'text-chrome-fg hover:bg-chrome-hover'
        }`}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
        onMouseEnter={() => useView.getState().setHoveredLayer(key)}
        onMouseLeave={() => useView.getState().setHoveredLayer(null)}
      >
        {hasChildren ? (
          <button
            type="button"
            aria-label={isCollapsed ? uiFormat`Expand ${name}` : uiFormat`Collapse ${name}`}
            onClick={() => onToggleCollapse(key)}
            className="flex size-4 shrink-0 items-center justify-center rounded text-chrome-muted hover:text-chrome-fg"
          >
            {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
        ) : (
          <span className="size-4 shrink-0" />
        )}
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-left outline-none"
          onClick={(e) => {
            if (e.shiftKey || e.metaKey || e.ctrlKey) {
              const cur = useView.getState().selection;
              const exists = cur.some((p) => samePath(p, path));
              useView.getState().select(exists ? cur.filter((p) => !samePath(p, path)) : [...cur, path]);
            } else {
              useView.getState().select([path]);
            }
          }}
        >
          {name}
        </button>
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
          <IconButton
            size="sm"
            label={uiText('Bring forward')}
            disabled={!canMoveUp}
            icon={<ArrowUp className="size-3" />}
            onClick={() => onMove(path, 1)}
          />
          <IconButton
            size="sm"
            label={uiText('Send backward')}
            disabled={!canMoveDown}
            icon={<ArrowDown className="size-3" />}
            onClick={() => onMove(path, -1)}
          />
        </div>
        {locked ? (
          <IconButton
            size="sm"
            label={uiFormat`Unlock ${name}`}
            icon={<Lock className="size-3 text-chrome-muted" />}
            onClick={() => onToggleLock(path, false)}
          />
        ) : (
          <span className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
            <IconButton
              size="sm"
              label={uiText('Lock')}
              icon={<Unlock className="size-3 text-chrome-muted" />}
              onClick={() => onToggleLock(path, true)}
            />
          </span>
        )}
      </div>
      {hasChildren && !isCollapsed
        ? [...node.children]
            .map((child, childIndex) => ({ child, childIndex }))
            .reverse()
            .map(({ child, childIndex }) => (
              <LayerRow
                key={pathKey([...path, childIndex])}
                slide={slide}
                node={child}
                path={[...path, childIndex]}
                depth={depth + 1}
                siblingCount={node.children.length}
                selectedPaths={selectedPaths}
                collapsed={collapsed}
                onToggleCollapse={onToggleCollapse}
                onMove={onMove}
                onToggleLock={onToggleLock}
              />
            ))
        : null}
    </>
  );
}

export function LayersPanel({ target }: { target: Target | null }): ReactNode {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [listHeight, setListHeight] = useState<number>(360);
  if (!target) return null;
  const { slide, paths } = target;

  const toggleCollapse = (key: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const moveRow = (path: NodePath, delta: -1 | 1): void => {
    const node = nodeAt(slide, path);
    if (!node || isLocked(slide, path)) {
      toast.add({ title: uiText('This row can\u2019t be moved in the list') });
      return;
    }
    const changed = changeCurrent(uiText('Order changed'), (s) =>
      reorderNode(s, path, delta > 0 ? 'forward' : 'backward').slide,
    );
    if (!changed) {
      toast.add({ title: uiText('This row can\u2019t be moved in the list') });
      return;
    }
    const nextPath = [...path.slice(0, -1), path[path.length - 1]! + delta];
    useView.getState().select([nextPath]);
    announce(uiText('Order changed'));
  };

  const toggleLock = (path: NodePath, lock: boolean): void => {
    changeCurrent(lock ? uiText('Lock') : uiText('Unlock'), (s) => setLocked(s, [path], lock));
  };

  return (
    <Section title={uiText('Layers')}>
      <div className="px-3 pb-1 text-[11px] font-medium text-chrome-muted">{uiText('Slide content')}</div>
      <div
        role="tree"
        aria-label={uiText('Layers')}
        style={{ maxHeight: listHeight }}
        className="flex flex-col gap-0.5 overflow-y-auto px-2"
      >
        {slide.children.length === 0 ? (
          <Note>{uiText('No elements yet')}</Note>
        ) : (
          [...slide.children]
            .map((child, idx) => ({ child, idx }))
            .reverse()
            .map(({ child, idx }) => (
              <LayerRow
                key={pathKey([idx])}
                slide={slide}
                node={child}
                path={[idx]}
                depth={0}
                siblingCount={slide.children.length}
                selectedPaths={paths}
                collapsed={collapsed}
                onToggleCollapse={toggleCollapse}
                onMove={moveRow}
                onToggleLock={toggleLock}
              />
            ))
        )}
        <button
          type="button"
          className={`mt-1 flex h-7 items-center gap-2 rounded px-2 text-left text-xs text-chrome-muted hover:bg-chrome-hover ${
            paths.length === 0 ? 'bg-chrome-accent/10 text-chrome-fg' : ''
          }`}
          onClick={() => useView.getState().select([])}
        >
          {uiText('Background')}
        </button>
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={uiText('Resize layers list')}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setListHeight((h) => Math.min(720, h + 32));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setListHeight((h) => Math.max(160, h - 32));
          }
        }}
        className="mx-3 mt-1 h-1.5 cursor-row-resize rounded-full bg-transparent hover:bg-chrome-sep focus-visible:bg-chrome-accent"
        onPointerDown={(e) => {
          e.preventDefault();
          const startY = e.clientY;
          const startH = listHeight;
          const onMove = (ev: PointerEvent): void => {
            setListHeight(Math.max(160, Math.min(720, startH + ev.clientY - startY)));
          };
          const onUp = (): void => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        }}
      />
    </Section>
  );
}
