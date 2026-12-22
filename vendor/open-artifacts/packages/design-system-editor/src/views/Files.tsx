/**
 * Files: every file of the project as a tree, with a text editor for the
 * files people write, a read-only view of the generated ones, image
 * previews, and the checks of the whole system.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { AlertCircle, AlertTriangle, ChevronRight, Copy, Download, FileIcon, FileText, Folder, Info, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { checkDesignSystem, isAuthoredTokenFile, type SystemDiagnostic } from '@openartifactsai/design-system-core';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import { Button, ConfirmDialog, IconButton, MenuItem, MenuSeparator, cn } from '@openartifactsai/ui';
import { useExportAllowed, useStillPicture } from '@openartifactsai/editor-kit/react';
import { isSavedMessage } from '@openartifactsai/runtime';
import { maybeSession } from '../services/session.ts';
import { copyText, downloadFile } from '../services/downloads.ts';
import { useFiles } from '../state/files.ts';
import { useModel } from '../state/model.ts';
import { useView } from '../state/view.ts';
import { fileSource, readSource, useFileSource, useMediaUrl, type FileSource } from '../services/file-source.ts';
import { editText } from '../services/edit.ts';
import { deleteFiles, ensureLoaded, finishEditingFile, isGenerated, isTextPath } from '../services/sync.ts';
import { announceDeletedFiles } from '../services/announce.ts';
import { useTransfer } from '../services/transfer.ts';

import { rowMenu, type Point } from './row-menu.ts';
import { ContextMenu, PageHeader, counted } from './common.tsx';
import { titleWhenCut } from '../lib/cut-title.ts';
import { serializeAnchor } from '../lib/comment-anchors.ts';
import { firstFileBeside } from '../lib/file-list.ts';

/** What the tree's rows do: select (with ⌘/Ctrl or Shift, several) and open a context menu. */
interface TreeActions {
  marked: ReadonlySet<string>;
  onClickFile(path: string, event: MouseEvent): void;
  onMenu(at: Point, target: { kind: 'file' | 'dir'; path: string }): void;
}

/** A folder of the tree. */
interface Dir {
  name: string;
  path: string;
  dirs: Dir[];
  files: string[];
}

/** Builds the tree from flat paths. */
function buildTree(paths: readonly string[]): Dir {
  const root: Dir = { name: '', path: '', dirs: [], files: [] };
  for (const path of [...paths].sort()) {
    const parts = path.split('/');
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      const sub = `${dir.path}${part}/`;
      let next = dir.dirs.find((d) => d.path === sub);
      if (!next) {
        next = { name: part, path: sub, dirs: [], files: [] };
        dir.dirs.push(next);
      }
      dir = next;
    }
    dir.files.push(path);
  }
  return root;
}

function TreeDir({ dir, depth, selected, problems, actions }: { dir: Dir; depth: number; selected: string | null; problems: ReadonlyMap<string, SystemDiagnostic['level']>; actions: TreeActions }) {
  // Folders start open near the top, and around the selected file.
  const [open, setOpen] = useState(depth < 1 || (selected?.startsWith(dir.path) ?? false));
  useEffect(() => {
    if (selected?.startsWith(dir.path)) setOpen(true);
  }, [selected, dir.path]);
  return (
    <div>
      {dir.name ? (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          {...rowMenu((at) => actions.onMenu(at, { kind: 'dir', path: dir.path }))}
          className="flex h-6 w-full items-center gap-1 rounded px-1 text-left text-[12px] text-fg-muted hover:bg-hover"
          style={{ paddingLeft: depth * 12 - 8 }}
        >
          <ChevronRight className={cn('size-3 shrink-0 transition-transform', open && 'rotate-90')} />
          <Folder className="size-3.5 shrink-0" />
          <span className="truncate">{dir.name}</span>
        </button>
      ) : null}
      {open || !dir.name ? (
        <>
          {dir.dirs.map((sub) => (
            <TreeDir key={sub.path} dir={sub} depth={depth + 1} selected={selected} problems={problems} actions={actions} />
          ))}
          {dir.files.map((path) => {
            const level = problems.get(path);
            return (
              <button
                key={path}
                type="button"
                onClick={(event) => actions.onClickFile(path, event)}
                {...rowMenu((at) => actions.onMenu(at, { kind: 'file', path }))}
                aria-pressed={actions.marked.has(path) || undefined}
                className={cn(
                  'flex h-6 w-full items-center gap-1.5 rounded px-1 text-left text-[12px] hover:bg-hover',
                  actions.marked.has(path) ? 'bg-accent/15 text-fg ring-1 ring-inset ring-accent/40' : selected === path ? 'bg-accent-soft text-fg' : 'text-fg-muted',
                )}
                style={{ paddingLeft: depth * 12 + 6 }}
              >
                {isTextPath(path) ? <FileText className="size-3.5 shrink-0" /> : <FileIcon className="size-3.5 shrink-0" />}
                <span onPointerEnter={(event) => titleWhenCut(event.currentTarget)} className={cn('min-w-0 flex-1 truncate', isGenerated(path) && 'italic')}>{path.slice(dir.path.length)}</span>
                {level ? <span className={cn('size-1.5 shrink-0 rounded-full', level === 'error' ? 'bg-danger' : 'bg-warning')} /> : null}
              </button>
            );
          })}
        </>
      ) : null}
    </div>
  );
}

