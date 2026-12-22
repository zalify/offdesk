import type { SheetsHost } from '../host/sheets-host.ts';
import { installGridTapStops } from '../ui/grid-tap-stops.ts';
import { holdFocusEventsDuringTyping } from '../ui/toolbar-tooltip.tsx';
import type { ConnectionListeners, ConnectionPage } from '../store/sheet-connection.ts';
import type { PlaceholderNotice } from '../placeholder/sheet-placeholder.tsx';
import type { OpenedWorkbook } from '../engine/worker-workbook.ts';
import type { ChartsForXlsx } from '../export/xlsx-chart-descriptions.ts';
import { NO_FILES_FOR_AGENT, createFilesForAgent } from '../agent/files-for-agent.ts';
import { watchTabVisibility } from './tab-visibility.ts';
import { setKeysOffCellsState, keepSheetFieldTapsInside, awaitBoxThenKeys } from './keys-off-cells.ts';
import { keepKeysOffCellsOnFrame } from '../shell/frame-title.ts';
import { isGridOrGridPopupTrigger } from '../dom/grid-role.ts';
import { loadFunctionWords } from '../shell/bottom-insets.ts';
import { watchInputOfPerson } from './input-watch.ts';
import { watchPlaceholderCellPresses, placeholderCellPressOf, chartKindNameOrAny } from '../charts/chart-words.ts';
import { setRefreshedCellPalette } from '../format/cell-colors.ts';
import { stopReplayedKeydowns } from './replayed-keys.ts';
import { yieldF6ToToasts } from './f6-guard.ts';
import { hasInteractiveToast, setUpUiRootElement } from '../shell/ui-root.tsx';
import { restoreChosenTheme } from '../shell/root-theme.ts';
import { preloadMonoFont } from '../grid/cell-drawing.tsx';
import { forbidFramesInDocument, createChartFrameDocumentSource, INTERACTIVE_FRAME_FILE } from '../charts/frame-document.ts';
import { createWordsOfLoad } from '../shell/load-announcer.ts';
import { createSheetPlaceholder } from '../placeholder/sheet-placeholder.tsx';
import { reportErrorSoftly, loadSheetsEngineOnce, reportErrorsSoftlyAt } from '../engine/loader.ts';
import { readStoredZoom } from '../grid/zoom.ts';
import { installPageGuards, closeTopOverlayOnEscape } from './page-guards.ts';
import { throttleViewChanges } from '../shell/view-throttle.ts';
import { mountSheetStatusAnnouncer, sheetProblemSummary, sheetStatusOf } from '../shell/sheet-status.ts';
import { createConnectionNews, type ConnectionNews } from '../shell/connection-news.ts';
import { openSheetConnection } from '../store/sheet-connection.ts';
import { openSheetStream } from '../store/sheet-stream.ts';
import { browserTimeZone } from './browser-locale.ts';
import { isConnectionNewsCoveredBySaveCard } from '../ui/save-status.tsx';
import { createFrameChrome } from '../shell/frame-chrome.ts';
import { setTopLayerCloseOfferer } from '../shell/top-layer-close.ts';
import { drawWorkbook } from './draw-workbook.tsx';
import { createSheetAnchorLinks, createGuideFromStream } from '../shell/sheet-links.ts';
import { createCsvExport, type FileExportDeps } from '../export/file-export.ts';
import { createXlsxDownload } from '../export/xlsx-download.ts';
import { deflateRawCompressor } from '../export/zip.ts';
import { createAgentSampler, askSamplingPermission, isSamplingGranted } from '../agent/sampling.ts';
import { makeAskForCommands } from '../ui/ask-for-commands.ts';
import { createChatWithAgent } from '../agent/chat-with-agent.ts';
import { createHostComments, commentsForOtherSheet } from '../comments/agent-ai-comments.ts';
import { createChangesByAgentTracker } from '../agent/changes-by-agent.ts';
import { createChartCodeStore, waitForChartCode } from '../charts/chart-code.ts';
import { batchRevisionsRead, createVersionHistoryReader, createVersionSummaries } from '../history/history-reader.ts';
import { untilWorkbookSaved } from '../export/csv.ts';
import { createEarlierVersionLooks, createChartSends } from '../history/earlier-version.ts';
import { createChartWidgetNodes } from '../charts/widget-nodes.ts';
import { createChartEditsByAgent, createChartNodeCopier } from '../charts/agent-edits.ts';
import { createStockChartMaker, createChartWriterByAgent, NO_CHART_MAKER } from '../charts/new-charts.ts';
import { createTurnChangesTracker, withTurnTakeBackGuard } from '../agent/turn-changes.ts';
import { createWorkbookPainter, preferredLocales } from './workbook-painter.ts';
import { makeRefreshesHeard } from '../ui/cell-menu/handyman.tsx';
import { afterNextFrameOrTimeout } from '../utils/next-frame.ts';
import { inertRoomPresence } from '../presence/selections.ts';
import { createPeopleDirectory } from '../presence/people.ts';
import { createRoomPresence, watchPeersHere } from '../presence/room.ts';
import { createAgentActivityWatcher } from '../agent/activity.ts';
import { NO_VIEW_SHOWN_BY_AGENT } from '../agent/view-shown-feed.ts';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { SheetPeers } from '../shell/SheetPeers.tsx';
import { PageCommentsLayer } from '../comments/PageCommentsLayer.tsx';
import { followFrameMotion } from '../shell/frame-motion.ts';
import { createTableRefreshes, NO_TABLE_REFRESHES } from '../tables/connected-table-host.ts';
import type { SheetId } from '@openartifactsai/sheets-core';
import { isOnPhone } from './media-queries.ts';
import { muteSyntheticGridTouch } from './synthetic-grid-touch.ts';
import { measureSheetTextUnits } from '../view/device-pixels.ts';
import { createInteractiveRunHistory } from '../store/kept-place.ts';
import { putOptionsStartingWithTypedFirst } from '../ui/list-under-cell.tsx';

