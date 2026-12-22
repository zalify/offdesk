/**
 * The picture kept with an annotated comment, read through the comments capability (`asset`): in a card, the thumbnail
 * of every message with marks as an attachment that opens the full picture; in the comment list, the thread's
 * thumbnail (read when its row first shows). Thumbnails are kept for the page's life.
 */

import type { CommentMessage, CommentsCapability, CommentThread } from '@openartifactsai/runtime';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useCdsRoot } from '../collab/cds/cds.tsx';
import type { CommentsController } from '../collab/comments.ts';
import { annotateWord } from './words.ts';

type AssetFile = Parameters<NonNullable<CommentsCapability['asset']>>[2];

/** Bytes as an object URL of an image. */
function urlOf(bytes: Uint8Array, file: AssetFile): string {
  const type = file.endsWith('.png') ? 'image/png' : 'image/webp';
  return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
}

/** Thumbnails read so far (object URLs, or `null` when there is none), newest last. */
const thumbs = new Map<string, Promise<string | null>>();
const THUMBS_KEPT = 200;

function thumbOf(capability: CommentsCapability, threadId: string, messageId: string): Promise<string | null> {
  const key = `${threadId}/${messageId}`;
  let found = thumbs.get(key);
  if (!found) {
    const asset = capability.asset;
    found = asset ? asset.call(capability, threadId, messageId, 'thumb.webp').then((bytes) => urlOf(bytes, 'thumb.webp'), () => null) : Promise.resolve(null);
    thumbs.set(key, found);
    if (thumbs.size > THUMBS_KEPT) {
      const [oldest, url] = thumbs.entries().next().value as [string, Promise<string | null>];
      thumbs.delete(oldest);
      void url.then((u) => u && URL.revokeObjectURL(u));
    }
  }
  return found;
}

/** A thread's thumbnail in the list, once it is in view; nothing for a thread without a picture. */
export function AnnotationThumb<A>({ comments, thread }: { comments: CommentsController<A>; thread: CommentThread }): ReactNode {
  const found =
    comments.annotate?.annotationOf(thread) ??
    (() => {
      for (const message of thread.messages) if (message.annotation) return { messageId: message.id, annotation: message.annotation };
      return null;
    })();
  const capability = comments.capability();
  const [url, setUrl] = useState<string | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const messageId = found?.annotation.picture?.thumb ? found.messageId : null;
  useEffect(() => {
    if (!messageId || !capability?.asset) return;
    const el = box.current;
    let live = true;
    const load = (): void => void thumbOf(capability, thread.id, messageId).then((u) => live && setUrl(u));
    if (!el || typeof IntersectionObserver === 'undefined') {
      load();
      return () => {
        live = false;
      };
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      load();
    });
    observer.observe(el);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [capability, thread.id, messageId]);
  if (!messageId) return null;
  const picture = found!.annotation.picture!;
  return (
    <span ref={box} data-annotation-thumb="" className="mt-xs block overflow-hidden rounded border bg-surface-1" style={{ aspectRatio: `${picture.width} / ${picture.height}`, maxHeight: 96, width: '100%' }}>
      {url ? <img src={url} alt={annotateWord('pictureAlt')} className="block size-full object-contain" draggable={false} /> : null}
    </span>
  );
}

/** The full picture of a message, as an object URL, read while `on` (and let go after). */
function useFullPicture(capability: CommentsCapability | null, threadId: string, messageId: string, on: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!on || !capability?.asset) return;
    let live = true;
    let made: string | null = null;
    capability.asset(threadId, messageId, 'marked.png').then(
      (bytes) => {
        made = urlOf(bytes, 'marked.png');
        if (live) setUrl(made);
        else URL.revokeObjectURL(made);
      },
      () => {},
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [capability, threadId, messageId, on]);
  return url;
}

/**
 * The picture a posted message with marks carries, shown in its card as an attachment: the thumbnail (the full picture
 * where there is none), which opens the full picture over the page when pressed. Under the root message, when its marks
 * cannot be drawn where the thread is now, a line says the place may have changed. Nothing for a message without a
 * picture.
 */
export function AnnotationAttachment<A>({ comments, thread, message }: { comments: CommentsController<A>; thread: CommentThread; message: CommentMessage }): ReactNode {
  const picture = message.annotation?.picture;
  const capability = comments.capability();
  const view = comments.annotate?.view(thread) ?? null;
  const moved = view?.kind === 'picture' && view.messageId === message.id;
  const [thumb, setThumb] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const hasThumb = Boolean(picture?.thumb);
  useEffect(() => {
    if (!picture || !hasThumb || !capability?.asset) return;
    let live = true;
    void thumbOf(capability, thread.id, message.id).then((u) => live && setThumb(u));
    return () => {
      live = false;
    };
  }, [capability, thread.id, message.id, Boolean(picture), hasThumb]);
  // Without a thumbnail the card shows the full picture itself.
  const full = useFullPicture(capability, thread.id, message.id, Boolean(picture) && (open || !hasThumb));
  if (!picture || !capability?.asset) return null;
  const shown = hasThumb ? thumb : full;
  const close = (): void => {
    setOpen(false);
    opener.current?.focus({ preventScroll: true });
  };
  return (
    <figure data-annotation-picture="" data-message-id={message.id} className="m-0 mt-sm flex flex-col gap-xs">
      <button
        ref={opener}
        type="button"
        data-annotation-open=""
        aria-haspopup="dialog"
        className="block cursor-zoom-in overflow-hidden rounded border bg-surface-1 p-0 outline-none focus-visible:shadow-focus"
        style={{ aspectRatio: `${picture.width} / ${picture.height}`, maxHeight: 160, maxWidth: '100%', width: 'fit-content' }}
        onClick={() => setOpen(true)}
      >
        {shown ? <img src={shown} alt={annotateWord('pictureAlt')} className="block size-full object-contain" draggable={false} /> : <span className="block" style={{ width: 160, height: '100%' }} />}
      </button>
      {moved ? <figcaption className="text-caption text-secondary">{annotateWord('pictureNote')}</figcaption> : null}
      {open ? <PictureOver src={full} width={picture.width} height={picture.height} onClose={close} /> : null}
    </figure>
  );
}

/** The full picture over the page, fitted to it: a press anywhere or Escape closes it. */
function PictureOver({ src, width, height, onClose }: { src: string | null; width: number; height: number; onClose(): void }): ReactNode {
  const { container } = useCdsRoot();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  const over = (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label={annotateWord('pictureAlt')}
      tabIndex={-1}
      data-annotation-viewer=""
      className="fixed inset-0 z-[1000] flex cursor-zoom-out items-center justify-center p-xl outline-none"
      style={{ background: 'rgb(0 0 0 / 0.85)' }}
      onClick={(event) => {
        event.stopPropagation();
        onClose();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' && event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      {src ? (
        <img src={src} alt={annotateWord('pictureAlt')} className="block max-h-full max-w-full rounded object-contain" style={{ aspectRatio: `${width} / ${height}` }} draggable={false} />
      ) : null}
    </div>
  );
  return container ? createPortal(over, container) : over;
}
