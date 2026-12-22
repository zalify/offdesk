/** The Sources panel's words. */

import { uiFormat, uiLocale, uiText } from '../i18n/locale.ts';

const decimal = new Intl.NumberFormat(uiLocale('en-US'));

/** "1 row", "12 rows". */
export function plural(count: number, one: string, other: string): string {
  const value = decimal.format(count);
  switch (one) {
    case 'row': return count === 1 ? uiFormat`${value} row` : uiFormat`${value} rows`;
    case 'file': return count === 1 ? uiFormat`${value} file` : uiFormat`${value} files`;
    case 'item': return count === 1 ? uiFormat`${value} item` : uiFormat`${value} items`;
    case 'parameter': return count === 1 ? uiFormat`${value} parameter` : uiFormat`${value} parameters`;
    case 'query': return count === 1 ? uiFormat`${value} query` : uiFormat`${value} queries`;
    case 'calculation': return count === 1 ? uiFormat`${value} calculation` : uiFormat`${value} calculations`;
    case 'saved source': return count === 1 ? uiFormat`${value} saved source` : uiFormat`${value} saved sources`;
    case 'key': return count === 1 ? uiFormat`${value} key` : uiFormat`${value} keys`;
    case 'minute': case 'hour': case 'day': return new Intl.NumberFormat(uiLocale(), { style: 'unit', unit: one, unitDisplay: 'long' }).format(count);
    default: return `${value} ${count === 1 ? one : other}`;
  }
}

export const SOURCES_LABEL = uiText('Sources');
export const NO_SOURCES_MESSAGE = uiText('No sources yet.');
export const EDIT_LABEL = uiText('Edit');
export const TEST_LABEL = uiText('Test');
export const TEST_WITHOUT_SAVING_LABEL = uiText('Test without saving');
export const SAVE_ANYWAY_LABEL = uiText('Save anyway');
export const CLOSE_LABEL = uiText('Close');
export const COPIED_LABEL = uiText('Copied');
export const COPY_LABEL = uiText('Copy');
export const DOWNLOAD_LABEL = uiText('Download');
export const EXPAND_LABEL = uiText('Expand');
export const REFRESH_LABEL = uiText('Refresh');
export const RETRY_LABEL = uiText('Retry');
export const SHOW_MORE_LABEL = uiText('Show more');
export const SHOW_LESS_LABEL = uiText('Show less');
export const HISTORY_LABEL = uiText('History');
export const RESTORE_LABEL = uiText('Restore');
export const BACK_LABEL = uiText('Back');
export const DETAILS_LABEL = uiText('Details');
export const UNSET_LABEL = uiText('Unset');
export const ANSWER_LABEL = uiText('Answer');
export const RESULT_LABEL = uiText('Result');
export const FILE_LABEL = uiText('File');
export const QUERY_LABEL = uiText('Query');
export const CODE_LABEL = uiText('Code');
export const TRANSFORM_LABEL = uiText('Transform');
export const FORMULA_LABEL = uiText('Formula');
export const INPUTS_LABEL = uiText('Inputs');
export const NAME_LABEL = uiText('Name');
export const DESCRIPTION_LABEL = uiText('Description');
export const SET_BY_THE_PAGE_LABEL = uiText('Set by the page');
export const RESULT_ROWS_LABEL = uiText('Result rows');
export const BACK_TO_SOURCES_LABEL = uiText('Back to Sources');
export const FILES_GROUP_NAME = uiText('Files');
export const STORAGE_GROUP_NAME = uiText('Records');
export const CALCULATIONS_GROUP_NAME = uiText('Calculations');
export const UNUSED_SOURCE_DESCRIPTION = uiText('Nothing in this artifact uses this source.');
export const NOTHING_LINKS_HERE_MESSAGE = uiText('Nothing on the page links here.');
export const NOT_READ_BY_PAGE_MESSAGE = uiText('Not read by the page.');
export const CONNECTOR_SAID_LABEL = uiText('The connector said');
export const WHAT_THE_ERROR_SAID_LABEL = uiText('What the error said');
export const COPY_THE_ERROR_LABEL = uiText('Copy the error');
export const LOADER_CODE_LABEL = uiText('The loader\u2019s code');
export const COPY_LOADER_LABEL = uiText('Copy the loader');
export const FORMULA_CODE_LABEL = uiText('The calculation\u2019s formula');
export const COPY_FORMULA_LABEL = uiText('Copy formula');
export const CALLS_LABEL = 'calls';
export const DIDNT_RUN_LABEL = uiText('Didn\u2019t run');
export const DIDNT_LOAD_LABEL = uiText('Didn\u2019t load');
export const LOADING_LABEL = uiText('Loading\u2026');
export const REFRESHING_LABEL = uiText('Refreshing\u2026');
export const JUST_NOW_LABEL = uiText('Just now');
export const COPY_FAILED_MESSAGE = uiText('Couldn\u2019t copy.');
export const EDIT_FILE_TITLE = uiText('Edit file');
export const REPLACE_WITH_FILE_LABEL = uiText('Replace with a file\u2026');
export const NOT_SAVED_LABEL = uiText('not saved');
export const SAVE_RETRY_MESSAGE = uiText('Couldn\u2019t save. Try again in a moment.');
export const UNSAVED_WORDS = uiText('What you changed hasn\u2019t been saved.');
export const UNSAVED_TYPED_WORDS = uiText('What you typed hasn\u2019t been saved.');
export const A_CONNECTOR_LABEL = uiText('a connector');
export const NOT_IN_QUERY_NOW_NOTE = uiText('Not in the query now');
export const NOW_TYPED_NOTE = uiText('Now typed in the query');
export const nowSetByPageNote = (name: string): string => uiFormat`Now set by the page: ${name}`;
export const nowValueNote = (value: string): string => uiFormat`Now ${value}`;
export const ORIGINAL_QUERY_TITLE = uiText('Original query');
export const EDITED_QUERY_TITLE = uiText('You edited the query');
export const THIS_IS_THE_QUERY_NOW = uiText('This is the query now');
export const RESTORE_NOTE = uiText('Restore puts it in the fields. Nothing changes until you save.');
export const DIFFERENT_FORMAT_MESSAGE =
  uiText('This version was saved in a different format, so it can\u2019t be restored here. Ask your agent to bring it back.');
