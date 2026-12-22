/** What a widget is called in its menu, and the file a picture of it is saved as. */
import { visualKindOf } from './visual-change.ts';

/** A chart is a chart; anything else (a diagram, a drawing) is a widget. */
export type WidgetNoun = 'chart' | 'widget';

export const widgetNoun = (visual: unknown): WidgetNoun => (visualKindOf(visual) === 'chart' ? 'chart' : 'widget');

/** The tab's name and the noun, or the noun alone, as a PNG's file name. */
export function widgetPictureName(tabName: string | undefined, noun: WidgetNoun): string {
  const base = (tabName ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${base ? `${base} ${noun}` : noun}.png`;
}
