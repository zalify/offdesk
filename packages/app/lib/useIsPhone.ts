import { useSyncExternalStore } from "react";
import { resolveMobileFormFactor, type MobileFormFactor } from "./mobileFormFactor";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/** Which shell the window shows: phone (bottom dock), foldable (side rail) or desktop. */
export function useFormFactor(): MobileFormFactor {
  return useSyncExternalStore(
    subscribe,
    () => resolveMobileFormFactor(window.innerWidth, window.innerHeight),
    () => "desktop",
  );
}

export function useIsPhone(): boolean {
  return useFormFactor() === "phone";
}

function subscribeCoarse(onChange: () => void): () => void {
  const query = window.matchMedia?.("(pointer: coarse)");
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

/** Whether the main pointer is a finger, so typing needs the soft keyboard. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    subscribeCoarse,
    () => window.matchMedia?.("(pointer: coarse)").matches ?? false,
    () => false,
  );
}
