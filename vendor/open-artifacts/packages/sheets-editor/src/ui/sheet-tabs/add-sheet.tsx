import { Menu } from '../../kit/menu.tsx';
import { Button } from '../../kit/button.tsx';
import type { ComponentProps, RefObject } from 'react';
import { FILE_UPLOAD_ICON, IMPORT_FILE_SOURCES, type ImportFileSource, hasNoFileSources } from '../../import/file-sources.tsx';
import { importFileChoices, type ImportFileChoice } from '../../import/csv-file.tsx';
import { connectedTableMessages } from '../../tables/connected-table-messages.ts';
import { shortcutFor } from '../../keys/key-press.ts';
import { sheetMessages } from '../../i18n/sheet-messages.ts';
import { ToolbarTooltip } from '../toolbar-tooltip.tsx';
import { blockRepeatedEnterOrSpace } from '../repeated-key-guards.tsx';
import { ToolbarMenu } from '../format-toolbar.tsx';
/** Tells that a menu opened or shut, with the event that did it. */
export type MenuOpenChange = (isOpen: boolean, event: Event | null) => void;
export interface AddSheetMenuItemsProps {
  onBlankChosen: () => void;
  onImportChosen: (choices: ImportFileChoice[]) => void;
  filesForAgent: readonly ImportFileSource[];
  onFileForAgentChosen: (source: ImportFileSource) => void;
  /** Starts linking a table to outside data; null when the page can't connect data. */
  onConnectChosen: (() => void) | null;
}
export function AddSheetMenuItems({
  onBlankChosen,
  onImportChosen,
  filesForAgent = NO_FILES_FOR_AGENT,
  onFileForAgentChosen,
  onConnectChosen,
}: AddSheetMenuItemsProps) {
  return <>{filesForAgent.map((source) =>
        <Menu.Item key={source} icon={IMPORT_FILE_SOURCES[source].mark} onClick={() => onFileForAgentChosen(source)}>{IMPORT_FILE_SOURCES[source].name()}</Menu.Item>,
      )}{importFileChoices.map(
        (choice) =>
          <Menu.Item key={choice.accept} icon={FILE_UPLOAD_ICON} onClick={() => onImportChosen([choice])}>{choice.inMenu()}</Menu.Item>,
      )}{onConnectChosen !== null &&
        <Menu.Item icon="Database" onClick={onConnectChosen}>{connectedTableMessages.connectData()}</Menu.Item>}<Menu.Item icon="File" shortcut={shortcutFor('addSheet')} onClick={onBlankChosen}>{sheetMessages.blankSheet()}</Menu.Item></>;
}
export interface AddSheetButtonProps extends AddSheetMenuItemsProps {
  button: RefObject<HTMLElement | null>;
  isOpen: boolean;
  onOpenChange: MenuOpenChange;
}
export function AddSheetButton({
  button,
  isOpen,
  onOpenChange,
  ...menuProps
}: AddSheetButtonProps) {
  let buttonProps: ComponentProps<typeof Button> = {
    ref: button,
    variant: 'ghost',
    iconOnly: true,
    icon: 'Add',
    className: 'sheet-add-sheet',
    'aria-label': sheetMessages.addSheet(),
    tooltip: false,
  };
  if (hasNoFileSources(menuProps))
    return <ToolbarTooltip name={sheetMessages.addSheet()} shortcut={shortcutFor('addSheet')} side="top"><Button {...buttonProps} onClick={
          menuProps.onBlankChosen
        } onKeyDownCapture={blockRepeatedEnterOrSpace} /></ToolbarTooltip>;
  return <ToolbarMenu isOpen={isOpen} button={<Menu.Trigger render={<Button {...buttonProps} />} />} tooltip={sheetMessages.addSheet()} onOpenChange={onOpenChange} toolbar={button} side="top" placedBy={{
      align: 'start',
    }}><AddSheetMenuItems {...menuProps} /></ToolbarMenu>;
}
const NO_FILES_FOR_AGENT: readonly ImportFileSource[] = [];
