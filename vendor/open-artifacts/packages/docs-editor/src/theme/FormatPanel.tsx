/**
 * Contextual Format inspector panel: reflects the current text/paragraph/table selection and lets the editor
 * adjust typography, colors, spacing, alignment, lists, and table layout without leaving the page.
 */
import { DOC_FONTS, isDocFont } from '@openartifactsai/docs-core';
import { Button, cn, isComposingKey } from '@openartifactsai/ui';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Code,
  Eraser,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListOrdered,
  ListTodo,
  Strikethrough,
  Underline,
} from 'lucide-react';
import type { Command } from 'prosemirror-state';
import type { ReactNode } from 'react';
import {
  type BlockStyle,
  clearFormatting,
  indent,
  outdent,
  setBlockStyle,
  setHighlight,
  setTextColor,
  setValueMark,
  toggleBold,
  toggleCode,
  toggleItalic,
  toggleList,
  toggleStrike,
  toggleUnderline,
} from '../editor/commands.ts';
import { readFormat, runOnEditor, useEditor } from '../editor/format.ts';
import { DEFAULT_TEXT_ROW, HIGHLIGHT_ROWS, TEXT_COLOR_ROWS } from '../selbar/colors.ts';
import { schema } from '../editor/schema.ts';
import { alignCommand, paragraphIndentCommand, sizeCommand, spacingCommand, WHILE_SUGGESTING } from '../editor/style-keys.ts';
import { alignAt, canIndentParagraphs, canOutdentParagraphs, lineSpacingAt, shownSize, toggleBlockNumbered, typedSize } from '../editor/text-styles.ts';
import { fontName } from '../page/font-lists.ts';
import { useProposedEdits } from '../suggest/mode.ts';
import { openRightPanel } from './store.ts';

const run = (command: Command) => () => void runOnEditor(command);

const BLOCK_STYLE_OPTIONS: ReadonlyArray<{ value: BlockStyle; label: string }> = [
  { value: 'paragraph', label: 'Normal text' },
  { value: 'h1', label: 'Heading 1' },
  { value: 'h2', label: 'Heading 2' },
  { value: 'h3', label: 'Heading 3' },
  { value: 'h4', label: 'Heading 4' },
  { value: 'h5', label: 'Heading 5' },
  { value: 'h6', label: 'Heading 6' },
  { value: 'code', label: 'Code block' },
];

const LINE_SPACINGS = [
  { value: 115, label: '1.15' },
  { value: 150, label: '1.5' },
  { value: 175, label: '1.75' },
  { value: 200, label: '2.0' },
];

