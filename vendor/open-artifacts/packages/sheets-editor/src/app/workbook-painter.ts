/** Draws one workbook into the page; `onFailed` hears of a failure that comes after drawing began. Returns the clean-up. */
export type DrawWorkbookInPage<Workbook> = (workbook: Workbook, onFailed: (error: unknown) => void) => () => void;

/** Marks one drawing; compared by identity. */
type DrawAttempt = object;

export type PainterState = 'empty' | 'drawn' | 'failed';

export interface WorkbookPainterDeps<Workbook> {
  draw: DrawWorkbookInPage<Workbook>;
  report: (error: unknown) => void;
  onFailedLater: () => void;
}

export function createWorkbookPainter<Workbook>(deps: WorkbookPainterDeps<Workbook>) {
  let { draw, report, onFailedLater } = deps;
  let own: Workbook | null = null;
  let cleanUp = noDrawingCleanup;
  let drawing: DrawAttempt | null = null;
  let state: PainterState = 'empty';
  let drawAfresh = () => {
    cleanUp();
    cleanUp = noDrawingCleanup;
    state = 'empty';
    if (own === null) return;
    let attempt = {};
    drawing = attempt;
    try {
      cleanUp = draw(own, (error) => {
        if (drawing !== attempt) return;
        drawing = null;
        cleanUp();
        cleanUp = noDrawingCleanup;
        state = 'failed';
        report(error);
        onFailedLater();
      });
      state = 'drawn';
    } catch (error) {
      state = 'failed';
      report(error);
    }
  };
  return {
    ownIs(nextOwn: Workbook | null) {
      if (nextOwn === own) return;
      own = nextOwn;
      drawAfresh();
    },
    drawAfresh,
    state: () => state,
  };
}

export const noDrawingCleanup = () => {};

/** A tag's language, script and locale (language and region), filled in as likely; null if it is no tag. */
export function localeOfTag(tag: string): { language: string; script: string; locale: string } | null {
  try {
    let { language, script = '', region } = new Intl.Locale(tag).maximize();
    return { language, script, locale: region === void 0 ? language : `${language}-${region}` };
  } catch {
    return null;
  }
}

/**
 * The system's locale when the browser names only a language (or a region that is its language's likely one) and the
 * system has the same language in another region, since that region is likely the person's own; else null.
 */
export function localeOfNavigatorLanguages(
  [first = '', second = '']: readonly string[],
  systemLocale: string,
): string | null {
  let ofFirst = localeOfTag(first);
  if (ofFirst === null) return null;
  let likelyLocale = localeOfTag(ofFirst.language)?.locale,
    isRegionLeftOpen = !first.includes('-') || first === 'en-GB' || first === 'es-419';
  if (!isRegionLeftOpen && ofFirst.locale !== likelyLocale) return null;
  let candidate = isRegionLeftOpen && systemLocale === first ? second : systemLocale,
    ofCandidate = localeOfTag(candidate);
  if (ofCandidate?.language !== ofFirst.language || ofCandidate.script !== ofFirst.script) return null;
  return [likelyLocale, 'es-419', 'en-ZA'].includes(ofCandidate.locale) ? null : candidate;
}
/** The locales the person likely reads, first the likeliest, each with its region filled in. */
export const preferredLocales = (
  languages: readonly string[] = navigator.languages,
  systemLocale: string = Intl.DateTimeFormat().resolvedOptions().locale,
): string[] =>
  [localeOfNavigatorLanguages(languages, systemLocale) ?? [], languages, systemLocale]
    .flat()
    .flatMap((tag) => localeOfTag(tag)?.locale ?? []);

export type WorkbookPainter<Workbook> = ReturnType<typeof createWorkbookPainter<Workbook>>;
