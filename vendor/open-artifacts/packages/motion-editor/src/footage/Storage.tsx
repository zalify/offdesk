import { uiText } from '../i18n/labels.ts';
import { useRef, useState, type ReactElement } from 'react';
import { Button } from '@openartifactsai/ui';
import { HardDrive } from 'lucide-react';
import { type VideoFileFacts } from '@openartifactsai/motion-export';
import { pickFiles } from '../clips/add-media.ts';
import { useAddVideo, VIDEO_FILE_ACCEPT } from '../clips/add-video.ts';
import { canPickLocal, pickLocalVideos, hasHandle } from './files.ts';
import { preferLocal, setLocal } from './prepare.ts';

export function KeepFiles(): ReactElement | null {
  const input = useRef<HTMLInputElement>(null);
  const choose = (files: File[]): void => {
    if (!files.length) return;
    for (const file of files) setLocal(file, true);
    void pickFiles(files);
  };
  const pick = async (): Promise<void> => {
    if (!canPickLocal()) {
      input.current?.click();
      return;
    }
    try {
      choose(await pickLocalVideos());
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      input.current?.click();
    }
  };
  return (
    <>
      <Button variant="secondary" size="sm" data-pick-local="" onClick={() => void pick()}>
        <HardDrive />
        {uiText('Keep videos on this computer')}
      </Button>
      <input
        ref={input}
        hidden
        aria-label={uiText('Choose local videos')}
        type="file"
        accept={VIDEO_FILE_ACCEPT}
        multiple
        onChange={(e) => {
          choose(Array.from(e.currentTarget.files ?? []));
          e.currentTarget.value = '';
        }}
      />
    </>
  );
}

export function StorageChoice({ file, facts, short = false }: { file: File; facts: VideoFileFacts; short?: boolean }): ReactElement {
  const [keep, setKeep] = useState(() => preferLocal(file, facts));
  const busy = useAddVideo((s) => s.phase === 'preparing' || s.phase === 'saving');
  return (
    <div className="flex flex-col gap-1 text-xs">
      <label className="flex cursor-pointer items-center gap-1.5">
        <input
          type="checkbox"
          disabled={busy}
          checked={keep}
          aria-label={uiText('Keep {0} on this computer', file.name)}
          onChange={(e) => {
            const next = e.currentTarget.checked;
            setLocal(file, next);
            setKeep(next);
          }}
        />
        {keep ? uiText('Keep on this computer') : uiText('Store the selected part with the film')}
      </label>
      {!short && (
        <span className="text-fg-muted">
          {keep
            ? hasHandle(file)
              ? uiText('This film links to the original file. You can share a smaller copy later.')
              : uiText('No upload. You may need to reconnect this file when you reopen the film.')
            : uiText('Only the selected part is uploaded.')}
        </span>
      )}
    </div>
  );
}
export function CurrentStorage(): ReactElement | null {
  const file = useAddVideo((s) => s.file),
    facts = useAddVideo((s) => s.facts);
  return file && facts ? <StorageChoice key={file.name} file={file} facts={facts} /> : null;
}
