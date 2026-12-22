import { Fragment, type ReactElement } from 'react';
import { Ellipsis } from 'lucide-react';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { Menu, MenuSeparator } from '@openartifactsai/ui';
import { foldRows, moreGroups, useMoreItems, type MoreItem } from './more.ts';
import { usePopupSide } from './placement.ts';
import * as words from './words.ts';

/** The toolbar's More menu: rows the page's parts add, in groups. Left out while there are none. */
export function MoreMenu(): ReactElement | null {
  const items = useMoreItems((s) => s.items);
  const side = usePopupSide();
  if (items.length === 0) return null;
  return (
    <Menu side={side} align="end" trigger={<ToolButton label={words.MORE} size="lg" tipSide={side} icon={<Ellipsis />} data-video-more="" />}>
      <MoreRows items={items} />
    </Menu>
  );
}

/** Drawn as the menu opens, so rows that depend on the page (what fits on the bars) are asked then. */
function MoreRows({ items }: { items: readonly MoreItem[] }): ReactElement {
  const { rows: shown, folded } = foldRows(items.filter((item) => item.shown?.() ?? true));
  const groups = moreGroups(shown);
  return (
    <>
      {groups.map((rows, index) => (
        <Fragment key={rows[0]!.id}>
          {index > 0 ? <MenuSeparator /> : null}
          {rows.map((row) => (
            <Fragment key={row.id}>{row.renderFolded === undefined ? row.render() : row.renderFolded(folded)}</Fragment>
          ))}
        </Fragment>
      ))}
    </>
  );
}
