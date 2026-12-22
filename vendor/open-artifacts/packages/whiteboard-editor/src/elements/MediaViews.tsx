/**
 * Views of media elements: pictures (photos in a taped frame, drawings
 * without one), videos and stickers.
 *
 * Uploaded files are stored as `/_blob/<id>`, served from the host's root
 * ({@link resolveAssetUrl}); drawings are restyled to the color
 * scheme's pen. A linked picture opens its link from the arrow in its
 * corner, see {@link PassiveLink}. A video plays on
 * a click of its play button, one at a time (`video-playback.ts`).
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ArrowUpRight, Play } from 'lucide-react';
import { FACE_STICKER_ART, IMAGE_FRAME_PADDING, elementTurn, imageAltText, imageCropCss, imageDrawingLook, isSvgBase64DataUrl, rotatedBoundingBox, stickerDrawingOf, stickerLabel, type ColorScheme, type ElementId, type ImageElement, type StickerElement } from '@openartifactsai/whiteboard-core';
import { drawnImageSrc, drawnPenScheme, type DrawnPen } from '../export/drawn-svg.ts';
import { isRasterLook } from '../lib/drawing-looks.ts';
import { lookRequestKey, requestDrawingLook, retainDrawingLook, type LookRequest } from '../services/drawing-looks.ts';
import { announce, notify } from '../services/announce.ts';
import { maybeSession } from '../services/session.ts';
import { useCamera } from '../state/camera.ts';
import { useDrawingLooks } from '../state/drawing-looks.ts';
import { usePresence } from '../state/presence.ts';
import { useSelection } from '../state/selection.ts';
import { usePreviewedStyle } from '../state/style-preview.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { useCoarsePointer } from '../ui/hooks.ts';
import { StickerGlyph } from '../ui/StickerGlyph.tsx';
import { useDrawnPen, useIsFeatured } from './hooks.ts';
import { DrawnSticker } from '../ui/DrawnSticker.tsx';
import { stickerArrived, useStickerArriving } from '../state/sticker-arrivals.ts';
import { stickerPlayed, useStickerParty, useStickerPlay } from '../lib/sticker-party.ts';
import { useItemProps } from './item.tsx';
import { boardLinkElement, boardLinkTarget, linkDisplayUrl, resolveAssetUrl } from './links.ts';
import { PassiveLink } from './PassiveLink.tsx';
import { SketchWords } from './SketchWords.tsx';
import { sketchAskId, sketchAskText, sketchNotDrawnText, sketchNotDrawnWhy } from '../lib/screen-sketch.ts';
import { screenSketchSummary, sketchPartsId } from '../lib/sketch-summary.ts';
import { useCurrentItemHints } from '../state/item-hints.ts';
import { rotationStyle, type ViewStyle } from './style.ts';
import {
  VIDEO_PLAY_ATTRIBUTE,
  VIDEO_PLAY_BUTTON_PX,
  attachVideoClock,
  runVideoPress,
  stopVideo,
  takeToldStop,
  useVideoPlayback,
  videoPlayButtonSize,
  videoPressAction,
  type VideoPlayMode,
} from './video-playback.ts';
import { PaintingFrame, useDrawingEdits, useEditsDescription, type DrawingUnder } from './DrawingEdits.tsx';

/** Whether a picture is a drawing (shown without a frame). */
function isDrawing(src: string): boolean {
  return isSvgBase64DataUrl(src) || src.startsWith('data:image/svg+xml');
}

/** The painting of a drawing in a textured look, if it has one. */
function textureRequest(element: ImageElement, scheme: ColorScheme, scale: number): LookRequest | undefined {
  const look = imageDrawingLook(element);
  if (look === undefined || !isRasterLook(look)) return undefined;
  return { src: element.src, look, scheme, w: element.w, h: element.h, scale };
}

