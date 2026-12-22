import { useState } from "react";

/** `value` when the parent holds it, otherwise the component's own state. */
export function useControllableValue<T>(
  value: T | undefined,
  defaultValue: T,
  onValueChange?: (next: T) => void,
): [T, (next: T) => void] {
  const [own, setOwn] = useState(defaultValue);
  const set = (next: T) => {
    if (value === undefined) setOwn(next);
    onValueChange?.(next);
  };
  return [value === undefined ? own : value, set];
}
