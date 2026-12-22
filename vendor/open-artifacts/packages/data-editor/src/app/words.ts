/** The words of the page's chrome: toolbar, side panels, notices and the empty page. */

import { uiFormat, uiLocale, uiText } from '../i18n/locale.ts';

export const SOURCES_PANEL_NAME = uiText('Sources');
export const DESIGN_PANEL_NAME = uiText('Properties');
export const HISTORY_PANEL_NAME = uiText('History');

export const SOURCES_TIP = uiText('Sources: see where numbers come from');
/** The Sources tooltip with the count: "Sources (12): see where numbers come from". */
export const countedSourcesTip = (count: number): string => (count > 0 ? uiFormat`${countedSourcesName(count)}: see where numbers come from` : SOURCES_TIP);
export const HIDE_SOURCES_TIP = uiText('Hide sources');
export const SOURCES_DISABLED_BY_COMMENTS = uiText('Leave comment mode to see sources.');
export const DESIGN_DISABLED_BY_COMMENTS = uiText('Leave comment mode to change the design.');
export const DESIGN_DISABLED_BY_EDITING = uiText('Finish editing to change the design');
export const HISTORY_DISABLED_BY_COMMENTS = uiText('Leave comment mode to see history.');

export const SOURCES_OPEN_MESSAGE = uiText('Sources open. Click a number or a chart to see its source.');
export const SOURCES_CLOSED_MESSAGE = uiText('Sources closed.');
export const DESIGN_OPEN_MESSAGE = uiText('Properties open.');
export const DESIGN_CLOSED_MESSAGE = uiText('Properties closed.');
export const HISTORY_OPEN_MESSAGE = uiText('History open.');
export const HISTORY_CLOSED_MESSAGE = uiText('History closed.');
export const VERSION_SHOWN_MESSAGE = uiText('Showing an earlier version with today\u2019s data.');
export const LATEST_SHOWN_MESSAGE = uiText('Back on the latest version.');
export const showingSourceMessage = (name: string): string => uiFormat`Showing ${name} in Sources.`;
export const sourceStopDescription = (source: string): string => uiFormat`${source}. Press Enter to see it in Sources.`;

export const REFRESH_LABEL = uiText('Refresh');
export const REFRESH_TIP = uiText('Run every live query again.');
export const REFRESHING_LABEL = uiText('Refreshing\u2026');
export const LOADING_DATA_LABEL = uiText('Loading data\u2026');
export const STALE_NUMBERS_TIP = uiText('Some saved numbers are stale.');

export const READ_ONLY_LABEL = uiText('Read-only');
export const SAVING_LABEL = uiText('Saving\u2026');
export const UNSAVED_EDITS_LABEL = uiText('Unsaved edits');
export const SAVED_AUTOMATICALLY_LABEL = uiText('Saved automatically');
export const AUTO_SAVE_TIP = uiText('Every change saves automatically');
export const SYNCING_LABEL = uiText('Syncing\u2026');
export const SYNC_FAILED_LABEL = uiText('Couldn\u2019t sync \u2014 click to retry');
export const SYNCED_LABEL = uiText('All changes synced');
export const SAVE_FAILED_LABEL = uiText('Couldn\u2019t save');
export const LOADING_LATEST_LABEL = uiText('Loading the latest content\u2026');

export const DRAFT_SHOWN_TEXT = uiText('Draft. Only people who can edit can see it until you save.');
export const NEW_DRAFT_UNSTARTED_TEXT = uiText('Your new draft hasn\u2019t started. Cancel to go back.');
export const DRAFT_UNSTARTED_TEXT = uiText('Your draft hasn\u2019t started. Cancel to start over.');
export const SAVED_SHOWN_TEXT = uiText('Showing the saved artifact. Press Redo to see the draft again.');

export const EMPTY_DASHBOARD_TEXT = uiText('Nothing here yet');
export const CHOOSE_FORMAT_TEXT = uiText('Choose a format.');
export const IMPORT_FILE_LABEL = uiText('Import a file');
export const IMPORT_FILE_HINT = uiText('CSV, Excel, or JSON');
export const STORING_FILE_LABEL = uiText('Importing\u2026');
export const FILE_NOT_STORED_LABEL = uiText('Not imported');
export const removeFileLabel = (name: string): string => uiFormat`Remove ${name}`;
export const BUILD_LABEL = uiText('Build');
export const BUILDING_LABEL = uiText('Sending\u2026');
/** Under Build: what it sends. */
export const buildHint = (files: number): string =>
  files === 0 ? uiText('Sends your agent the format. It asks where the numbers come from.')
    : files === 1 ? uiText('Sends your agent the format and the file.') : uiFormat`Sends your agent the format and the ${files} files.`;
export const sentToAgentText = (agent: string): string => uiFormat`Sent to ${agent || uiText('the agent')}`;
export const WAITING_FOR_AGENT_TEXT = uiText('Waiting for an agent');
export const WAITING_FOR_AGENT_NOTE =
  uiText('An agent gets this request when it takes this dashboard over. To hand it to one now, open Ask Agent at the top: pick a session, or copy the prompt there into your agent.');
export const nextTurnNote = (agent: string): string => uiFormat`${agent || uiText('The agent')} gets it on its next turn. If it is idle, send it a message there to start one.`;
export const STAGED_TEXT = uiText('In your agent\u2019s chat');
export const STAGED_NOTE = uiText('The request is in your agent\u2019s message box: send it there to start.');
export const unreadableImportMessage = (names: readonly string[]): string =>
  names.length === 1 ? uiFormat`${names[0]} isn\u2019t CSV, Excel, or JSON.` : uiFormat`${names.join(', ')} aren\u2019t CSV, Excel, or JSON.`;
export const largeImportMessage = (name: string, limit: number): string => uiFormat`${name} is larger than ${Math.floor(limit / (1024 * 1024))} MB.`;
export const importFailedMessage = (name: string): string => uiFormat`Couldn\u2019t import ${name}.`;
export const MAKING_PAGE_TEXT = uiText('Making your page\u2026');
export const USUALLY_A_FEW_MINUTES_TEXT = uiText('Usually a few minutes');
export const TAKING_LONGER_TEXT = uiText('Taking longer than usual');
export const WORKING_TIPS = {
  select: uiText('Select any text to ask the agent about it.'),
  sources: uiText('Open Sources to see where a number comes from.'),
  change: uiText('Ask the agent to change anything on the page.'),
} as const;

export const OPEN_FAILED_TITLE = uiText('This dashboard could not open');
export const OPENING_LABEL = uiText('Opening the dashboard');
export const CLOSE_PANEL_LABEL = uiText('Close');
export const RESIZE_PANEL_LABEL = uiText('Resize the panel');
export const RESIZE_SHEET_LABEL = uiText('Resize sheet');
export const COMMENTS_HINT = uiText('Turn on commenting and click the page.');

/** "one source needs attention" / "3 sources need attention". */
export function formatAttentionCount(n: number): string {
  return n === 1 ? uiText('one source needs attention') : uiFormat`${n.toLocaleString(uiLocale(globalThis.navigator?.language))} sources need attention`;
}

/** "Sources (12)": the Sources button's name once there are sources, with the real count. */
export function countedSourcesName(count: number): string {
  return count > 0 ? `${SOURCES_PANEL_NAME} (${count})` : SOURCES_PANEL_NAME;
}

/** The count the Sources button's badge shows: "99+" past 99. */
export function formatSourcesBadge(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/** "{tip} ({note})". */
export function withNote(tip: string, note: string | null): string {
  return note === null ? tip : `${tip} (${note})`;
}
