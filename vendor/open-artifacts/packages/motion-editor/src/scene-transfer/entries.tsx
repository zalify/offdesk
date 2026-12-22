import { uiText } from '../i18n/labels.ts';
import { ClipboardPaste, Copy, CopyPlus, Trash2 } from 'lucide-react';
import { MenuItem } from '@openartifactsai/ui';
import { shortcuts } from '../keyboard/registry.ts';
import { useFilm } from '../stores/film.ts';
import { registerSceneMenuItem, type SceneMenuContext } from '../timeline/scene-menu.ts';
import { aCopy, copy, duplicate, pasteAt, remove, selection, transferable, watchTransfers } from './commands.ts';

function TransferItems({ span }: SceneMenuContext) {
  const part = useFilm((s) => s.clock?.parts[span.index]);
  const removable = useFilm((s) => (s.clock?.parts.length ?? 0) > 1 && aCopy(s.film, span.key));
  if (!part?.key) return null;
  const ready = transferable(part);
  return (
    <>
      <MenuItem disabled={!ready} icon={<Copy className="size-4" />} onSelect={() => void copy(part)}>
        {uiText('Copy scene')}
      </MenuItem>
      <MenuItem icon={<ClipboardPaste className="size-4" />} onSelect={() => void pasteAt(part)}>
        {uiText('Paste scene after')}
      </MenuItem>
      <MenuItem disabled={!ready} icon={<CopyPlus className="size-4" />} onSelect={() => void duplicate(part)}>
        {uiText('Duplicate scene')}
      </MenuItem>
      {removable ? (
        <MenuItem icon={<Trash2 className="size-4" />} onSelect={() => remove(part)}>
          {uiText('Remove pasted scene')}
        </MenuItem>
      ) : null}
    </>
  );
}

export function installTransfers() {
  const stops = [
    watchTransfers(),
    registerSceneMenuItem({ id: 'transfer', order: 38, writes: true, render: (context) => <TransferItems {...context} /> }),
    shortcuts.register({
      id: 'duplicate-scene',
      keys: [{ mod: true, key: 'd' }],
      label: uiText('Duplicate scene'),
      when: () => !!selection(),
      run: () => {
        const part = selection();
        if (part) void duplicate(part);
      },
    }),
  ];
  return () => stops.forEach((stop) => stop());
}
