/**
 * The Media section of a video note's properties: the video (replace it
 * with another video), its cover image (set or reset it), a scrubber over
 * the video on the canvas, and the Autoplay, Loop and Sound toggles.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { VideoTime } from './VideoTime.tsx';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { SwitchInput } from '@openartifactsai/ui';
import { videoOptions, type CanvasNote } from '@openartifactsai/design-core';
import { useVideo } from '../state/video.ts';
import { toggleVideoNote } from '../services/video-play.ts';
import { fitNotes, patchNote, pickFile, replaceVideo, resetCoverImage, setCoverImage, setNoteCssKeys, setVideoSetting } from '../services/video-note.ts';
import { fitPatch } from '../lib/note-look.ts';
import { coverName, VIDEO_TIPS, videoName, type VideoToggle } from '../lib/video-settings.ts';
import { VIDEO_ACCEPT } from '../lib/video-files.ts';
import { PButton, PIconButton, PInput, PRow, PSection, PSelect } from './fields.tsx';
import { MIXED, mergedValue } from '../lib/selection.ts';

const FITS = ['fill', 'contain', 'cover', 'none', 'scale-down'].map((value) => ({ value, label: value === 'scale-down' ? uiText('Scale down') : value[0]!.toUpperCase() + value.slice(1) }));

function Scrubber({ id }: { id: string }) {
  const video = useVideo(s => s.elements[id]);
  const waiting = useVideo((s) => s.slots.waiting.includes(id));
  const on = useVideo((s) => s.slots.playing.includes(id) || s.slots.waiting.includes(id));
  return (
    <VideoTime read={() => video ?? null} waiting={waiting}>
      <PIconButton label={on ? uiText('Pause video') : uiText('Play video')} onClick={() => toggleVideoNote(id)}>
        {on ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
      </PIconButton>
    </VideoTime>
  );
}

/** A note's fit as its Fit field shows it. */
const fitOf = (note: CanvasNote) => note.css?.['object-fit'] ?? (note.videoCover ? 'cover' : 'fill');

/** Why the video of several selected videos can't be replaced. */
export const SELECT_ONE_VIDEO = uiText('Select one video to replace it.');

/** The Video section of several selected videos: their source (replaced one at a time) and their fit. */
export function NotesVideoSection({ ids, notes, readOnly }: { ids: readonly string[]; notes: readonly CanvasNote[]; readOnly: boolean }) {
  const source = mergedValue(notes.map((note) => note.video ?? ''));
  const fit = mergedValue(notes.map(fitOf));
  return (
    <PSection title={uiText("Video")}>
      <PRow label={uiText("Source")} title={SELECT_ONE_VIDEO}>
        <PInput aria-label={uiText("Source")} value={source === MIXED ? '' : source} placeholder={source === MIXED ? MIXED : undefined} disabled onCommit={() => {}} />
      </PRow>
      <PRow label={uiText("Fit")}>
        <PSelect aria-label={uiText("Object fit")} value={fit === MIXED ? '' : fit} placeholder={MIXED} options={FITS} disabled={readOnly} onChange={(value) => value && fitNotes(ids, value)} />
      </PRow>
    </PSection>
  );
}

function Toggle({ label, title, checked, disabled, onChange }: { label: string; title?: string; checked: boolean; disabled: boolean; onChange(on: boolean): void }) {
  return (
    <PRow label={label} title={title}>
      <span className="flex flex-1 justify-end" title={title}>
        <SwitchInput aria-label={label} checked={checked} disabled={disabled} onChange={onChange} />
      </span>
    </PRow>
  );
}

export function NoteMediaSection({ id, note, readOnly }: { id: string; note: CanvasNote; readOnly: boolean }) {
  const options = videoOptions(note);
  const off = readOnly;
  const set = (toggle: VideoToggle) => (on: boolean) => setVideoSetting(id, toggle, on);
  return (
    <PSection title={uiText("Media")}>
      <PRow label={uiText("Video")}>
        <PButton
          className="min-w-0 flex-1 justify-start"
          title={uiText("Replace video")}
          aria-label={uiFormat`Replace video: ${videoName(note)}`}
          disabled={off}
          onClick={() => pickFile(VIDEO_ACCEPT, (file) => void replaceVideo(id, file))}
        >
          <span className="truncate">{videoName(note)}</span>
        </PButton>
      </PRow>
      <PRow label={uiText("Cover image")}>
        <PButton
          className="min-w-0 flex-1 justify-start"
          title={uiText("Set cover image")}
          aria-label={uiFormat`Set cover image: ${coverName(note)}`}
          disabled={off}
          onClick={() => pickFile('image/*', (file) => void setCoverImage(id, file))}
        >
          <span className="truncate">{coverName(note)}</span>
        </PButton>
        {note.videoCover === 'custom' ? (
          <PIconButton label={uiText("Reset cover image")} disabled={off} onClick={() => void resetCoverImage(id)}>
            <RotateCcw className="size-3.5" />
          </PIconButton>
        ) : null}
      </PRow>
      <PRow label={uiText("Fit")}>
        <PSelect
          aria-label={uiText("Object fit")}
          value={fitOf(note)}
          options={FITS}
          disabled={off}
          onChange={(value) => {
            // Fill is written out on a custom cover, and a crop goes with any fit but cover.
            const patch = fitPatch(note, value);
            if (patch) patchNote(id, patch);
          }}
        />
      </PRow>
      <PRow label={uiText("Position")}>
        <PInput aria-label={uiText("Object position")} value={note.css?.['object-position'] ?? ''} placeholder="center" disabled={off} onCommit={(value) => setNoteCssKeys(id, { 'object-position': value || null })} />
      </PRow>
      <Scrubber id={id} />
      <Toggle label={uiText("Autoplay")} title={VIDEO_TIPS.autoplay} checked={options.autoplay} disabled={off} onChange={set('autoplay')} />
      <Toggle label={uiText("Loop")} checked={options.loop} disabled={off} onChange={set('loop')} />
      <Toggle
        label={uiText("Sound")}
        title={options.autoplay ? VIDEO_TIPS.soundUnderAutoplay : undefined}
        checked={options.sound}
        disabled={off || options.autoplay}
        onChange={set('sound')}
      />
    </PSection>
  );
}
