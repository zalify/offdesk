import React from "react";
import { Loader2 } from "lucide-react";

export function LazyLoadingFallback() {
  return (
    <div className="flex min-h-16 w-full flex-1 items-center justify-center bg-background text-foreground-muted">
      <Loader2 size={20} className="animate-spin" />
    </div>
  );
}
