import { profileImportFile } from './file-profile.ts';
import { planImportWithoutAgent } from './plan-without-agent.ts';
import { askAfterRefusedPlan, askForImportPlan, askWithWish, importDataForAgent, planForAgent } from './agent-plan.ts';
import { isPromptDataTooLong, joinPrompts } from '../agent/prompt-text.ts';
import { IMPORT_PROMPT_HEADROOM, askAgentAboutImport, importProfileCache, refreshImportPreview } from './import-flow.ts';
import { NOTHING_BY_HAND } from './by-hand.ts';
import { withoutImportUndoOffer } from './file-awaited.ts';
import { withNoEffects } from '../state/transitions.ts';
import type { ImportFile, ImportReadingWords } from '../state/initial-state.ts';
import type { PageState } from '../state/initial-state.ts';
import type { PageTransition } from '../state/transitions.ts';
import type { WorkbookReads } from '../model/workbook.ts';
/**
 * Opens the import of a file: profiles it (once a locale), plans it without the agent, and asks the agent for a
 * plan when the file's data fits in the prompt; the whole data when it fits, else the counts alone.
 */
export function profiledImportFile(state: PageState, reads: WorkbookReads, file: ImportFile, words: ImportReadingWords): PageTransition {
  let profiled = importProfileCache.get(file.lines),
    profile = profiled?.locale === reads.locale ? profiled.tried : profileImportFile(file, reads);
  importProfileCache.set(file.lines, {
    locale: reads.locale,
    tried: profile,
  });
  let plan = planImportWithoutAgent(file, profile, reads, words),
    planShownToAgent = planForAgent(plan, {}),
    fitsInPrompt = (data: string) =>
      !isPromptDataTooLong(
        joinPrompts(
          joinPrompts(askForImportPlan(data), askWithWish(planShownToAgent, '', '')),
          askAfterRefusedPlan(JSON.parse(planShownToAgent), []),
        ),
        IMPORT_PROMPT_HEADROOM,
      ),
    { whole, withCountsAlone } = importDataForAgent(file, profile, reads),
    dataForAgent = fitsInPrompt(whole) ? whole : withCountsAlone,
    importOfAFile = refreshImportPreview(
      {
        table: file,
        words,
        dataForAgent,
        plan,
        isPlanByAgent: false,
        plansOfAgent: [],
        readingsOfAgent: [],
        plansHeardCount: 0,
        answers: {},
        byHand: NOTHING_BY_HAND,
        isAnAnswerInDoubt: false,
        isDiscardAsked: false,
        agent: {
          kind: 'isNotToBeHad',
          leftUndone: null,
          why: 'tooMuchToTell',
        },
        soFar: null,
      },
      reads,
      null,
    ),
    stateOfImport: PageState = {
      ...state,
      pickForWorkbook: null,
      isListOfKeysOpen: false,
      cellHistory: null,
      lastDone: null,
      notice: null,
      undoOffer: withoutImportUndoOffer(state.undoOffer),
    };
  if (!fitsInPrompt(dataForAgent))
    return withNoEffects({
      ...stateOfImport,
      importOfAFile,
    });
  return askAgentAboutImport(stateOfImport, importOfAFile, {
    asked: askForImportPlan(dataForAgent),
    attempt: 1,
    wish: null,
    isAskedAgain: false,
  });
}
