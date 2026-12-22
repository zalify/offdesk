import { translateMessage } from '../i18n/messages.ts';
import type { NamedViewDeletedOffer, NamedViewDone } from './named-view-actions.ts';
import type { AskedKindOfEdit } from '../state/edit-answers.ts';
import type { NamedViewUpdatedOffer } from '../state/initial-state.ts';
/** Why an edit of a named view was refused, as the page tells it. */
export type NamedViewRefusalWhy = 'namedViewNameTaken' | 'namedViewTooLarge' | 'namedViewIsGone';
/** The words of the toast that offers to undo the delete or update of a named view. */
export interface NamedViewDeletedLabels {
  title: string;
  undoLabel: string;
}
export function namedViewDoneLabel({ what, name }: NamedViewDone): string {
  switch (what) {
    case 'namedViewPicked':
      return translateMessage(
        {
          defaultMessage: 'Showing {name}',
          id: 'OdGIetrzy8',
        },
        {
          name,
        },
      );
    case 'namedViewSaved':
      return translateMessage(
        {
          defaultMessage: 'Saved “{name}”',
          id: 'H8KafFH0I0',
        },
        {
          name,
        },
      );
    case 'namedViewUpdated':
      return translateMessage(
        {
          defaultMessage: 'Updated “{name}”',
          id: 'EaWAE68MX4',
        },
        {
          name,
        },
      );
    case 'namedViewRenamed':
      return translateMessage(
        {
          defaultMessage: 'Renamed to “{name}”',
          id: 'kTAlIV3QD2',
        },
        {
          name,
        },
      );
  }
}
export function namedViewDeletedLabels({ name, isSaved }: Pick<NamedViewDeletedOffer, 'name' | 'isSaved'>): NamedViewDeletedLabels {
  return {
    title: isSaved
      ? translateMessage(
          {
            defaultMessage: 'Deleted “{name}”',
            id: 'WMZtfEUk9C',
          },
          {
            name,
          },
        )
      : translateMessage(
          {
            defaultMessage: 'Deleting “{name}”…',
            id: 'EjaLSkTgdW',
          },
          {
            name,
          },
        ),
    undoLabel: translateMessage({
      defaultMessage: 'Undo delete',
      id: 'cxzOwFyflc',
    }),
  };
}
export function namedViewRefusalLabel(why: NamedViewRefusalWhy, asked: AskedKindOfEdit): string {
  if (why === 'namedViewNameTaken') return namedViewMessages.nameTaken();
  if (why === 'namedViewTooLarge')
    return asked === 'updateOfNamedView'
      ? translateMessage({
          defaultMessage:
            'That view wasn’t updated, because its filter has too many conditions or values. Remove some, then try again.',
          id: 'iBFWqpQdbp',
        })
      : translateMessage({
          defaultMessage:
            'That view wasn’t saved, because its filter has too many conditions or values. Remove some, then try again.',
          id: 'XdKi5+/vhI',
        });
  return asked === 'renameOfNamedView'
    ? translateMessage({
        defaultMessage: 'That view wasn’t renamed, because it was deleted.',
        id: 'OGpzqKbyFd',
      })
    : translateMessage({
        defaultMessage:
          'That view wasn’t updated, because it was deleted. You can save your sort and filter as a new view.',
        id: 'kRbn3tH34M',
      });
}

