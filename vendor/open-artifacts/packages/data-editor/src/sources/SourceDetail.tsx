import { uiText } from '../i18n/locale.ts';
import { useMemo, useState, type ReactElement } from 'react';
import { BadgeCheck, Clock, Pencil, SquareArrowOutUpRight } from 'lucide-react';
import { IconButton, Tooltip } from '@openartifactsai/ui';
import { getDatasetQuery, getLinkHost, getUnquotedQueryParameters, type Dataset, type DatasetRun, type GetRun, type Parameters } from '@openartifactsai/data-core';
import { getCalculationWaits } from '../data/calculations.ts';
import { getLastSuccessfulRun, isFailedDatasetRun } from '../data/query-store.ts';
import { formatUpdatedAgo, getDatasetNotice, getDatasetUpdatedAt } from '../data/status.ts';
import type { SourcePick } from '../state/sources-ui.ts';
import { OPEN_CERTIFICATION_TEXT, getCertificationWords, type CertificationWords } from './certified.ts';
import { FilterCount, FilterScope, QueryFilters, useSharedQuery } from './QueryFilters.tsx';
import { ExpandableDescription } from './code.tsx';
import { getSettledRun, getShownCalls, getSourceRowStatus, isDatasetLoading, type ConnectionStates } from './grouping.ts';
import {
  CalculationFormula,
  CalculationWaits,
  FocusedSourceNumber,
  LoaderDetails,
  QueryArgumentFields,
  SourceDetailSections,
  SourceFailureNotice,
  SourceUsageCaption,
  ToolCallsDetails,
  type DetailSection,
} from './parts.tsx';
import { describeDatasetResult, getFocusedNumber, getResultFreshness, getResultHighlightTarget, getShownDatasetResult } from './result.ts';
import { DatasetResult, RecordView, ResultMetadata } from './ResultView.tsx';
import { SourceStatusReason, type ConnectSource } from './SourceRow.tsx';
import {
  ANSWER_LABEL,
  CODE_LABEL,
  EDIT_LABEL,
  FILE_LABEL,
  FORMULA_LABEL,
  LOADING_LABEL,
  QUERY_LABEL,
  RESULT_LABEL,
  TRANSFORM_LABEL,
  UNUSED_SOURCE_DESCRIPTION,
  connectorSaidLabel,
  editFileOfLabel,
  editSourceLabel,
  openInHostTip,
  openSourceInHostLabel,
} from './words.ts';

const ICON_LINK_CLASS =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent';

/** "<badge> Certified in Sales · By Ada · Nov 3 · Open". */
function CertifiedLine({ certified }: { certified: CertificationWords }): ReactElement {
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-1 text-xs text-fg-muted" data-source-certified="">
      <Tooltip label={certified.tip}>
        <span className="inline-flex" role="img" aria-label={certified.words}>
          <BadgeCheck className="size-3.5 text-accent" aria-hidden />
        </span>
      </Tooltip>
      <span>{certified.words}</span>
      {certified.detail === null ? null : <span>· {certified.detail}</span>}
      {certified.link === null ? null : (
        <span className="inline-flex items-center gap-1">
          ·
          <Tooltip label={certified.link.host}>
            <a
              href={certified.link.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={certified.link.label}
              className="inline-flex items-center gap-0.5 text-fg-muted underline underline-offset-2 hover:text-fg"
            >
              {OPEN_CERTIFICATION_TEXT}
              <SquareArrowOutUpRight className="size-3" aria-hidden />
            </a>
          </Tooltip>
        </span>
      )}
    </p>
  );
}

export interface SourceDetailProps {
  ds: Dataset;
  run: DatasetRun;
  now: number;
  params: Parameters;
  /** Nothing on the page links to it. */
  unmarked: boolean;
  /** The page doesn't read it. */
  unread: boolean;
  /** Nothing in the artifact uses it. */
  unused?: boolean;
  /** The mark picked on the page, when it names this source. */
  pick: SourcePick | null;
  lookup: (id: string) => Dataset | undefined;
  runOf: GetRun;
  down: ConnectionStates;
  canAskAgent: boolean;
  /** The viewer may edit sources. */
  canEdit: boolean;
  onEdit: () => void;
  onSelect: (id: string) => void;
  onRefresh: (dataset: Dataset) => void;
  onConnect: ConnectSource;
  onAskWhy?: (datasets: Dataset[]) => void;
  /** Where focus goes when the failure notice clears while it holds focus. */
  onNoticeGone?: () => void;
}

