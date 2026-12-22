import { uiFormat, uiLocale, uiText } from '../i18n/locale.ts';
import {
  getKnownConnector,
  sanitizeSingleLine,
  type AttributedError,
  type CalculationSource,
  type DashboardNotice,
  type Dataset,
  type DatasetNotice,
  type DatasetRun,
  type DatasetStatus,
  type FailedDataset,
  type GetRun,
  type LoadWording,
  type QuerySource,
  type Table,
  type ToolbarTextContext,
} from '@openartifactsai/data-core';
import {
  getConnectionFix,
  getLastSuccessfulRun,
  getLiveDatasetConnector,
  getRunTable,
  getTurnedOffConnector,
  isDatasetStale,
  isFailedDatasetRun,
  isPageCodeFailure,
  isRetryableDatasetFailure,
  isTimedOutFailure,
  isUnansweredFailure,
} from './query-store.ts';
import { formatConjunctionList, formatDisjunctionList, joinSentences, truncateSingleLine } from './util.ts';

export const SOURCE_FAILED_MESSAGE = uiText('This source failed to load.');
export const QUERY_SLOW_MESSAGE = uiText('The query is taking longer than usual, so this data didn\u2019t load. Try again in a minute.');
export const DATA_LOAD_FAILED_MESSAGE = uiText('Failed to load data.');
export const CALCULATION_FAILED_MESSAGE = uiText('Couldn\u2019t run.');
export const TURN_ON_TO_LOAD_MESSAGE = uiText('Turn it on to load results.');
export const WITHHELD_RESULT_MESSAGE =
  uiText('Its result isn\u2019t plain data (numbers, text, true or false, null, lists and objects), so it isn\u2019t shown here.');
export const MAX_ERROR_SUMMARY_CHARACTERS = 140;
/** Who said a calculation's error: its own code. */
export const CODE_SOURCE_LABEL = uiText('Its code');

const decimal = new Intl.NumberFormat(uiLocale('en-US'));

/** The dashboard's notice, with the sources that failed when it is about them (its count links to them). */
export interface SourcesFailureNotice extends DashboardNotice {
  failed?: Dataset[];
}

/** What the toolbar's words are made of, with how many sources wait to be tried again. */
export interface ToolbarWordsContext extends ToolbarTextContext {
  retrying?: number;
}

/** "3 sources": the part of the failure notice that links to them. */
export function describeFailedSourcesCount(count: number): string {
  return count === 1 ? uiText('1 source') : uiFormat`${decimal.format(count)} sources`;
}

export const DIDNT_LOAD_SENTENCE_END = uiText(' didn\u2019t load.');
export const ASK_AGENT_TO_LOOK_QUESTION = uiText(' Want the agent to look into it?');

/** "1 source didn’t load." / "3 sources didn’t load." */
export function describeFailedSources(count: number): string {
  return describeFailedSourcesCount(count) + DIDNT_LOAD_SENTENCE_END;
}

/** "1 source didn’t load. Retrying…" / "3 sources didn’t load. Retrying…" */
export function describeRetryingSources(count: number): string {
  return uiFormat`${describeFailedSources(count)} Retrying\u2026`;
}

function describeConnectorLoadFailure(connectors: string): string {
  return uiFormat`Couldn\u2019t load from ${connectors}.`;
}

