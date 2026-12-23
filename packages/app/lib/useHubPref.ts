import { useCallback, useSyncExternalStore } from "react";
import { hubPrefsStorage, subscribeHubPrefs } from "./hubPrefs";

/**
 * A preference kept in the Hub's settings (lib/hubPrefs.ts), as its saved
 * string (null: never set), and a setter (null clears it). Re-renders when the
 * Hub's copy arrives or another part of the page changes it.
 */
export function useHubPref(key: string): [string | null, (value: string | null) => void] {
  const subscribe = useCallback(
    (onChange: () => void) =>
      subscribeHubPrefs((changed) => {
        if (changed === key) onChange();
      }),
    [key],
  );
  const value = useSyncExternalStore(
    subscribe,
    () => hubPrefsStorage.getItem(key),
    () => null,
  );
  const set = useCallback(
    (next: string | null) => {
      if (next === null) hubPrefsStorage.removeItem(key);
      else hubPrefsStorage.setItem(key, next);
    },
    [key],
  );
  return [value, set];
}
