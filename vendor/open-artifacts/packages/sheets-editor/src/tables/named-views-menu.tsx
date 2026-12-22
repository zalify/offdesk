import type * as React from 'react';
import type { NamedViewChange } from './named-view-actions.ts';
import type { NamedViewName, NamedViewsOfTable } from './named-view-model.ts';
import type { MenuOpenChange } from '../ui/sheet-tabs/add-sheet.tsx';
export interface NamedViewNameFormProps {
  views: NamedViewsOfTable;
  /** The view being renamed, or `null` when a new one is being named. */
  renamed: NamedViewName | null;
  field: React.RefObject<HTMLInputElement | null>;
  onNamed: (name: string) => void;
  onShut: () => void;
}
export interface NamedViewsMenuProps {
  views: NamedViewsOfTable;
  /** Puts a view in hand; `null` goes back to the table's rows as they are. */
  onPicked: (tableKey: string, namedViewId: string | null) => void;
  /** `null` when the views can only be picked, not saved or changed. */
  onChanged: ((tableKey: string, change: NamedViewChange) => void) | null;
  onOpenChange: MenuOpenChange;
}