/** A load failure in words: the wording's message, or the message itself when it quotes the service or has no wording. */
export function describeLoadFailure(failure: { message: string; wording?: LoadWording; quoted?: boolean }): string {
  const wording = failure.wording;
  if (wording === undefined || failure.quoted === true) return failure.message;
  switch (wording.code) {
    case 'unasked':
      return uiFormat`This dashboard needs your permission to use ${wording.connector}.`;
    case 'heldBack':
      return uiFormat`${wording.connector} still needs your permission. If no dialog opened, reload the whole page to be asked again.`;
    case 'couldnt':
      return describeConnectorLoadFailure(wording.connector);
    case 'turnedOff':
      return uiFormat`${wording.connector} is turned off for this dashboard.`;
    case 'unchosen':
      return uiFormat`${wording.connector} is no longer available. Please choose a new connector.`;
    case 'stillUnchosen':
      return uiFormat`${wording.connector} is no longer available. If no dialog opened, reload the whole page.`;
    case 'noLiveData':
      return uiText('Live data isn\u2019t available in this view.');
    case 'orgApproval':
      return uiText('Your organization requires approval for this tool, and this dashboard can\u2019t ask for it yet.');
    case 'missingQueryTool':
      return uiFormat`${wording.connector} doesn\u2019t offer a tool this query uses. Ask the agent to update the query.`;
    case 'missingSharedTool':
      return uiFormat`${wording.connector} doesn\u2019t offer a tool this artifact uses. Paused until ${wording.name} updates the query.`;
    case 'toolUnavailable':
      return uiFormat`This tool isn\u2019t available on ${wording.connector}.`;
    case 'fileNotStored':
      return uiText('This file isn\u2019t stored in the dashboard, so it can\u2019t be read.');
    case 'fileStatus':
      return uiFormat`Couldn\u2019t load the file (${wording.status}).`;
    case 'fileFailed':
      return uiText('Couldn\u2019t load the file.');
    case 'fileNoRows':
      return uiText('The file has no rows this dashboard can read.');
    case 'savedRowsUnavailable':
      return uiText('This view has no store, so saved rows can\u2019t be read here.');
    case 'savedRowsSilent':
      return uiText('The store didn\u2019t answer in time.');
    case 'savedRowsFailed':
      return uiText('Couldn\u2019t read the saved rows.');
    case 'noConnector':
      return uiText('This dataset names no connector.');
    case 'notData':
      return uiFormat`${wording.connector} can\u2019t be queried here. Try another connector.`;
    case 'noTool':
      return uiText('This dataset names no tool to call.');
    case 'quotedFilter':
      return uiFormat`This query has {{${wording.filter}}} inside quotes, where it isn\u2019t filled in. Write it outside them: a text value brings its own quotes.`;
    case 'unreadableRules':
      return uiFormat`The ${wording.filter} filter can\u2019t be used until an editor fixes this query.`;
    case 'ruledOut':
      return uiFormat`That value doesn\u2019t work for ${wording.filter} here. Try another.`;
    case 'ruledOutUnset':
      return uiFormat`Pick a value for ${wording.filter}.`;
    case 'noneChosen':
      return uiFormat`Pick at least one value for ${wording.filter}.`;
    case 'notPlain':
      return uiFormat`A value for ${wording.filter} can\u2019t contain \u201c${wording.char ?? ''}\u201d here. Try another.`;
    case 'hiddenChar':
      return uiFormat`A value for ${wording.filter} has a hidden character. Retype it and try again.`;
    case 'oneValue':
      return uiFormat`Pick just one value for ${wording.filter} here.`;
    case 'wrongTool':
      return uiFormat`On ${wording.connector} this dashboard can call ${formatDisjunctionList(wording.tools)}, not \u201c${wording.tool}\u201d.`;
    case 'noQuery':
      return uiText('This dataset has no query yet.');
    case 'resultTooBig':
      return uiText('This query\u2019s result is too large to load. Ask for less in the query.');
    case 'tookTooLong':
      return uiText('This query took too long to finish. Try again in a minute.');
    case 'loadThrew':
      return uiText('Couldn\u2019t load this data.');
    case 'stillRunning':
      return uiText('The query is still running. Try again in a minute.');
    case 'queryFailed':
      return uiText('The query failed.');
    case 'queryCanceled':
      return uiText('The query was canceled.');
    case 'resultNotKept':
      return uiText('The query\u2019s result is no longer kept.');
    case 'didntFinish':
      return uiText('The query didn\u2019t finish.');
    case 'notRows':
      return uiText('The query answered with something other than rows.');
    case 'noJob':
      return uiText('The query is still running and gave no job to wait on.');
    case 'noStatement':
      return uiText('The query is still running and gave no statement to wait on.');
    case 'sqlOpenQuote':
      return uiText('This query can\u2019t run here: it has a quote that never closes.');
    case 'calcGone':
      return uiFormat`Nothing in this dashboard is called ${formatDisjunctionList(wording.ids)}, so this didn\u2019t run.`;
    case 'calcLoop':
      return wording.ids.length === 1
        ? uiFormat`${String(wording.ids[0])} uses itself, so it can\u2019t run.`
        : uiFormat`${formatConjunctionList(wording.ids)} use each other, so they can\u2019t run.`;
    case 'calcInputNotPlain':
      return uiFormat`What ${formatConjunctionList(wording.ids)} returned isn\u2019t plain data, so this didn\u2019t run.`;
    case 'calcTakesSpec':
      return uiText('dash.calc takes an id and {inputs, fn, description}, with each source that fn reads in inputs, once.');
  }
}

