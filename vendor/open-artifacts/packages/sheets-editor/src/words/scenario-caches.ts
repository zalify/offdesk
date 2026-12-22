import type { ChartOfView } from '../charts/placed-views.ts';
import type { scenarioCountsOf } from '../state/places.ts';
import type { ScenarioRowsShared } from './table-holds.ts';
export interface CodeWithScenarioCached {
  by: string;
  code: ChartOfView;
}
export const scenarioRowsCache = new WeakMap<ReturnType<typeof scenarioCountsOf>, ScenarioRowsShared | null>();
export const codeWithScenarioCache = new WeakMap<ChartOfView, CodeWithScenarioCached>();
