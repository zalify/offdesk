/** The dialog that adds a YouTube video by its link, or changes the link of one in the doc. */
import { youtubeLinkOf } from '@openartifactsai/docs-core';
import { Button, cn, Dialog, isComposingKey, TextInput } from '@openartifactsai/ui';
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { currentView } from '../editor/format.ts';
import { getImages, setImages, useImages } from './store.ts';
import { addVideoLink, changeVideoLink, LINK_WORDS, refusalWords } from './video-link.ts';
import { lookUpVideo } from './video-title.ts';

const HINT = 'Paste a link from YouTube. The video has to be open to anyone with the link.';

export function VideoLinkDialog(): ReactNode {
  const open = useImages(state => state.link);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const looking = useRef<AbortController | null>(null);

  useEffect(() => {
    setText(open?.url ?? '');
    setProblem(null);
    setBusy(false);
    return () => looking.current?.abort();
  }, [open]);

  const changing = !!open?.target;
  const close = () => {
    setImages({ link: null });
    currentView()?.focus();
  };
  const refuse = (words: string) => {
    setProblem(words);
    field.current?.focus();
    field.current?.select();
  };
  const submit = async () => {
    if (!open || busy) return;
    const link = youtubeLinkOf(text);
    if (!link) return refuse(changing ? LINK_WORDS.change : LINK_WORDS.add);
    if (changing && link.url === open.url) return close();
    const now = new AbortController();
    looking.current = now;
    setBusy(true);
    setProblem(null);
    const lookup = await lookUpVideo(link.url, now.signal);
    // Closed, or opened for another video, while YouTube was asked.
    if (now.signal.aborted || getImages().link !== open) return;
    setBusy(false);
    const refused = refusalWords(lookup, changing);
    if (refused) return refuse(refused);
    const title = lookup && 'title' in lookup ? lookup.title : '';
    if (open.target && !changeVideoLink(open.target, link.url, title)) return refuse(LINK_WORDS.gone);
    setImages({ link: null });
    if (!open.target) addVideoLink(open.tab, link.url, title);
  };
  const key = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || isComposingKey(event.nativeEvent)) return;
    event.preventDefault();
    void submit();
  };

  return (
    <Dialog
      open={!!open}
      onOpenChange={next => (next ? undefined : close())}
      title={changing ? 'Change video link' : 'Embed a video'}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void submit()}>
            {changing ? 'Change link' : 'Add video'}
          </Button>
        </>
      }
    >
      <TextInput
        ref={field}
        autoFocus
        type="url"
        inputMode="url"
        value={text}
        placeholder="https://…"
        aria-label="Video link"
        aria-invalid={!!problem}
        aria-describedby="doc-video-link-hint"
        className={cn('h-8', problem && 'border-danger focus:border-danger')}
        onChange={event => {
          setText(event.target.value);
          setProblem(null);
        }}
        onKeyDown={key}
      />
      <div id="doc-video-link-hint" className={cn('mt-1.5 min-h-8 text-xs', problem ? 'text-danger' : 'text-fg-muted')} aria-live="polite">
        {problem ?? HINT}
      </div>
    </Dialog>
  );
}
