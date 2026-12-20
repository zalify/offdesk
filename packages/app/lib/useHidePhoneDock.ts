import { useEffect } from "react";
import { useOdkUiStore } from "@/lib/odkUiStore";

/** While `active`, the phone's bottom dock steps aside (e.g. a doc's canvas). */
export function useHidePhoneDock(active: boolean): void {
  const hidePhoneDock = useOdkUiStore((s) => s.hidePhoneDock);
  useEffect(() => {
    if (!active) return;
    return hidePhoneDock();
  }, [active, hidePhoneDock]);
}