/** The editor of one text file. Commits on blur or ⌘S. */
function TextEditor({ path, text, readOnly }: { path: string; text: string; readOnly: boolean }) {
  useEffect(() => () => finishEditingFile(path), [path, readOnly]);
  return (
    <textarea
      value={text}
      readOnly={readOnly}
      spellCheck={false}
      onChange={(event) => {
        if (readOnly) return;
        useTransfer.setState({ editingFile: path });
        editText(path, event.target.value, `file:${path}`);
      }}
      onBlur={() => finishEditingFile(path)}
      aria-label={path}
      className="h-[calc(100vh-220px)] min-h-80 w-full resize-none rounded-lg border border-line bg-surface p-3 font-mono text-[12px] leading-5 text-fg outline-none focus:border-accent"
    />
  );
}

/** Inspect a saved message on demand, without loading an unbounded attachment in the viewer. */
function BinaryFile({ path, source, size }: { path: string; source: FileSource; size?: number }) {
  const [mail, setMail] = useState(false);
  useEffect(() => {
    const name = path.split('/').pop()!;
    if ((name.includes('.') && !/\.(msg|bin|dat)$/i.test(name)) || !size || size > 25 * 1024 * 1024) return;
    let current = true;
    void readSource(source).then((file) => file.arrayBuffer()).then((bytes) => {
      if (current) setMail(isSavedMessage(new Uint8Array(bytes)));
    }).catch(() => {});
    return () => { current = false; };
  }, [source, path, size]);
  return <p className="text-[13px] text-fg-subtle">{mail ? uiText('Saved email message.') : uiText('A binary file.')} {typeof source === 'string' ? uiText('Use Open raw to download it.') : null}</p>;
}

function FileMedia({ path, source, revision }: { path: string; source: FileSource; revision?: string }) {
  const url = useMediaUrl(source, revision);
  const picture = useStillPicture(url, /\.svg$/i.test(path), { poster: true, revision });
  if (/\.(mp4|webm|ogv|mov)$/i.test(path)) return url ? <video src={url} controls preload="metadata" className="max-h-[60vh] max-w-full" /> : null;
  return picture ? <img src={picture} alt={path} className="max-h-[60vh] max-w-full rounded-lg border border-line" /> : null;
}

