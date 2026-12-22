/** The bar on a code block: its language, Show / Hide source on a live block, Copy code, and More actions (delete it). */
import { announce } from '@openartifactsai/editor-kit';
import { ChromeButton, ChromeMenu, ChromeMenuItem, Tip } from '@openartifactsai/editor-kit/react';
import { toast } from '@openartifactsai/ui';
import { Check, Copy, Ellipsis, Trash2 } from 'lucide-react';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { FROM_BLOCK_MENU } from '../suggest/whole-blocks.ts';
import { LanguagePicker } from './LanguagePicker.tsx';
import { type LiveKind, findLanguage, languageLabel } from './languages.ts';

/** A code block's More actions menu is asked for with this event on its bar (by the dots beside the block). */
export const CODE_MENU_EVENT = 'doc-code-menu';

/** How long the copy button shows its check. */
const COPIED_MS = 1200;

export interface CodeBarProps {
  view: EditorView;
  getPos(): number | undefined;
  language: string | null;
  detected: string | null;
  live: LiveKind | null;
  /** Whether the source shows (always, for a block that isn't live). */
  sourceShown: boolean;
  /** The source can't be hidden (it is empty, or being edited). */
  sourceLocked: boolean;
  onToggleSource(): void;
  text(): string;
}

function setLanguage(view: EditorView, getPos: () => number | undefined, language: string | null): void {
  const pos = getPos();
  if (pos === undefined) return;
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'codeBlock') return;
  if ((node.attrs.language ?? null) !== language) view.dispatch(view.state.tr.setNodeAttribute(pos, 'language', language));
  announce(`Language set to ${language ? (findLanguage(language)?.label ?? language) : 'auto'}`);
}

/** What a code block's menu deletes it as, and what is said once it is gone: a diagram, a drawn block, or code. */
const DELETE_WORDS: Record<'diagram' | 'live' | 'code', { row: string; done: string }> = {
  diagram: { row: 'Delete diagram', done: 'Diagram deleted' },
  live: { row: 'Delete block', done: 'Block deleted' },
  code: { row: 'Delete code block', done: 'Code block deleted' },
};

function deleteBlock(view: EditorView, getPos: () => number | undefined, done: string): void {
  const pos = getPos();
  const node = pos === undefined ? null : view.state.doc.nodeAt(pos);
  if (pos === undefined || node?.type.name !== 'codeBlock') return;
  const before = view.state.doc;
  view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize).setMeta(FROM_BLOCK_MENU, true).scrollIntoView());
  view.focus();
  if (!view.state.doc.eq(before)) announce(done);
}

export function CodeBar({ view, getPos, language, detected, live, sourceShown, sourceLocked, onToggleSource, text }: CodeBarProps): ReactNode {
  const [copied, setCopied] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const timer = useRef(0);
  const spot = useRef<HTMLSpanElement>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    const bar = spot.current?.closest('.code-block-bar');
    if (!bar) return undefined;
    const open = () => setMoreOpen(true);
    bar.addEventListener(CODE_MENU_EVENT, open);
    return () => bar.removeEventListener(CODE_MENU_EVENT, open);
  }, []);
  const writable = view.editable;
  const deleteWords = DELETE_WORDS[live === 'mermaid' ? 'diagram' : live ? 'live' : 'code'];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      announce('Code copied');
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      const title = live && !sourceShown ? 'Couldn’t copy — open Source, then select the text and press ⌘C (Ctrl+C)' : 'Couldn’t copy — select the code and press ⌘C (Ctrl+C)';
      toast.add({ title, type: 'error' });
    }
  };

  return (
    <>
      <LanguagePicker
        shown={languageLabel(language, detected)}
        language={language}
        disabled={!writable}
        onPick={next => setLanguage(view, getPos, next)}
        onClose={() => {
          if (writable) requestAnimationFrame(() => !view.isDestroyed && view.focus());
        }}
      />
      <span ref={spot} className="flex-1" />
      {live ? (
        <ChromeButton className="h-6 px-1.5 text-[12px] text-chrome-muted" aria-pressed={sourceShown} disabled={sourceLocked} onClick={onToggleSource}>
          {sourceShown ? 'Hide source' : 'Show source'}
        </ChromeButton>
      ) : null}
      <Tip label={copied ? 'Code copied' : 'Copy code'} side="top">
        <ChromeButton square aria-label="Copy code" className="size-6 text-chrome-muted" onClick={() => void copy()}>
          {copied ? <Check className="size-3.5" strokeWidth={2.25} /> : <Copy className="size-3.5" strokeWidth={1.75} />}
        </ChromeButton>
      </Tip>
      {writable ? (
        <ChromeMenu
          align="end"
          open={moreOpen}
          onOpenChange={setMoreOpen}
          tip={{ label: 'More actions' }}
          trigger={
            <ChromeButton square aria-label="More actions" className="size-6 text-chrome-muted">
              <Ellipsis className="size-3.5" strokeWidth={1.75} />
            </ChromeButton>
          }
        >
          <ChromeMenuItem danger icon={<Trash2 className="size-4" />} onSelect={() => deleteBlock(view, getPos, deleteWords.done)}>
            {deleteWords.row}
          </ChromeMenuItem>
        </ChromeMenu>
      ) : null}
    </>
  );
}
