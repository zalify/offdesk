import { uiText } from '../i18n/locale.ts';
import { Fragment, type ReactElement } from 'react';
import { ChevronDown, Table } from 'lucide-react';
import { ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuSeparator, ChromeSubmenu } from '@openartifactsai/editor-kit/react';
import { TABLE_COMMANDS, type TableCommand } from '../lib/table-edit.ts';
import { runTableCommand } from '../services/table.ts';

/** The commands in groups: rows, columns, then adding at the end. */
const GROUPS: TableCommand[][] = [
  ['row-above', 'row-below', 'row-delete'],
  ['col-left', 'col-right', 'col-delete'],
  ['add-row', 'add-col'],
];
const MOVES: TableCommand[] = ['move-up', 'move-down', 'move-left', 'move-right'];

/** What a table offers for the selected cell. */
export interface TableOffer {
  commands: readonly TableCommand[];
  header: boolean;
  disabled: boolean;
}

function TableItems({ commands, header, disabled }: TableOffer): ReactElement {
  const groups = GROUPS.map((group) => group.filter((command) => commands.includes(command))).filter((group) => group.length);
  const moves = MOVES.filter((command) => commands.includes(command));
  return (
    <>
      {groups.map((group, index) => (
        <Fragment key={group[0]}>
          {index > 0 ? <ChromeMenuSeparator /> : null}
          {group.map((command) => (
            <ChromeMenuItem key={command} disabled={disabled} onSelect={() => runTableCommand(command)}>
              {TABLE_COMMANDS[command]}
            </ChromeMenuItem>
          ))}
        </Fragment>
      ))}
      <ChromeMenuSeparator />
      {moves.length ? (
        <ChromeSubmenu label={uiText("Move")}>
          {moves.map((command) => (
            <ChromeMenuItem key={command} disabled={disabled} onSelect={() => runTableCommand(command)}>
              {TABLE_COMMANDS[command]}
            </ChromeMenuItem>
          ))}
        </ChromeSubmenu>
      ) : null}
      {commands.includes('header') ? (
        <ChromeMenuItem checked={header} disabled={disabled} onSelect={() => runTableCommand('header')}>
          {TABLE_COMMANDS.header}
        </ChromeMenuItem>
      ) : null}
    </>
  );
}

/** The selection bar's Table menu, while one table cell is selected. */
export function TableMenu(offer: TableOffer): ReactElement {
  return (
    <ChromeMenu
      side="bottom"
      tip={{ label: uiText('Table'), side: 'top' }}
      trigger={
        <ChromeButton aria-label={uiText("Table")} disabled={offer.disabled} className="gap-0.5 px-1.5">
          <Table className="size-4" strokeWidth={1.75} />
          <ChevronDown className="size-3.5 opacity-60" strokeWidth={1.75} />
        </ChromeButton>
      }
    >
      <TableItems {...offer} />
    </ChromeMenu>
  );
}

/** The canvas menu's Table submenu. */
export function TableSubmenu(offer: TableOffer): ReactElement {
  return (
    <ChromeSubmenu label={uiText("Table")}>
      <TableItems {...offer} />
    </ChromeSubmenu>
  );
}
