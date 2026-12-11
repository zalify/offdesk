import { lazy, Suspense } from "react";
import { BootScreen } from "@/components/BootScreen.web";
import { resolveUiMode } from "@/components/PrecisionLiveBridge.web";
import { lazyWithReload } from "@/lib/lazyWithReload";

const PrecisionLiveBridge = lazy(() =>
  lazyWithReload(() =>
    import("../components/PrecisionLiveBridge.web").then((module) => ({
      default: module.PrecisionLiveBridge,
    })),
  ),
);

const WebTerminalCanvas = lazy(() =>
  lazyWithReload(() =>
    import("../components/TerminalCanvas.web").then((module) => ({
      default: module.TerminalCanvas,
    })),
  ),
);

export default function HomeScreen() {
  const mode = resolveUiMode();

  return (
    <Suspense fallback={<BootScreen step="hub" />}>
      {mode === "legacy" ? <WebTerminalCanvas /> : <PrecisionLiveBridge />}
    </Suspense>
  );
}
