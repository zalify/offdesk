import { uiText } from '../i18n/labels.ts';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { Camera, Mic, NotebookPen } from 'lucide-react';
import { Button, MenuItem, toast, isComposingKey } from '@openartifactsai/ui';
import {
  cleanScript,
  inScriptScene,
  sceneScript,
  scriptLength,
  scriptPaste,
  scriptRequest,
  scriptSpace,
  writeScript,
  type LaidPart,
} from '@openartifactsai/motion-core';
import { sendAgentRequest } from '../agent/send.ts';
import { CaptionPreference } from '../captions/CaptionSwitch.tsx';
import { useComments } from '../comments/comments.ts';
import { seekTo } from '../engine/actions.ts';
import { changeLaid, laidNow, selectLaid, useLaidParts, useLaidRecord } from '../laid/state.ts';
import { FoldSection } from '../panels/FoldSection.tsx';
import { unfoldSection } from '../panels/folds.ts';
import { hiddenScenesNow, setSceneLength } from '../recut/actions.ts';
import { useFilm } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import type { SceneMenuContext } from '../timeline/scene-menu.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { voiceClock, voiceWords } from '../voiceover/lines.ts';
import { useVoiceover } from '../voiceover/store.ts';
import { recordVoiceTake, useVoiceTake, voiceCameraShown, voiceTakesShown } from './voice-take.ts';

function editScript(index: number): void {
  selectLaid(null);
  useUi.getState().openPanel(TWEAKS_PANEL);
  unfoldSection('script');
  let frames = 40;
  const focus = (): void => {
    const field = document.querySelector<HTMLTextAreaElement>(`[data-script-scene="${index}"] textarea`);
    if (frames-- > 0 && (!field || document.querySelector('[role=menu]'))) requestAnimationFrame(focus);
    else if (field) {
      field.focus({ preventScroll: true });
      field.scrollIntoView({ block: 'center' });
    }
  };
  requestAnimationFrame(focus);
}

export function ScriptMenuItem({ span }: SceneMenuContext): ReactElement {
  return (
    <MenuItem icon={<NotebookPen className="size-4" />} data-scene-script="" onSelect={() => editScript(span.index)}>
      {uiText('Edit script')}
    </MenuItem>
  );
}

export function RecordSceneMenuItem({ span }: SceneMenuContext): ReactElement | null {
  if (!voiceTakesShown()) return null;
  return (
    <MenuItem
      icon={<Mic className="size-4" />}
      data-scene-narrate=""
      disabled={span.dur < 1}
      onSelect={() => void recordVoiceTake({ scene: span.index })}
    >
      {uiText('Narrate this scene')}
    </MenuItem>
  );
}

interface ScriptRowProps {
  parts: readonly LaidPart[];
  index: number;
  locked: boolean;
  save: (entries: Record<string, string>) => boolean;
}