function FileView({ path }: { path: string }) {
  const canDownload = useExportAllowed(maybeSession()?.downloads);
  const text = useFiles((s) => s.texts[path]);
  const stored = useFiles((s) => s.listing[path]);
  const upload = useModel().uploads.get(path);
  const entry = stored ?? upload;
  const source = useFileSource(path, upload?.blob)!;
  const reading = useFiles((s) => s.reading[path] ?? false);
  const editable = !useFiles((s) => s.readOnly);
  const textual = !upload && isTextPath(path);
  const conflict = useFiles((s) => s.conflicts.find((c) => c.path === path && !c.recovered));
  useEffect(() => {
    if (textual && text === undefined) void ensureLoaded(path);
  }, [path, stored, text, textual]);

  if (!entry && text === undefined) return <p className="text-[13px] text-fg-subtle">{uiFormat`${path} no longer exists.`}</p>;
  const generated = isGenerated(path);
  const authored = isAuthoredTokenFile(path, text);
  return (
    <div className="min-w-0" data-comment-item={serializeAnchor({ kind: 'file', name: path })}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 basis-28 truncate font-mono text-[13px] text-fg">{path}</h2>
        {entry ? <span className="text-[11px] text-fg-subtle">{uiFormat`${entry.size.toLocaleString(document.documentElement.lang || undefined)} bytes`}</span> : <span className="text-[11px] text-warning">{uiText('not saved yet')}</span>}
        {entry && typeof source === 'string' ? (
          <Button size="sm" variant="ghost" onClick={() => window.open(source, '_blank', 'noopener')}>
            {uiText('Open raw')}
          </Button>
        ) : null}
        {entry ? <IconButton disabled={!canDownload} size="sm" label={uiText('Download')} icon={<Download className="size-3.5" />} onClick={() => void downloadFile(source, path.split('/').pop()!)} /> : null}
        <IconButton size="sm" label={uiText('Copy path')} icon={<Copy className="size-3.5" />} onClick={() => void copyText(path, uiText('the path'))} />
      </div>
      {conflict ? (
        <p className="mb-2 text-[12px] text-warning">
          {conflict.theirs === null ? uiText('This file was deleted elsewhere. Choose what to keep at the top of the page.')
            : uiText('This file changed elsewhere. Choose what to keep at the top of the page.')}
        </p>
      ) : null}
      {generated ? (
        <p className="mb-2 text-[12px] text-fg-muted">{authored
          ? uiText('This file has no generated header. Changes to tokens will leave it untouched.')
          : uiText('Generated by this page on every save from tokens.json, the index and the components. Edit those instead.')}</p>
      ) : null}
      {path === 'README.md' ? <p className="mb-2 text-[12px] text-fg-muted">{uiText('The usage block at the end is written by the page on save and is not shown here.')}</p> : null}
      {textual ? (
        typeof text === 'string' ? (
          <TextEditor path={path} text={text} readOnly={!editable || generated} />
        ) : (
          <div className="flex items-center gap-2 text-[13px] text-fg-subtle">
            <span>{reading ? uiText('Reading\u2026') : uiText('Not loaded.')}</span>
            {!reading && stored ? <Button size="sm" onClick={() => void ensureLoaded(path)}>{uiText('Retry')}</Button> : null}
          </div>
        )
      ) : /\.(mp4|webm|ogv|mov|png|jpe?g|gif|webp|avif|ico|bmp|svg)$/i.test(path) ? (
        <FileMedia path={path} source={source} revision={stored?.hash} />
      ) : (
        <BinaryFile key={stored?.hash ?? upload?.blob ?? path} path={path} source={source} size={entry?.size} />
      )}
    </div>
  );
}

function Diagnostics({ list }: { list: SystemDiagnostic[] }) {
  if (!list.length) return <p className="text-[12px] text-success">{uiText('No problems found.')}</p>;
  return (
    <ul className="flex flex-col gap-1">
      {list.map((item, index) => (
        <li key={index} className="flex items-start gap-2 text-[12px]">
          {item.level === 'error' ? (
            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-danger" />
          ) : item.level === 'warning' ? (
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
          ) : (
            <Info className="mt-0.5 size-3.5 shrink-0 text-fg-subtle" />
          )}
          <button type="button" className="max-w-1/2 shrink-0 text-left font-mono text-fg hover:underline" onClick={() => useView.getState().openFile(item.file)}>
            {item.file}
          </button>
          <span className="text-fg-muted">{item.message}</span>
        </li>
      ))}
    </ul>
  );
}

