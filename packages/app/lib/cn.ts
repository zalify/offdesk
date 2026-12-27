import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// `text-row` and its siblings are sizes (global.css › --text-*). Without this they would be taken
// for colours and dropped next to `text-foreground`.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["page", "row", "body", "sub", "tiny"] } },
});

/**
 * Standard Coss UI / shadcn class-name merger.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
