/**
 * Making the agent's edits into one logged edit. The workbook is opened in a sync session, as the page opens it
 * (answerBeforeCalculating, the server's revision, a load of its lines); the agent's edits are queued there as the engine's
 * own edits, and each recorded edit the session would send is taken as saved at once. What they recorded, together,
 * is one edit of the log: its operations and the format version they were written in.
 */

import { type ChartHost, chartEdits, type WidgetLookup } from './charts.ts';
import type { EditContext } from './edits.ts';
import { type Engine, type EngineMessage, type EngineSession, isCount, isObject } from './engine.ts';
import { AgentError } from './errors.ts';
import type { WorkbookContents } from './workbook.ts';

/** A save over this many bytes of JSON is refused (a page splits big pastes itself). */
export const MAX_EDIT_BYTES = 8 * 1024 * 1024;

/** Ten letters for the ids an edit makes (sheets, rows, columns): the page's own newIdCode is ten of a–z. */
export function newIdCode(): string {
  let code = '';
  for (const byte of crypto.getRandomValues(new Uint8Array(10))) code += String.fromCharCode(97 + (byte % 26));
  return code;
}

/** The engine's newest format version, and the locale it gives a new workbook. */
export function describeEngine(engine: Engine): { newest: number; localeOfANewWorkbook: string } {
  const described = engine.utility({ kind: 'describeSharedCode' });
  const locales = engine.utility({ kind: 'readLocales' });
  return {
    newest: isCount(described.newestFormatVersion) ? described.newestFormatVersion : 0,
    localeOfANewWorkbook: typeof locales.localeOfANewWorkbook === 'string' ? locales.localeOfANewWorkbook : 'en-US',
  };
}

/** Whether the session took `ops` as the whole of its history up to `revision`, given as the engine writes a load. */
function isHistoryLoaded(session: EngineSession, ops: unknown[], revision: number, newest: number): boolean {
  const asLines = session.answer({ kind: 'linesOfLoad', ops });
  if (asLines.kind !== 'linesOfLoad' || typeof asLines.lines !== 'string') return false;
  const state = session.answer({ kind: 'receiveLinesOfLoad', from: 0, revision, v: newest, lines: asLines.lines, next: null });
  return state.isLoaded === true && state.confirmedRevision === revision;
}

/**
 * A sync-mode session of the workbook after `ops`, told it is at `revision`: the page's own start. With `person` (an
 * engine person id) it is also told who makes the edits, as a page tells it who its viewer is: the engine then refuses
 * what that person's protections keep from them.
 */
export function syncSession(engine: Engine, ops: unknown[], revision: number, newest: number, person?: string): EngineSession {
  const session = engine.session();
  session.answer({ kind: 'answerBeforeCalculating' });
  session.answer({ kind: 'receiveServerRevision', revision });
  if (revision > 0 && !isHistoryLoaded(session, ops, revision, newest)) {
    session.free();
    throw new AgentError('historyDoesNotMatch', 'The Sheet could not load its saved edits before applying the update.');
  }
  if (person !== undefined) session.answer({ kind: 'receivePerson', person: { kind: 'user', userId: person } });
  return session;
}

/** The engine's readWorkbook answer as WorkbookContents, or null when it is not one. */
export function workbookOf(answer: EngineMessage): WorkbookContents | null {
  return answer.kind === 'workbookContents' && Array.isArray(answer.sheets) ? (answer as unknown as WorkbookContents) : null;
}

/**
 * The workbook after `ops`, in a session that applied them (a load leaves deleted rows' and columns' cells out, so
 * they could not be brought back): what a chart read needs where an input's corner was deleted. null when they do not
 * apply.
 */
export function undeleted(engine: Engine, ops: unknown[]): WorkbookContents | null {
  const session = engine.session();
  try {
    if (session.answer({ kind: 'apply', ops }).kind !== 'applied') return null;
    return workbookOf(session.answer({ kind: 'readWorkbook' }));
  } finally {
    session.free();
  }
}

/** What the agent's edits are recorded on: the engine, and the log as it stands. */
export interface RecordingLog {
  engine: Engine;
  /** Each logged edit's operations, in order. */
  steps: readonly unknown[][];
  /** The newest format version the engine takes. */
  newest: number;
  localeOfANewWorkbook: string;
  widgets: WidgetLookup;
  /** Who the edits are made as (an engine person id): the editor a new protection names when it names none. */
  person?: string;
}

