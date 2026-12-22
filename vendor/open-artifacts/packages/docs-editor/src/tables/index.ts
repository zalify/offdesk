/**
 * Tables: the handle that drags a whole table, the right edge that resizes it, the buttons that add a last row or
 * column, the row and column grips, the cell menu (right-click or the Menu key), the cell-selection bar, cell colours,
 * and the scrollbar held at the foot of the window for a wide, tall table.
 */
import { fillSlot } from '../app/slots.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { CellBar } from './CellBar.tsx';
import { CellContextMenu } from './CellContextMenu.tsx';
import { DockedScrollbar } from './DockedScrollbar.tsx';
import { TableControls } from './TableControls.tsx';
import { TableTip } from './TableTip.tsx';
import { tableDropPlugin } from './TableHandle.tsx';
import { AUTO_COLUMN } from './fit.ts';
import { tablePlugins } from './plugin.ts';
import { FitTableView } from './view.ts';
import './tables.css';
import { CustomFillPanel } from './CustomFill.tsx';

// Every view draws its tables this way, read-only ones too: the wrapper is what a table too wide for the page scrolls in.
addEditorExtension({ plugins: tablePlugins, nodeViews: { table: node => new FitTableView(node, AUTO_COLUMN) } });
addEditorExtension({ plugins: () => [tableDropPlugin()] });
fillSlot('layer', 'table-controls', TableControls, 20);
fillSlot('layer', 'table-cell-bar', CellBar, 21);
fillSlot('layer', 'table-context-menu', CellContextMenu, 22);
fillSlot('overlay', 'table-tip', TableTip, 40);
fillSlot('overlay', 'custom-fill', CustomFillPanel, 41);
fillSlot('float', 'table-dock', DockedScrollbar, 10);
