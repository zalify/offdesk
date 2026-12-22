import { useMemo, useState, type ReactElement } from 'react';
import { ChevronLeft, ChevronRight, Diamond } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { ScrubNumberField } from '@openartifactsai/ui';
import { controlLabel, type ClockPart, type ControlBoard, type FilmControl } from '@openartifactsai/motion-core';
import { uiText } from '../i18n/labels.ts';
import { usePlayback } from '../stores/playback.ts';
import { goToKey, moveKeys, useAxis } from './edit.ts';
import { sceneOfPart, type KeyMark } from './key-time.ts';

interface Props {
  board: ControlBoard;
  part: ClockPart;
  name: string;
  fields: FilmControl[];
}

/** Step across the whole group. Editing the shared time moves all selected keys in one undo. */
export function KeySteps({ board, part, name, fields }: Props): ReactElement {
  const axis = useAxis();
  const scope = sceneOfPart(part);
  const marks = useMemo(() => axis.marks(board, scope, fields).sort((a, b) => a.seek - b.seek), [board, axis, scope, fields]);
  const time = usePlayback((s) => s.time);
  const now = axis.second(part, time);
  const selection = marks.filter((mark) => axis.current(part, mark.keys, now) === mark.index);
  const [editing, setEditing] = useState<string[] | null>(null);
  const group = selection.filter((mark) => !editing || editing.includes(mark.field.id));
  const head = group[0];
  const [low, high] = axis.limits(group);
  const others = marks.filter((mark) => !selection.includes(mark));
  const prev = others.findLast((mark) => mark.seek < time);
  const next = others.find((mark) => mark.seek > time);
  const step = (target?: KeyMark): void => {
    if (!target) return;
    goToKey(target.seek);
    announce(
      marks
        .filter((mark) => mark.time === target.time)
        .map((mark) =>
          uiText(
            'Keyframe time, {0}, {1} s',
            mark.field.label + ' ' + controlLabel(mark.field, mark.keys[mark.index]![1]),
            Number(mark.time.toFixed(3)),
          ),
        )
        .join(', '),
    );
  };
  const label = uiText('Keyframes, {0}', name);
  return (
    <div data-key-steps="" className="flex items-center gap-0.5" role="group" aria-label={label}>
      <Diamond aria-hidden="true" className="mr-0.5 size-3 text-chrome-muted" />
      <ToolButton label={uiText('Previous keyframe')} icon={<ChevronLeft />} size="md" disabled={!prev} onClick={() => step(prev)} />
      <ToolButton label={uiText('Next keyframe')} icon={<ChevronRight />} size="md" disabled={!next} onClick={() => step(next)} />
      <div className="ml-auto w-[5.5rem]" onFocus={() => setEditing(group.map((mark) => mark.field.id))} onBlur={() => setEditing(null)}>
        <ScrubNumberField
          aria-label={label}
          value={head ? Math.floor(100 * head.time + 1e-6) / 100 : null}
          placeholder="-"
          disabled={!head || low > high}
          min={head ? Math.floor(low * 100 + 1e-6) / 100 : undefined}
          max={head ? Math.ceil(high * 100 - 1e-6) / 100 : undefined}
          unit="s"
          step={0.1}
          smallStep={0.01}
          precision={2}
          onCommit={(t) => moveKeys(board, axis, group, t, 'seek')}
        />
      </div>
    </div>
  );
}
