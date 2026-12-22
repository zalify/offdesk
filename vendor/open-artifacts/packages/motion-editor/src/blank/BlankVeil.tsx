import { isComposingKey } from '@openartifactsai/ui';
import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { MAX_HAND_TITLE_LENGTH, NEW_TITLE } from '@openartifactsai/motion-core';
import { undo } from '../engine/undo.ts';
import { useUi } from '../stores/ui.ts';
import { useBlankStart, veilFaded, type BlankAdd } from './blank-start.ts';
import * as words from './words.ts';

/** The placeholder of a shape, sized by the frame (container units). */
const SHAPE_SIZE: Partial<Record<BlankAdd, string>> = {
  rect: 'w-[33.3cqw] h-[33.3cqh] rounded-[2cqh]',
  oval: 'w-[33.4cqh] h-[33.3cqh] rounded-full',
};

/** A title typed before the film is there: its words become the title's once it is added. */
function EarlyTitle({ done }: { done: boolean }): ReactElement {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);
  return (
    <input
      ref={field}
      data-early-title={done ? undefined : ''}
      aria-label={words.TYPE_A_TITLE}
      dir="auto"
      defaultValue={NEW_TITLE.text}
      maxLength={MAX_HAND_TITLE_LENGTH}
      spellCheck={false}
      inert={done}
      className="pointer-events-auto max-w-[96cqw] bg-black px-[0.45em] py-[0.2em] text-center font-sans text-[max(7cqh,1rem)] leading-[1.15] font-bold text-white outline-2 outline-chrome-accent [field-sizing:content]"
      onKeyDown={(event) => {
        if (isComposingKey(event.nativeEvent)) return;
        const mod = event.metaKey || event.ctrlKey;
        if (mod && !event.shiftKey && event.key.toLowerCase() === 'z' && event.currentTarget.value === NEW_TITLE.text) {
          event.preventDefault();
          undo();
          return;
        }
        if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.readOnly = true;
      }}
    />
  );
}

/**
 * Over the picture while a film started from an empty page comes up: a black frame with what was asked for in it
 * (a shape's outline, or a title to type into), fading once the film is there.
 */
export function BlankVeil(): ReactElement | null {
  const veil = useBlankStart((s) => s.veil);
  const titleWaits = useBlankStart((s) => s.pending?.kinds.includes('title') === true);
  const box = useUi((s) => s.stageBox);
  if (veil === null || box === null) return null;
  const shape = veil.first === null || veil.first === 'title' ? null : (SHAPE_SIZE[veil.first] ?? 'h-[0.8cqh] w-[33.3cqw] rounded-[2cqh]');
  const fade = veil.out ? 'animate-[blank-veil-out_0.2s_ease-out_0.3s_forwards] motion-reduce:animate-[blank-veil-out_1ms_forwards]' : '';
  return (
    <div
      data-blank-veil=""
      data-out={veil.out ? '' : undefined}
      className={`pointer-events-none absolute z-10 grid place-items-center bg-black shadow-lg [container-type:size] ${fade}`}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      onAnimationEnd={(event) => {
        if (event.animationName === 'blank-veil-out') veilFaded();
      }}
    >
      {shape === null ? null : <i aria-hidden="true" data-shape={veil.first} className={`block bg-[#d9d9d9] ${shape}`} />}
      {veil.first === 'title' || titleWaits ? <EarlyTitle done={!titleWaits} /> : null}
    </div>
  );
}
