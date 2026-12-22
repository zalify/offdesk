import { translateMessage } from '../i18n/messages.ts';
export const walkthroughControlLabels = {
  title: () =>
    translateMessage({
      defaultMessage: 'Walkthrough from Agent',
      id: 'M3OuHFIEcK',
    }),
  hasCome: (isPageFocused: boolean) =>
    isPageFocused
      ? translateMessage({
          defaultMessage: 'Agent opened a walkthrough. Press F6 or Shift+F6 until you reach it.',
          id: 'FZ/M+MPUev',
        })
      : translateMessage({
          defaultMessage: 'Agent opened a walkthrough.',
          id: 'o9PD9m2mwA',
        }),
  fromArtifact: () =>
    translateMessage({
      defaultMessage: 'From an artifact',
      id: 'jUcAmV3HC6',
    }),
  titleFromArtifact: () =>
    translateMessage({
      defaultMessage: 'Walkthrough from an artifact',
      id: 'XQhMDtxfMQ',
    }),
  hasComeFromArtifact: (isPageFocused: boolean) =>
    isPageFocused
      ? translateMessage({
          defaultMessage: 'An artifact opened a walkthrough. Press F6 or Shift+F6 until you reach it.',
          id: 'Zrmu2QnOWI',
        })
      : translateMessage({
          defaultMessage: 'An artifact opened a walkthrough.',
          id: 'rKYlwu49oU',
        }),
  step: (step: number, count: number) =>
    translateMessage(
      {
        defaultMessage: '{step} of {count}',
        id: 'OwirSxaFMn',
      },
      {
        step,
        count,
      },
    ),
  controls: () =>
    translateMessage({
      defaultMessage: 'Controls of the walkthrough from Agent',
      id: 'M28QiV5cqb',
    }),
  controlsFromArtifact: () =>
    translateMessage({
      defaultMessage: 'Controls of the walkthrough from an artifact',
      id: 'rs0hW7jHs0',
    }),
  previous: () =>
    translateMessage({
      defaultMessage: 'Previous',
      id: 'WVn/aKTL/B',
    }),
  next: () =>
    translateMessage({
      defaultMessage: 'Next',
      id: 'dHU3bgMhqN',
    }),
  stepSaid: (step: number, count: number) =>
    step === count
      ? translateMessage(
          {
            defaultMessage: '{step} of {count}, the last step.',
            id: 'CRtvncrewm',
          },
          {
            step,
            count,
          },
        )
      : translateMessage(
          {
            defaultMessage: '{step} of {count}.',
            id: '7rK14/AzpD',
          },
          {
            step,
            count,
          },
        ),
  firstStepSaid: (count: number) =>
    translateMessage(
      {
        defaultMessage: '{step} of {count}, the first step.',
        id: '0HCwXJ7gmg',
      },
      {
        step: 1,
        count,
      },
    ),
  closed: () =>
    translateMessage({
      defaultMessage: 'Walkthrough closed.',
      id: 'iAIidiAjC0',
    }),
  cellsSaid: (ranges: string, named: 'oneCell' | 'firstFew' | 'all', sheetName: string | null) =>
    sheetName === null
      ? translateMessage(
          {
            defaultMessage:
              '{named, select, oneCell {Cell {ranges}.} firstFew {Cells {ranges} and more.} other {Cells {ranges}.}}',
            id: 'DSLR4Wdxqr',
          },
          {
            named,
            ranges,
          },
        )
      : translateMessage(
          {
            defaultMessage:
              '{named, select, oneCell {Cell {ranges} on {sheetName}.} firstFew {Cells {ranges} and more on {sheetName}.} other {Cells {ranges} on {sheetName}.}}',
            id: 'hBKEZbtkMR',
          },
          {
            named,
            ranges,
            sheetName,
          },
        ),
  saidInTurn: (before: string, after: string) =>
    translateMessage(
      {
        defaultMessage: '{before} {after}',
        id: 'Y6AEdRIXcF',
      },
      {
        before,
        after,
      },
    ),
  goToCells: () =>
    translateMessage({
      defaultMessage: 'Go to cells',
      id: 'xbX4mQtJhK',
    }),
  done: () =>
    translateMessage({
      defaultMessage: 'Done',
      id: 'A1kFpKVG7D',
    }),
  close: () =>
    translateMessage({
      defaultMessage: 'Close walkthrough',
      id: 'DvTj2DyZjR',
    }),
};
