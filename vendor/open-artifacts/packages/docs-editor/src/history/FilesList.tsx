/**
 * The panel's Files: the doc's uploads in two sections, what nothing in the tabs shows first, with deleting those for
 * everyone (one's own, or anyone's for the owner) one file at a time.
 */
import { announce } from '@openartifactsai/editor-kit';
import { ChromeButton, Tip } from '@openartifactsai/editor-kit/react';
import { Button, Dialog, cn, toast } from '@openartifactsai/ui';
import { Braces, FileIcon, FileText, ImageIcon, Sheet, Trash2, Video } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { CallDenied, docClient } from '../app/doc-client.ts';
import { usePeopleNames } from '../app/people.ts';
import { useDocs } from '../app/store.ts';
import {
  type BinState,
  type DeleteTally,
  type DocFile,
  type FileKind,
  type FilesListing,
  FILES_WORDS,
  addedWords,
  binState,
  deleteToasts,
  fileKind,
  fileLine,
  fileSections,
  bulkChoice,
  mayFeedChart,
  nextSettle,
  readListing,
  verdictOf,
} from './doc-files.ts';

/** Refusals that mean this page has no file list at all, rather than a failed read. */
const NOT_HERE = new Set(['unavailable', 'not_granted', 'capability_disabled', 'capability_removed']);

/** How long a delete waits for the page's own writes to land before it gives up on them. */
const SETTLE_WAIT_MS = 10_000;

/** How long the list waits after a change before reading again. */
const REFRESH_MS = 1200;

type Shown = { at: 'loading' } | { at: 'failed'; here: boolean } | ({ at: 'ready' } & FilesListing);

const KIND_ICONS: Record<FileKind, typeof FileIcon> = { image: ImageIcon, video: Video, spreadsheet: Sheet, data: Braces, document: FileText, file: FileIcon };

async function readFiles(): Promise<FilesListing> {
  const answer = await docClient().call({ member: { verb: 'read', object: 'project', payload: { kind: 'files' } } });
  return readListing(answer);
}

async function deleteOne(id: string): Promise<string | null> {
  try {
    await docClient().call({ member: { verb: 'update', object: 'project', payload: { kind: 'delete-file', file: id } } });
    return null;
  } catch (error) {
    return error instanceof CallDenied ? error.reason : 'failed';
  }
}

