import type { ChartOfView } from '../charts/placed-views.ts';

/** A chart's code with the cells its inputs still await shown as such, and the places it was made for. */
export interface ChartCodeWithPlaces {
  asText: string;
  code: ChartOfView;
}
/** Each chart's code with its awaited cells, kept while the same cells wait. */
export const CHART_CODE_WITH_PLACES_CACHE = new WeakMap<ChartOfView, ChartCodeWithPlaces>();