export const LOAD_NEW_DATA_LABEL = uiText('Load new data');
export const ABOUT_SOURCES_TITLE = uiText('About sources');
export const SAVED_DATA_LABEL = uiText('Saved data');
export const SOURCES_LOAD_FROM_MESSAGE = uiText('Each source loads from a connector, a file, or records saved in this artifact.');
export const SAVED_FILES_MESSAGE = uiText('Files are stored in this artifact and deleted with it.');
export const RESULTS_REUSED_MESSAGE = uiText('Editors can choose how long results are reused before new ones load.');
export const REFRESH_LOADS_NOW_MESSAGE = uiText('The refresh button loads new results now.');
export const ONLY_QUERY_ARGS_MESSAGE = uiText('Only a query\u2019s arguments can be edited.');
export const QUERY_CONCURRENT_EDIT_MESSAGE = uiText('Someone may have changed this source; Cancel to reload.');
export const QUERY_SAVE_FAILED_MESSAGE = uiText('Couldn\u2019t save. Someone may have changed this source; Cancel to reload.');
export const TEST_DIDNT_RUN_MESSAGE = uiText('The test didn\u2019t run. Try again.');
export const TESTING_LABEL = uiText('Testing\u2026');
export const TEST_RESULT_LABEL = uiText('Test result');
export const SOURCE_CHANGED_MESSAGE = uiText('The source changed meanwhile. Try again.');
export const FILE_REPLACED_MESSAGE = uiText('Someone replaced this file meanwhile; Cancel loads theirs.');
export const FILE_UPLOAD_FAILED_MESSAGE = uiText('The file didn\u2019t upload. Try again.');
export const FILE_TOO_LARGE_MESSAGE = uiText('The file is too large to attach. Choose a smaller one.');
export const FILE_UNREAD_MESSAGE = uiText('Couldn\u2019t read that file. Choose it again, or a smaller one.');
export const FILE_NOT_UTF8_MESSAGE =
  uiText('That file isn\u2019t UTF-8 text, the one encoding the page reads. Save it as UTF-8 (in Excel, CSV UTF-8) and choose it again.');
export const CHOOSE_DATA_FILE_MESSAGE = uiText('Choose a .csv, .tsv or .json file.');
export const TOO_LARGE_REPLACED_NOTE = uiText('Too large to edit as text here; Save attaches it as it is.');
export const TOO_LARGE_STORED_NOTE = uiText('Too large to edit as text here; Replace with a file\u2026 puts another in its place.');

