import { useId, useRef, useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import { Button, Dialog, isComposingKey } from '@openartifactsai/ui';
import { MOST_RATIO_SPREAD, ratioShape, sameShape, type RatioPair, type RatioShape } from '@openartifactsai/motion-core';
import { askBlocked, askRatios } from './actions.ts';
import { customRatioProblem, readRatioTerm, termText } from './custom-ratio.ts';
import { useVersions } from './store.ts';
import { useStrip } from './use-strip.ts';
import * as words from './words.ts';

/** The ratios the fields start at: the first of these the film doesn't have or wait for. */
const STARTS: readonly RatioPair[] = '21:9 4:3 3:4 3:2 2:3 2:1 1:2 5:4'.split(' ').map((name) => {
  const [across, down] = name.split(':').map(Number);
  return [across!, down!] as const;
});

const useCustomRatio = create<{ from: HTMLElement | null } | null>()(() => null);

/** Opens the dialog once the menu that asked for it has closed, so the menu can't take the keyboard back from it. */
export const openCustomRatio = (from: HTMLElement | null): void => void setTimeout(() => useCustomRatio.setState({ from }, true));
const close = (): void => useCustomRatio.setState(null, true);

function CustomRatioForm({ from }: { from: HTMLElement | null }): ReactElement {
  const model = useStrip();
  const view = useVersions((s) => s.view);
  const waiting = useVersions((s) => s.waiting);
  const tiles = model.groups?.find((group) => group.version === view.version)?.tiles ?? model.tiles;
  const problem = (shape: RatioShape): string | null => customRatioProblem(shape, tiles, waiting) ?? askBlocked();
  const [terms, setTerms] = useState<[string, string]>(() => {
    const start = STARTS.find((pair) => {
      const shape = ratioShape(pair);
      return shape !== null && customRatioProblem(shape, tiles, waiting) === null;
    }) ?? STARTS[0]!;
    return [termText(start[0]), termText(start[1])];
  });
  // A wrong ratio is pointed out once the person leaves the fields or asks, not while they type.
  const [told, setTold] = useState(true);
  const fields = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const helpId = useId();
  const across = readRatioTerm(terms[0]);
  const down = readRatioTerm(terms[1]);
  const shape = across === null || down === null ? null : ratioShape([across, down]);
  const [shown, setShown] = useState<RatioShape | null>(shape);
  if (shape !== null && (shown === null || !sameShape(shape, shown))) setShown(shape);
  const message = shape === null ? words.customRatioRange(MOST_RATIO_SPREAD) : problem(shape);
  const wrong = shape === null && told;

  const tell = (): void => {
    setTold(true);
    if (message !== null) announce(message);
  };
  const ask = (): void => {
    if (shape === null || message !== null) return tell();
    void askRatios([shape]);
    close();
  };

  const field = (side: 0 | 1, label: string): ReactElement => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-fg-muted">
      {label}
      <input
        ref={side === 0 ? first : undefined}
        autoFocus={side === 0}
        inputMode="decimal"
        maxLength={7}
        data-custom-ratio-side={side === 0 ? 'w' : 'h'}
        aria-invalid={wrong || undefined}
        aria-describedby={helpId}
        value={terms[side]}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setTold(false);
          const next: [string, string] = [...terms];
          next[side] = event.target.value;
          setTerms(next);
        }}
        onBlur={(event) => void (fields.current?.contains(event.relatedTarget) === true || tell())}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || isComposingKey(event.nativeEvent)) return;
          event.preventDefault();
          ask();
        }}
        className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[14px] tabular-nums text-fg outline-none focus-visible:border-accent aria-invalid:border-danger"
      />
    </label>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => void (open || close())}
      title={words.CUSTOM_RATIO_TITLE}
      finalFocus={() => (document.hasFocus() && from?.isConnected === true ? from : true)}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {words.CANCEL}
          </Button>
          <Button variant="primary" disabled={message !== null} aria-describedby={helpId} onClick={ask}>
            {words.ASK_AGENT}
          </Button>
        </>
      }
    >
      <div data-custom-ratio="" className="flex flex-col gap-2">
        <div aria-hidden="true" className="flex h-28 items-center justify-center rounded-md bg-surface-2">
          {shown === null ? null : (
            <span
              data-stale={shape === null ? '' : undefined}
              className="block max-h-20 max-w-40 rounded-[3px] border-2 border-fg-muted data-[stale]:opacity-40"
              style={{ aspectRatio: `${shown.width} / ${shown.height}`, height: shown.width >= shown.height ? undefined : '5rem', width: shown.width >= shown.height ? '10rem' : undefined }}
            />
          )}
        </div>
        <div ref={fields} dir="ltr" className="mt-2 flex items-end gap-2">
          {field(0, words.WIDTH)}
          <span aria-hidden="true" className="flex h-8 items-center text-fg-muted">
            :
          </span>
          {field(1, words.HEIGHT)}
        </div>
        <p id={helpId} className={`text-xs tabular-nums ${wrong ? 'text-danger' : 'text-fg-muted'}`}>
          {message ?? (shape === null ? '' : words.sizeText(shape))}
        </p>
      </div>
    </Dialog>
  );
}

/** The dialog that asks the agent for an aspect ratio typed in, while it is open. */
export function CustomRatioDialog(): ReactElement | null {
  const open = useCustomRatio();
  return open === null ? null : <CustomRatioForm from={open.from} />;
}
