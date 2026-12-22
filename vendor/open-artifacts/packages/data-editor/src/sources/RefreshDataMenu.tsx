import { uiText } from '../i18n/locale.ts';
import type { ReactElement } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button, Dialog, Menu, MenuRadioGroup, MenuRadioItem, Section, toast } from '@openartifactsai/ui';
import type { DashboardUpdateSetting } from '@openartifactsai/data-core';
import { useSharedAccess } from '../data/shared-access.ts';
import { joinSentences } from '../data/util.ts';
import { useDocument } from '../state/document.ts';
import { SETTING_NOT_SAVED_MESSAGE, getUpdatesChoices, updatesLabel } from './refresh.ts';
import { writeSettingsRead } from './run-as-actions.ts';
import {
  ABOUT_SOURCES_TITLE,
  LOAD_NEW_DATA_LABEL,
  REFRESH_LOADS_NOW_MESSAGE,
  RESULTS_REUSED_MESSAGE,
  SAVED_DATA_LABEL,
  SAVED_FILES_MESSAGE,
  SOURCES_LOAD_FROM_MESSAGE,
  loadNewDataChoiceLabel,
} from './words.ts';

/** Stores how long results are reused, settling once the document has it; a refused write says so. */
export function saveRefreshSetting(updates: DashboardUpdateSetting): Promise<void> {
  return writeSettingsRead({ updates }).catch((error: unknown) => {
    const said = error instanceof Error ? error.message : '';
    toast.add({ title: said === '' ? SETTING_NOT_SAVED_MESSAGE : joinSentences(SETTING_NOT_SAVED_MESSAGE, said), type: 'error' });
  });
}

export interface RefreshDataMenuProps {
  /** The current setting (defaults to the document's). */
  value?: DashboardUpdateSetting;
  onChange?: (updates: DashboardUpdateSetting) => void;
  disabled?: boolean;
}

/** Load new data: a menu of how long the page reuses its sources' results before loading them again. */
export function RefreshDataMenu({ value, onChange, disabled = false }: RefreshDataMenuProps): ReactElement {
  const stored = useDocument((state) => state.content.updates);
  const updates = value ?? stored;
  const label = updatesLabel(updates);
  const choose = onChange ?? ((next: DashboardUpdateSetting) => void saveRefreshSetting(next));
  const choices = getUpdatesChoices(updates);
  return (
    <Menu
      side="top"
      align="end"
      trigger={
        <Button variant="ghost" size="sm" disabled={disabled} aria-label={loadNewDataChoiceLabel(label)}>
          {label}
          <ChevronDown className="size-3.5" aria-hidden />
        </Button>
      }
    >
      <MenuRadioGroup
        value={String(updates)}
        onValueChange={(picked) => {
          const choice = choices.find((candidate) => String(candidate) === picked);
          if (choice !== undefined && choice !== updates) choose(choice);
        }}
      >
        {choices.map((choice) => (
          <MenuRadioItem key={String(choice)} value={String(choice)}>
            {updatesLabel(choice)}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </Menu>
  );
}

export interface AboutSourcesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Some source is a query: its results are reused, and the refresh button loads new ones. */
  queries: boolean;
}

/** What sources are and how their results are kept; its section starts closed. */
export function AboutSourcesDialog({ open, onOpenChange, queries }: AboutSourcesDialogProps): ReactElement {
  const sharing = useSharedAccess((state) => state.supported);
  const saved = [SAVED_FILES_MESSAGE, ...(queries ? [RESULTS_REUSED_MESSAGE, REFRESH_LOADS_NOW_MESSAGE] : [])];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={ABOUT_SOURCES_TITLE} description={SOURCES_LOAD_FROM_MESSAGE}>
      <Section title={SAVED_DATA_LABEL} defaultOpen={false}>
        <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-[13px] text-fg-muted">
          {saved.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Section>
      {queries && sharing ? (
        <Section title={uiText('Live sharing')} defaultOpen={false}>
          <ul className="m-0 flex list-disc flex-col gap-1 ps-4 text-[13px] text-fg-muted">
            <li>{uiText('By default only the owner can run queries on this computer.')}</li>
            <li>{uiText('Viewers can see everything a shared query returns, even if it\u2019s not on the page.')}</li>
            <li>{uiText('Viewers can change filter values within the query\u2019s rules. The owner\u2019s connection runs the query.')}</li>
            <li>{uiText('The owner can stop sharing at any time by choosing Their access in Sources.')}</li>
          </ul>
        </Section>
      ) : null}
    </Dialog>
  );
}

/** The Sources panel's footer row: Load new data and its setting (a menu for editors). */
export function RefreshDataRow({ canChange }: { canChange: boolean }): ReactElement {
  const updates = useDocument((state) => state.content.updates);
  return (
    <div className="flex min-h-9 items-center gap-1 border-t border-line px-3 py-1 text-[13px] text-fg">
      <span className="flex-1">{LOAD_NEW_DATA_LABEL}</span>
      {canChange ? <RefreshDataMenu value={updates} /> : <span className="text-fg-muted">{updatesLabel(updates)}</span>}
    </div>
  );
}
