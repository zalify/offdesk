import { uiText } from '../i18n/labels.ts';
import { CopyControls } from './ShareCopies.tsx';
import { useRef, useState, type ReactElement } from 'react';
import { FolderSearch, Link2, Unlink2, Video, X } from 'lucide-react';
import { Button, IconButton, Popover, toast } from '@openartifactsai/ui';
import { askAgain, chooseFolder, disconnect, findFiles, firstUse, useLocalVideos } from '../clips/local-videos.ts';
import { seekTo } from '../engine/actions.ts';
import { canFindFolder, canPickLocal, pickLocalVideos, previewFor } from './files.ts';

export function LinkButtons({ refs, ask }: { refs: string[]; ask: boolean }): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const busy = useLocalVideos((s) => s.busy);
  const pick = async (): Promise<void> => {
    if (!canPickLocal()) {
      input.current?.click();
      return;
    }
    try {
      const files = await pickLocalVideos();
      if (files.length) await findFiles(files, refs);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      input.current?.click();
      toast.add({ title: uiText('Choose the original video files for this session.') });
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ask && (
        <Button size="sm" disabled={busy} onClick={() => void askAgain(refs)}>
          {uiText('Allow access')}
        </Button>
      )}
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void pick()}>
        <Link2 />
        {uiText('Find files')}
      </Button>
      {canFindFolder() && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void chooseFolder(refs)}>
          <FolderSearch />
          {uiText('Choose folder')}
        </Button>
      )}
      <input
        aria-label={uiText('Reconnect original videos')}
        type="file"
        multiple
        accept="video/*,.mov,.m4v,.mkv"
        hidden
        ref={input}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = '';
          if (files.length) void findFiles(files, refs);
        }}
      />
    </div>
  );
}

export function FootageSign(): ReactElement | null {
  const { rows, hidden } = useLocalVideos();
  const away = rows.filter((r) => !['ready', 'opening'].includes(r.status) && !previewFor(r.asset));
  if (hidden || !away.length) return null;
  return (
    <div
      data-footage-sign=""
      className="absolute bottom-3 left-1/2 flex w-max max-w-[96%] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-xl border border-line bg-chrome px-3 py-2 text-xs shadow-lg"
    >
      <span className="inline-flex items-center gap-1.5 font-medium">
        <Video size={15} />
        {away.length === 1 ? uiText('1 local video missing') : uiText('{0} local videos missing', away.length)}
      </span>
      <LinkButtons refs={away.map((r) => r.asset.ref)} ask={away.some((r) => r.status === 'ask')} />
      <IconButton size="sm" label={uiText('Dismiss')} icon={<X />} onClick={() => useLocalVideos.setState({ hidden: true })} />
    </div>
  );
}

export function FootageMenu(): ReactElement | null {
  const rows = useLocalVideos((s) => s.rows);
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  const away = rows.filter((r) => r.status !== 'ready');
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      className="w-[min(345px,calc(100vw-20px))] p-3"
      trigger={
        <button
          type="button"
          data-footage-menu=""
          aria-label={uiText('Local videos')}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-2 text-xs font-medium hover:bg-chrome-hover aria-expanded:bg-chrome-hover"
        >
          <Video size={15} />
          <span className="hidden sm:inline">{uiText('Local videos')}</span>
          {away.length > 0 && <span className="text-amber-600">{away.length}</span>}
        </button>
      }
    >
      <div className="flex flex-col gap-2" data-footage-list="">
        <h3 className="text-sm font-semibold">{uiText('Local videos')}</h3>
        <p className="text-xs text-fg-muted">{uiText('Originals stay on this computer. Match files by their contents, even after a rename.')}</p>
        <ul className="max-h-[min(48dvh,385px)] divide-y divide-line overflow-y-auto">
          {rows.map(({ asset, status }) => {
            const time = firstUse(asset.name);
            const where =
              status === 'ready'
                ? uiText('Original connected')
                : previewFor(asset)
                  ? uiText('Playing a smaller copy')
                  : status === 'ask'
                    ? uiText('Permission needed')
                    : status === 'denied'
                      ? uiText('Access denied')
                      : status === 'moved'
                        ? uiText('File moved or changed')
                        : status === 'opening'
                          ? uiText('Checking\u2026')
                          : uiText('Original missing');
            return (
              <li key={asset.name} className="flex items-center gap-2 py-2 text-xs">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 flex-col gap-0.5 text-left disabled:cursor-default"
                  disabled={time === null}
                  onClick={() => {
                    if (time !== null) seekTo(time);
                    setOpen(false);
                  }}
                >
                  <span className="max-w-full truncate font-medium">{asset.name}</span>
                  <span className="text-fg-muted">{where}</span>
                </button>
                {status === 'ready' && (
                  <IconButton
                    label={uiText('Disconnect {0}', asset.name)}
                    icon={<Unlink2 />}
                    size="sm"
                    onClick={() => void disconnect(asset.ref)}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {away.length > 0 && <LinkButtons refs={away.map((r) => r.asset.ref)} ask={away.some((r) => r.status === 'ask')} />}
        <CopyControls close={() => setOpen(false)} />
      </div>
    </Popover>
  );
}