export interface BootOptions {
  host: SheetsHost;
  app: HTMLElement;
}

export const EXPORT_LABELS = { csv: 'CSV', xlsx: 'Excel' } as const;

const wait = (ms: number): Promise<void> => new Promise((resolve) => void setTimeout(resolve, ms));

export async function bootSheetsPage({ host, app }: BootOptions): Promise<void> {
  const getPage = () => host.page;
  const people = createPeopleDirectory(host.page);
  const otherViewers = createRoomPresence(window, host.page, people);
  const agentActivity = createAgentActivityWatcher(host, window);
  installGridTapStops();
  holdFocusEventsDuringTyping(window);
  // Whether motion is to be reduced comes from the browser's own setting.
  followFrameMotion(window, app.ownerDocument.documentElement);
  let keepKeysOffCells = keepKeysOffCellsOnFrame(window, {
    // A key on the cells, or on a cell's popup trigger that holds no typed text, is one the chat box may take.
    isOfCells: (element) =>
      element === document.body ||
      (element instanceof Element && isGridOrGridPopupTrigger(element) && typedValueOf(element) === ''),
    boxIsAwaited: setKeysOffCellsState,
    hasKeyboard: () => document.hasFocus(),
  });
  let actsHeard = watchInputOfPerson(window, () => performance.now());
  let clicksWhileLoading = watchPlaceholderCellPresses(window, placeholderCellPressOf, ({ isTrusted }) => isTrusted);
  // The newer cell palette is always the one drawn, and lists always put the options that start with what is typed first.
  setRefreshedCellPalette(true);
  putOptionsStartingWithTypedFirst(true);
  stopReplayedKeydowns(window, (target) => target instanceof Element && isGridOrGridPopupTrigger(target));
  yieldF6ToToasts(window, () => hasInteractiveToast(app.ownerDocument));
  let isIosInFrame = window.parent !== window && CSS.supports('-webkit-touch-callout', 'none');
  if (isIosInFrame) keepSheetFieldTapsInside(app.ownerDocument);
  restoreChosenTheme(app.ownerDocument.documentElement);
  setUpUiRootElement(app.ownerDocument.documentElement);
  preloadMonoFont(app.ownerDocument.documentElement);
  forbidFramesInDocument(app.ownerDocument);
  let makeDiv = (className: string) => Object.assign(app.ownerDocument.createElement('div'), { className });
  let cellsMount = makeDiv('');
  let placeholderMount = makeDiv('sheet-placeholder-mount');
  let stage = makeDiv('sheets-stage');
  stage.append(cellsMount, placeholderMount);
  if (isIosInFrame) muteSyntheticGridTouch(stage);
  app.after(stage);
  let statusRegion = makeDiv('is-only-said');
  statusRegion.setAttribute('role', 'status');
  stage.after(statusRegion);
  let wordsOfLoad = createWordsOfLoad(
    (words) => void (statusRegion.textContent = words),
    {
      doCellsHaveKeyboard: () => app.ownerDocument.hasFocus() && cellsMount.contains(app.ownerDocument.activeElement),
      isLoadUnseen: () => false,
    },
    window,
  );
  cellsMount.addEventListener('focusin', () => wordsOfLoad.cellsTakeKeyboard());
  measureSheetTextUnits(app.ownerDocument);
  let placeholder = createSheetPlaceholder(
    placeholderMount,
    (error) => {
      reportErrorSoftly(error, 'draw');
      refreshPage();
    },
    null,
    () => readStoredZoom(() => sessionStorage),
  );
  // Links dropped on the page outside a field are refused.
  installPageGuards(window, () => true);
  let showSheetStatus = throttleViewChanges(mountSheetStatusAnnouncer(app), window);
  let page: ConnectionPage | null = null;
  let takesConnectedTables = false;
  let pageAsShownListeners = new Set<() => void>();
  let guideFromAgent = createGuideFromStream(() => sessionStorage);
  let refreshesAskedByAgent = makeRefreshesHeard();
  host.onWalkthrough((walkthrough) => guideFromAgent.heardOnStream({ phase: 'guide', guide: walkthrough }));
  let stopConnection: (() => void) | null = null;
  let connect = () => {
    stopConnection?.();
    stopConnection = openSheetConnection(
      (options) =>
        openSheetStream(Promise.resolve(host.caps.sheet), {
          ...options,
          onEvent(event) {
            if (event.kind === 'frame') {
              guideFromAgent.heardOnStream(event.frame);
              refreshesAskedByAgent.heardOnStream(event.frame);
              tableRefreshes.heard(event.frame);
            }
            options.onEvent(event);
          },
        }),
      loadSheetsEngineOnce,
      (nextPage) => {
        page = nextPage;
        if (nextPage.storeTold.kind === 'stated') takesConnectedTables = nextPage.storeTold.takesConnectedTables;
        let openWorkbook = nextPage.workbook.kind === 'open' ? nextPage.workbook.workbook : null;
        frameChrome.follow(openWorkbook);
        painter.ownIs(earlierVersionLooks.drawnInPlaceOf(openWorkbook));
        refreshPage();
      },
      watchTabVisibility,
      {
        streamChanged() {
          changesByAgent.streamChanged();
          turnChanges.streamChanged();
          sheetsChangedByAgent.streamChanged();
        },
        editByAgentStreamed(...args: Parameters<ConnectionListeners['editByAgentStreamed']>) {
          changesByAgent.editByAgentStreamed(...args);
          // The turn tracker takes the first two arguments only.
          (turnChanges.editByAgentStreamed as ConnectionListeners['editByAgentStreamed'])(...args);
          sheetsChangedByAgent.editByAgentStreamed(...args);
        },
        editsOfOthersMade(...args: Parameters<ConnectionListeners['editsOfOthersMade']>) {
          changesByAgent.editsOfOthersMade(...args);
          turnChanges.editsOfOthersMade(...args);
          sheetsChangedByAgent.editsOfOthersMade(...args);
        },
        revisionStated: turnChanges.revisionStated,
        changesMayBeMissed: turnChanges.changesMayBeMissed,
        caughtUpByLoad(load) {
          changesByAgent.caughtUpByLoad(load);
          turnChanges.caughtUpByLoad(load);
          sheetsChangedByAgent.caughtUpByLoad(load);
        },
      },
      browserTimeZone(),
      () => (agentActivity.hasShellAnswered() && !agentActivity.isWorking() ? preferredLocales() : null),
      undefined,
      {
        ...chartCode,
        streamOpened(stream) {
          chartCode.streamOpened(stream);
          chartsRunOn.frameDocument.askAgainIfItDidNotCome();
          interactivesRunOn.frameDocument.askAgainIfItDidNotCome();
        },
      },
      {
        workbookOpened(node) {
          versionHistoryReader.workbookOpened(node);
          versionSummaries.forgetAll();
          chartWidgetNodes.workbookOpened(node);
        },
        asItWas: (asked, answer) => versionHistoryReader.asItWas(asked, answer),
      },
      undefined,
      undefined,
      agentActivity.rest,
      (call, everyMs) => {
        let interval = setInterval(call, everyMs);
        return () => clearInterval(interval);
      },
    );
  };
  let connectionNews: ConnectionNews = createConnectionNews();
  let refreshPage = () => {
    let isLiveAndDrawn = painter.state() === 'drawn' && page?.connection.kind === 'open';
    let pageState: ConnectionPage | null = page !== null && painter.state() === 'failed' ? { ...page, workbook: { kind: 'failed', mayPass: false } } : page;
    let placeholderProblem = problemToShow(pageState);
    let partLoaded = pageState?.workbook.kind === 'opening' ? pageState.workbook.partLoaded : null;
    let isPlaceholderShown = painter.state() !== 'drawn' && placeholder.show(placeholderProblem, partLoaded);
    // A press on the placeholder's cells is not taken to the cells once the placeholder says something went wrong.
    if (isPlaceholderShown && placeholderProblem !== null) clicksWhileLoading.forget();
    let problemSummary = pageState === null ? null : sheetProblemSummary(pageState);
    let isStatusShownElsewhere =
      isPlaceholderShown ||
      (painter.state() === 'drawn' &&
        pageState?.workbook.kind === 'open' &&
        isConnectionNewsCoveredBySaveCard(pageState.workbook.workbook.saving(), problemSummary));
    app.classList.toggle('is-only-said', isLiveAndDrawn || isStatusShownElsewhere);
    let isStatusNotNeeded = isLiveAndDrawn || (painter.state() === 'drawn' && problemSummary?.mayPass === true);
    if (pageState !== null)
      showSheetStatus(isStatusNotNeeded ? null : pageState, isPlaceholderShown && placeholderProblem !== null && placeholderProblem.wayOut !== null);
    if (pageState !== null && painter.state() !== 'drawn') {
      let { kind: statusKind, inWords } = sheetStatusOf(pageState);
      if (statusKind === 'onItsWay') wordsOfLoad.loadIsOnItsWay(inWords);
      else if (pageState.workbook.kind !== 'open') wordsOfLoad.loadHasStopped();
    }
    for (let listener of pageAsShownListeners) listener();
    connectionNews.tell(problemSummary);
  };
  let problemToShow = (pageState: ConnectionPage | null): PlaceholderNotice | null => {
    let sheetStatus = pageState === null ? null : sheetStatusOf(pageState);
    if (sheetStatus === null || sheetStatus.kind === 'onItsWay') return null;
    let { inWords, shownAs, kind } = sheetStatus;
    if (kind === 'mayPass') return { inWords, shownAs, wayOut: { kind: 'tryAgain', take: () => connect() } };
    return { inWords, shownAs, wayOut: null };
  };
  let frameChrome = createFrameChrome({ bridge: host.bridge, shell: () => host.shell, window, exportLabels: EXPORT_LABELS });
  const peersMount = app.ownerDocument.createElement('div');
  stage.before(peersMount);
  createRoot(peersMount).render(createElement(SheetPeers, { host, chrome: frameChrome }));
  host.bridge.startShell();
  if (host.shell) watchPeersHere(host.page, (peers) => frameChrome.peersHere(peers));
  closeTopOverlayOnEscape(stage, frameChrome);
  // With the Shell round the page, history is in its header and the placeholder draws no view tools.
  placeholderMount.toggleAttribute('data-has-no-view-tools', frameChrome.drawsHistory() && !isOnPhone());
  // The cells keep their zoom in the bar under them, so the placeholder draws none, except on a phone.
  placeholderMount.toggleAttribute('data-has-no-zoom', !isOnPhone());
  setTopLayerCloseOfferer((closeOffer) => frameChrome.offerCloseOfTopLayer('ofPage', closeOffer));
  let sheetLinks = createSheetAnchorLinks(window, () => sessionStorage, host.shell);
  let reportSoftly = reportErrorsSoftlyAt(null);
  let exportDeps: FileExportDeps = { shell: frameChrome, downloads: () => host.caps.downloads, report: reportErrorsSoftlyAt('exports') };
  let csvExport = createCsvExport(exportDeps);
  let xlsxDownload = createXlsxDownload(exportDeps, deflateRawCompressor());
  // "Import from Excel": an .xlsx file the person picks goes to the server, which keeps it in imports/ and asks the agent.
  let filesForAgent = createFilesForAgent({
    sheet: host.caps.sheet,
    canImport: host.abilities.canEdit && host.abilities.canAsk,
    agent: host.caps.agent === null ? null : host,
  });
  let agentForImport = createAgentSampler(getPage, reportSoftly);
  const askForCommands = host.caps.sample === null ? null : makeAskForCommands(createAgentSampler(getPage, reportSoftly));
  let agentForConditionalFormats = createAgentSampler(getPage, reportSoftly, { mendsReplies: true });
  let agentForRowsAskedFor = createAgentSampler(getPage, reportSoftly, { mendsReplies: true });
  let agentForFormulas = createAgentSampler(getPage, reportSoftly);
  let agentForNamesOfColumns = createAgentSampler(getPage, reportSoftly);
  let agentForFixes = createAgentSampler(getPage, reportSoftly);
  let chatWithAgent = createChatWithAgent(getPage, reportSoftly, () => frameChrome.saysLeaveLosesWork());
  let hostComments = createHostComments(getPage, reportSoftly, () => keepKeysOffCells(true));
  let changesByAgent = createChangesByAgentTracker(agentActivity);
  // The sheets the agent changed, kept until the cells are drawn to hear of them.
  let tellSheetsChanged: ((sheetIds: SheetId[]) => void) | null = null;
  let sheetsChangedUnheard: SheetId[] = [];
  let sheetsChangedByAgent = batchRevisionsRead((sheetIds) => {
    if (tellSheetsChanged !== null) tellSheetsChanged(sheetIds);
    else sheetsChangedUnheard = [...new Set([...sheetsChangedUnheard, ...sheetIds])];
  });
  let chartCode = createChartCodeStore({ newOpId: () => crypto.randomUUID(), wait });
  let versionHistoryReader = createVersionHistoryReader({ newOpId: () => crypto.randomUUID(), wait });
  let agentForVersionSummaries = createAgentSampler(getPage, reportSoftly, { mendsReplies: true });
  let versionSummaries = createVersionSummaries({
    agent: agentForVersionSummaries,
    canAskAgent: async () => (await agentForVersionSummaries.isAvailable()) && isSamplingGranted(getPage),
    changesOf: (asked, revision) => versionHistoryReader.changesOf(asked, revision),
    report: (error) => reportErrorSoftly(error, 'versionHistory'),
  });
  let ownWorkbook = () => (page?.workbook.kind === 'open' ? page.workbook.workbook : null);
  let earlierVersionLooks = createEarlierVersionLooks({
    history: versionHistoryReader,
    own: ownWorkbook,
    drawAgain() {
      painter.ownIs(earlierVersionLooks.drawnInPlaceOf(ownWorkbook()));
      refreshPage();
    },
    isChartBeingSent: () => chartSends.isSending(),
    timesChartsWereSent: () => chartSends.timesSent(),
    untilSaved: untilWorkbookSaved,
  });
  let chartsRunOn = { code: chartCode, frameDocument: createChartFrameDocumentSource() };
  let interactivesRunOn = {
    code: chartCode,
    frameDocument: createChartFrameDocumentSource(undefined, INTERACTIVE_FRAME_FILE),
    beingStarted: createInteractiveRunHistory(
      () => sessionStorage,
      (name) => new BroadcastChannel(name),
      crypto.randomUUID(),
    ),
  };
  // The Sheet's server hands a connected table's call to the agent, which sends the rows back as a new snapshot.
  let tableRefreshes = createTableRefreshes({
    sheet: () => host.caps.sheet,
    tableNow(sheetId) {
      let reads = ownWorkbook()?.reads();
      if (reads === undefined) return null;
      let table = reads.connectedTableIn(sheetId as SheetId);
      return { snapshotId: table?.snapshot?.snapshotId ?? null, callDigest: table?.callDigest ?? null };
    },
    findStorage: () => localStorage,
  });
  host.onAgentStatus((status) => tableRefreshes.agentStatusChanged(status));
  let chartWidgetNodes = createChartWidgetNodes({ newOpId: () => crypto.randomUUID(), wait, nameOfKind: chartKindNameOrAny });
  let chartSends = createChartSends(
    createChartEditsByAgent(chartWidgetNodes, createAgentSampler(getPage, reportSoftly, { mendsReplies: true, modelTier: 'default' })),
    createStockChartMaker(chartWidgetNodes),
    createChartWriterByAgent(chartWidgetNodes, createAgentSampler(getPage, reportSoftly, { mendsReplies: true, modelTier: 'default' })),
  );
  let turnChanges = createTurnChangesTracker(agentActivity);
  let lastCellsHoldSomething: boolean | null = null;
  let areCellsShown = false;
  let painter = createWorkbookPainter({
    draw: (workbook: OpenedWorkbook, onFailed) =>
      drawWorkbook(
        workbook,
        cellsMount,
        onFailed,
        {
          ...frameChrome,
          cellsAreMeasured(): void {
            placeholder.takeOffAfterNextPaint();
            if (!cellsMount.hasChildNodes()) return;
            afterNextFrameOrTimeout(window, () => {
              if (painter.state() !== 'drawn' || !cellsMount.hasChildNodes()) return;
              wordsOfLoad.cellsAreDrawn();
              areCellsShown = true;
              loadFunctionWords().catch(() => {});
              frameChrome.cellsHoldSomething(lastCellsHoldSomething);
            });
          },
          cellsHoldSomething(holdsSomething) {
            lastCellsHoldSomething = holdsSomething;
            if (holdsSomething === null) areCellsShown = false;
            if (holdsSomething === null || areCellsShown) frameChrome.cellsHoldSomething(holdsSomething);
          },
          entryIsOpen() {},
          csvFileCanBeWritten: csvExport.offer,
          xlsxFileCanBeWritten: xlsxDownload.offer,
          agentActivity,
          links: sheetLinks,
          changesByAgent:
            workbook === ownWorkbook()
              ? changesByAgent
              : { onChanged: () => () => {}, onConnectedTableAdded: () => () => {} },
          onSheetsChangedByAgent(listener) {
            if (workbook !== ownWorkbook()) return () => {};
            tellSheetsChanged = listener;
            if (sheetsChangedUnheard.length > 0) listener(sheetsChangedUnheard);
            sheetsChangedUnheard = [];
            return (unseen) => {
              if (tellSheetsChanged !== listener) return;
              tellSheetsChanged = null;
              sheetsChangedUnheard = unseen;
            };
          },
          changedInTurnOfAgent: turnChanges.changedInTurn,
          isSheetJustMade: () => page?.isSheetJustMade() === true,
          viewer: () => page?.viewer ?? null,
          person: {
            now: () => page?.person ?? null,
            onMayHaveChanged(listener) {
              pageAsShownListeners.add(listener);
              return () => void pageAsShownListeners.delete(listener);
            },
          },
          agentForImport,
          askForCommands,
          agentForConditionalFormats,
          agentForRowsAskedFor,
          agentForNamesOfColumns,
          agentForFormulas,
          agentForFixes,
          chartsAreDescribedBy: {
            agent: createAgentSampler(getPage, reportSoftly),
            viewerAllowsAgent: askSamplingPermission(getPage),
            codeOfChart: (chart) =>
              waitForChartCode(chartCode, chart, (ms, callback) => void setTimeout(callback, ms)),
            // The server describes the charts its stock programs draw, as the Excel file's own charts.
            chartsForXlsx: async (viewIds: readonly string[]) => {
              const answer = await host.caps.sheet?.read({ kind: 'xlsxCharts', charts: viewIds.map((viewId) => ({ viewId })) });
              return answer !== undefined && answer.kind === 'xlsxCharts' ? answer.descriptions : [];
            },
          },
          versionHistory: withTurnTakeBackGuard(versionHistoryReader, turnChanges.changedInTurn),
          versionSummaries,
          versionLooks: earlierVersionLooks,
          refreshes: workbook === ownWorkbook() ? tableRefreshes : NO_TABLE_REFRESHES,
          chatWithAgent,
          chartsMadeByPage: workbook !== ownWorkbook() ? NO_CHART_MAKER : chartSends.made,
          comments: workbook === ownWorkbook() ? hostComments : commentsForOtherSheet(hostComments),
          commentsLayer: workbook === ownWorkbook() ? createElement(PageCommentsLayer) : null,
          chartsRunOn,
          interactivesRunOn,
          ...(workbook === ownWorkbook() && { changesOfCharts: chartSends.changes, chartsWrittenByAgent: chartSends.written }),
          filesForAgent: workbook === ownWorkbook() ? filesForAgent : NO_FILES_FOR_AGENT,
          chartNodes: createChartNodeCopier(chartWidgetNodes, reportErrorsSoftlyAt('charts')),
          viewShownByAgent: NO_VIEW_SHOWN_BY_AGENT,
          guideFromAgent,
          refreshesAskedByAgent,
          isPolishOn: { now: () => true },
          awaitBoxOfAgentAi: awaitBoxThenKeys(() => keepKeysOffCells(true)),
          connectionNews,
          isRefreshOffered: {
            now: () => takesConnectedTables,
            onChanged(listener) {
              pageAsShownListeners.add(listener);
              return () => void pageAsShownListeners.delete(listener);
            },
          },
          wordsOfLoad,
          actsHeard,
          clicksWhileLoading,
          oncePlaceholderIsOff: (whenOff) => placeholder.onceOff(whenOff),
          keepPlaceholderOn: () => placeholder.keepOn(),
        },
        people,
        workbook === ownWorkbook() ? otherViewers : inertRoomPresence,
      ),
    report: reportErrorsSoftlyAt('draw'),
    onFailedLater: refreshPage,
  });
  refreshPage();
  connect();
}

/** The text typed into a field, or nothing for an element that takes none. */
const typedValueOf = (element: Element): string =>
  'value' in element && typeof element.value === 'string' ? element.value : '';
