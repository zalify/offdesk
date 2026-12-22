/**
 * The Tweaks tab for one selected element: ask the agent for a tweak, take
 * one that is offered, and change the ones on the element with their
 * controls.
 */

import { tweakLabels, tweakTitle } from '../lib/tweaks/builtins.ts';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ArrowUp, Bookmark, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { resolveElement } from '@openartifactsai/dc';
import { SliderInput, SwitchInput, cn, isComposingKey } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { templateOf } from '../services/agent.ts';
import { announce } from '../services/announce.ts';
import {
  TWEAK_WORDS,
  askForTweaks,
  cancelTweakAsk,
  draggingTweak,
  endTweakDrag,
  isKept,
  offeredTweaks,
  refreshTools,
  removeTool,
  setToolValues,
  startTweakDrag,
  takeRecipe,
  toggleKept,
  toolsOn,
  useTweaks,
  waitingOn,
  whyOf,
  type ToolTarget,
} from '../services/tweaks.ts';
import { canTakeTools, tweakSubject } from '../lib/tweaks/apply.ts';
import { useTryOnHover } from '../services/tweak-try-on.ts';
import type { AppliedTool, Control, ControlValue } from '../lib/tweaks/recipe.ts';
import { PANEL_SLIDER, PButton, PColor, PInput, PNote, PRow, PSection, PSelect, PTipButton } from './fields.tsx';

/** Words a request may hold. */
const MAX_CHARS = 240;
const MAX_BYTES = 440;

/** What the person typed, per element and tweak, kept while the panel comes and goes. */
const drafts = new Map<string, string>();

/** Typed words cut to what a request holds; `cut` when something didn't fit. */
function capped(text: string): { text: string; cut: boolean } {
  let kept = text.slice(0, MAX_CHARS);
  while (new TextEncoder().encode(kept).length > MAX_BYTES) kept = kept.slice(0, -1);
  return { text: kept, cut: kept !== text };
}

/** The element as the source holds it now. */
function useToolElement(target: ToolTarget) {
  const source = useDocument((s) => s.boards[target.board]?.source ?? null);
  return useMemo(() => (source ? resolveElement(templateOf(source), target.tid, target.path) : null), [source, target.tid, target.path]);
}

/** The line where the person describes a tweak, or the wait for the agent's answer. */
function Describe({ target, placeholder, change, disabled, onSent }: { target: ToolTarget; placeholder: string; change: number | null; disabled: boolean; onSent(): void }) {
  const key = `${target.board}#${target.tid}#${change ?? ''}`;
  const [words, setWords] = useState(drafts.get(key) ?? '');
  const waiting = useTweaks((s) => s.pending !== null && waitingOn(target));
  const sendRef = useRef<HTMLButtonElement>(null);
  const type = (text: string) => {
    const next = capped(text);
    if (next.cut) announce(uiText('No more words fit.'));
    drafts.set(key, next.text);
    setWords(next.text);
  };
  const send = () => {
    const said = words.trim();
    if (!said || disabled) return;
    type('');
    sendRef.current?.focus();
    void askForTweaks(target, change === null ? { words: said } : { words: said, change }).then((sent) => {
      if (sent) onSent();
      else if (!drafts.get(key)) type(said);
    });
  };
  if (waiting) {
    return (
      <div role="status" data-tweak-waiting="" className="flex items-center gap-2 px-3 py-2.5 text-[12px] text-chrome-secondary">
        <span className="min-w-0 flex-1">{TWEAK_WORDS.waiting}</span>
        <PButton onClick={() => cancelTweakAsk()}>{uiText("Cancel")}</PButton>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5 px-3 py-2.5">
      <input
        type="text"
        data-tweak-describe=""
        aria-label={placeholder}
        placeholder={placeholder}
        value={words}
        disabled={disabled}
        onChange={(event) => type(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.currentTarget.blur();
            return;
          }
          event.stopPropagation();
          if (event.key === 'Enter' && !isComposingKey(event.nativeEvent)) {
            event.preventDefault();
            send();
          }
        }}
        className="h-7 min-w-0 flex-1 rounded-md border border-chrome-line bg-transparent px-2 text-[12px] text-chrome-fg outline-none placeholder:text-chrome-muted focus-visible:border-chrome-focus disabled:opacity-50"
      />
      <button
        ref={sendRef}
        type="button"
        data-tweak-send=""
        aria-label={uiText("Send to the agent")}
        aria-disabled={!words.trim() || disabled}
        onClick={send}
        className={cn('flex size-7 shrink-0 items-center justify-center rounded-md', words.trim() && !disabled ? 'bg-chrome-fg text-chrome' : 'text-chrome-muted opacity-60')}
      >
        <ArrowUp className="size-4" strokeWidth={2} />
      </button>
    </div>
  );
}

