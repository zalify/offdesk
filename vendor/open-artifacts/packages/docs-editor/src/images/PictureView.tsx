/** The picture shown larger, over the page, from View larger or a double-click. */
import { PictureViewer } from '@openartifactsai/ui';
import type { ReactNode } from 'react';
import { closePictureView } from './actions.ts';
import { useImages } from './store.ts';

export function PictureView(): ReactNode {
  const open = useImages(state => state.view);
  if (!open) return null;
  return (
    <PictureViewer
      key={`${open.tab}:${open.pos}`}
      src={open.src}
      alt={open.alt}
      shownWidth={open.shownWidth}
      onClose={() => closePictureView()}
      onError={() => closePictureView(true)}
    />
  );
}