function ScriptRow({ parts, index, locked, save }: ScriptRowProps): ReactElement {
  const record = useLaidRecord();
  const part = parts[index]!;
  const name = part.label || uiText('Scene {0}', index + 1);
  const hint = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const saved = sceneScript(record, part.key);
  const value = draft ?? saved;
  const baseline = useRef(saved);
  const field = useRef<HTMLTextAreaElement>(null);
  const length = scriptLength(value);
  const limit = scriptSpace(record, part.key);
  const extend = length > part.dur + 0.5;
  const warning = value.length >= limit || extend;
  const commit = (): void => {
    if (draft === null) return;
    if (cleanScript(draft) === saved) {
      setDraft(null);
      return;
    }
    if (locked) return;
    const current = sceneScript(laidNow(), part.key);
    if (baseline.current !== current && current !== cleanScript(draft)) {
      toast.add({ title: uiText('The script changed elsewhere. Copy your draft or press Escape to reload this scene.') });
      return;
    }
    if (save({ [part.key]: draft })) setDraft(null);
  };
  useEffect(() => {
    if (draft === null) return;
    const before = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [draft]);
  return (
    <div data-script-scene={index} className="flex flex-col gap-1">
      <Button
        size="sm"
        variant="ghost"
        className="max-w-full self-start text-chrome-muted"
        aria-label={uiText('Go to {0} at {1}', name, voiceClock(part.start))}
        onClick={() => seekTo(part.start)}
      >
        <span className="tabular-nums">{voiceClock(part.start)}</span>
        <span className="truncate" dir="auto">
          {name}
        </span>
      </Button>
      <textarea
        ref={field}
        dir="auto"
        aria-label={uiText('Script for {0}', name)}
        aria-describedby={warning ? hint : undefined}
        className="max-h-40 w-full resize-y rounded-[5px] border border-chrome-line bg-chrome-field px-2 py-1 text-[13px] leading-5 outline-none [field-sizing:content] focus:border-[var(--vid-played)] read-only:text-chrome-muted"
        placeholder={uiText('What\u2019s said in this scene?')}
        readOnly={locked}
        rows={2}
        data-saved={saved}
        value={value}
        maxLength={Math.max(saved.length, limit)}
        onChange={(e) => {
          if (draft === null) baseline.current = saved;
          setDraft(e.currentTarget.value);
        }}
        onBlur={commit}
        onPaste={(e) => {
          if (locked || value !== '') return;
          const entries = scriptPaste(laidNow(), parts, index, e.clipboardData.getData('text/plain'));
          if (entries && save(entries)) {
            e.preventDefault();
            setDraft(null);
            toast.add({ title: uiText('Pasted into {0} scenes', Object.keys(entries).length) });
          }
        }}
        onKeyDown={(e) => {
          if (isComposingKey(e.nativeEvent)) return;
          if (e.key === 'Escape' && draft !== null) {
            e.stopPropagation();
            e.preventDefault();
            setDraft(null);
          }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
      {warning && (
        <div id={hint} className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-chrome-muted">
          {value.length >= limit && <span role="status">{uiText('The script is full')}</span>}
          {extend && (
            <>
              <span>{uiText('About {0}s to read in {1}s', length, Number(part.dur.toFixed(1)))}</span>
              <Button
                size="sm"
                variant="ghost"
                disabled={locked}
                data-script-lengthen=""
                aria-label={uiText('Lengthen {0} to {1}s', name, length)}
                onClick={() => {
                  field.current?.focus();
                  void setSceneLength(index, length);
                }}
              >
                {uiText('Lengthen')}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ScriptSection(): ReactElement | null {
  const parts = useLaidParts();
  const record = useLaidRecord();
  const lines = useVoiceover((s) => s.lines);
  const locked = useWorking((s) => !editingShown(s) || s.activity === 'working');
  const agent = useWorking((s) => s.name);
  const waiting = useFilm((s) => s.stage !== 'ready');
  const commenting = useComments((s) => s.on);
  const recording = useVoiceTake((s) => s.phase.kind !== 'idle');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  if (!parts.length) return null;
  const off = locked || waiting || commenting || recording || busy;
  const copy: Record<string, string> = {};
  const changed = parts.flatMap((part) => {
    const current = sceneScript(record, part.key);
    const said = voiceWords(
      (lines ?? [])
        .filter((line) => inScriptScene(part, line.at))
        .sort((a, b) => a.at - b.at)
        .map((line) => line.text)
        .join(' '),
    );
    if (!current && said) copy[part.key] = said;
    return current && voiceWords(current) !== said ? [{ scene: part.key, at: part.start, words: current }] : [];
  });
  const unsent = changed.filter((row) => !sent.has(JSON.stringify(row)));
  const batch = unsent.length ? unsent : changed;
  const request = scriptRequest(batch);
  const save = (entries: Record<string, string>): boolean => {
    if (off) return false;
    const current = new Set([...parts.map((p) => p.key), ...hiddenScenesNow().map((s) => s.id)]);
    return changeLaid(uiText('Script'), (r) => writeScript(r, entries, current), uiText('Script saved')) !== null;
  };
  const ask = async (): Promise<void> => {
    if (off || !request.sent) return;
    setBusy(true);
    try {
      const result = await sendAgentRequest(request);
      if (result !== 'failed')
        setSent(new Set([...(unsent.length ? sent : []), ...batch.slice(0, request.sent).map((entry) => JSON.stringify(entry))]));
    } finally {
      setBusy(false);
    }
  };
  const why =
    changed.length === 0
      ? parts.some((p) => sceneScript(record, p.key))
        ? uiText('The narration already matches your script.')
        : uiText('Write the words for each scene or paste paragraphs separated by blank lines.')
      : request.sent === 0
        ? uiText('Shorten the next scene to fit one message.')
        : request.sent < batch.length
          ? uiText('Send {0} scenes now. Press again for the next group.', request.sent)
          : '';
  return (
    <FoldSection fold="script" title={uiText('Script')}>
      <div data-record-script="" className="flex min-w-0 flex-col gap-2">
        {Object.keys(copy).length > 0 && (
          <Button size="sm" data-script-copy="" disabled={off} onClick={() => save(copy)}>
            {uiText('Start with the existing narration')}
          </Button>
        )}
        {parts.map((p, i) => (
          <ScriptRow key={p.key} parts={parts} index={i} locked={off} save={save} />
        ))}
        <div className="flex flex-wrap gap-1">
          {voiceTakesShown() && (
            <Button
              size="sm"
              icon={<Mic className="size-3.5" />}
              data-script-record=""
              disabled={off}
              onClick={() => void recordVoiceTake({ scene: 0, through: true })}
            >
              {uiText('Record yourself')}
            </Button>
          )}
          {voiceCameraShown() && (
            <Button
              size="sm"
              icon={<Camera className="size-3.5" />}
              data-script-camera=""
              disabled={off}
              onClick={() => void recordVoiceTake({ scene: 0, through: true, camera: true })}
            >
              {uiText('With camera')}
            </Button>
          )}
          <CaptionPreference />
          <Button size="sm" data-script-ask="" disabled={off || !request.sent} onClick={() => void ask()}>
            {uiText('Have {0} read it', agent || uiText('the agent'))}
          </Button>
        </div>
        {why && <p className="text-[11px] text-chrome-muted">{why}</p>}
      </div>
    </FoldSection>
  );
}
