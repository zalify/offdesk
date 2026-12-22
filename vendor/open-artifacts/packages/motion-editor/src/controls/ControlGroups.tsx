import { isComposingKey } from '@openartifactsai/ui';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Check, CopyCheck, Plus, RotateCcw } from 'lucide-react';
import { ChromeButton, ToolButton } from '@openartifactsai/editor-kit/react';
import {
  LOOK_CONTROLS,
  MOVEMENT_CONTROLS,
  WHOLE_FILM,
  canAdjust,
  spreadSettings,
  supportsKeys,
  wrapUntrusted,
  type ClockPart,
  type FilmControl,
} from '@openartifactsai/motion-core';
import { sendAgentRequest } from '../agent/send.ts';
import { uiText } from '../i18n/labels.ts';
import { selectSceneReports, useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { FoldSection } from '../panels/FoldSection.tsx';
import { ControlField, type RowProps } from './ControlField.tsx';
import { cancelTuning, resetFields, spread, useBoard } from './edit.ts';
import { sceneOfPart } from './key-time.ts';
import { KeySteps } from './KeySteps.tsx';
import { useScenePlayback } from './useScenePlayback.ts';

interface GroupProps extends Omit<RowProps, 'field'> {
  fields: FilmControl[];
  name: string;
  section: string;
}

function Group({ board, scope, part, name, fields, section }: GroupProps): ReactElement | null {
  const reports = useFilm(selectSceneReports);
  const shared = useMemo(() => {
    if (scope === WHOLE_FILM || !fields.length) return board.tuning;
    const byScene = new Map(reports?.map((item) => [item.id, item.effects]));
    return spreadSettings(board, scope, fields, (scene) => byScene.get(scene));
  }, [board, scope, fields, reports]);
  if (!fields.length) return null;
  const edited = board.tuning.some((row) => row.scene === scope && fields.some(({ id }) => id === row.id));
  const entire = scope === WHOLE_FILM;
  const reset = entire
    ? uiText('Reset {0} for the whole animation', name)
    : section === 'local'
      ? uiText('Reset this scene\u2019s controls')
      : uiText('Reset {0}', name.toLowerCase());
  return (
    <FoldSection
      fold={'controls-' + section}
      title={name}
      actions={<ToolButton label={reset} size="md" disabled={!edited} icon={<RotateCcw />} onClick={() => resetFields(board, scope, fields)} />}
    >
      <div className="flex flex-col gap-3" data-control-scope={scope}>
        {fields.map((field) => (
          <ControlField key={field.id} board={board} part={part} scope={scope} field={field} />
        ))}
        {!entire && fields.some(supportsKeys) ? <KeySteps board={board} part={part} name={name} fields={fields} /> : null}
        {shared !== board.tuning ? (
          <ChromeButton className="h-auto min-h-7 max-w-full self-start py-1 text-xs whitespace-normal" onClick={() => spread(shared)}>
            <CopyCheck className="size-3.5 shrink-0" />
            {uiText('Use in every scene')}
          </ChromeButton>
        ) : null}
      </div>
    </FoldSection>
  );
}

function AskControl({
  index,
  scope,
  empty,
  drafts,
}: {
  index: number;
  scope: string;
  empty: boolean;
  drafts: Map<string, string>;
}): ReactElement {
  const [asking, setAsking] = useState(false);
  const [subject, setSubject] = useState(drafts.get(scope) ?? '');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = (): void => {
    setAsking(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const name = useWorking((s) => s.name);
  const label = empty ? uiText('Ask {0} for controls', name) : uiText('Ask {0} for a control', name);
  const submit = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    const extra = subject.trim() ? '\n' + wrapUntrusted(uiText('Control request'), subject.trim()) : '';
    const result = await sendAgentRequest({
      title: uiText('Add scene controls'),
      text: `Add ${empty ? 'controls' : 'a control'} for scene ${index + 1} in Tweaks. Read reference/controls.md and preserve my current adjustments.${extra}`,
      context: { controls: 'on', scene: scope, sceneNumber: index + 1 },
    });
    setBusy(false);
    if (result === 'failed') return;
    drafts.delete(scope);
    setSubject('');
    setSent(true);
    close();
  };
  return (
    <div className="px-3 py-1.5">
      {asking ? (
        <form
          data-controls-asking=""
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <input
            autoFocus
            className="min-w-0 rounded-md border border-chrome-line bg-transparent px-2 py-1.5 text-xs"
            aria-label={uiText('What should it change?')}
            placeholder={uiText('What should it change?')}
            value={subject}
            maxLength={500}
            disabled={busy}
            onChange={(e) => {
              setSubject(e.target.value);
              drafts.set(scope, e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !isComposingKey(e.nativeEvent)) {
                e.stopPropagation();
                close();
              }
            }}
          />
          <div className="flex justify-end gap-1">
            <ChromeButton type="button" onClick={close}>
              {uiText('Cancel')}
            </ChromeButton>
            <ChromeButton disabled={busy} type="submit">
              {uiText('Ask')}
            </ChromeButton>
          </div>
        </form>
      ) : (
        <ChromeButton
          ref={trigger}
          className="h-auto min-h-7 max-w-full py-1 text-xs whitespace-normal"
          onClick={() => {
            setSent(false);
            setAsking(true);
          }}
        >
          {sent ? <Check className="size-3.5 shrink-0" /> : <Plus className="size-3.5 shrink-0" />}
          {label}
        </ChromeButton>
      )}
    </div>
  );
}

export function ControlGroups({ part, index }: { part: ClockPart; index: number }): ReactElement | null {
  const board = useBoard();
  const scope = sceneOfPart(part);
  const preview = useScenePlayback(part);
  const [drafts] = useState(() => new Map<string, string>());
  const fields = board.fields.get(scope);
  const busy = useWorking((s) => s.activity === 'working');
  const reports = useFilm(selectSceneReports);
  useEffect(() => cancelTuning, [scope]);
  if (!fields || !scope || busy) return null;
  const common = board.fields.get(WHOLE_FILM) ?? [];
  const groups = new Set(common.flatMap((x) => (x.group ? [x.group] : [])));
  const effects = reports?.find((item) => item.id === scope)?.effects;
  // A setting saved before an edit remains reachable so its owner can still clear it.
  const visible = ({ id }: FilmControl): boolean =>
    canAdjust(id, effects) || board.tuning.some((entry) => entry.scene === scope && entry.id === id);
  const movement = MOVEMENT_CONTROLS.filter(visible);
  const look = LOOK_CONTROLS.filter(visible);
  const props = { board, part, scope };
  const sections = new Map<string, FilmControl[]>();
  for (const field of fields) {
    const on = supportsKeys(field) ? (field.on ?? '') : '';
    if (!sections.has(on)) sections.set(on, []);
    sections.get(on)!.push(field);
  }
  return (
    <>
      <div {...preview} data-scene-controls="" className="shrink-0">
        {Array.from(sections, ([on, rows]) => (
          <Group {...props} section={on ? 'local-' + on : 'local'} key={on} fields={rows} name={on || uiText('Made for this scene')} />
        ))}
        <AskControl key={scope} index={index} scope={scope} empty={!fields.length} drafts={drafts} />
        <Group {...props} section="motion" fields={movement} name={uiText('Movement')} />
        <Group {...props} section="look" fields={look} name={uiText('Look')} />
      </div>
      {[...groups, undefined].map((group) => (
        <Group
          {...props}
          section={'film-' + (group ?? '')}
          key={group ?? ''}
          scope={WHOLE_FILM}
          fields={common.filter((item) => item.group === group)}
          name={group ?? (groups.size ? uiText('Other controls') : uiText('Whole animation'))}
        />
      ))}
      {common.length && board.tuning.some((r) => r.scene === WHOLE_FILM) ? (
        <div className="px-3 py-2">
          <ChromeButton onClick={() => resetFields(board, WHOLE_FILM, common)}>{uiText('Reset controls for the whole animation')}</ChromeButton>
        </div>
      ) : null}
    </>
  );
}
