/**
 * The words the open tab could not save, at the top of the page: each with what happened, the whole text, Copy and
 * Delete text (which asks first). Past {@link KEPT_SHOWN}, the rest fold under a line that says how many more there are.
 */
import { Button, Dialog } from '@openartifactsai/ui';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useDocs } from '../app/store.ts';
import { KEPT_SHOWN, KEPT_TRAY_WORDS, type KeptWords, deleteKeptWords, useKeptWords } from './kept-words.ts';

const COPIED_MS = 1500;

function CopyButton({ text, textRef }: { text: string; textRef: { current: HTMLElement | null } }): ReactNode {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState('idle'), COPIED_MS);
    } catch {
      // The page may not write the clipboard: select the text for the person to copy.
      const box = textRef.current;
      const selection = box?.ownerDocument.getSelection();
      if (box && selection) {
        const range = box.ownerDocument.createRange();
        range.selectNodeContents(box);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setState('manual');
    }
  };
  return (
    <Button size="sm" variant="secondary" onClick={() => void copy()} data-testid="kept-words-copy">
      {state === 'copied' ? KEPT_TRAY_WORDS.copied : state === 'manual' ? KEPT_TRAY_WORDS.manual : KEPT_TRAY_WORDS.copy}
    </Button>
  );
}

function KeptLine({ item, onDelete }: { item: KeptWords; onDelete: () => void }): ReactNode {
  const label = useId();
  const textRef = useRef<HTMLDivElement | null>(null);
  return (
    <div
      data-testid="kept-words"
      className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-950 shadow-sm dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
    >
      <div className="min-w-0 flex-1">
        <p id={label}>{KEPT_TRAY_WORDS.line}</p>
        <div
          ref={textRef}
          role="group"
          tabIndex={0}
          aria-labelledby={label}
          data-kept-text
          className="mt-1 max-h-[max(30vh,6rem)] overflow-y-auto whitespace-pre-wrap break-words select-text"
        >
          {item.text}
        </div>
      </div>
      <CopyButton text={item.text} textRef={textRef} />
      <Button size="sm" variant="ghost" onClick={onDelete} data-testid="kept-words-delete">
        {KEPT_TRAY_WORDS.delete}
      </Button>
    </div>
  );
}

export function KeptWordsTray(): ReactNode {
  const tab = useDocs(state => state.activeTab);
  const items = useKeptWords(state => state.items);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<number | null>(null);
  const mine = items.filter(item => item.tab === tab);
  if (!mine.length) return null;
  const shown = all ? mine : mine.slice(0, KEPT_SHOWN);
  const folded = mine.length - shown.length;
  return (
    <div role="status" data-testid="kept-words-tray" className="pointer-events-auto flex max-h-[max(50vh,14rem)] w-full max-w-[640px] flex-col gap-2 overflow-y-auto">
      {shown.map(item => (
        <KeptLine key={item.id} item={item} onDelete={() => setAsking(item.id)} />
      ))}
      {folded > 0 ? (
        <div className="flex items-center gap-2 rounded-lg border border-chrome-line bg-chrome px-3 py-2 text-[13px] text-chrome-fg shadow-sm">
          <p className="min-w-0 flex-1" data-testid="kept-words-folded">
            {KEPT_TRAY_WORDS.more(folded)}
          </p>
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            {KEPT_TRAY_WORDS.showAll}
          </Button>
        </div>
      ) : all && mine.length > KEPT_SHOWN ? (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={() => setAll(false)}>
            {KEPT_TRAY_WORDS.showFewer}
          </Button>
        </div>
      ) : null}
      {asking !== null ? (
        <Dialog
          open
          onOpenChange={open => (open ? undefined : setAsking(null))}
          title={KEPT_TRAY_WORDS.deleteTitle}
          description={KEPT_TRAY_WORDS.deleteBody}
          footer={
            <>
              <Button autoFocus onClick={() => setAsking(null)}>
                {KEPT_TRAY_WORDS.cancel}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  deleteKeptWords(asking);
                  setAsking(null);
                }}
              >
                {KEPT_TRAY_WORDS.delete}
              </Button>
            </>
          }
        />
      ) : null}
    </div>
  );
}