export const editFileOfLabel = (name: string): string => uiFormat`Edit the file of ${name}`;
export const editSourceLabel = (name: string): string => uiFormat`Edit ${name}`;
export const couldNotSaveMessage = (reason: string): string => uiFormat`Couldn\u2019t save: ${reason}`;
export const couldNotSaveSourceMessage = (name: string): string => uiFormat`Couldn\u2019t save ${name}.`;
export const testResultNotSavedMessage = (rows: string): string => uiFormat`Test result: ${rows}, not saved.`;
export const discardChangesQuestion = (name: string): string => uiFormat`Discard your changes to ${name}?`;
export const savedRowsMessage = (rows: string): string => uiFormat`Saved \u00b7 ${rows}`;
export const backToSourceLabel = (name: string): string => uiFormat`Back to ${name}`;
export const refreshSourceLabel = (name: string): string => uiFormat`Refresh ${name}`;
export const retrySourceLabel = (name: string): string => uiFormat`Retry ${name}`;
export const openInHostTip = (host: string): string => uiFormat`Open in ${host}`;
export const openSourceInHostLabel = (name: string, host: string): string => uiFormat`Open ${name} in ${host} (opens in a new tab)`;
export const expandResultLabel = (name: string): string => uiFormat`Expand the result of ${name}`;
export const copyResultLabel = (name: string): string => uiFormat`Copy the result of ${name}`;
export const downloadSourceLabel = (name: string): string => uiFormat`Download ${name}`;
export const resultOfLabel = (name: string): string => uiFormat`Result of ${name}`;
export const copyNamedLabel = (name: string): string => uiFormat`Copy ${name}`;
export const expandNamedLabel = (name: string): string => uiFormat`Expand ${name}`;
export const setByThePageNote = (name: string): string => uiFormat`Set by the page: ${name}`;
export const connectorSaidLabel = (connector: string): string => (connector === '' ? CONNECTOR_SAID_LABEL : uiFormat`${connector} said`);
export const notInArtifactMessage = (name: string): string => uiFormat`${name} is not in this artifact`;
export const waitingOnLabel = (name: string): string => uiFormat`Waiting on ${name}`;
export const didntRunLabel = (name: string): string => uiFormat`${name} didn\u2019t run`;
export const didntLoadLabel = (name: string): string => uiFormat`${name} didn\u2019t load`;
export const noToolNamedMessage = uiText('Or it has no tool named');
export const nothingSetsMessage = (name: string): string => uiFormat`Nothing in this artifact sets {{${name}}}.`;
export const notValidJsonMessage = (reason: string): string => uiFormat`Not valid JSON: ${reason}`;
export const editedNote = (when: string, by: string | null): string => (by === null || by === '' ? uiFormat`Edited on ${when}` : uiFormat`Edited ${when} by ${by}`);
export const loadNewDataChoiceLabel = (choice: string): string => uiFormat`Load new data: ${choice}`;
export const pickedFileNotSavedMessage = (name: string, size: string): string => uiFormat`${name} \u00b7 ${size}, not saved.`;
export const storedFileProblemNote = (problem: string): string => uiFormat`${problem} Replace it with a file.`;

export function describeConnectorGroupLabel(connector: string, count: number): string {
  return `${connector}, ${plural(count, 'query', 'queries')}`;
}

export function describeFilesGroupLabel(count: number): string {
  return plural(count, 'file', 'files');
}

export function describeStorageGroupLabel(count: number): string {
  return plural(count, 'saved source', 'saved sources');
}

export function describeCalculationsGroupLabel(count: number): string {
  return plural(count, 'calculation', 'calculations');
}

export function formatResultRowCount(count: number): string {
  return plural(count, 'row', 'rows');
}

export function lostColumnsMessage(columns: readonly string[]): string {
  return uiFormat`The stored file had ${columns.join(', ')}, which this one doesn\u2019t.`;
}

export function calculationArgumentUsageLabel(name: string | null, index: number): string {
  if (name !== null) return uiFormat`used as ${name} in the formula`;
  const place = index + 1;
  const suffix = place === 1 ? 'st' : place === 2 ? 'nd' : place === 3 ? 'rd' : 'th';
  return uiLocale().startsWith('en') ? `${decimal.format(place)}${suffix} argument of the formula` : uiFormat`Formula argument ${decimal.format(place)}`;
}

export function historyDifferenceLabel(count: number): string {
  return count === 1 ? uiFormat`${decimal.format(count)} line differs from the query now` : uiFormat`${decimal.format(count)} lines differ from the query now`;
}

/** "12 rows · not saved", and "· out of date" once the fields changed. */
export function testResultNoteLabel(rows: string, stale: boolean): string {
  return stale ? uiFormat`${rows} \u00b7 not saved \u00b7 out of date` : uiFormat`${rows} \u00b7 not saved`;
}

export const WAITING_ON_WORDS = uiText('Waiting on');
export const DIDNT_RUN_WORDS = uiText('didn\u2019t run');
export const DIDNT_LOAD_WORDS = uiText('didn\u2019t load');

const oneDecimalSeconds = new Intl.NumberFormat(uiLocale('en-US'), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });

/** One line of a query's calls: "{tool} ×{n} · {time}", plus "· failed". */
export function describeToolCallLine(call: { tool: string; n: number; ms: number; ok: boolean }): string {
  const name = call.n > 1 ? `${call.tool} ×${call.n}` : call.tool;
  const time = call.ms < 1000 ? uiFormat`${call.ms} ms` : uiFormat`${oneDecimalSeconds.format(call.ms / 1000)} s`;
  return call.ok ? `${name} \u00b7 ${time}` : uiFormat`${name} \u00b7 ${time} \u00b7 failed`;
}

/** A filter's value as the tooltip shows it: lists joined, nothing as "Unset". */
export function formatParameterValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return UNSET_LABEL;
  if (Array.isArray(value)) return value.length === 0 ? UNSET_LABEL : value.map(String).join(', ');
  return String(value);
}