export function Files() {
  const canDownload = useExportAllowed(maybeSession()?.downloads);
  const listing = useFiles((s) => s.listing);
  const texts = useFiles((s) => s.texts);
  const { files, uploads } = useModel();
  const selected = useView((s) => s.file);
  const paths = useMemo(() => {
    const all = new Set([...Object.keys(listing), ...uploads.keys()]);
    for (const [path, text] of Object.entries(texts)) {
      if (text === null) all.delete(path);
      else all.add(path);
    }
    return [...all];
  }, [listing, texts, uploads]);
  const tree = useMemo(() => buildTree(paths), [paths]);
  const sorted = useMemo(() => [...paths].sort(), [paths]);
  const editable = !useFiles((s) => s.readOnly);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; kind: 'file' | 'dir'; path: string } | null>(null);
  const [doomed, setDoomed] = useState<string[] | null>(null);
  // Shown a path that is no file (a folder, a file that went away), the first file of its folder is opened instead.
  const [revealed, setRevealed] = useState<string | null>(null);
  useEffect(() => {
    if (!selected || selected === revealed || !paths.length) return;
    setRevealed(selected);
    if (paths.includes(selected)) return;
    const first = firstFileBeside(paths, selected);
    if (first) useView.getState().openFile(first);
  }, [selected, revealed, paths]);
  // Marks of files that went away drop out.
  useEffect(() => {
    setMarked((current) => {
      const next = new Set([...current].filter((path) => paths.includes(path)));
      return next.size === current.size ? current : next;
    });
  }, [paths]);
  const deletable = (list: readonly string[]): string[] => list.filter((path) => path !== 'design-system.json' && !uploads.has(path) && !isGenerated(path));
  const actions: TreeActions = {
    marked,
    onClickFile(path, event) {
      if (event.metaKey || event.ctrlKey) {
        const next = new Set(marked);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        // The open file joins the selection on the first ⌘-click.
        if (!marked.size && selected && selected !== path) next.add(selected);
        setMarked(next);
        setAnchor(path);
        return;
      }
      if (event.shiftKey && (anchor ?? selected)) {
        const from = sorted.indexOf((anchor ?? selected)!);
        const to = sorted.indexOf(path);
        if (from !== -1 && to !== -1) {
          setMarked(new Set(sorted.slice(Math.min(from, to), Math.max(from, to) + 1)));
          return;
        }
      }
      setMarked(new Set());
      setAnchor(path);
      useView.getState().openFile(path);
    },
    onMenu(at, target) {
      setMenu({ at, ...target });
    },
  };
  /** The paths a menu acts on: the marked ones when the row is marked, else the row (a folder: everything in it). */
  const targetsOf = (target: { kind: 'file' | 'dir'; path: string }): string[] =>
    target.kind === 'dir' ? sorted.filter((path) => path.startsWith(target.path)) : marked.has(target.path) ? [...marked] : [target.path];
  const downloadAll = async (list: readonly string[]): Promise<void> => {
    const { preview } = useFiles.getState();
    for (const path of list) await downloadFile(fileSource(path, uploads.get(path)?.blob, preview), path.split('/').pop()!);
  };
  const diagnostics = useMemo(() => checkDesignSystem(files), [files]);
  const problems = useMemo(() => {
    const out = new Map<string, SystemDiagnostic['level']>();
    for (const item of diagnostics) if (item.level !== 'info' && out.get(item.file) !== 'error') out.set(item.file, item.level);
    return out;
  }, [diagnostics]);

  return (
    <div className="ds-files">
      <PageHeader
        title={uiText('Files')}
        description={uiFormat`${counted(paths.length, 'file')}. Generated files appear in italics. ${isApplePlatform() ? '\u2318' : 'Ctrl'}-click or Shift-click to select several. Right-click for more.`}
        actions={
          marked.size ? (
            <>
              <span className="text-[12px] text-fg-muted">{uiFormat`${marked.size} selected`}</span>
              <Button disabled={!canDownload} size="sm" icon={<Download className="size-3.5" />} onClick={() => void downloadAll([...marked].filter((path) => path in listing || uploads.has(path)))}>
                {uiText('Download')}
              </Button>
              {editable && deletable([...marked]).length ? (
                <Button size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => setDoomed(deletable([...marked]))}>
                  {uiText('Delete')}
                </Button>
              ) : null}
              <IconButton size="sm" label={uiText('Clear selection')} icon={<X className="size-3.5" />} onClick={() => setMarked(new Set())} />
            </>
          ) : null
        }
      />
      <div className="ds-file-browser grid grid-cols-[240px_minmax(0,1fr)] gap-6">
        <nav aria-label={uiText('Project files')} className="max-h-[calc(100vh-200px)] overflow-y-auto rounded-lg border border-line p-1.5">
          <button
            type="button"
            onClick={() => useView.getState().openFile(null)}
            className={cn('mb-1 flex h-6 w-full items-center gap-1.5 rounded px-1.5 text-left text-[12px] hover:bg-hover', selected === null ? 'bg-accent-soft text-fg' : 'text-fg-muted')}
          >
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="flex-1">{uiText('Checks')}</span>
            {problems.size ? <span className="text-[11px] text-fg-subtle">{problems.size}</span> : null}
          </button>
          <TreeDir dir={tree} depth={0} selected={selected} problems={problems} actions={actions} />
        </nav>
        <ContextMenu at={menu?.at ?? null} onClose={() => setMenu(null)}>
          {menu ? (
            <>
              {menu.kind === 'file' && !marked.has(menu.path) ? (
                <MenuItem icon={<FileText className="size-3.5" />} onSelect={() => useView.getState().openFile(menu.path)}>
                  {uiText('Open')}
                </MenuItem>
              ) : null}
              <MenuItem disabled={!canDownload} icon={<Download className="size-3.5" />} onSelect={() => void downloadAll(targetsOf(menu).filter((path) => path in listing || uploads.has(path)))}>
                {menu.kind === 'dir' ? uiText('Download files in folder') : targetsOf(menu).length > 1 ? uiFormat`Download ${targetsOf(menu).length} files` : uiText('Download')}
              </MenuItem>
              <MenuItem icon={<Copy className="size-3.5" />} onSelect={() => void copyText(menu.kind === 'dir' ? menu.path : targetsOf(menu).join('\n'), menu.kind === 'dir' ? uiText('the folder path') : uiText('the path'))}>
                {uiText('Copy path')}
              </MenuItem>
              {editable && deletable(targetsOf(menu)).length ? (
                <>
                  <MenuSeparator />
                  <MenuItem icon={<Trash2 className="size-3.5" />} danger onSelect={() => setDoomed(deletable(targetsOf(menu)))}>
                    {menu.kind === 'dir' ? uiText('Delete folder') : targetsOf(menu).length > 1 ? uiFormat`Delete ${deletable(targetsOf(menu)).length} files` : uiText('Delete')}
                  </MenuItem>
                </>
              ) : null}
            </>
          ) : null}
        </ContextMenu>
        <ConfirmDialog
          open={doomed !== null}
          onOpenChange={(open) => !open && setDoomed(null)}
          title={doomed && doomed.length > 1 ? uiFormat`Delete ${doomed.length} files?` : uiFormat`Delete ${doomed?.[0] ?? ''}?`}
          description={uiFormat`${doomed && doomed.length > 1 ? `${doomed.slice(0, 6).join(', ')}${doomed.length > 6 ? '\u2026' : ''}. ` : ''}The version history keeps them: restore an earlier version to bring them back. Generated files and design-system.json are never deleted here.`}
          confirmLabel={uiText('Delete')}
          danger
          onConfirm={() => {
            const list = doomed ?? [];
            setDoomed(null);
            void deleteFiles(list).then((gone) => {
              if (gone.length) announceDeletedFiles(gone);
              setMarked(new Set());
              if (selected && gone.includes(selected)) useView.getState().openFile(null);
            });
          }}
        />
        <div className="min-w-0">
          {selected ? (
            <FileView key={selected} path={selected} />
          ) : (
            <section>
              <h2 className="mb-2 text-[14px] font-semibold text-fg">{uiText('Checks')}</h2>
              <Diagnostics list={diagnostics} />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
