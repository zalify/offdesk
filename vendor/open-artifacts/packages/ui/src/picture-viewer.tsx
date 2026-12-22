/**
 * A picture shown on its own over a dark page: fitted to the window, and when it is much larger than that, a click
 * (or Enter) shows it at full size around the point clicked and a second click fits it again.
 */
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { Loader2, X } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { cn } from './cn.ts';

/** Props of {@link PictureViewer}. */
export interface PictureViewerProps {
  /** The picture's address; null while it is being made ready. */
  src: string | null;
  alt?: string;
  /** The width the picture has in the page: the viewer never shows it smaller. */
  shownWidth?: number;
  /** Read by screen readers as the viewer's name. */
  title?: string;
  /** Said while the picture is not ready. */
  loadingLabel?: string;
  onClose: () => void;
  /** The picture could not be shown. */
  onError?: () => void;
}

/** Room for the picture: the window less a margin (a narrow one on small screens). */
function room(): { w: number; h: number } {
  return { w: window.innerWidth - (window.innerWidth < 640 ? 32 : 128), h: window.innerHeight - 128 };
}

/** Widest a zoomed picture gets, in window widths. */
const ZOOM_LIMIT = 3;

export function PictureViewer({ src, alt, shownWidth = 0, title = 'Image', loadingLabel = 'Loading', onClose, onError }: PictureViewerProps): ReactNode {
  const popup = useRef<HTMLDivElement | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoomAt, setZoomAt] = useState<{ x: number; y: number } | null>(null);
  const space = room();
  const fitted = natural ? Math.min(Math.max(natural.w, shownWidth), space.w, (space.h * natural.w) / natural.h) : null;
  const zoomable = natural !== null && fitted !== null && natural.w > 2 * fitted;
  const toggle = (at: { x: number; y: number }) => setZoomAt(zoomAt || !zoomable ? null : at);

  useLayoutEffect(() => {
    const box = popup.current;
    if (box && zoomAt) box.scrollTo(zoomAt.x * box.scrollWidth - box.clientWidth / 2, zoomAt.y * box.scrollHeight - box.clientHeight / 2);
  }, [zoomAt]);

  return (
    <BaseDialog.Root open onOpenChange={next => (next ? undefined : onClose())}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-[900] bg-black opacity-95" />
        <BaseDialog.Popup
          ref={popup}
          initialFocus={popup}
          data-testid="picture-view"
          className="fixed inset-0 z-[901] m-auto h-fit max-h-dvh w-fit max-w-full overflow-auto outline-none"
          onClick={event => {
            const picture = event.target;
            if (picture instanceof HTMLImageElement && picture.clientWidth) toggle({ x: event.nativeEvent.offsetX / picture.clientWidth, y: event.nativeEvent.offsetY / picture.clientHeight });
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && event.target === popup.current) toggle({ x: 0.5, y: 0.5 });
          }}
        >
          <BaseDialog.Title className="sr-only">{title}</BaseDialog.Title>
          <BaseDialog.Close aria-label="Close" className="fixed right-4 top-4 grid size-8 place-items-center rounded-full bg-black text-white/80 hover:text-white">
            <X className="size-4" />
          </BaseDialog.Close>
          {src ? (
            <img
              src={src}
              alt={alt ?? ''}
              className={cn('block max-w-none rounded-lg bg-surface', zoomAt ? 'cursor-zoom-out' : zoomable && 'cursor-zoom-in')}
              style={{ width: natural && fitted ? (zoomAt ? Math.min(natural.w, ZOOM_LIMIT * window.innerWidth) : fitted) : 0 }}
              onLoad={event => setNatural({ w: event.currentTarget.naturalWidth || 300, h: event.currentTarget.naturalHeight || 150 })}
              onError={() => {
                onError?.();
                onClose();
              }}
            />
          ) : (
            <Loader2 className="size-8 animate-spin text-white/80" aria-label={loadingLabel} />
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
