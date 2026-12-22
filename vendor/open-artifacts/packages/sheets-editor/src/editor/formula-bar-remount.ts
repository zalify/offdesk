import * as React from 'react';
import * as ReactDOM from 'react-dom';
import type { CustomIcon } from '../kit/icon.tsx';
export function useFormulaBarRemountKey(isEditing: boolean, isHeld: boolean): number {
  let [remountKey, setRemountKey] = React.useState(0);
  let isDueRef = React.useRef(true);
  React.useEffect(() => {
    if (isEditing) isDueRef.current = true;
    if (isEditing || isHeld || !isDueRef.current) return;
    let timer = setTimeout(() => {
      isDueRef.current = false;
      ReactDOM.flushSync(() => setRemountKey((key) => key + 1));
    });
    return () => clearTimeout(timer);
  }, [isEditing, isHeld]);
  return remountKey;
}

export const GRIP_LINES_ICON: CustomIcon = {
  name: 'GripLines',
  viewBox: 16,
  paths: [
    {
      d: 'M5.625 5h4.75M5.625 8h4.75M5.625 11h4.75',
      strokeWidth: 1.25,
    },
  ],
};

export const GRIP_DOTS_ICON: CustomIcon = {
  name: 'GripDots',
  viewBox: 16,
  paths: [
    'M4.875 4.25a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0ZM8.625 4.25a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0ZM4.875 8a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0ZM8.625 8a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0ZM4.875 11.75a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0ZM8.625 11.75a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0Z',
  ],
};