export function FormatPanel(): ReactNode {
  const editorState = useEditor(state => state.state);
  const view = useEditor(state => state.view);
  const proposing = useProposedEdits();

  if (!editorState || !view) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-[13px] text-chrome-muted" data-testid="doc-format-empty">
        <p>Click in the text to format it</p>
        <Button size="sm" variant="secondary" onClick={() => openRightPanel('theme')}>
          Open Theme
        </Button>
      </div>
    );
  }

  const format = readFormat(editorState);
  const parent = editorState.selection.$from.parent;
  const align = alignAt(editorState);
  const lineSpacing = lineSpacingAt(editorState);
  const heading = typeof parent.attrs.heading === 'number' && parent.attrs.heading > 0 ? parent.attrs.heading : 0;
  const numbered = parent.attrs.numbered === 1;

  const size = shownSize(view);
  const canStyleText = !proposing && !format.media && !format.inCode;
  const moveIn = format.list ? indent : paragraphIndentCommand(1);
  const moveOut = format.list ? outdent : paragraphIndentCommand(-1);
  const mayIndent = format.list ? indent(editorState) : !proposing && canIndentParagraphs(editorState);
  const mayOutdent = format.list ? outdent(editorState) : !proposing && canOutdentParagraphs(editorState);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3 text-[13px]" data-testid="doc-format-panel">
      <section className="flex flex-col gap-2">
        <div className="text-[11px] font-medium uppercase tracking-wide text-chrome-muted">Text</div>
        <select
          aria-label="Text style"
          value={format.block ?? 'paragraph'}
          onChange={event => void runOnEditor(setBlockStyle(event.target.value as BlockStyle))}
          className="h-8 rounded-[8px] border border-chrome-line bg-chrome-field px-2 text-[13px] text-chrome-fg"
        >
          {BLOCK_STYLE_OPTIONS.map(opt => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Font"
            title={proposing ? WHILE_SUGGESTING.font : undefined}
            className="h-8 min-w-0 flex-1 rounded-[8px] border border-chrome-line bg-chrome-field px-2 disabled:opacity-50"
            disabled={!canStyleText}
            value={format.font ?? ''}
            onChange={event => {
              const font = event.currentTarget.value;
              runOnEditor(setValueMark(schema.marks.fontFamily!, isDocFont(font) ? { font } : null));
            }}
          >
            <option value="">Default font</option>
            {DOC_FONTS.map(font => <option key={font} value={font}>{fontName(font)}</option>)}
          </select>
          <label className="flex h-8 items-center gap-1 rounded-[8px] border border-chrome-line bg-chrome-field px-2 text-[12px]">
            <input
              key={size}
              aria-label="Font size"
              title={proposing ? WHILE_SUGGESTING.size : undefined}
              className="w-9 bg-transparent text-right tabular-nums disabled:opacity-50"
              inputMode="decimal"
              defaultValue={size}
              disabled={!canStyleText}
              onBlur={event => {
                const field = event.currentTarget;
                const next = field.value.trim() ? typedSize(field.value) : null;
                if (next === null && field.value.trim()) field.value = String(size);
                else if (next !== size) runOnEditor(sizeCommand(next));
              }}
              onKeyDown={event => {
                if (isComposingKey(event.nativeEvent) || !['Escape', 'Enter'].includes(event.key)) return;
                event.preventDefault();
                if (event.key === 'Escape') event.currentTarget.value = String(size);
                event.currentTarget.blur();
              }}
            />
            <span className="text-chrome-muted">pt</span>
          </label>
        </div>

        {heading > 0 ? (
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-chrome-line px-2.5 py-1.5 text-[12px]">
            <span>Number heading</span>
            <input
              type="checkbox"
              checked={numbered}
              onChange={() => void runOnEditor(toggleBlockNumbered)}
              className="size-3.5 accent-[var(--doc-accent)]"
            />
          </label>
        ) : null}

        <div className="grid grid-cols-5 gap-1" role="group" aria-label="Text marks">
          {([
            ['Bold', format.bold, Bold, toggleBold],
            ['Italic', format.italic, Italic, toggleItalic],
            ['Underline', format.underline, Underline, toggleUnderline],
            ['Strikethrough', format.strike, Strikethrough, toggleStrike],
            ['Code', format.code, Code, toggleCode],
          ] as const).map(([label, pressed, Icon, command]) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-pressed={pressed}
              onClick={run(command)}
              className={cn(
                'flex h-8 items-center justify-center rounded-[8px] border transition-colors disabled:opacity-50',
                pressed ? 'border-chrome-accent bg-chrome-pressed text-chrome-pressed-fg' : 'border-chrome-line text-chrome-fg hover:bg-chrome-hover',
              )}
            >
              <Icon className="size-4" strokeWidth={1.75} />
            </button>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-2 border-t border-chrome-line pt-3">
        <div className="text-[11px] font-medium uppercase tracking-wide text-chrome-muted">Color</div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Text color swatches">
          <button
            type="button"
            aria-label={DEFAULT_TEXT_ROW.label}
            aria-pressed={format.textColor === null}
            onClick={run(setTextColor(null))}
            className={cn(
              'flex size-6 items-center justify-center rounded-full border text-[11px] font-semibold',
              format.textColor === null ? 'border-chrome-accent ring-1 ring-chrome-accent' : 'border-chrome-line',
            )}
          >
            A
          </button>
          {TEXT_COLOR_ROWS.map(row => (
            <button
              key={row.key}
              type="button"
              aria-label={row.label}
              aria-pressed={format.textColor === row.key}
              onClick={run(setTextColor(row.key))}
              className={cn(
                'flex size-6 items-center justify-center rounded-full border text-[11px] font-semibold',
                format.textColor === row.key ? 'border-chrome-accent ring-1 ring-chrome-accent' : 'border-chrome-line',
              )}
              style={{ color: `var(--doc-text-${row.key})` }}
            >
              A
            </button>
          ))}
        </div>

        <div className="mt-1 text-[11px] text-chrome-muted">Highlight</div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Highlight color swatches">
          <button
            type="button"
            aria-label="No highlight"
            aria-pressed={format.highlightColor === null}
            onClick={run(setHighlight(null))}
            className={cn(
              'flex size-6 items-center justify-center rounded-[6px] border text-[10px] text-chrome-muted',
              format.highlightColor === null ? 'border-chrome-accent ring-1 ring-chrome-accent' : 'border-chrome-line',
            )}
          >
            /
          </button>
          {HIGHLIGHT_ROWS.map(row => (
            <button
              key={row.key}
              type="button"
              aria-label={`${row.label} highlight`}
              aria-pressed={format.highlightColor === row.key}
              onClick={run(setHighlight(row.key))}
              className={cn(
                'size-6 rounded-[6px] border',
                format.highlightColor === row.key ? 'border-chrome-accent ring-1 ring-chrome-accent' : 'border-chrome-line',
              )}
              style={{ background: row.key === 'yellow' ? 'var(--doc-mark)' : `var(--doc-mark-${row.key})` }}
            />
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-2 border-t border-chrome-line pt-3">
        <div className="text-[11px] font-medium uppercase tracking-wide text-chrome-muted">Paragraph</div>
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Alignment">
          {([
            ['left', 'Align left', AlignLeft],
            ['center', 'Align center', AlignCenter],
            ['right', 'Align right', AlignRight],
            ['justify', 'Justify', AlignJustify],
          ] as const).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-label={label}
              aria-pressed={align === value}
              disabled={proposing}
              title={proposing ? WHILE_SUGGESTING.alignOrIndent : undefined}
              onClick={run(alignCommand(value))}
              className={cn(
                'flex h-8 items-center justify-center rounded-[8px] border transition-colors disabled:opacity-50',
                align === value ? 'border-chrome-accent bg-chrome-pressed text-chrome-pressed-fg' : 'border-chrome-line text-chrome-fg hover:bg-chrome-hover',
              )}
            >
              <Icon className="size-4" strokeWidth={1.75} />
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-chrome-muted">Line spacing</span>
          <div className="flex gap-1">
            {LINE_SPACINGS.map(opt => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={lineSpacing === opt.value}
                disabled={proposing}
                title={proposing ? WHILE_SUGGESTING.spacing : undefined}
                onClick={run(spacingCommand(opt.value))}
                className={cn(
                  'rounded-[6px] border px-2 py-0.5 text-[11px] tabular-nums disabled:opacity-50',
                  lineSpacing === opt.value ? 'border-chrome-accent bg-chrome-pressed text-chrome-pressed-fg' : 'border-chrome-line text-chrome-fg hover:bg-chrome-hover',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-5 gap-1" role="group" aria-label="Lists and indent">
          {([
            ['Bulleted list', format.list === 'bullet', List, toggleList('bullet')],
            ['Numbered list', format.list === 'ordered', ListOrdered, toggleList('ordered')],
            ['Checklist', format.list === 'check', ListTodo, toggleList('check')],
            ['Decrease indent', false, IndentDecrease, moveOut, !mayOutdent],
            ['Increase indent', false, IndentIncrease, moveIn, !mayIndent],
          ] as const).map(([label, pressed, Icon, command, disabled]) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-pressed={pressed}
              disabled={disabled}
              title={disabled && proposing ? WHILE_SUGGESTING.indent : undefined}
              onClick={run(command)}
              className={cn(
                'flex h-8 items-center justify-center rounded-[8px] border transition-colors disabled:opacity-50',
                pressed ? 'border-chrome-accent bg-chrome-pressed text-chrome-pressed-fg' : 'border-chrome-line text-chrome-fg hover:bg-chrome-hover',
              )}
            >
              <Icon className="size-4" strokeWidth={1.75} />
            </button>
          ))}
        </div>

        <Button size="sm" variant="secondary" disabled={proposing} onClick={run(clearFormatting)} className="mt-1 self-start">
          <Eraser className="size-3.5" />
          Clear formatting
        </Button>
      </section>
    </div>
  );
}
