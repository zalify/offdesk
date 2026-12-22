/**
 * The picture kept with a marked comment, read through the comments capability (`asset`): the thumbnail in the
 * comments list, and in an open card the thumbnail of every message with marks, which opens the whole picture.
 */
import { annotateWord } from '@openartifactsai/editor-kit';
import type { CommentMessage, CommentThread } from '@openartifactsai/runtime';
import { PictureViewer } from '@openartifactsai/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { annotate } from './marks.ts';
import { docComments } from './store.ts';

type AssetFile = 'marked.png' | 'thumb.webp';

/** Thumbnails read so far, by thread and message (object URLs, or `null` where there is none). */
const thumbs = new Map<string, Promise<string | null>>();

function readAsset(thread: string, message: string, file: AssetFile): Promise<string | null> {
  const capability = docComments.capability();
  if (!capability?.asset) return Promise.resolve(null);
  return capability.asset(thread, message, file).then(
    bytes => URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: file.endsWith('.png') ? 'image/png' : 'image/webp' })),
    () => null,
  );
}

/** A marked thread's thumbnail, once its row is in view; nothing for a thread without marks. */
export function MarksThumb({ thread }: { thread: CommentThread }): ReactNode {
  const found = annotate.annotationOf(thread);
  const message = found?.annotation.picture?.thumb ? found.messageId : null;
  const [url, setUrl] = useState<string | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!message || !el) return;
    let live = true;
    const load = () => {
      const key = `${thread.id}/${message}`;
      let read = thumbs.get(key);
      if (!read) {
        read = readAsset(thread.id, message, 'thumb.webp');
        thumbs.set(key, read);
      }
      void read.then(made => live && setUrl(made));
    };
    if (typeof IntersectionObserver === 'undefined') load();
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      load();
    });
    observer?.observe(el);
    return () => {
      live = false;
      observer?.disconnect();
    };
  }, [thread.id, message]);
  if (!message) return null;
  const picture = found!.annotation.picture!;
  return (
    <span
      ref={box}
      data-annotation-thumb=""
      className="mt-2 block overflow-hidden rounded-[6px] bg-chrome-hover shadow-[inset_0_0_0_1px_var(--color-chrome-ring)]"
      style={{ aspectRatio: `${picture.width} / ${picture.height}`, maxHeight: 96, maxWidth: '100%' }}
    >
      {url ? <img src={url} alt={annotateWord('pictureAlt')} className="block size-full object-contain" draggable={false} /> : null}
    </span>
  );
}

/**
 * The picture a posted message with marks carries, in an open card: its thumbnail (the full picture where there is
 * none) as an attachment that opens the full picture over the page. Under the root message, when its marks cannot be
 * drawn where its words are now (they were deleted, or the text reflowed so the words' box changed shape too much), a
 * line says so. Nothing for a message without a picture.
 */
export function MarksAttachment({ thread, message }: { thread: CommentThread; message: CommentMessage }): ReactNode {
  // Where its words are changes as the window narrows or widens (the text reflows): looked at again then.
  const [, setLayout] = useState(0);
  useEffect(() => {
    const again = () => setLayout(n => n + 1);
    window.addEventListener('resize', again);
    const frame = requestAnimationFrame(again);
    return () => {
      window.removeEventListener('resize', again);
      cancelAnimationFrame(frame);
    };
  }, []);
  const picture = message.annotation?.picture;
  const view = annotate.view(thread);
  const moved = view?.kind === 'picture' && view.messageId === message.id;
  const hasThumb = Boolean(picture?.thumb);
  const [thumb, setThumb] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!picture || !hasThumb) return;
    let live = true;
    const key = `${thread.id}/${message.id}`;
    let read = thumbs.get(key);
    if (!read) {
      read = readAsset(thread.id, message.id, 'thumb.webp');
      thumbs.set(key, read);
    }
    void read.then(made => live && setThumb(made));
    return () => {
      live = false;
    };
  }, [thread.id, message.id, Boolean(picture), hasThumb]);
  // The full picture: read while the viewer is open, or always where there is no thumbnail.
  const wantFull = Boolean(picture) && (open || !hasThumb);
  useEffect(() => {
    if (!wantFull) return;
    let live = true;
    let made: string | null = null;
    void readAsset(thread.id, message.id, 'marked.png').then(next => {
      made = next;
      if (live) setFull(next);
      else if (next) URL.revokeObjectURL(next);
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
      setFull(null);
    };
  }, [thread.id, message.id, wantFull]);
  if (!picture || !docComments.capability()?.asset) return null;
  const shown = hasThumb ? thumb : full;
  return (
    <figure data-annotation-picture="" data-message-id={message.id} className="m-0 mt-2 flex flex-col gap-1">
      <button
        ref={opener}
        type="button"
        data-annotation-open=""
        aria-haspopup="dialog"
        className="block cursor-zoom-in overflow-hidden rounded-[6px] bg-chrome-hover p-0 shadow-[inset_0_0_0_1px_var(--color-chrome-ring)] outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent"
        style={{ aspectRatio: `${picture.width} / ${picture.height}`, maxHeight: 160, maxWidth: '100%', width: 'fit-content' }}
        onClick={event => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {shown ? <img src={shown} alt={annotateWord('pictureAlt')} className="block size-full object-contain" draggable={false} /> : <span className="block h-full w-40" />}
      </button>
      {moved ? <figcaption className="text-[12px] text-chrome-muted">{annotateWord('pictureNote')}</figcaption> : null}
      {open ? (
        <PictureViewer
          src={full}
          alt={annotateWord('pictureAlt')}
          title={annotateWord('pictureAlt')}
          onClose={() => {
            setOpen(false);
            // The viewer is the card's child in React's tree: showing it under the pointer "entered" the card, and
            // its leaving says nothing. Unless the pointer is on the card now, its marks stop showing as hovered.
            const card = opener.current?.closest('[data-comment-card]');
            if (annotate.store.getState().shown === thread.id && !card?.matches(':hover')) annotate.setShown(null);
            opener.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </figure>
  );
}