/**
 * The painted look of a drawing in a textured look, once it is ready; asked
 * for only while `view` is in the viewport. While a new painting is on its
 * way (the drawing changed, or the zoom did), the last one of the same look,
 * scheme and size keeps showing. `dropKept` gives that one up when it fails
 * to load.
 */
function usePaintedLook(request: LookRequest | undefined, view: RefObject<HTMLDivElement | null>): { url: string | undefined; dropKept: (url: string) => void } {
  const key = request === undefined ? undefined : lookRequestKey(request).key;
  const painted = useDrawingLooks((state) => (key === undefined ? undefined : state.painted.get(key)));
  const last = useRef<(LookRequest & { key: string }) | undefined>(undefined);
  const [broken, setBroken] = useState<string | undefined>(undefined);
  const previous = last.current;
  const previousKey = request && previous?.look === request.look && previous.scheme === request.scheme &&
    previous.w === request.w && previous.h === request.h ? previous.key : undefined;
  const kept = useDrawingLooks(state => previousKey ? state.painted.get(previousKey) : undefined);
  const fallback = kept === broken ? undefined : kept;
  useLayoutEffect(() => {
    if (painted && key && request) last.current = { ...request, key };
    else if (!previousKey) last.current = undefined;
  }, [key, painted, previousKey]);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const node = view.current;
    if (request === undefined || node === null) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => setInView(entries.some((entry) => entry.isIntersecting)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [request === undefined, view]);
  useLayoutEffect(() => {
    if (inView && previousKey && !painted) return retainDrawingLook(previousKey);
  }, [inView, previousKey, painted]);
  useEffect(() => {
    if (!inView || !request || !key) return;
    const release = retainDrawingLook(key);
    void requestDrawingLook(request);
    return release;
  }, [key, inView]);
  return { url: painted ?? fallback, dropKept: (url) => { if (url === kept) setBroken(url); } };
}

/* ------------------------------------------------------------------------ */
/* Picture and video                                                        */
/* ------------------------------------------------------------------------ */

/** The drawing without a layer rubbed out on its own, in the drawing's look, where that layer was rubbed out. */
function LayerUnderView({ look, under, pen, crop }: { look: ImageElement; under: DrawingUnder; pen: DrawnPen; crop: ViewStyle | undefined }) {
  const view = useRef<HTMLDivElement>(null);
  const scale = useDrawingLooks((state) => state.scale);
  const shown = { ...look, src: under.src };
  const { url, dropKept } = usePaintedLook(textureRequest(shown, drawnPenScheme(pen), scale), view);
  return (
    <div ref={view} className="wb-image-clip wb-under" style={under.style} aria-hidden="true">
      <img src={url ?? drawnImageSrc(shown, pen)} alt="" draggable={false} style={crop} {...(url !== undefined ? { onError: () => dropKept(url) } : {})} />
    </div>
  );
}

