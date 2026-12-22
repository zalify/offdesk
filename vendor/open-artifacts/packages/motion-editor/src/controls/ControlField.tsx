import { useMemo, useRef, type ReactElement } from 'react';
import { Diamond, RotateCcw } from 'lucide-react';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { ScrubNumberField, Segmented, SelectInput, SliderInput, SwitchInput, Tooltip } from '@openartifactsai/ui';
import {
  WHOLE_FILM,
  controlCurve,
  controlLabel,
  controlSetting,
  supportsKeys,
  type ClockPart,
  type ControlBoard,
  type ControlValue,
  type FilmControl,
} from '@openartifactsai/motion-core';
import { pause } from '../engine/actions.ts';
import { builtInName, uiText } from '../i18n/labels.ts';
import { selectFps, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { durationLabel, durationSpoken, roundedValue, sliderScale } from './control-value.ts';
import { editSetting, focusField, goToKey, resetFields, updateKey, useAxis, useControls } from './edit.ts';

export interface RowProps {
  board: ControlBoard;
  part: ClockPart;
  scope: string;
  field: FilmControl;
}

export function ControlField({ board, scope, part, field }: RowProps): ReactElement {
  const { id } = field;
  const builtin = id.startsWith('_');
  const label = builtin ? builtInName(field.label) : field.label;
  const { keys, value } = controlSetting(board.tuning, scope, field);
  const fps = useFilm(selectFps);
  const axis = useAxis();
  const exact = supportsKeys(field) && !(scope === WHOLE_FILM && field.unit === 's');
  const keyed = scope !== WHOLE_FILM && exact;
  const time = usePlayback((s) => (keyed ? axis.second(part, s.time) : 0));
  const active = useControls((s) => s.focus?.scope === scope && s.focus.id === id);
  const selected = axis.current(part, keys, time);
  const lengthBlocked = field.kind === 'range' && field.lengthens && (part.retimed || part.whole !== undefined || !!part.piece);
  const live = useMemo(() => controlCurve(Number(value), keys, field.kind === 'range' ? field.ease : undefined), [keys, value, field]);
  const changed = board.tuning.some((row) => row.scene === scope && row.id === id);
  const pointer = useRef(false);
  const adding = useRef(false);
  const pick = (): void => {
    focusField(scope, id);
    if (keys.length && usePlayback.getState().playing) pause();
  };
  const set = (v: ControlValue, preview = false): void => {
    pick();
    if (field.kind === 'range' && keys.length && typeof v === 'number') {
      updateKey(board, scope, field, keys, time, selected, v, 'value', preview);
    } else editSetting(board, scope, field, { value: v, keys: [] }, preview);
  };
  const reset = changed ? (
    <ToolButton label={uiText('Reset {0}', label)} size="md" icon={<RotateCcw />} onClick={() => resetFields(board, scope, [field])} />
  ) : null;
  if (field.kind !== 'range') {
    const options = field.kind === 'choice' ? field.options.map((word) => ({ label: word, value: word })) : [];
    return (
      <div data-control={id} className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="mr-auto truncate">{label}</span>
        {reset}
        {field.kind === 'switch' ? (
          <SwitchInput checked={value === true} aria-label={label} onChange={(v) => set(v)} />
        ) : options.length <= 3 && field.options.every((v) => v.length <= 8) ? (
          <Segmented value={String(value)} aria-label={label} options={options} onChange={(v) => set(v)} />
        ) : (
          <SelectInput value={String(value)} aria-label={label} options={options} onChange={(v) => set(v)} />
        )}
      </div>
    );
  }
  const at = keys.length ? (keys[selected]?.[1] ?? roundedValue(field, live.at(time))) : Number(value);
  const slider = sliderScale(field, at, fps, exact);
  const caption = slider.frames ? durationLabel(at, fps) : controlLabel(field, at);
  const tick = (field.value - field.min) / (field.max - field.min);
  const toggle = (detail: number): void => {
    const t = usePlayback.getState().time;
    goToKey(t);
    const second = axis.second(part, t);
    const i = axis.current(part, keys, second);
    if (detail && adding.current && i >= 0) return;
    updateKey(board, scope, field, keys, second, i, keys.length ? roundedValue(field, live.at(second)) : at, 'toggle');
  };
  return (
    <div
      data-control={id}
      data-animated={keys.length > 0 || undefined}
      className="flex flex-col gap-1"
      onFocus={pick}
      onPointerDownCapture={pick}
    >
      <div className="flex min-h-5 items-center gap-0.5 text-xs">
        <span className="mr-auto truncate" title={field.on}>
          {label}
        </span>
        {reset}
        {exact ? (
          <div className="w-[5.5rem]">
            <ScrubNumberField
              aria-label={label}
              value={at}
              unit={field.unit}
              min={field.min}
              max={field.max}
              step={field.step}
              smallStep={field.step}
              onChange={(v) => set(v, true)}
              onCommit={(v) => set(v)}
            />
          </div>
        ) : (
          slider.frames ? (
            <Tooltip side="top" label={lengthBlocked ? uiText('Reset this scene\u2019s length, trim, or split to use this.') : uiText('Seconds and frames, at {0} frames a second', fps)}>
              <span aria-hidden="true" className="min-w-10 text-right text-chrome-muted tabular-nums">
                {caption}
              </span>
            </Tooltip>
          ) : (
            <span className="min-w-10 text-right text-chrome-muted tabular-nums">{builtin ? builtInName(caption) : caption}</span>
          )
        )}
        {keyed ? (
          <span
            onPointerDown={() => {
              adding.current = selected < 0;
            }}
          >
            <ToolButton
              size="md"
              label={selected < 0 ? uiText('Add keyframe, {0}', label) : uiText('Remove keyframe, {0}', label)}
              icon={<Diamond className={selected >= 0 ? 'fill-current text-chrome-focus' : keys.length ? 'text-chrome-focus' : undefined} />}
              onClick={(e) => toggle(e.detail)}
            />
          </span>
        ) : null}
      </div>
      <div
        className="relative"
        data-preview-track={!exact && !lengthBlocked ? '' : undefined}
        onPointerDownCapture={() => {
          pointer.current = true;
        }}
        onKeyDownCapture={() => {
          pointer.current = false;
        }}
      >
        {slider.max > slider.min ? (
          <SliderInput
            value={slider.value}
            min={slider.min}
            max={slider.max}
            step={slider.step}
            disabled={lengthBlocked}
            aria-label={label}
            {...(slider.frames ? { valueText: (v: number) => durationSpoken(slider.convert(v, false), fps) } : {})}
            onChange={(v) => set(slider.convert(v, pointer.current), true)}
            onCommit={(v) => set(slider.convert(v, pointer.current))}
          />
        ) : null}
        {!exact && Math.abs(at - field.value) / (field.max - field.min) >= 0.07 ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 h-2 w-px -translate-y-1/2 bg-chrome-muted"
            style={{ left: tick * 100 + '%' }}
          />
        ) : null}
      </div>
      {lengthBlocked ? (
        <span className="text-[11px] text-chrome-muted">{uiText('Reset this scene\u2019s length, trim, or split to use this.')}</span>
      ) : null}
      {active && keys.length ? (
        <span className="text-[11px] text-chrome-muted">{uiText('Has keyframes. A new value sets one at the playhead.')}</span>
      ) : null}
    </div>
  );
}
