/**
 * A layer being moved or resized by hand, shown over its drawing until it
 * is written: the layer's place before and the matrix it is going to.
 */

import { create } from 'zustand';
import type { ElementId, HeldLayer, LayerRef, SvgMatrix } from '@openartifactsai/whiteboard-core';

export interface LayerPreview {
  id: ElementId;
  ref: LayerRef;
  held: HeldLayer;
  next: SvgMatrix;
  /** The drawing with only this layer, for its shadow. */
  alone: string | undefined;
}

export const useLayerPreview = create<{ preview: LayerPreview | null }>(() => ({ preview: null }));