/** One control of a tweak. */
function ControlRow({ control, labelOf, value, onChange, disabled }: { control: Control; labelOf: (text: string) => string; value: ControlValue; onChange(value: ControlValue, coalesce?: string): void; disabled: boolean }) {
  const drag = useRef<string | null>(null);
  const live = (next: ControlValue) => {
    drag.current ??= startTweakDrag();
    onChange(next, drag.current);
  };
  const done = (next: ControlValue) => {
    const key = drag.current;
    drag.current = null;
    if (key) endTweakDrag();
    onChange(next, key ?? undefined);
  };
  const slider = (label: string, shown: number, min: number, max: number, step: number, unit: string | undefined, toValue: (n: number) => ControlValue, title?: string) => (
    <PRow label={label} title={title}>
      <PInput
        aria-label={uiFormat`${label} value`}
        className="w-[68px] shrink-0"
        numeric
        min={min}
        max={max}
        step={step}
        unit={unit}
        disabled={disabled}
        value={String(Math.round(shown * 100) / 100)}
        onCommit={(next) => {
          // The field hands back its text with the unit ("3px").
          const n = Number.parseFloat(next);
          if (Number.isFinite(n)) onChange(toValue(Math.min(max, Math.max(min, n))));
        }}
      />
      <SliderInput aria-label={label} look={PANEL_SLIDER} thumbAlignment="edge-client-only" unit={unit} min={min} max={max} step={step} value={shown} disabled={disabled} onChange={(n) => live(toValue(n))} onCommit={(n) => done(toValue(n))} />
    </PRow>
  );
  switch (control.type) {
    case 'slider':
      return slider(control.label, Math.min(Number(value), control.max ?? 100), control.min ?? 0, control.max ?? 100, control.step ?? 1, control.unit || undefined, (n) => n);
    case 'level':
      return slider(control.label, Number(value) * 100, 0, 100, 1, '%', (n) => n / 100);
    case 'point': {
      const [x, y] = Array.isArray(value) ? value : [0.5, 0.5];
      return (
        <div role="group" aria-label={control.label}>
          {slider(uiText('Across'), x * 100, 0, 100, 1, '%', (n) => [n / 100, y] as const, control.label)}
          {slider(uiText('Down'), y * 100, 0, 100, 1, '%', (n) => [x, n / 100] as const, control.label)}
        </div>
      );
    }
    case 'color':
      return (
        <PRow label={control.label}>
          <PColor aria-label={control.label} value={String(value)} disabled={disabled} onCommit={(next) => onChange(next)} />
        </PRow>
      );
    case 'choice':
      return (
        <PRow label={control.label}>
          <PSelect aria-label={control.label} value={String(value)} disabled={disabled} options={(control.options ?? []).map((option) => ({ value: option, label: labelOf(option) }))} onChange={(next) => onChange(next)} />
        </PRow>
      );
    case 'toggle':
      return (
        <PRow label={control.label}>
          <span className="flex flex-1 justify-end">
            <SwitchInput aria-label={control.label} checked={value === true} disabled={disabled} onChange={(on) => onChange(on)} />
          </span>
        </PRow>
      );
    case 'shuffle':
      return (
        <PRow label={control.label}>
          <PButton disabled={disabled} onClick={() => onChange(1 + Math.floor(Math.random() * 999))}>
            {uiText("Shuffle")}
          </PButton>
        </PRow>
      );
    case 'text':
      return (
        <PRow label={control.label}>
          <PInput aria-label={control.label} value={String(value)} disabled={disabled} onCommit={(next) => onChange(next.slice(0, 40))} />
        </PRow>
      );
  }
}

