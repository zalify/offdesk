import { useEffect, useRef } from 'react';

/** Calls the latest `keep` when the page goes away and when the field does, so words left in it are kept. */
export function useKeepOnLeave(keep: () => void): void {
  const latest = useRef(keep);
  latest.current = keep;
  useEffect(() => {
    const away = (): void => latest.current();
    window.addEventListener('pagehide', away);
    return () => {
      window.removeEventListener('pagehide', away);
      latest.current();
    };
  }, []);
}
