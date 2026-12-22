/** Controls over the live clip. The parent follows the camera, and all
 * measurements below are relative to the unscaled artboard. */
import { useEffect, useRef } from 'react';
import { Pause, Play } from 'lucide-react';
import { isTextField } from '@openartifactsai/editor-kit';
import { cn } from '@openartifactsai/ui';
import { uiText } from '../i18n/locale.ts';
import { elementsIn } from '../lib/selection.ts';
import { frameOf } from '../services/frames.ts';
import { previewVideo, usePreviewState, watchPreview } from '../services/video-play.ts';
import { useView } from '../state/view.ts';

interface Instance {
  video: HTMLVideoElement;
  tid: number;
  instance: number;
}

function instances(board: string): Instance[] {
  const counters = new Map<number, number>();
  const doc = frameOf(board)?.contentDocument;
  if (!doc) return [];
  return Array.from(doc.querySelectorAll<HTMLVideoElement>('video[data-dc-tpl]'), video => {
    const tid = Number(video.dataset.dcTpl);
    const instance = counters.get(tid) ?? 0;
    counters.set(tid, instance + 1);
    return { video, tid, instance };
  });
}

interface Board {
  board: string;
  width: number;
  height: number;
}

export function VideoPreviews(props: Board) {
  useView(s => s.layoutTick);
  // Repeats can appear after the frame's first layout report. Inspect the
  // current DOM on hover and when the selection changes, not just on resize.
  useView(s => s.hover?.board === props.board ? s.hover : null);
  const clips = instances(props.board);
  return clips.map(clip => <Clip key={`${clip.tid}/${clip.instance}`} {...props} {...clip} />);
}

function Clip({ video, tid, instance, board, width, height }: Board & Instance) {
  const selected = useView(s => elementsIn(s.selection, board).some(item => item.tid === tid && item.instance === instance));
  const hovered = useView(s => s.hover?.board === board && s.hover.tid === tid && s.hover.instance === instance);
  const cropping = useView(s => s.crop?.board === board && s.crop.tid === tid);
  const enabled = useView(s => s.tool === 'select' && !s.spacePan && !s.textEdit && !s.noteCrop);
  const { playing, started } = usePreviewState(video);
  const container = useRef<HTMLDivElement>(null);

  const wasSelected = useRef(selected);
  useEffect(() => watchPreview(video), [video]);
  useEffect(() => {
    const deselected = wasSelected.current && !selected;
    wasSelected.current = selected;
    if ((deselected && started) || (cropping && (started || video.autoplay))) previewVideo(video, 'stop');
  }, [cropping, started, video, selected]);
  useEffect(() => {
    if (!started || selected) return;
    const outside = (event: PointerEvent) => {
      if (!container.current || !event.composedPath().includes(container.current)) previewVideo(video, 'stop');
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isTextField(event.target)) return;
      event.preventDefault();
      previewVideo(video, 'stop');
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [started, selected, video]);

  if (!enabled || cropping || (!selected && !started && (!hovered || video.autoplay))) return null;
  const box = video.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  const name = video.getAttribute('aria-label')?.trim();
  const label = playing ? uiText('Pause video') : uiText('Play video');
  const Icon = playing ? Pause : Play;
  return (
    <div
      data-video-preview="" data-board={board} data-gesture-bound="" ref={container}
      className={cn('absolute grid place-items-center [container-type:size]', playing && started && !selected && 'pointer-events-auto cursor-pointer')}
      style={{ left: `${100 * box.left / width}%`, top: `${100 * box.top / height}%`, width: `${100 * box.width / width}%`, height: `${100 * box.height / height}%` }}
      onPointerMove={event => event.stopPropagation()}
      onPointerDown={event => {
        // Modified clicks must reach the canvas even over the play button.
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) event.stopPropagation();
      }}
      onDoubleClick={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation();
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        previewVideo(video, playing ? 'pause' : 'play');
      }}
    >
      <button
        type="button" aria-label={name ? `${label}: ${name}` : label}
        className={cn('pointer-events-auto grid size-[clamp(18px,30cqmin,64px)] cursor-pointer place-items-center rounded-full bg-black/60 text-white ring-1 ring-white/35 transition-opacity motion-reduce:transition-none', playing && 'opacity-0 hover:opacity-100 focus-visible:opacity-100')}
      >
        <Icon className="size-1/2" fill="currentColor" strokeWidth={1.5} />
      </button>
    </div>
  );
}
