import { useRef } from 'react';
import { ChevronDown, MoveHorizontal } from 'lucide-react';
import { fontWeight } from '@openartifactsai/design-system-core';
import {
  announceFromField, CommitInput, evaluateNumberInput, fontSizeChoices, looksLikeArithmetic,
  Menu, MenuRadioGroup, MenuRadioItem, notANumberMessage, prepareFieldAnnounce, ScrubNumberField,
} from '@openartifactsai/ui';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { measurement, type StyleLength } from '../lib/type-edit.ts';

const weights = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];

function showSelection(list: HTMLDivElement | null) {
  if (!list) return;
  const row = list.querySelector<HTMLElement>('[aria-checked=true]');
  if (row) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
}

function Presets({ label, choices, current, pick }: { label: string; choices: string[]; current: string; pick(value: string): void }) {
  return (
    <Menu
      align="end"
      trigger={<button type="button" aria-label={label} title={label}
        className="flex h-7 w-5 shrink-0 items-center justify-center rounded-control text-fg-muted hover:bg-hover hover:text-fg">
        <ChevronDown size={14} />
      </button>}
    >
      <div ref={showSelection} className="max-h-[min(17rem,60dvh)] overflow-y-auto tabular-nums">
        <MenuRadioGroup label={label} value={current} onValueChange={(next) => { if (next !== current) pick(next); }}>
          {choices.map((option) => <MenuRadioItem key={option} value={option}>{option}</MenuRadioItem>)}
        </MenuRadioGroup>
      </div>
    </Menu>
  );
}

type Prop = StyleLength | 'fontWeight';

interface StyleFieldProps {
  field: Prop;
  label: string;
  value?: string;
  editable: boolean;
  commit(field: Prop, value: string | number | undefined): void;
  preview(field: StyleLength, value: string | undefined): void;
}

/** Keep optional values clearable. A missing or malformed font size would hide the whole style. */
export function StyleField({ field, label, value = '', editable, commit, preview }: StyleFieldProps) {
  const ref = useRef<HTMLLabelElement>(null);
  const refuse = (message: string) => {
    if (ref.current) announceFromField<HTMLSpanElement>(ref.current, message);
    return false;
  };
  const weight = (text: string) => {
    if (!text.trim()) return commit('fontWeight', undefined);
    const calculated = looksLikeArithmetic(text) ? evaluateNumberInput(text) : null;
    const valid = fontWeight(calculated && !calculated.unit ? calculated.value : text.trim());
    if (!valid) return refuse(uiText('Enter a weight from 1 to 1000.'));
    commit('fontWeight', valid.includes(' ') ? valid : Number(valid));
  };

  const parsed = evaluateNumberInput(value);
  const unit = parsed?.unit ?? (field === 'lineHeight' ? '' : 'px');
  const title = field === 'letterSpacing' ? uiText('Letter spacing') : label;
  const input = (key: StyleLength) => {
    const range = measurement(key, unit);
    return (
      <ScrubNumberField
        aria-label={label} label={<MoveHorizontal size={13} />} title={title}
        value={parsed?.value ?? null} {...range} units={['px', 'rem', 'em', '%']}
        inputScale={(suffix, arithmetic) => measurement(key, suffix ?? (key === 'lineHeight' && !arithmetic ? '' : unit))}
        precision={4} strict className="font-mono text-[11px]"
        onRefuse={(empty) => {
          if (empty && key !== 'fontSize') commit(key, undefined);
          else refuse(notANumberMessage(label, unit || undefined, { uiText, uiFormat }));
        }}
        onChange={(n) => preview(key, n === parsed?.value ? undefined : `${n}${unit}`)}
        onCommit={(n, suffix) => {
          preview(key, undefined);
          const next = suffix ?? unit;
          commit(key, next ? `${n}${next}` : n);
        }}
      />
    );
  };
  return (
    <div className="flex min-w-0 items-end gap-0.5">
      <label ref={ref} onFocus={(event) => prepareFieldAnnounce<HTMLSpanElement>(event.currentTarget)} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span title={title} className="text-[10px] uppercase tracking-wide text-fg-subtle">{label}</span>
        {!editable ? <span className="min-h-6 py-1 font-mono text-[11px] leading-4 text-fg-muted wrap-anywhere">{value || '\u2014'}</span>
          : field === 'fontWeight' ? <CommitInput keepDraft dir="ltr" spellCheck={false} value={value} onCommit={weight} className="h-7 font-mono text-[11px]" />
          : input(field)}
      </label>
      {editable && field === 'fontSize' && unit === 'px' && parsed &&
        <Presets label={uiText('Common sizes')} choices={fontSizeChoices(parsed.value, 1, 9999).map(String)} current={String(parsed.value)}
          pick={(size) => commit('fontSize', `${size}px`)} />}
      {editable && field === 'fontWeight' &&
        <Presets label={uiText('Font weights')} choices={weights} current={value} pick={weight} />}
    </div>
  );
}
