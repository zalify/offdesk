/** The Custom tab of the cell colour menus: a fill of one's own, and whether the cell's text still reads on it. */
import { ChromeButton, ChromePopover } from '@openartifactsai/editor-kit/react';
import { ColorPickerPanel } from '@openartifactsai/ui';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useEffect, useState } from 'react';
import { askCustomFill, closeCustomFill, fillHex, readableFill, readsWell, useCustomFill } from './custom-fill.ts';

/** Where a fill starts when the cells have none of their own. */
const SEED = '#338ced';

const TAB = 'rounded-md px-2.5 py-1 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent';

/** Opens the Custom tab beside the cell at `cellPos` (the selection's cell when null). */
export function openCustomFill(view: EditorView, cellPos: number | null, current: string | null | undefined, pick: (value: string) => void): void {
  const pos = cellPos ?? view.state.selection.from;
  const find = (): Element | null => {
    if (cellPos !== null) {
      const dom = view.nodeDOM(cellPos);
      return dom instanceof Element ? dom : null;
    }
    const { node } = view.domAtPos(pos);
    return (node instanceof Element ? node : node.parentElement)?.closest('td, th') ?? null;
  };
  const cell = find();
  if (!cell) return;
  const ground = getComputedStyle(cell.querySelector('p') ?? cell).color || null;
  let last: Element = cell;
  const anchor = () => {
    if (!last.isConnected) last = find() ?? last;
    return last;
  };
  askCustomFill({ anchor, current: current ?? null, ground, pick });
}

export function CustomFillPanel(): ReactNode {
  const ask = useCustomFill(state => state.ask);
  const [value, setValue] = useState<string | null>(ask?.current ?? null);
  useEffect(() => setValue(ask?.current ?? null), [ask]);
  if (!ask) return null;
  const take = (picked: string) => {
    const hex = fillHex(picked);
    if (!hex) return;
    setValue(hex);
    ask.pick(hex);
  };
  const shown = value ?? ask.current;
  const good = shown && ask.ground ? readsWell(shown, ask.ground) : null;
  return (
    <ChromePopover
      open
      onOpenChange={next => {
        if (!next) closeCustomFill();
      }}
      trigger={<span hidden />}
      anchor={ask.anchor}
      side="bottom"
      align="start"
      label="Fill color"
      mark="data-custom-fill"
      className="w-64 p-3"
    >
      <div role="tablist" aria-label="Source" className="mb-2 flex gap-1">
        <button type="button" role="tab" aria-selected="false" className={`${TAB} text-chrome-muted hover:bg-chrome-hover`} onClick={closeCustomFill}>
          Colors
        </button>
        <button type="button" role="tab" aria-selected="true" className={`${TAB} bg-chrome-hover`}>
          Custom
        </button>
      </div>
      <ColorPickerPanel value={value} fallback={ask.current ?? SEED} onChange={setValue} onCommit={take} alpha={false} format="hex" recent={false} />
      {good !== null && shown && ask.ground ? (
        <div className="mt-1.5 flex min-h-6 flex-wrap items-center justify-between gap-x-2 text-xs">
          <span role="status" className={`inline-flex items-center gap-1.5 ${good ? 'text-chrome-fg' : 'text-warning'}`}>
            <span aria-hidden="true" className="inline-flex size-4 items-center justify-center rounded-[4px] font-medium leading-none ring-1 ring-inset ring-chrome-line" style={{ background: shown, color: ask.ground }}>
              A
            </span>
            {good ? 'Good contrast' : 'Poor contrast'}
          </span>
          {good ? null : (
            <ChromeButton
              className="-ms-1.5 text-xs"
              onClick={() => {
                const shade = readableFill(shown, ask.ground!);
                if (shade) take(shade);
              }}
            >
              Use a readable shade
            </ChromeButton>
          )}
        </div>
      ) : null}
    </ChromePopover>
  );
}
