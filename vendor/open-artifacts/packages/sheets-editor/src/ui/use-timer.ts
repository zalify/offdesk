import * as React from 'react';

export interface Timer {
  start: (ms: number, then: () => void) => void;
  cancel: () => void;
}

export function useTimer(): Timer {
  let timerRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  let cancel = React.useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
  }, []);
  let start = React.useCallback(
    (ms: number, then: () => void) => {
      cancel();
      timerRef.current = setTimeout(then, ms);
    },
    [cancel],
  );
  React.useEffect(() => cancel, [cancel]);
  return React.useMemo(
    () => ({
      start,
      cancel,
    }),
    [start, cancel],
  );
}