const sameValues = (a: Record<string, ControlValue>, b: Record<string, ControlValue>): boolean => Object.keys(a).every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));

/** One tweak on the element: its header buttons, presets and controls. */
function ToolSection({ target, tool, index, kept, changing, waiting, onChange, onActive }: { target: ToolTarget; tool: AppliedTool; index: number; kept: boolean; changing: boolean; waiting: boolean; onChange(index: number | null): void; onActive(): void }) {
  const element = useToolElement(target);
  const why = whyOf(tool.recipe);
  const labelOf = tweakLabels(tool.recipe);
  const preset = tool.recipe.presets.find((each) => sameValues(each.values, tool.values));
  const set = (values: Record<string, ControlValue>, coalesce?: string) => setToolValues(target, index, values, coalesce);
  return (
    <section role="group" aria-label={uiFormat`${labelOf(tool.recipe.name)}, in use`} data-tweak-tool={tool.recipe.name} className="border-t border-chrome-sep" onPointerDownCapture={onActive} onFocusCapture={onActive}>
      <div className="flex items-center gap-1 px-3 pt-2.5">
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-chrome-fg">{labelOf(tool.recipe.name)}</span>
        <PTipButton tip={uiText("Change with the agent")} label={uiText("Change with the agent")} pressed={changing} disabled={waiting} onClick={() => onChange(changing ? null : index)}>
          <Pencil className="size-3.5" />
        </PTipButton>
        <PTipButton tip={uiText("Keep tweak")} label={uiText("Keep tweak")} pressed={kept} onClick={() => element && toggleKept(tweakSubject(element), tool)}>
          <Bookmark className="size-3.5" fill={kept ? 'currentColor' : 'none'} />
        </PTipButton>
        <PTipButton tip={uiText("Remove tweak")} label={uiText("Remove tweak")} onClick={() => removeTool(target, index)}>
          <Trash2 className="size-3.5" />
        </PTipButton>
      </div>
      {why ? <PNote className="pb-0 pt-1">{why}</PNote> : null}
      <PSection>
        {tool.recipe.presets.length > 1 ? (
          <PRow label={uiText("Preset")}>
            <PSelect aria-label={uiText("Preset")} value={preset?.name ?? null} placeholder={uiText("Custom")} options={tool.recipe.presets.map((each) => ({ value: each.name, label: labelOf(each.name) }))} onChange={(name) => {
              const picked = tool.recipe.presets.find((each) => each.name === name);
              if (picked) set(picked.values);
            }} />
          </PRow>
        ) : null}
        {tool.recipe.controls.map((control) => (
          <ControlRow key={control.id} control={{ ...control, label: labelOf(control.label) }} labelOf={labelOf} value={tool.values[control.id] ?? control.default} disabled={false} onChange={(value, coalesce) => set({ [control.id]: value }, coalesce)} />
        ))}
      </PSection>
    </section>
  );
}

/** Pop-ups a control opens outside the panel: pointing into one doesn't leave the panel. */
const POPUPS = '[role="menu"], [role="listbox"], [role="dialog"], [data-tweak-handle]';

/** How long after a change the element is measured again: the artboard draws it first. */
const REMEASURE_MS = 150;