/** A picture or video, framed and taped unless it is a drawing; optionally linked. */
export const ImageView = memo(function ImageView({ element }: { element: ImageElement }) {
  const pen = useDrawnPen(element);
  const scheme = drawnPenScheme(pen);
  const item = useItemProps(element);
  const plain = isDrawing(element.src);
  const view = useRef<HTMLDivElement>(null);
  const scale = useDrawingLooks((state) => state.scale);
  const previewed = usePreviewedStyle(element.id);
  const look = previewed === undefined ? element : { ...element, style: previewed };
  const { url: painted, dropKept } = usePaintedLook(plain ? textureRequest(look, scheme, scale) : undefined, view);
  const src = painted ?? (plain ? drawnImageSrc(look, pen) : resolveAssetUrl(element.src));
  const style: ViewStyle = { left: element.x, top: element.y, width: element.w, height: element.h, ...rotationStyle(element), ...(plain ? {} : { padding: IMAGE_FRAME_PADDING }) };
  const crop = element.crop ? (imageCropCss(element.crop) as ViewStyle) : undefined;
  const edits = useDrawingEdits(element, pen);
  const editsWords = useEditsDescription(element);
  const editsId = editsWords !== '' ? `${element.id}-edits` : undefined;
  const media =
    element.video !== undefined ? (
      <BoardVideo id={element.id} src={resolveAssetUrl(element.video)} poster={src} crop={crop} />
    ) : (
      <img loading={plain ? undefined : 'lazy'} src={src} alt="" draggable={false} style={crop} {...(painted !== undefined ? { onError: () => dropKept(painted) } : {})} />
    );
  const target = element.href !== undefined ? boardLinkTarget(element.href) : undefined;
  const alt = imageAltText(element);
  const notDrawn = sketchNotDrawnWhy(element);
  const commenting = useTool((state) => state.commentMode);
  const askId = notDrawn !== undefined && !commenting && (maybeSession()?.canEdit ?? false) ? sketchAskId(element.id) : undefined;
  const current = useCurrentItemHints((state) => state.id === element.id);
  const parts = current ? screenSketchSummary(element) : '';
  const partsId = parts !== '' ? sketchPartsId(element.id) : undefined;
  const describedBy = [partsId, editsId, item['aria-describedby'], askId].filter((id) => id !== undefined).join(' ');
  return (
    <div
      {...item}
      {...(describedBy !== '' ? { 'aria-describedby': describedBy } : {})}
      ref={view}
      className={plain ? 'wb-el wb-image wb-image-plain' : 'wb-el wb-image'}
      style={style}
      {...(element.video !== undefined ? { onPointerDownCapture: (event: ReactPointerEvent<HTMLDivElement>) => watchVideoPress(event, element.id) } : {})}
    >
      {edits.unders.map((under) => (
        <LayerUnderView key={under.layer} look={look} under={under} pen={pen} crop={crop} />
      ))}
      <div className="wb-image-clip" style={edits.clipStyle}>
        {media}
      </div>
      {edits.over}
      {editsId !== undefined ? (
        <span id={editsId} hidden>
          {editsWords}
        </span>
      ) : null}
      {plain ? <PaintingFrame element={element} /> : null}
      {element.sketch !== undefined ? <SketchWords element={element} style={look.style} scheme={scheme} /> : null}
      {partsId !== undefined ? <span id={partsId} hidden>{parts}</span> : null}
      {notDrawn !== undefined ? (
        <div className="wb-sketch-not-drawn" aria-hidden="true">
          <span>{sketchNotDrawnText(notDrawn)}</span>
          {askId !== undefined ? <span id={askId}>{sketchAskText(notDrawn)}</span> : null}
        </div>
      ) : null}
      {plain ? null : (
        <>
          <span className="wb-tape wb-tape-l" aria-hidden="true" />
          <span className="wb-tape wb-tape-r" aria-hidden="true" />
        </>
      )}
      {target !== undefined ? (
        <PassiveLink href={target} link={element.href} className="wb-image-link" aria-label={boardLinkElement(element.href!) !== undefined ? uiText('Go to the linked item') : uiFormat`Open ${linkDisplayUrl(target)}`}>
          <span className="wb-image-go" data-wb-opens="" aria-hidden="true">
            <ArrowUpRight size={14} />
          </span>
        </PassiveLink>
      ) : null}
      {alt !== '' ? (
        <span className="wb-alt" aria-hidden="true" style={{ '--wb-alt-down': `${rotatedBoundingBox(element, elementTurn(element)).h / 2}px` } as ViewStyle}>
          {alt}
        </span>
      ) : null}
    </div>
  );
});

/** Props of {@link BoardVideo}. */
interface BoardVideoProps {
  id: ElementId;
  src: string;
  poster: string;
  crop: ViewStyle | undefined;
}

/** How far a press may move and still be a click on a video, px. */
const VIDEO_CLICK_SLOP = 4;

/**
 * Watches a press on video `id` (in the capture phase, before the press
 * selects it) and, when it is let go in place, plays, pauses or resumes the
 * video as {@link videoPressAction} says. The press still selects and drags
 * the item as usual.
 */
