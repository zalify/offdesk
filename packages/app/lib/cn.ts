import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Standard Coss UI / shadcn class-name merger.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