export function FilesList(): ReactNode {
  const project = useDocs(state => state.project);
  const [shown, setShown] = useState<Shown>({ at: 'loading' });
  const [asking, setAsking] = useState<DocFile[] | null>(null);
  const [progress, setProgress] = useState<{ nth: number; n: number } | null>(null);
  const [, tick] = useState(0);
  const reads = useRef(0);
  const mounted = useRef(true);
  const list = useRef<HTMLDivElement | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const read = useCallback(async () => {
    const call = ++reads.current;
    try {
      const listing = await readFiles();
      if (call === reads.current && mounted.current) setShown({ at: 'ready', ...listing });
    } catch (error) {
      if (call !== reads.current || !mounted.current) return;
      setShown(was => (was.at === 'ready' ? was : { at: 'failed', here: !(error instanceof CallDenied && NOT_HERE.has(error.reason)) }));
    }
  }, []);

  useEffect(() => {
    void read();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void read(), REFRESH_MS);
    };
    const stop = docClient().onShadow(later);
    const unsubscribe = useDocs.subscribe((state, was) => {
      if (state.project !== was.project) later();
    });
    return () => {
      clearTimeout(timer);
      stop();
      unsubscribe();
    };
  }, [read]);

  // A file held back for its first minutes gets its delete button when they are up.
  useEffect(() => {
    if (shown.at !== 'ready') return;
    const next = nextSettle(shown);
    if (next === null) return;
    const timer = setTimeout(() => tick(n => n + 1), Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(timer);
  });

  useEffect(() => {
    if (shown.at === 'loading') announce(FILES_WORDS.loading);
  }, [shown.at]);

  const run = async (chosen: DocFile[]) => {
    const tally: DeleteTally = { deleted: 0, absent: 0, inUse: 0, notYours: 0, stopped: null, total: chosen.length };
    const gone = new Set<string>();
    announce(chosen.length === 1 ? FILES_WORDS.deleting : FILES_WORDS.deletingNth(1, chosen.length));
    for (const [index, file] of chosen.entries()) {
      if (!mounted.current) {
        tally.stopped = 'left';
        break;
      }
      setProgress({ nth: index + 1, n: chosen.length });
      const landed = await Promise.race([
        docClient().settled().then(
          () => true,
          () => false,
        ),
        new Promise<boolean>(resolve => setTimeout(() => resolve(false), SETTLE_WAIT_MS)),
      ]);
      if (!landed) {
        tally.stopped = 'unsaved';
        break;
      }
      if (chosen.length > 1) {
        const fresh = await readFiles().catch(() => null);
        if (!fresh) {
          tally.stopped = 'failed';
          break;
        }
        if (mayFeedChart(file, fresh)) {
          tally.inUse++;
          continue;
        }
      }
      const verdict = verdictOf(await deleteOne(file.id));
      if (verdict === 'deleted') {
        tally.deleted++;
        gone.add(file.id);
      } else if (verdict === 'absent') {
        tally.absent++;
        gone.add(file.id);
      } else if (verdict === 'in_use') tally.inUse++;
      else if (verdict === 'not_uploader') tally.notYours++;
      else {
        tally.stopped = verdict;
        break;
      }
    }
    if (mounted.current) {
      setProgress(null);
      setShown(was => (was.at === 'ready' ? { ...was, files: was.files.filter(file => !gone.has(file.id)) } : was));
      void read();
    }
    for (const said of deleteToasts(tally)) toast.add(said);
  };

  let body: ReactNode;
  let deleteAll: ReactNode = null;
  if (shown.at === 'loading') {
    body = (
      <div aria-hidden="true" data-testid="files-loading" className="flex flex-col gap-4 px-2 py-1.5">
        {[0, 1, 2].map(index => (
          <div key={index} className="flex items-center gap-3">
            <div className="size-10 animate-pulse rounded-md bg-chrome-hover" />
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="h-3 w-1/2 animate-pulse rounded bg-chrome-hover" />
              <div className="h-2.5 w-2/3 animate-pulse rounded bg-chrome-hover" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (shown.at === 'failed') {
    body = (
      <div className="flex flex-col items-start gap-2 px-2 py-1.5" data-testid="files-failed">
        <p role="alert" className="text-xs text-chrome-muted">
          {shown.here ? FILES_WORDS.failed : FILES_WORDS.unavailable}
        </p>
        {shown.here ? (
          <Button size="sm" onClick={() => void read()}>
            Try again
          </Button>
        ) : null}
      </div>
    );
  } else if (shown.files.length === 0) {
    body = (
      <div data-testid="files-empty" className="px-2 py-1.5">
        <p className="text-[13px] font-medium text-chrome-fg">No files</p>
        <p className="mt-1 text-xs text-chrome-muted">{FILES_WORDS.empty}</p>
      </div>
    );
  } else {
    const { notIn, inDoc } = fileSections(shown.files);
    const { ready } = bulkChoice(shown);
    if (progress) {
      deleteAll = (
        <span className="text-xs text-chrome-muted" data-testid="files-deleting">
          {progress.n === 1 ? FILES_WORDS.deleting : FILES_WORDS.deletingNth(progress.nth, progress.n)}
        </span>
      );
    } else if (ready.length > 1) {
      deleteAll = (
        <Button size="sm" data-testid="files-delete-all" onClick={() => setAsking(ready)}>
          {ready.length === notIn.length ? FILES_WORDS.deleteAll : FILES_WORDS.deleteSome(ready.length)}
        </Button>
      );
    }
    const section = (title: string, rows: DocFile[], note?: string, action?: ReactNode) => (
      <section className="mb-7 last:mb-0" data-testid={rows === notIn ? 'files-not-in' : 'files-in'}>
        <div className="flex h-8 items-center justify-between gap-2 px-2">
          <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-chrome-fg">{title}</h3>
          {action}
        </div>
        {note ? <p className="px-2 pb-1.5 text-xs text-chrome-muted">{note}</p> : null}
        <ul className="flex flex-col">
          {rows.map((file, index) => (
            <FileRow key={file.id} file={file} rule={index > 0} bin={binState(file, shown, progress !== null)} onDelete={() => setAsking([file])} />
          ))}
        </ul>
      </section>
    );
    body = (
      <>
        {notIn.length > 0 ? section(FILES_WORDS.notIn, notIn, !shown.edit ? undefined : shown.owner ? FILES_WORDS.othersOpen : FILES_WORDS.onlyYours, deleteAll) : null}
        {inDoc.length > 0 ? section(FILES_WORDS.inDoc, inDoc) : null}
      </>
    );
  }

  const question = () => {
    if (!asking || shown.at !== 'ready') return null;
    if (asking.length === 1) return mayFeedChart(asking[0]!, shown) ? FILES_WORDS.explainData : FILES_WORDS.explainOne;
    return bulkChoice(shown).skippedData ? FILES_WORDS.explainMany + ' ' + FILES_WORDS.exceptData : FILES_WORDS.explainMany;
  };
  return (
    <div ref={list} role="group" aria-label="Files" className="min-h-0 flex-1 overflow-y-auto px-2 pt-4 pb-3" data-testid="files-list">
      {body}
      {asking ? (
        <Dialog
          open
          onOpenChange={open => {
            if (!open) setAsking(null);
          }}
          initialFocus={cancel}
          title={asking.length === 1 ? FILES_WORDS.confirmOne : FILES_WORDS.confirmMany(asking.length)}
          description={question()}
          footer={
            <>
              <Button ref={cancel} onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                data-testid="files-confirm-delete"
                onClick={() => {
                  const chosen = asking;
                  setAsking(null);
                  void run(chosen);
                }}
              >
                {FILES_WORDS.deleteForEveryone}
              </Button>
            </>
          }
        >
          {asking.length > 1 ? (
            <ul tabIndex={0} aria-label={FILES_WORDS.toDelete} data-testid="files-asking" className="mt-3 max-h-68 overflow-y-auto rounded-lg bg-chrome-hover/50 px-1">
              {asking.map((file, index) => (
                <FileRow key={file.id} file={file} rule={index > 0} card />
              ))}
            </ul>
          ) : (
            <div className="mt-3 overflow-hidden rounded-lg bg-chrome-hover/50">
              {fileKind(asking[0]!.contentType) === 'image' ? (
                <>
                  <Thumb file={asking[0]!} size="large" />
                  <div className="flex px-3 py-2.5">
                    <FileWords file={asking[0]!} />
                  </div>
                </>
              ) : (
                <ul className="px-1">
                  <FileRow file={asking[0]!} rule={false} card />
                </ul>
              )}
            </div>
          )}
        </Dialog>
      ) : null}
    </div>
  );
}

function Thumb({ file, size }: { file: DocFile; size: 'row' | 'card' | 'large' }): ReactNode {
  const [broken, setBroken] = useState(false);
  const kind = fileKind(file.contentType);
  const Icon = KIND_ICONS[kind];
  const large = size === 'large';
  return (
    <span aria-hidden="true" className={cn('flex flex-none items-center justify-center text-chrome-muted', large ? 'h-40 w-full bg-chrome-hover' : 'size-10 rounded-md bg-chrome-hover overflow-hidden')}>
      {kind === 'image' && !broken ? (
        <img src={`/_blob/${file.id}`} alt="" onError={() => setBroken(true)} className={cn('size-full', large ? 'object-contain' : 'object-cover')} />
      ) : (
        <Icon className={large ? 'size-8' : 'size-4'} />
      )}
    </span>
  );
}

function FileWords({ file, id }: { file: DocFile; id?: string }): ReactNode {
  const who = usePeopleNames(state => (file.by ? (state.names[file.by] ?? null) : null));
  const added = addedWords(file.addedAt, who);
  return (
    <span id={id} className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-[13px] text-chrome-fg">{fileLine(file)}</span>
      {added ? <span className="sr-only">, </span> : null}
      {added ? <span className="mt-0.5 text-xs text-chrome-muted">{added}</span> : null}
      {file.use === 'deleted-tab' ? <span className="sr-only">, </span> : null}
      {file.use === 'deleted-tab' ? <span className="mt-0.5 text-xs text-chrome-muted">{FILES_WORDS.inDeletedTab}</span> : null}
    </span>
  );
}

function FileRow({ file, rule, card, bin, onDelete }: { file: DocFile; rule: boolean; card?: boolean; bin?: BinState; onDelete?: () => void }): ReactNode {
  const id = useId();
  const reason = bin === 'later' ? FILES_WORDS.tooNew : undefined;
  return (
    <li data-testid="files-row" data-file={file.id} data-use={file.use} className={cn('relative flex items-center gap-3 px-2 py-2.5', rule && 'border-t border-chrome-line')}>
      <Thumb file={file} size={card ? 'card' : 'row'} />
      <FileWords file={file} id={id} />
      {bin !== undefined ? (
        <Tip label={reason ?? FILES_WORDS.deleteForEveryone}>
          <ChromeButton
            square
            className="-me-2"
            aria-label={FILES_WORDS.deleteForEveryone}
            aria-describedby={id}
            aria-description={reason}
            aria-disabled={bin !== 'ready' || undefined}
            data-files-bin={bin}
            data-testid="files-row-delete"
            onClick={() => {
              if (bin === 'ready') onDelete?.();
            }}
          >
            <Trash2 className="size-4" />
          </ChromeButton>
        </Tip>
      ) : null}
    </li>
  );
}