function watchVideoPress(event: ReactPointerEvent<HTMLElement>, id: ElementId): void {
  if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey) return;
  const tool = useTool.getState();
  if (effectiveTool(tool) !== 'select' || tool.commentMode) return;
  const target = event.target;
  if (!(target instanceof Element) || target.closest('[data-wb-chrome],[data-no-pan],.wb-image-link') !== null) return;
  const selected = useSelection.getState().ids;
  const action = videoPressAction({
    onPlayButton: target.closest(`[${VIDEO_PLAY_ATTRIBUTE}]`) !== null,
    viewer: !(maybeSession()?.canEdit ?? false),
    started: useVideoPlayback.getState().playing === id,
    alone: selected.length === 1 && selected[0] === id,
  });
  if (action === undefined) return;
  const start = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
  const end = (): void => {
    removeEventListener('pointerup', up, true);
    removeEventListener('pointercancel', cancel, true);
  };
  const cancel = (next: PointerEvent): void => {
    if (next.pointerId === start.pointer) end();
  };
  const up = (next: PointerEvent): void => {
    if (next.pointerId !== start.pointer) return;
    end();
    if (Math.hypot(next.clientX - start.x, next.clientY - start.y) > VIDEO_CLICK_SLOP) return;
    // Synchronously, so the video starts inside the gesture (some browsers only play sound then).
    flushSync(() => runVideoPress(id, action));
  };
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', cancel, true);
}

/**
 * A board video: its first frame (the picture) with a play button. While
 * playing (one video at a time, with sound, looping) the `<video>` covers
 * the picture; stopping removes it, back to the first frame. It stops when
 * it leaves the view, while it is cropped, and when it leaves the board.
 */
