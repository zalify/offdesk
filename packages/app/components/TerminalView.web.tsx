import { forwardRef, lazy, Suspense } from "react";
import type { TerminalViewRef, TerminalViewProps } from "./TerminalView.types";
import { LazyLoadingFallback } from "./LazyLoadingFallback";
import { lazyWithReload } from "@/lib/lazyWithReload";
import { preloadTermWasm } from "@/lib/nativeTermBackend";

const loadNativeImpl = () =>
  lazyWithReload(() =>
    import("./TerminalView.native").then((m) => ({ default: m.TerminalView })),
  );

const LazyNativeImpl = lazy(loadNativeImpl);

// Eagerly preload the unified terminal component and (in plain Web browsers)
// the WASM backend so the first terminal mount has zero Suspense stall.
void loadNativeImpl();
preloadTermWasm();

export const TerminalView = forwardRef<TerminalViewRef, TerminalViewProps>(
  function TerminalView(props, ref) {
    return (
      <Suspense fallback={<LazyLoadingFallback />}>
        <LazyNativeImpl ref={ref} {...props} />
      </Suspense>
    );
  },
);

export type { TerminalViewRef, TerminalViewProps };