function describeConnectorUnresponsive(connector: string): string {
  return uiFormat`${connector} didn\u2019t respond. Try again in a minute.`;
}

/** A quoted error's first sentence on one line, at most 140 characters. */
export function summarizeQuotedError(text: string): string {
  const line = sanitizeSingleLine(text.trim().split('\n', 1)[0]).replace(/[“”]/g, '"');
  const end = /^[{[]/.test(line) ? -1 : line.indexOf('. ');
  return truncateSingleLine(end === -1 ? line : line.slice(0, end + 1), MAX_ERROR_SUMMARY_CHARACTERS);
}

export function formatAttributedError(error: AttributedError): string {
  const quoted = `“${error.said}”`;
  return error.by === CODE_SOURCE_LABEL ? uiFormat`Its code said: ${quoted}` : uiFormat`${error.by} said: ${quoted}`;
}

/** A notice's text with what its source said, the quote cut to fit `max` characters. */
export function fitDatasetNotice(notice: DatasetNotice, max: number): string {
  const { text, why } = notice;
  if (why === undefined) return text;
  const withQuote = (said: string): string => joinSentences(text, formatAttributedError({ by: why.by, said }));
  return withQuote(truncateSingleLine(why.said, max - withQuote('').length));
}

/** A source that loads (a query, a file, saved rows) and failed in a way trying again may fix. */
function isLiveQueryFailure(dataset: Dataset, run: DatasetRun): boolean {
  return run.status === 'failed' && (dataset.source.kind === 'query' || dataset.source.kind === 'store' || dataset.source.kind === 'file');
}

function getMissingToolHint(source: QuerySource, run: DatasetRun): { tool?: string } {
  return run.status === 'absent' && getKnownConnector(source.connector) === null ? { tool: source.tool } : {};
}

/** What a source's notice says about its run, with the one fix that helps; `null` when nothing is wrong. */
export function getDatasetNotice(dataset: Dataset, run: DatasetRun): DatasetNotice | null {
  const source = dataset.source;
  if (source.kind === 'unsupported') return { text: uiFormat`This dashboard can\u2019t read \u201c${source.rawKind}\u201d sources.` };
  if (source.kind === 'calc' && source.result === undefined && run.status === 'ok')
    return { text: joinSentences(uiText('It ran.'), WITHHELD_RESULT_MESSAGE) };
  if (!isFailedDatasetRun(run)) return null;
  const fix = source.kind === 'query' ? getConnectionFix(run) : null;
  if (source.kind === 'query' && fix !== null)
    return { text: describeLoadFailure(run), fix: { connector: source.connector, fix }, ...getMissingToolHint(source, run) };
  const turnedOff = getTurnedOffConnector(run);
  if (turnedOff !== null) return { text: describeLoadFailure(run), fix: { connector: turnedOff, fix: 'turnOn' } };
  if (run.status === 'declined') return { text: describeLoadFailure(run) };
  if (source.kind === 'file' && isPageCodeFailure(run)) return { text: SOURCE_FAILED_MESSAGE, said: describeLoadFailure(run), retry: 'refresh' };
  if (source.kind === 'file') return { text: describeLoadFailure(run), retry: 'refresh' };
  if (run.status !== 'failed') return { text: describeLoadFailure(run) };
  if (source.kind === 'store') return { text: describeLoadFailure(run), retry: 'refresh' };
  if (source.kind === 'calc' && run.quoted !== true && run.wording?.code !== 'calcTakesSpec') return { text: describeLoadFailure(run), ask: true };
  const retry: Pick<DatasetNotice, 'retry'> = isLiveQueryFailure(dataset, run) ? { retry: 'refresh' } : {};
  const ask: Pick<DatasetNotice, 'ask'> = source.kind === 'calc' ? { ask: true } : {};
  const summary = run.quoted === true ? summarizeQuotedError(run.message) : '';
  const message = run.message.trim();
  const said: Pick<DatasetNotice, 'said'> = message === '' || summary === message ? {} : { said: describeLoadFailure(run) };
  const lead = source.kind === 'query' ? DATA_LOAD_FAILED_MESSAGE : CALCULATION_FAILED_MESSAGE;
  if (summary !== '')
    return { text: lead, why: { by: source.kind === 'query' ? source.connector : CODE_SOURCE_LABEL, said: summary }, ...said, ...retry, ...ask };
  if (source.kind !== 'query') return { text: lead, ...said, ...retry, ...ask };
  if (isTimedOutFailure(run)) return { text: QUERY_SLOW_MESSAGE, ...said, ...retry };
  if (isUnansweredFailure(run)) return { text: joinSentences(lead, describeConnectorUnresponsive(source.connector)), ...said, ...retry };
  if (run.wording?.code === 'missingQueryTool') return { text: describeLoadFailure(run), ask: true, ...retry };
  if (run.wording?.code === 'toolUnavailable') return { text: describeLoadFailure(run), ...retry };
  return { text: SOURCE_FAILED_MESSAGE, ...said, ...retry };
}

/** A connector still waiting on the person: asked for permission, or for a new connector to be chosen. */
function isWaitingOnPerson(item: FailedDataset): boolean {
  const code = item.run.wording?.code;
  return code === 'heldBack' || code === 'stillUnchosen';
}

/**
 * The connection failures in words: one connector's own words (those of one still waiting on the person first), or
 * the connectors listed, followed by the words of one still waiting on the person.
 */
function describeConnectionFailures(failed: FailedDataset[]): string {
  const connectors = [...new Set(failed.map((item) => getLiveDatasetConnector(item.ds)))];
  const waiting = failed.find(isWaitingOnPerson);
  const first = waiting ?? failed[0];
  if (connectors.length < 2 && first !== undefined) return describeLoadFailure(first.run);
  const listed = describeConnectorLoadFailure(formatConjunctionList(connectors));
  return waiting === undefined ? listed : joinSentences(listed, describeLoadFailure(waiting.run));
}

export function getFailedLiveQueries(datasets: Dataset[], getRun: GetRun): Dataset[] {
  return datasets.filter((dataset) => isLiveQueryFailure(dataset, getRun(dataset.id)));
}

/**
 * The dashboard's notice about its sources: a connection to fix (with the fix when every failed query uses one
 * connector), failed sources to retry or ask about (listed, so the notice can link to them), else a quiet note for
 * a declined one.
 */
export function getDashboardNotice(datasets: Dataset[], getRun: GetRun): SourcesFailureNotice | null {
  const failed: FailedDataset[] = datasets.flatMap((dataset) => {
    const run = getRun(dataset.id);
    return dataset.source.kind !== 'calc' && isFailedDatasetRun(run) ? [{ ds: dataset, run }] : [];
  });
  const unconnected = failed.filter((item) => item.ds.source.kind === 'query' && getConnectionFix(item.run) !== null);
  const first = unconnected[0];
  if (first !== undefined) {
    const connector = getLiveDatasetConnector(first.ds);
    const fix = getConnectionFix(first.run);
    return {
      text: describeConnectionFailures(unconnected),
      ...(fix !== null && unconnected.every((item) => getLiveDatasetConnector(item.ds) === connector) ? { fix: { connector, fix } } : {}),
    };
  }
  const retryable = failed.filter((item) => isRetryableDatasetFailure(item.run)).map((item) => item.ds);
  const queries = getFailedLiveQueries(datasets, getRun);
  if (retryable.length > 0)
    return {
      text: describeFailedSources(retryable.length),
      failed: retryable,
      ...(queries.length > 0 ? { ask: queries } : {}),
    };
  const declined = failed.find((item) => getTurnedOffConnector(item.run) !== null) ?? failed[0];
  if (declined === undefined) return null;
  const turnedOff = getTurnedOffConnector(declined.run);
  return turnedOff === null
    ? { text: describeLoadFailure(declined.run), quiet: true }
    : { text: joinSentences(describeLoadFailure(declined.run), TURN_ON_TO_LOAD_MESSAGE), quiet: true, fix: { connector: turnedOff, fix: 'turnOn' } };
}

export function makeDatasetStatus(tone: DatasetStatus['tone'], status: string): DatasetStatus {
  return { tone, status, heard: status };
}

const OK_DATASET_STATUS = makeDatasetStatus('ok', '');
const BUSY_DATASET_STATUS = makeDatasetStatus('busy', '');

function getCalculationStatus(source: CalculationSource): DatasetStatus {
  return source.result === undefined ? makeDatasetStatus('warn', uiText('Result not shown')) : OK_DATASET_STATUS;
}

/** When a source's data is from: a query's or calculation's last successful run, else when it was added. */
export function getDatasetUpdatedAt(dataset: Dataset, run: DatasetRun): number | null {
  if (dataset.source.kind !== 'query' && dataset.source.kind !== 'calc') return dataset.updated?.at ?? null;
  const last = getLastSuccessfulRun(run);
  return last === null || last.undated === true ? null : last.at;
}

/** "first 12 rows only" for a cut table; empty when it isn't cut. */
export function describeTruncatedTable(table: Table | null, capitalized = false): string {
  if (table?.cut === undefined) return '';
  const { length: rows } = table.rows;
  if (!rows) return capitalized ? uiText('Rows missing') : uiText('rows missing');
  const text = rows === 1 ? uiText('first 1 row only') : uiFormat`first ${decimal.format(rows)} rows only`;
  return capitalized ? text.charAt(0).toLocaleUpperCase(uiLocale()) + text.slice(1) : text;
}

function getFailureTone(run: DatasetRun): DatasetStatus['tone'] {
  if (getConnectionFix(run) !== null) return 'warn';
  return run.status === 'declined' ? 'ok' : 'bad';
}

/** "now" is under a minute (59.5 s). */
export function isJustNow(from: number, now: number): boolean {
  return now - from <= 59_500;
}

const RELATIVE_TIME_UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];
const narrowRelative = new Intl.RelativeTimeFormat(uiLocale('en'), { numeric: 'always', style: 'narrow' });
const longRelative = new Intl.RelativeTimeFormat(uiLocale('en'), { numeric: 'always', style: 'long' });

/** How long ago `from` was: "5m ago", or long: "5 minutes ago". */
export function formatTimeAgo(from: number, now: number, long = false): string {
  const seconds = Math.round((Math.min(from, now) - now) / 1000);
  const distance = Math.abs(seconds);
  if (distance < 60) return long ? uiText('just now') : narrowRelative.format(0, 'second');
  let unit: Intl.RelativeTimeFormatUnit = 'minute';
  let unitSeconds = 60;
  for (const [stepUnit, stepSeconds] of RELATIVE_TIME_UNITS)
    if (distance >= stepSeconds) {
      unit = stepUnit;
      unitSeconds = stepSeconds;
      break;
    }
  return (long ? longRelative : narrowRelative).format(Math.round(seconds / unitSeconds), unit);
}

export function getFileDatasetStatus(dataset: Dataset, now: number): DatasetStatus {
  const updated = dataset.updated;
  if (updated === null) return makeDatasetStatus('warn', uiText('Update time not recorded'));
  if (!isDatasetStale(dataset, now)) return OK_DATASET_STATUS;
  const { at, by } = updated;
  if (isJustNow(at, now)) {
    return makeDatasetStatus('warn', by === '' ? uiText('Added now by someone, stale') : uiFormat`Added now by ${by}, stale`);
  }
  const added = (when: string) => by === '' ? uiFormat`Added ${when} by someone, stale` : uiFormat`Added ${when} by ${by}, stale`;
  return {
    tone: 'warn',
    status: added(formatTimeAgo(at, now)),
    heard: added(formatTimeAgo(at, now, true)),
  };
}

export function getBaseDatasetStatus(dataset: Dataset, run: DatasetRun, now: number): DatasetStatus {
  const source = dataset.source;
  if (source.kind === 'unsupported') return makeDatasetStatus('bad', uiFormat`This dashboard can\u2019t read \u201c${source.rawKind}\u201d sources`);
  switch (run.status) {
    case 'running':
      return BUSY_DATASET_STATUS;
    case 'idle':
      return source.kind === 'calc' ? OK_DATASET_STATUS : BUSY_DATASET_STATUS;
    case 'ok':
      if (source.kind === 'calc') return getCalculationStatus(source);
      return source.kind === 'file' ? getFileDatasetStatus(dataset, now) : OK_DATASET_STATUS;
    default:
      return makeDatasetStatus(getFailureTone(run), '');
  }
}

/** A source's status line and tone: busy while it loads, the failure's tone, stale files, cut tables. */
export function getDatasetStatus(dataset: Dataset, run: DatasetRun, now: number): DatasetStatus {
  const base = getBaseDatasetStatus(dataset, run, now);
  const table = getRunTable(run);
  const cut = describeTruncatedTable(table);
  if (cut === '' || base.tone === 'bad' || base.tone === 'busy') return base;
  if (base.status === '') return makeDatasetStatus('warn', describeTruncatedTable(table, true));
  return { tone: 'warn', status: `${base.status}, ${cut}`, heard: `${base.heard}, ${cut}` };
}

/** A source to fix: a connection, a connector turned off, or a bad status. */
export function needsDatasetAttention(dataset: Dataset, run: DatasetRun, now: number): boolean {
  return (
    getConnectionFix(run) !== null || (run.status === 'declined' && run.off === true) || getDatasetStatus(dataset, run, now).tone === 'bad'
  );
}

/** The datasets the page uses (in the order it asked for them), and the rest. */
export function partitionUsedDatasets(datasets: Dataset[], used: Iterable<string>): { used: Dataset[]; unused: Dataset[] } {
  const byId = new Map(datasets.map((dataset) => [dataset.id, dataset]));
  const found: Dataset[] = [];
  for (const id of used) {
    const dataset = byId.get(id);
    if (dataset !== undefined && !found.includes(dataset)) found.push(dataset);
  }
  return { used: found, unused: datasets.filter((dataset) => !found.includes(dataset)) };
}

/** When the oldest of these sources' data is from, and whether any attached file is stale. */
export function getOldestDatasetUpdate(datasets: Dataset[], getRun: GetRun, now: number): { at: number | null; stale: boolean } {
  let oldest: number | null = null;
  let stale = false;
  for (const dataset of datasets) {
    const at = dataset.source.kind !== 'query' ? (dataset.updated?.at ?? null) : (getLastSuccessfulRun(getRun(dataset.id))?.at ?? null);
    if (at !== null && (oldest === null || at < oldest)) oldest = at;
    if (isDatasetStale(dataset, now)) stale = true;
  }
  return { at: oldest, stale };
}

export function getLoadingLabel(context: ToolbarTextContext): string | null {
  if (context.loading === 'again') return uiText('Refreshing\u2026');
  if (context.loading !== 'first' || context.loadingNow <= 0) return null;
  return context.loadingNow === 1 ? uiText('Loading 1 source') : uiFormat`Loading ${decimal.format(context.loadingNow)} sources`;
}

/** "Updated now", "Updated 5 mins ago" under an hour, else "Updated 3 hours ago". */
export function formatUpdatedAgo(at: number, now: number): string {
  if (isJustNow(at, now)) return uiText('Updated now');
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 60) return minutes === 1 ? uiText('Updated 1 min ago') : uiFormat`Updated ${decimal.format(minutes)} mins ago`;
  return uiFormat`Updated ${formatTimeAgo(at, now, true)}`;
}

/** The toolbar's own words: sources waiting to be tried again, loading, or when the data was last updated. */
export function getToolbarText(context: ToolbarWordsContext): string | null {
  if (context.retrying !== undefined && context.retrying > 0) return describeRetryingSources(context.retrying);
  return getLoadingLabel(context) ?? (context.updatedAt !== null ? formatUpdatedAgo(context.updatedAt, context.now) : null);
}