function BoardVideo({ id, src, poster, crop }: BoardVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const unmounted = useRef(false);
  const asked = useVideoPlayback((state) => state.playing === id);
  const paused = useVideoPlayback((state) => state.playing === id && state.paused);
  const muted = useVideoPlayback((state) => state.playing === id && state.muted);
  const off = useSelection((state) => state.cropping === id);
  const zoom = useCamera((state) => state.camera.zoom);
  const coarse = useCoarsePointer();
  const viewer = !(maybeSession()?.canEdit ?? false);
  const [frame, setFrame] = useState(0);

  // Leaving the board stops it, without a word.
  useLayoutEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      if (useVideoPlayback.getState().playing === id) useVideoPlayback.setState({ playing: null, paused: false, muted: false });
    };
  }, [id]);

  // Cropping stops it.
  useEffect(() => {
    if (off) stopVideo(id);
  }, [off, id]);

  // Starting and stopping are announced (unless a stop showed its own notice).
  useEffect(() => {
    if (!asked) return undefined;
    announce(uiText('Playing video.'));
    return () => {
      const told = takeToldStop();
      if (!told && !unmounted.current) announce(uiText('Stopped video.'));
    };
  }, [asked]);
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (asked && paused !== wasPaused.current) announce(paused ? uiText('Paused video.') : uiText('Playing video.'));
    wasPaused.current = paused;
  }, [asked, paused]);

  // Plays, pauses and resumes; a stop leaves the video at its start and lets go of the file.
  useLayoutEffect(() => {
    const video = ref.current;
    if (!asked || !video) return undefined;
    return () => {
      video.pause();
      video.currentTime = 0;
      video.removeAttribute('src');
      video.load();
    };
  }, [asked, src]);
  // The selection bar's controls read and move its clock.
  useLayoutEffect(() => {
    const video = ref.current;
    return asked && video ? attachVideoClock(id, video) : undefined;
  }, [asked, id, src]);
  useLayoutEffect(() => {
    const video = ref.current;
    if (!asked || !video) return;
    video.muted = muted;
    if (paused) video.pause();
    else if (video.paused) void Promise.resolve(video.play()).catch(() => undefined);
  }, [asked, paused, muted, src]);

  // Leaving the view stops it.
  useEffect(() => {
    const node = asked ? ref.current?.closest('.wb-el') : null;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries[entries.length - 1]?.isIntersecting === false) stopVideo(id);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [asked, id]);

  // The play button's size follows the video's size on screen.
  useLayoutEffect(() => {
    const node = frameRef.current;
    if (!node) return undefined;
    const measure = () => setFrame(Math.min(node.offsetWidth, node.offsetHeight));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const failToLoad = () => {
    stopVideo(id, true);
    notify(uiText('This video couldn\u2019t be loaded, so only its still is shown.'));
  };
  const mode: VideoPlayMode = asked && !paused ? 'playing' : viewer ? 'sign' : 'pressable';
  const size = videoPlayButtonSize(frame * zoom, coarse && !viewer);
  const side = size !== undefined ? VIDEO_PLAY_BUTTON_PX[size] / zoom : 0;
  return (
    <>
      <img src={poster} alt="" draggable={false} style={crop} />
      {asked ? (
        <video
          ref={ref}
          className="wb-video"
          src={src}
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          disableRemotePlayback
          aria-label={uiText("Video")}
          onError={failToLoad}
          style={crop}
        />
      ) : null}
      <div ref={frameRef} className="wb-video-overlay">
        {off || size === undefined ? null : (
          <span className="wb-video-play" aria-hidden="true" {...{ [VIDEO_PLAY_ATTRIBUTE]: mode }} style={{ width: side, height: side }}>
            <Play size={side * 0.44} fill="currentColor" strokeWidth={0} />
          </span>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------------ */
/* Sticker                                                                  */
/* ------------------------------------------------------------------------ */

/** The name of whoever placed a face sticker: the viewer, a peer, or "Someone". */
function useFaceName(authorId: string | undefined): string {
  const peer = usePresence((state) => (authorId === undefined ? undefined : state.peers.get(authorId)?.name));
  if (authorId === undefined) return uiText('Someone');
  const viewer = maybeSession()?.viewer;
  return viewer && viewer.id === authorId ? viewer.name : (peer ?? uiText('Someone'));
}

/** A sticker: an emoji, an icon from the catalog, or the face of whoever placed it (a vote). */
export const StickerView = memo(function StickerView({ element }: { element: StickerElement }) {
  const item = useItemProps(element);
  const featured = useIsFeatured(element.id);
  const face = element.art === FACE_STICKER_ART;
  const name = useFaceName(face ? element.authorId : undefined);
  const size = Math.min(element.w, element.h) * 0.78;
  const play = useStickerPlay(element);
  const drawing = stickerDrawingOf(element);
  const arriving = useStickerArriving(element.id);
  const round = useStickerParty((state) => state.playing.get(element.id));
  const style: ViewStyle = { left: element.x, top: element.y, width: element.w, height: element.h, ...rotationStyle(element) };
  return (
    <div
      {...item}
      className="wb-el wb-sticker"
      style={style}
      title={face ? name : stickerLabel(element)}
    >
      {drawing !== undefined ? (
        <DrawnSticker
          drawing={drawing}
          size={size}
          play={arriving ? 'arrive' : round !== undefined ? 'move' : undefined}
          playKey={round ?? 0}
          onPlayed={() => (arriving ? stickerArrived(element.id) : round !== undefined && stickerPlayed(element.id, round))}
        />
      ) : (
        <StickerGlyph {...(element.art !== undefined ? { art: element.art } : {})} glyph={element.glyph} {...(face ? { who: { id: element.authorId ?? '', name } } : {})} size={size} play={play} />
      )}
      {face ? <span className="wb-sr">{uiText("Placed by")} {name}</span> : null}
      {face && featured ? (
        <span className="wb-by-chip" data-wb-chrome="" dir="auto" aria-hidden="true">
          {name}
        </span>
      ) : null}
    </div>
  );
});
