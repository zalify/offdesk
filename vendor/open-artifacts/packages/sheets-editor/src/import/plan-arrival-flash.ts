/** What the import dialog drew, which tells whether a plan arrived. */
export interface PlanArrivalDrawn {
  isOpen: boolean;
  isAwaited: boolean;
  isWishOut: boolean;
  plansHeardCount: number;
}
type CancelTimer = () => void;
export interface PlanArrivalFlashTimers {
  afterMs(ms: number, run: () => void): CancelTimer;
  atNextFrame(run: () => void): CancelTimer;
  onChange(isOn: boolean): void;
}
export interface PlanArrivalFlash {
  drawn(drawnState: PlanArrivalDrawn): void;
  isOn(): boolean;
  stop(): void;
}
