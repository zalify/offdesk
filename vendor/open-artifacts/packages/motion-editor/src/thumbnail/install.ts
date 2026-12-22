import { createElement } from 'react';
import { MORE_GROUP, registerMoreItem } from '../transport/more.ts';
import { ThumbnailRow, thumbnailRowsShown } from './ThumbnailRows.tsx';

/** The More menu's thumbnail rows. */
export function installThumbnail(): () => void {
  return registerMoreItem({ id: 'thumbnail', group: MORE_GROUP.cover, order: 0, shown: thumbnailRowsShown, render: () => createElement(ThumbnailRow) });
}