/** The words of the toast for saving a view over another: while it saves, and once it is saved. */
export function namedViewSaveWords({ name, isSaved }: Pick<NamedViewUpdatedOffer, 'name' | 'isSaved'>): NamedViewDeletedLabels {
  return {
    title: isSaved
      ? namedViewDoneLabel({
          what: 'namedViewUpdated',
          name,
        })
      : translateMessage(
          {
            defaultMessage: 'Saving “{name}”…',
            id: 'BvxsyxeQfO',
          },
          {
            name,
          },
        ),
    undoLabel: translateMessage({
      defaultMessage: 'Undo save',
      id: 'bmUhZkunib',
    }),
  };
}
export const namedViewMessages = {
  newView: () =>
    translateMessage({
      defaultMessage: 'New view',
      id: 'Gdm6Slxg/X',
    }),
  unsaved: (name: string): string =>
    translateMessage(
      {
        defaultMessage: '{name}, unsaved changes',
        id: '1TmTrh4+sN',
      },
      {
        name,
      },
    ),
  changedForYou: (name: string): string =>
    translateMessage(
      {
        defaultMessage: '{name}, with your changes',
        id: 'Iw+uVOd19t',
      },
      {
        name,
      },
    ),
  button: (name: string): string =>
    translateMessage(
      {
        defaultMessage: 'Views: {name}',
        id: 'SFdiSyFUSf',
      },
      {
        name,
      },
    ),
  savedViews: () =>
    translateMessage({
      defaultMessage: 'Saved views',
      id: 'sjdNiFleK7',
    }),
  saveAsNew: () =>
    translateMessage({
      defaultMessage: 'Save as new view',
      id: 'U+4/kcoeV/',
    }),
  saveView: () =>
    translateMessage({
      defaultMessage: 'Save view',
      id: 'gne7Ah9LHK',
    }),
  save: () =>
    translateMessage({
      defaultMessage: 'Save',
      id: 'cocgahja9k',
    }),
  saveOver: (name: string): string =>
    translateMessage(
      {
        defaultMessage: 'Save to “{name}”',
        id: 'F/ALdyEEPo',
      },
      {
        name,
      },
    ),
  reset: () =>
    translateMessage({
      defaultMessage: 'Reset',
      id: '5Z7CTMnWKK',
    }),
  resetTo: (name: string): string =>
    translateMessage(
      {
        defaultMessage: 'Reset to {name}',
        id: 'jdi/BQGshJ',
      },
      {
        name,
      },
    ),
  changedByOthers: (name: string): string =>
    translateMessage(
      {
        defaultMessage: '“{name}” was changed. Reapply it to see the new version.',
        id: 'Ka8eDczMQ0',
      },
      {
        name,
      },
    ),
  add: (name: string): string =>
    translateMessage(
      {
        defaultMessage: 'Add “{name}”',
        id: '3BmyftrBTv',
      },
      {
        name,
      },
    ),
  nameTakenInRow: () =>
    translateMessage({
      defaultMessage: 'Another view has this name',
      id: '67zSpj8OXu',
    }),
  optionsOf: (name: string): string =>
    translateMessage(
      {
        defaultMessage: 'Options for {name}',
        id: 'hTASbFJlzK',
      },
      {
        name,
      },
    ),
  isDefault: () =>
    translateMessage({
      defaultMessage: 'Default',
      id: 'e6jRLJhxmd',
    }),
  defaultView: () =>
    translateMessage({
      defaultMessage: 'Default view',
      id: 'UvjLBUqUTm',
    }),
  delete: () =>
    translateMessage({
      defaultMessage: 'Delete',
      id: 'dM8mruLjoQ',
    }),
  name: () =>
    translateMessage({
      defaultMessage: 'View name',
      id: 'wpSZVF7fIu',
    }),
  nameOfNewView: (name: string): string =>
    translateMessage(
      {
        defaultMessage: 'View name, “{name}” if left blank',
        id: 'H8hSeRwxtm',
      },
      {
        name,
      },
    ),
  nameTaken: () =>
    translateMessage({
      defaultMessage:
        'Another view already has this name. Enter a different name.',
      id: 'NJKKRb8vug',
    }),
};
export const namedViewLimitRefusalLabel = (most: number): string =>
  translateMessage(
    {
      defaultMessage:
        '{most, plural, one {That view wasn’t saved, because this table already has # view. Delete it, then try again.} other {That view wasn’t saved, because this table already has # views. Delete one, then try again.}}',
      id: 't2Gr7g2rAT',
    },
    {
      most,
    },
  );
export const namedViewLimitWhyOff = (most: number): string =>
  translateMessage(
    {
      defaultMessage:
        '{most, plural, one {This sheet already has # saved view. Delete it to save a new one.} other {This sheet already has # saved views. Delete one to save a new one.}}',
      id: 'U8SI0aVVtP',
    },
    {
      most,
    },
  );
export const namedViewSortLeftOutLabel = (isFilterOn: boolean): string =>
  isFilterOn
    ? translateMessage({
        defaultMessage:
          'This view’s filter is on, but not its sort, because some of this table’s rows are blank, frozen, grouped, or filled by one formula, or have merged cells.',
        id: '1RKCzpYu3d',
      })
    : translateMessage({
        defaultMessage:
          'This view’s sort isn’t on, because some of this table’s rows are blank, frozen, grouped, or filled by one formula, or have merged cells.',
        id: 'fCx7m2Eo50',
      });
