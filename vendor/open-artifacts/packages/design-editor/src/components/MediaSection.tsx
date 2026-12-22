/**
 * The Image / Video section of the properties panel.
 *
 * - Images: replace the file (uploaded, then `src` rewritten), how it fills
 *   its box (`object-fit`), and Crop: the eight-handle crop editor over the
 *   canvas (CropOverlay.tsx), written as `clip-path: inset(…)`.
 * - Videos: replace the file, the poster, the playback attributes
 *   (`controls`, `autoplay`, `loop`, `muted`, `playsinline`), and play /
 *   pause / restart of the rendered video for a look without leaving the
 *   canvas.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Crop, Pause, Play, RotateCcw, Upload } from 'lucide-react';
import { useRef } from 'react';
import { attributeValue, elementPath } from '@openartifactsai/dc';
import { toast } from '@openartifactsai/ui';
import { useView } from '../state/view.ts';
import { useDocument } from '../state/document.ts';
import { templateOf } from '../services/agent.ts';
import { mediaTarget, relocateMedia } from '../lib/media-target.ts';
import { edit } from '../services/commands.ts';
import { previewVideo, renderedVideo } from '../services/video-play.ts';
import { VideoTime } from './VideoTime.tsx';
import { imageFile } from '../services/image-file.ts';
import { session } from '../services/session.ts';
import { announce } from '../services/announce.ts';
import { PButton, PIconButton, PNote, PRow, PSection, PSelect } from './fields.tsx';
import type { ElementContext } from './PropertiesPanel.tsx';

const FITS = [
  { value: 'fill', label: uiText('Stretch') },
  { value: 'cover', label: uiText('Fill (crop)') },
  { value: 'contain', label: uiText('Fit') },
  { value: 'none', label: uiText('Original size') },
  { value: 'scale-down', label: uiText('Fit, never larger') },
];

const FLAGS: { name: string; label: string }[] = [
  { name: 'controls', label: uiText('Controls') },
  { name: 'autoplay', label: uiText('Autoplay') },
  { name: 'loop', label: uiText('Loop') },
  { name: 'muted', label: uiText('Muted') },
  { name: 'playsinline', label: uiText('Inline') },
];

export function MediaSection({ ctx, readOnly }: { ctx: ElementContext; readOnly: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  const crop = useView((s) => s.crop);
  const instance = useView(s => s.selection.kind === 'elements' ? s.selection.items[0]?.instance ?? 0 : 0);
  const tid = ctx.model.tidOf.get(ctx.element)!;
  const target = { tid, path: elementPath(ctx.model, ctx.element) };
  const video = ctx.element.tag === 'video';
  const cropping = crop?.board === ctx.board && crop.tid === tid;
  const locked = readOnly || ctx.locked;

  const replace = async (picked: File): Promise<void> => {
    const { assets } = session();
    if (!assets) {
      toast.add({ title: uiText('Files cannot be uploaded here'), description: uiText('This host does not accept uploads.') });
      return;
    }
    const before = mediaTarget(ctx.model, ctx.element);
    try {
      const prepared = video ? picked : (await imageFile(picked)).file;
      const record = await assets.upload(prepared, { name: prepared.name });
      const source = useDocument.getState().boards[ctx.board]?.source;
      const now = source ? relocateMedia(templateOf(source), before) : null;
      if (!now) {
        toast.add({ title: video ? uiText('That video could not be placed here.') : uiText('That image could not be placed here.'), description: uiText('It changed or was removed while the file uploaded.') });
        return;
      }
      if (!edit(ctx.board, { kind: 'attr', target: now, name: 'src', value: record.url })) return;
      announce(video ? uiFormat`Video replaced with ${picked.name}` : uiFormat`Image replaced with ${picked.name}`);
    } catch (error) {
      toast.add({ title: uiFormat`Could not upload ${picked.name}`, description: error instanceof Error ? error.message : String(error) });
    }
  };

  const read = () => renderedVideo(ctx.board, tid, instance);
  const play = (action: 'play' | 'pause' | 'restart') => previewVideo(read(), action);

  return (
    <PSection title={video ? uiText('Video') : uiText('Image')}>
      <input
        ref={file}
        type="file"
        hidden
        accept={video ? 'video/*' : 'image/*'}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = '';
          if (picked) void replace(picked);
        }}
      />
      <div className="flex flex-wrap gap-1.5 px-3 pb-1.5">
        <PButton disabled={readOnly} onClick={() => file.current?.click()}>
          <Upload className="size-3.5" /> {uiText("Replace\u2026")}
        </PButton>
        <PButton
          disabled={locked || ctx.many || ctx.lockedWhy !== null}
          title={ctx.lockedWhy ?? undefined}
          aria-pressed={cropping}
          data-crop-control=""
          className={cropping ? 'bg-chrome-selected' : undefined}
          onClick={() => {
            useView.getState().setCrop(cropping ? null : { board: ctx.board, ...target, instance });
            if (cropping) announce(uiText('Crop done'));
          }}
        >
          <Crop className="size-3.5" /> {cropping ? uiText('Done') : uiText('Crop')}
        </PButton>
        {ctx.inline['clip-path'] ? (
          <PButton disabled={locked || ctx.lockedWhy !== null} title={ctx.lockedWhy ?? undefined} onClick={() => ctx.set({ 'clip-path': null })}>
            {uiText("Reset crop")}
          </PButton>
        ) : null}
      </div>
      <PRow label={uiText("Fit")}>
        <PSelect
          aria-label={uiText("How the media fills its box")}
          value={ctx.inline['object-fit'] ?? ctx.computed['object-fit'] ?? 'fill'}
          options={FITS}
          disabled={locked}
          onChange={(next) => ctx.set({ 'object-fit': next === 'fill' ? null : next })}
        />
      </PRow>
      {video ? (
        <>
          {!cropping && (
            <>
              <PRow label={uiText("Playback")}>
                <PIconButton label={uiText("Play")} onClick={() => play('play')}>
                  <Play className="size-3.5" />
                </PIconButton>
                <PIconButton label={uiText("Pause")} onClick={() => play('pause')}>
                  <Pause className="size-3.5" />
                </PIconButton>
                <PIconButton label={uiText("Restart")} onClick={() => play('restart')}>
                  <RotateCcw className="size-3.5" />
                </PIconButton>
              </PRow>
              {!ctx.many && <VideoTime read={read} />}
            </>
          )}
          <PRow label={uiText("Options")}>
            <div className="flex flex-wrap gap-1">
              {FLAGS.map((flag) => {
                const on = ctx.element.attrs.some((attr) => attr.name.toLowerCase() === flag.name);
                return (
                  <PButton
                    key={flag.name}
                    disabled={readOnly}
                    aria-pressed={on}
                    className={on ? 'h-6 bg-chrome-selected px-2' : 'h-6 px-2'}
                    onClick={() => edit(ctx.board, { kind: 'attr', target, name: flag.name, value: on ? null : '' })}
                  >
                    {flag.label}
                  </PButton>
                );
              })}
            </div>
          </PRow>
          {attributeValue(ctx.element, 'autoplay') !== undefined && attributeValue(ctx.element, 'muted') === undefined ? (
            <PNote className="py-1">{uiText("Browsers only autoplay muted videos.")}</PNote>
          ) : null}
        </>
      ) : null}
    </PSection>
  );
}
