import { videoFlags } from '../host/flags.ts';
import { createElement, type ReactElement } from 'react';
import { MenuItem, SwitchInput, chordLabel, onApplePlatform } from '@openartifactsai/ui';
import { ShortcutsSheet } from '@openartifactsai/editor-kit/react';
import { filmComments, useComments } from '../comments/comments.ts';
import { momentLinksOn } from '../review/moment.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { useTitlesOffered } from '../titles/store.ts';
import { MORE_GROUP, registerMoreItem } from '../transport/more.ts';
import { HELP_CHORD, KEYBOARD_SHORTCUTS, helpGroups, setShortcutHelp, sheetGroups, toggleShortcutHelp, useShortcutHelp } from './help.ts';
import { useEditToolsUp } from '../edit-tools/slots.ts';
import { setLetterKeys, useLetterKeys } from './letter-keys.ts';
import { shortcuts, type KeyRegistry } from './registry.ts';
import { SINGLE_KEY_SHORTCUTS } from './words.ts';

/** Where the focus goes as the sheet closes when it was opened from the More menu, whose row is gone by then. */
let fromMenu = false;

export function ShortcutHelp(): ReactElement {
  const open = useShortcutHelp((s) => s.open);
  const singleKeys = useLetterKeys((s) => s.on);
  const edits = useWorking(editingShown);
  const film = useFilm((s) => s.meta !== null);
  const toolsUp = useEditToolsUp((s) => s.up);
  const comments = useComments((s) => s.available) && filmComments.canComment();
  const titles = useTitlesOffered();
  const groups = helpGroups({
    edits,
    comments,
    shuttles: film && !toolsUp,
    link: momentLinksOn(),
    tools: { title: titles, shapes: videoFlags().shapes, split: videoFlags().splitScenes || videoFlags().trimClips, objects: videoFlags().layers, arrange: videoFlags().layers },
  });
  return (
    <ShortcutsSheet
      open={open}
      onOpenChange={setShortcutHelp}
      title={KEYBOARD_SHORTCUTS}
      groups={sheetGroups(groups, singleKeys, (chord) => chordLabel(chord, onApplePlatform()))}
      finalFocus={() => {
        const more = fromMenu ? document.querySelector<HTMLElement>('[data-video-more]') : null;
        fromMenu = false;
        return more ?? true;
      }}
      footer={
        <label className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3 text-[13px]" data-single-keys-switch="">
          <span>{SINGLE_KEY_SHORTCUTS}</span>
          <SwitchInput checked={singleKeys} onChange={setLetterKeys} aria-label={SINGLE_KEY_SHORTCUTS} />
        </label>
      }
    />
  );
}

function HelpRow(): ReactElement {
  return (
    <MenuItem
      keys={HELP_CHORD}
      hintOnly
      onSelect={() => {
        fromMenu = true;
        setShortcutHelp(true);
      }}
    >
      {KEYBOARD_SHORTCUTS}
    </MenuItem>
  );
}

/** ⌘/ opens and closes the sheet from anywhere, a text field included; the More menu ends with its row. */
export function installShortcutHelp(registry: KeyRegistry = shortcuts): () => void {
  const stops = [
    registry.register({ id: 'help', keys: [{ key: '/', mod: true }], label: KEYBOARD_SHORTCUTS, everywhere: true, run: () => toggleShortcutHelp() }),
    registerMoreItem({ id: 'keyboard-shortcuts', group: MORE_GROUP.help, order: 10, render: () => createElement(HelpRow) }),
  ];
  return () => {
    for (const stop of stops) stop();
    setShortcutHelp(false);
  };
}