/** One source: its name and description, why it failed, its query, transform or formula, and its result. */
export function SourceDetail({
  ds,
  run,
  now,
  params,
  unmarked,
  unread,
  unused = false,
  pick,
  lookup,
  runOf,
  down,
  canAskAgent,
  canEdit,
  onEdit,
  onSelect,
  onRefresh,
  onConnect,
  onAskWhy,
  onNoticeGone,
}: SourceDetailProps): ReactElement {
  const { source } = ds;
  const title = ds.title || ds.id;
  const query = getDatasetQuery(ds);
  const names = useMemo(() => query === undefined ? [] : getUnquotedQueryParameters(query), [query]);
  const shared = useSharedQuery(ds);
  const editable = query !== undefined && canEdit;
  const shown = useMemo(() => getShownDatasetResult(ds, run), [ds, run]);
  const settled = getSettledRun(run);
  const running = run.status === 'running';
  const notice = getDatasetNotice(ds, settled);
  const status = getSourceRowStatus(ds, settled, now, false);
  const failed = isFailedDatasetRun(settled);
  const calls = getShownCalls(settled);
  const certified = getCertificationWords(ds, settled, now);
  const linkHost = ds.link === undefined ? '' : getLinkHost(ds.link);
  const waits = source.kind === 'calc' ? getCalculationWaits(source, lookup, runOf) : [];
  const cell = pick !== null && pick.id === ds.id && (pick.row !== undefined || pick.field !== undefined) ? pick : null;
  const target = useMemo(() => (shown === null || cell === null ? null : getResultHighlightTarget(shown, cell)), [shown, cell]);
  const focusedNumber = useMemo(() => (cell === null ? null : getFocusedNumber(shown, cell)), [shown, cell]);
  const lastUpdate = getDatasetUpdatedAt(ds, run);
  const awaitingFirst = shown === null && notice === null && isDatasetLoading(ds, settled);
  const age = !running && isDatasetLoading(ds, run) ? { text: LOADING_LABEL, heard: LOADING_LABEL, title: undefined } : getResultFreshness(ds, run, now);
  const isFile = source.kind === 'file';
  const resultId = isFile ? uiText('File') : uiText('Result');
  const [open, setOpen] = useState<string | null>(cell !== null && focusedNumber === null && shown !== null ? resultId : null);
  const [seenPick, setSeenPick] = useState(cell);
  if (seenPick !== cell) {
    setSeenPick(cell);
    if (cell !== null && focusedNumber === null && shown !== null) setOpen(resultId);
  }
  const fileEdit =
    isFile && canEdit ? (
      <IconButton size="sm" label={EDIT_LABEL} aria-label={editFileOfLabel(title)} data-edit-file={ds.id} icon={<Pencil className="size-3.5" />} onClick={onEdit} />
    ) : undefined;

  const sections: DetailSection[] = [];
  if (query !== undefined)
    sections.push({
      id: uiText('Query'),
      title: <span className="inline-flex items-center">{QUERY_LABEL}<FilterCount count={names.length} /></span>,
      body: (
        <>
          <FilterScope key={ds.id}>
            <QueryArgumentFields call={query} {...(ds.langs === undefined ? {} : { langs: ds.langs })} params={params} />
            <QueryFilters call={query} params={params} names={names} shared={shared} />
          </FilterScope>
          {calls !== undefined && calls.length > 0 ? <ToolCallsDetails calls={calls} /> : null}
          <p className="text-xs text-fg-muted [overflow-wrap:anywhere]">{[query.connector, query.tool].filter((part) => part !== '').join(' · ')}</p>
          {failed && settled.meta !== undefined && settled.meta.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="text-[13px] font-medium text-fg">{connectorSaidLabel(query.connector)}</p>
              <ResultMetadata meta={settled.meta} />
            </div>
          ) : null}
        </>
      ),
    });
  const lastMeta = getLastSuccessfulRun(run)?.table?.meta ?? [];
  const showsCode = isFile && lastMeta.some((entry) => entry.type === 'code');
  if (showsCode) sections.push({ id: uiText('Code'), title: CODE_LABEL, body: <ResultMetadata meta={lastMeta} /> });
  if (ds.loader !== undefined) sections.push({ id: uiText('Transform'), title: TRANSFORM_LABEL, body: <LoaderDetails loader={ds.loader} /> });
  if (source.kind === 'calc' && source.code !== undefined && source.code !== '')
    sections.push({
      id: uiText('Formula'),
      title: FORMULA_LABEL,
      body: (
        <CalculationFormula
          src={source}
          now={now}
          lookup={lookup}
          runOf={runOf}
          down={down}
          canAskAgent={canAskAgent}
          onSelect={onSelect}
          onConnect={onConnect}
          onRefresh={onRefresh}
        />
      ),
    });
  if (shown !== null)
    sections.push({
      id: resultId,
      title: isFile ? FILE_LABEL : RESULT_LABEL,
      body: (
        <>
          <DatasetResult ds={ds} run={run} shown={shown} caption={describeDatasetResult(ds, run, shown)} target={target} {...(fileEdit === undefined ? {} : { edit: fileEdit })} />
          {showsCode ? null : <ResultMetadata meta={lastMeta} />}
        </>
      ),
    });
  else if (running && notice === null)
    sections.push({ id: resultId, title: isFile ? FILE_LABEL : RESULT_LABEL, body: <p className="m-0 text-xs text-fg-muted">{LOADING_LABEL}</p> });
  else if (fileEdit !== undefined && source.kind === 'file')
    sections.push({
      id: resultId,
      title: FILE_LABEL,
      body: (
        <div className="flex min-h-7 items-center gap-1">
          <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{source.name}</span>
          {fileEdit}
        </div>
      ),
    });

  return (
    <div className="flex min-w-0 flex-col gap-3 outline-none" data-source-detail="" role="group" tabIndex={-1} aria-label={title}>
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-1">
          <h2 className="m-0 flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[15px] font-semibold text-fg [overflow-wrap:anywhere]">
            {title}
            {failed ? null : <SourceStatusReason status={status} />}
          </h2>
          {linkHost === '' && !editable ? null : (
            <span className="flex shrink-0 items-center gap-0.5">
              {linkHost === '' || ds.link === undefined ? null : (
                <Tooltip label={openInHostTip(linkHost)}>
                  <a href={ds.link} target="_blank" rel="noopener noreferrer" aria-label={openSourceInHostLabel(title, linkHost)} className={ICON_LINK_CLASS} data-source-link="">
                    <SquareArrowOutUpRight className="size-3.5" aria-hidden />
                  </a>
                </Tooltip>
              )}
              {editable ? <IconButton size="sm" label={EDIT_LABEL} aria-label={editSourceLabel(title)} icon={<Pencil className="size-3.5" />} onClick={onEdit} /> : null}
            </span>
          )}
        </div>
        {certified === null ? null : <CertifiedLine certified={certified} />}
        {ds.description === '' ? null : <ExpandableDescription text={ds.description} />}
        {unused ? <p className="text-[13px] text-fg-muted">{UNUSED_SOURCE_DESCRIPTION}</p> : null}
        {age.text && (lastUpdate !== null || awaitingFirst) && (
          <p data-source-updated="" title={age.title} className="flex items-center gap-1 text-xs text-fg-muted">
            <Clock aria-hidden className="size-3.5" />
            <span aria-hidden>{lastUpdate !== null && !isFile && !running && age.text !== LOADING_LABEL ? formatUpdatedAgo(lastUpdate, now) : age.text}</span>
            <span className="sr-only">{age.heard}</span>
          </p>
        )}
      </div>
      {focusedNumber === null ? null : <FocusedSourceNumber number={focusedNumber} />}
      {notice === null ? null : (
        <SourceFailureNotice
          ds={ds}
          notice={notice}
          status={status}
          failedAt={failed ? settled.at : null}
          running={running}
          editor={canEdit}
          canAskAgent={canAskAgent}
          onConnect={onConnect}
          {...(onAskWhy === undefined ? {} : { onAskWhy })}
          {...(onNoticeGone === undefined ? {} : { onGone: onNoticeGone })}
        />
      )}
      {waits.length > 0 ? <CalculationWaits inputs={waits} lookup={lookup} onSelect={onSelect} /> : null}
      {failed && settled.answer !== undefined ? <RecordView value={{ [ANSWER_LABEL]: settled.answer }} /> : null}
      <SourceDetailSections parts={sections} open={sections.find((section) => section.id === open)?.id ?? null} onOpen={setOpen} />
      <SourceUsageCaption unmarked={unmarked && shown !== null} unread={unread} />
    </div>
  );
}
