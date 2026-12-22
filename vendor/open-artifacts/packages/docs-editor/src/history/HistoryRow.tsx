/** One row of the history list: a version, the current one, a restore, or a folded run of one author's versions. */
import type { DocVersion } from '@openartifactsai/runtime/doc-api';
import { ChromeMenu, ChromeMenuItem } from '@openartifactsai/editor-kit/react';
import { cn } from '@openartifactsai/ui';
import { Bot, ChevronRight, Ellipsis, User } from 'lucide-react';
import { type ReactNode } from 'react';
import { useDocs } from '../app/store.ts';
import { canCopyVersions, canRestoreVersions, copyPreview, selectPreview, toggleExpanded } from './data.ts';
import { type VersionRow, compareBase, fullTime, restoredLabel, versionsLabel, whenLabel, whoOf } from './groups.ts';
import { type Preview, getHistory, setHistory, useVersionHistory } from './store.ts';

interface RowProps {
  row: VersionRow;
  tab: string;
  /** Every version of the tab, newest first (what each is compared with). */
  versions: readonly DocVersion[];
  /** The list's first row: no rule above it. */
  first: boolean;
}

export function HistoryRow({ row, tab, versions, first }: RowProps): ReactNode {
  const expanded = useVersionHistory(state => !!state.expanded[row.key]);
  if (row.kind !== 'group') return <VersionItem version={row.versions[0]!} row={row} tab={tab} versions={versions} first={first} />;
  const newest = row.versions[0]!;
  const oldest = row.versions[row.versions.length - 1]!;
  const count = row.versions.length;
  return (
    <div data-testid="history-group">
      <VersionItem
        version={newest}
        row={row}
        tab={tab}
        versions={versions}
        first={first}
        base={compareBase(versions, oldest.rev)}
        caret={
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Hide' : 'Show'} ${count} versions`}
            data-testid="history-group-toggle"
            onClick={() => toggleExpanded(row.key)}
            className="relative mt-0.5 grid size-5 flex-none place-items-center rounded text-chrome-muted hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-chrome-focus"
          >
            <ChevronRight className={cn('size-3.5 transition-transform', expanded && 'rotate-90')} />
          </button>
        }
      />
      {expanded ? (
        <div role="group" aria-label={versionsLabel(count)}>
          {row.versions.map(version => (
            <VersionItem
              key={version.rev}
              version={version}
              row={{ ...row, kind: 'single', key: `r${version.rev}`, versions: [version] }}
              tab={tab}
              versions={versions}
              first={false}
              indent
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

interface ItemProps extends RowProps {
  version: DocVersion;
  /** The version the row is compared with, when it is not the one just before `version`. */
  base?: number | null;
  /** A folded row's open and close button, at the row's end. */
  caret?: ReactNode;
  /** One of a folded row's versions, shown under it. */
  indent?: boolean;
}

function VersionItem({ version, row, tab, versions, first, base, caret, indent = false }: ItemProps): ReactNode {
  const me = useDocs(state => state.me);
  const selected = useVersionHistory(state => state.preview?.row === row.key && state.preview.tab === tab);
  const count = row.versions.length;
  const current = row.kind === 'current';
  const who = whoOf(version, me);
  const restored = restoredLabel(version, versions);
  const preview: Preview = {
    tab,
    rev: version.rev,
    base: base === undefined ? compareBase(versions, version.rev) : base,
    at: version.at,
    current,
    count,
    row: row.key,
  };
  return (
    <div
      data-testid="history-version"
      className={cn(
        'group/vhrow relative py-0.5',
        !first &&
          !selected &&
          "before:absolute before:top-0 before:right-2 before:h-px before:bg-chrome-line before:content-[''] hover:before:hidden has-[button[aria-pressed]:focus-visible]:before:hidden",
        indent ? 'before:left-6' : 'before:left-2',
      )}
    >
      <div
        className={cn(
          'relative flex w-full items-start gap-2 rounded-md py-2.5 pr-2 has-[>button[aria-pressed]:focus-visible]:ring-2 has-[>button[aria-pressed]:focus-visible]:ring-chrome-focus has-[>button[aria-pressed]:focus-visible]:ring-inset',
          indent ? 'pl-6' : 'pl-2',
          selected ? 'bg-chrome-pressed' : 'group-hover/vhrow:bg-chrome-hover has-[[data-popup-open]]:bg-chrome-hover',
        )}
      >
        <button
          type="button"
          aria-pressed={selected}
          data-version-focus=""
          title={fullTime(version.at)}
          onClick={() => (selected ? setHistory({ preview: null }) : selectPreview(preview))}
          className="min-w-0 flex-1 text-left before:absolute before:inset-0 before:content-[''] focus-visible:outline-hidden"
        >
          <div className="relative text-[13px] text-chrome-fg">
            {whenLabel(version.at)}
            {current ? <span className="ml-2 text-[11px] text-chrome-muted">Current</span> : null}
          </div>
          <div className="relative mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-chrome-muted">
            <WhoAvatar version={version} />
            <span className="truncate">{who}</span>
            {count > 1 ? (
              <span className="shrink-0" data-testid="history-group-count">
                · {versionsLabel(count)}
              </span>
            ) : null}
            {restored ? (
              <span className="min-w-0 truncate" title={restored} data-testid="history-row-note">
                · {restored}
              </span>
            ) : null}
          </div>
        </button>
        <RowMenu preview={preview} selected={selected} />
        {caret}
      </div>
    </div>
  );
}

function WhoAvatar({ version }: { version: DocVersion }): ReactNode {
  const Icon = version.by === 'agent' ? Bot : User;
  return (
    <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center rounded-full bg-chrome-hover text-chrome-muted">
      <Icon className="size-2.5" strokeWidth={2} />
    </span>
  );
}

/**
 * The row's More actions: restore the version (not the current one) and make a copy of it. Shown while the row is
 * hovered, holds focus or is the one picked; either action picks the row first.
 */
function RowMenu({ preview, selected }: { preview: Preview; selected: boolean }): ReactNode {
  const busy = useVersionHistory(state => state.busy);
  const writable = useDocs(state => state.writable);
  const restorable = writable && !preview.current && canRestoreVersions();
  const copyable = writable && canCopyVersions();
  if (!restorable && !copyable) return <span className="size-5 flex-none" />;
  const pick = () => {
    if (getHistory().preview?.row !== preview.row) selectPreview(preview);
  };
  const trigger = (
    <button
      type="button"
      aria-label="More actions"
      data-testid="history-row-menu"
      className={cn(
        'relative grid size-5 flex-none place-items-center rounded text-chrome-muted outline-none hover:text-chrome-fg focus-visible:outline-2 focus-visible:outline-chrome-focus',
        selected ? 'visible' : 'invisible group-hover/vhrow:visible group-focus-within/vhrow:visible data-[popup-open]:visible pointer-coarse:visible',
      )}
    >
      <Ellipsis className="size-3.5" strokeWidth={1.75} />
    </button>
  );
  return (
    <ChromeMenu trigger={trigger} align="end" tip={{ label: 'More actions' }}>
      {restorable ? (
        <ChromeMenuItem
          disabled={busy !== null}
          onSelect={() => {
            pick();
            setHistory({ confirmRestore: true });
          }}
        >
          Restore this version
        </ChromeMenuItem>
      ) : null}
      {copyable ? (
        <ChromeMenuItem
          disabled={busy !== null}
          title={busy === 'copying' ? 'Making a copy…' : undefined}
          onSelect={() => {
            pick();
            void copyPreview();
          }}
        >
          Make a copy
        </ChromeMenuItem>
      ) : null}
    </ChromeMenu>
  );
}