/** The element's tweaks in the Tweaks tab. */
export function ElementTweaks({ target: given }: { target: ToolTarget }): ReactElement | null {
  // The same element keeps the same target, so what follows it doesn't start over on every draw.
  const place = `${given.board}#${given.tid}#${given.path.join('.')}`;
  const target = useMemo(() => given, [place]); // eslint-disable-line react-hooks/exhaustive-deps
  const element = useToolElement(target);
  const editingText = useView((s) => s.textEdit !== null && s.textEdit.board === target.board && s.textEdit.tid === target.tid);
  const readOnly = useDocument((s) => s.readOnly);
  const waiting = useTweaks((s) => s.pending !== null && waitingOn(target));
  useTweaks((s) => s.kept);
  const [changing, setChanging] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  // In use: the person pointed or tabbed into the panel, and hasn't pointed anywhere else since.
  const [engaged, setEngaged] = useState(false);
  const tools = element ? toolsOn(element) : [];
  const names = tools.map((tool) => tool.recipe.name);
  const [picked, setPicked] = useState<string | null>(null);
  const active = picked !== null && names.includes(picked) ? picked : (names.at(-1) ?? null);
  const tryOn = useTryOnHover(target, names, readOnly || editingText);

  useEffect(() => {
    if (!engaged) return;
    const away = (event: Event) => {
      const hit = event.target;
      if (hit instanceof Element && (panel.current?.contains(hit) || hit.closest(POPUPS))) return;
      setEngaged(false);
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', away);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', away);
    };
  }, [engaged]);

  // While in use, the tweaks are drawn again from a fresh measure after each change, so they follow the layout.
  const drawn = JSON.stringify(tools);
  const settled = useTweaks((s) => s.settled);
  useEffect(() => {
    if (!engaged || readOnly) return;
    const later = setTimeout(() => {
      if (!draggingTweak()) refreshTools(target);
    }, REMEASURE_MS);
    return () => clearTimeout(later);
  }, [engaged, drawn, settled, readOnly, target]);

  // The tweak in use gets its handles on the canvas.
  useEffect(() => {
    if (!engaged || readOnly || active === null) return;
    useTweaks.setState({ handles: { target, name: active } });
    return () => useTweaks.setState({ handles: null });
  }, [engaged, readOnly, active, target]);

  if (!element || editingText) return null;
  if (!canTakeTools(element)) return <PNote className="px-3 py-3">{TWEAK_WORDS.cantTake}</PNote>;
  const subject = tweakSubject(element);
  const change = changing !== null && changing < tools.length ? changing : null;
  const offered = offeredTweaks(target, element);
  const placeholder = change !== null ? uiFormat`Change ${tweakTitle(tools[change]!.recipe)}` : subject === 'picture' ? uiText('Describe a tweak for this image') : uiText('Describe a tweak for this element');
  return (
    <div ref={panel} data-element-tweaks="" onPointerDown={() => setEngaged(true)} onFocus={() => setEngaged(true)}>
      <Describe key={change ?? 'new'} target={target} placeholder={placeholder} change={change} disabled={readOnly} onSent={() => setChanging(null)} />
      <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
        {offered.map((recipe) => (
          <PButton
            key={recipe.name}
            data-tweak-offer={recipe.name}
            title={whyOf(recipe) || undefined}
            aria-description={whyOf(recipe) || undefined}
            disabled={readOnly}
            className="h-6 px-2 text-[12px]"
            {...tryOn(recipe)}
            onClick={() => {
              if (takeRecipe(target, recipe)) setPicked(recipe.name);
            }}
          >
            <Plus className="size-3" /> {tweakTitle(recipe)}
          </PButton>
        ))}
        {waiting || readOnly ? null : (
          <PButton data-tweak-ideas="" className="h-6 px-2 text-[12px] shadow-none" onClick={() => void askForTweaks(target, { ideas: true })}>
            <Sparkles className="size-3" /> {uiText("More ideas")}
          </PButton>
        )}
      </div>
      {tools.map((tool, index) => (
        <ToolSection
          key={`${index}:${tool.recipe.name}`}
          target={target}
          tool={tool}
          index={index}
          kept={isKept(subject, tool.recipe)}
          changing={change === index}
          waiting={waiting}
          onChange={setChanging}
          onActive={() => setPicked(tool.recipe.name)}
        />
      ))}
    </div>
  );
}