/** One edit for the log: its operations and their format version. */
export interface RecordedEdit {
  v: number;
  ops: unknown[];
}

/**
 * Makes edits in a session of the workbook as it stands (`make` queues the engine's own edits, as the page's editor
 * does) and gives the operations they recorded as one edit. A refusal throws an AgentError. Edits that change nothing
 * give null.
 */
export function recordEdits(log: RecordingLog, make: (context: EditContext) => void): RecordedEdit | null {
  const { engine } = log;
  const revision = log.steps.length;
  const before = log.steps.flat();
  let session = syncSession(engine, before, revision, log.newest, log.person);
  try {
    const ops: unknown[] = [];
    let version = 0;
    // The revisions the session has seen saved past the log's, and the edits queued.
    let saved = 0;
    let queuedEdits = 0;
    const context: EditContext = {
      read: () => {
        const workbook = workbookOf(session.answer({ kind: 'readWorkbook' }));
        if (!workbook) throw new AgentError('unreadableEdit', 'The engine did not read the workbook back.');
        return { locale: log.localeOfANewWorkbook, ...workbook, revision };
      },
      queue: (edit) => {
        const opId = `edit-${++queuedEdits}`;
        // No shownToThePerson: that is the page's, for a paste it shows the person first (toBeShownFirst). The agent's
        // writes show nothing first, so a formula's own words, in any script and however many, are not asked about.
        const queued = session.answer({ kind: 'queueEdit', opId, newIdCode: newIdCode(), edit });
        if (queued.kind === 'nothingToChange') return queued;
        let step = isObject(queued.syncState) ? queued.syncState.nextStep : null;
        if (queued.kind !== 'editQueued' || !isObject(step) || step.kind !== 'sendEdit' || !isObject(step.recordedEdit)) {
          const code = typeof queued.refusal === 'string' ? queued.refusal : queued.kind === 'toBeShownFirst' ? 'toBeShownFirst' : 'unreadableEdit';
          throw new AgentError(code, `The Sheet refused it: ${code}.`, isObject(queued.data) ? queued.data : {});
        }
        // An edit too large to send whole comes in parts (<opId>.0, <opId>.1, …), each sent once the one before is
        // saved: all of them make the edit.
        while (isObject(step) && step.kind === 'sendEdit' && isObject(step.recordedEdit)) {
          const recorded = step.recordedEdit;
          if (Array.isArray(recorded.ops)) ops.push(...recorded.ops);
          if (isCount(recorded.v)) version = Math.max(version, recorded.v);
          const answer = session.answer({ kind: 'receiveSendOutcome', opId: step.opId, outcome: { kind: 'saved', revision: revision + ++saved } });
          const state = isObject(answer.syncState) ? answer.syncState : answer;
          step = isObject(state.nextStep) ? state.nextStep : null;
        }
        return queued;
      },
      // Operations no edit of the engine makes: checked by applying everything with them in a session of their own,
      // then a new sync session that holds them.
      apply: (raw, v) => {
        const check = engine.session();
        try {
          const applied = check.answer({ kind: 'apply', ops: [...before, ...ops, ...raw] });
          if (applied.kind !== 'applied') throw new AgentError(String(applied.refusal ?? 'unreadableEdit'), `The Sheet refused it: ${String(applied.refusal ?? applied.kind)}.`);
        } finally {
          check.free();
        }
        ops.push(...raw);
        version = Math.max(version, v);
        saved++;
        session.free();
        session = syncSession(engine, [...before, ...ops], revision + saved, log.newest, log.person);
      },
      answer: (request) => session.answer(request),
      utility: (request) => engine.utility(request),
      ...(log.person === undefined ? {} : { person: log.person }),
    };
    const host: ChartHost = {
      context,
      apply: (raw, v) => context.apply(raw, v),
      widgets: log.widgets,
      undeleted: (more) => undeleted(engine, [...before, ...ops, ...more]),
      newIdCode,
    };
    context.charts = chartEdits(host);
    make(context);
    if (ops.length === 0) return null;
    if (JSON.stringify(ops).length > MAX_EDIT_BYTES) throw new AgentError('editTooLarge', `The edits come to over ${MAX_EDIT_BYTES / 1024 / 1024} MB: send them in parts.`);
    return { v: version, ops };
  } finally {
    session.free();
  }
}
