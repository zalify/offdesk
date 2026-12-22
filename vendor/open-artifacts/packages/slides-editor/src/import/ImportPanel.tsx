/**
 * Browser PowerPoint / PDF import controls:
 * - Empty-deck drop zone and picker ("Import PowerPoint or PDF")
 * - Keynote refusal modal ("Slides can't import Keynote files")
 * - Interrupted-import resume banner ("Import the rest")
 * - Import summary dialog and toast
 */

import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { FileUp, Upload } from 'lucide-react';
import { Button, Dialog, cn, errorToast, toast } from '@openartifactsai/ui';
import { create } from 'zustand';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { useDeck } from '../state/deck.ts';
import {
  importErrorWords,
  isKeynoteFile,
  runDeckImport,
  type ImportStage,
} from './import-file.ts';
import { DeckImportError } from './import-model.ts';

interface ImportUiState {
  stage: ImportStage | null;
  summaryNotes: string[] | null;
  summaryOpen: boolean;
  setSummary(notes: string[] | null, open?: boolean): void;
  setSummaryOpen(open: boolean): void;
}

export const useImportUi = create<ImportUiState>()((set) => ({
  stage: null,
  summaryNotes: null,
  summaryOpen: false,
  setSummary(summaryNotes, open = false) {
    set({ summaryNotes, summaryOpen: open });
  },
  setSummaryOpen(summaryOpen) {
    set({ summaryOpen });
  },
}));

function stageWords(stage: ImportStage): string {
  if (stage.phase === 'uploading') return uiFormat`Uploading ${stage.done} of ${stage.total}\u2026`;
  if (stage.phase === 'saving') return uiText('Adding slides\u2026');
  return uiText('Reading the file\u2026');
}

export function ImportPanel({ resume = false }: { resume?: boolean }): ReactNode {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const stage = useImportUi(s => s.stage);
  const setStage = (next: ImportStage | null): void => useImportUi.setState({ stage: next });
  const [keynoteOpen, setKeynoteOpen] = useState(false);

  const handleFile = async (file: File): Promise<void> => {
    if (useImportUi.getState().stage || useDeck.getState().readOnly) return;
    if (isKeynoteFile(file)) {
      setKeynoteOpen(true);
      return;
    }
    setStage({ phase: 'reading' });
    try {
      const outcome = await runDeckImport(file, setStage, { resume });
      if (outcome.notes.length > 0) {
        useImportUi.getState().setSummary(outcome.notes, false);
        const first = outcome.notes[0]!;
        const more = outcome.notes.length - 1;
        const summaryMsg =
          more === 0
            ? uiFormat`Import summary: ${first}`
            : uiFormat`Import summary: ${first} (+${more} more)`;
        toast.add({
          title: summaryMsg,
          actionProps: {
            children: uiText('Details'),
            onClick: () => useImportUi.getState().setSummaryOpen(true),
          },
        });
      }
    } catch (err) {
      if (err instanceof DeckImportError) {
        errorToast({ title: importErrorWords(err.why) });
      } else {
        errorToast({ title: uiText('Couldn\u2019t import that file.') });
      }
    } finally {
      setStage(null);
    }
  };

  const pickFile = (): void => {
    inputRef.current?.click();
  };

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pptx,.pdf,.ppt,.key,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleFile(file);
        }}
      />
      {resume ? (
        <Button size="sm" variant="primary" disabled={stage !== null} icon={<Upload className="size-3.5" />} onClick={pickFile}>
          {stage ? stageWords(stage) : uiText('Import the rest')}
        </Button>
      ) : (
        <div
          data-open-artifacts-import=""
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'mt-2 flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-4 text-center transition-colors',
            dragging ? 'border-chrome-accent bg-chrome-accent/5' : 'border-chrome-sep bg-surface/40',
          )}
        >
          {stage ? (
            <p className="text-xs text-chrome-muted" role="status">
              {stageWords(stage)}
            </p>
          ) : (
            <Button size="sm" variant="ghost" icon={<FileUp className="size-4" />} onClick={pickFile}>
              {uiText('Import PowerPoint or PDF')}
            </Button>
          )}
        </div>
      )}

      <Dialog
        open={keynoteOpen}
        onOpenChange={setKeynoteOpen}
        title={uiText('Slides can\u2019t import Keynote files')}
        description={uiText('In Keynote on Mac, choose File > Export To > PowerPoint, then import the new file.')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setKeynoteOpen(false)}>
              {uiText('Cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setKeynoteOpen(false);
                pickFile();
              }}
            >
              {uiText('Choose PowerPoint file')}
            </Button>
          </>
        }
      >
        <div />
      </Dialog>
    </>
  );
}

export function ImportSummaryDialog(): ReactNode {
  const notes = useImportUi((s) => s.summaryNotes);
  const open = useImportUi((s) => s.summaryOpen);
  if (!open || !notes) return null;
  return (
    <Dialog
      open
      onOpenChange={(next) => useImportUi.getState().setSummaryOpen(next)}
      title={uiText('Import summary')}
      className="w-[min(32rem,calc(100vw-2rem))]"
      footer={
        <Button variant="primary" onClick={() => useImportUi.getState().setSummaryOpen(false)}>
          {uiText('Done')}
        </Button>
      }
    >
      <ul className="flex max-h-[55vh] list-disc flex-col gap-1.5 overflow-y-auto pl-5 text-xs break-words text-fg">
        {notes.map((note, idx) => (
          <li key={idx}>{note}</li>
        ))}
      </ul>
    </Dialog>
  );
}
