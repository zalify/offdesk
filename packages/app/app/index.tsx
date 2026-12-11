import { lazy, Suspense } from "react";
import { BootScreen } from "@/components/BootScreen.web";
import { lazyWithReload } from "@/lib/lazyWithReload";

const PrecisionLiveBridge = lazy(() =>
  lazyWithReload(() =>
    import("../components/PrecisionLiveBridge.web").then((module) => ({
      default: module.PrecisionLiveBridge,
    })),
  ),
);

export default function HomeScreen() {
  return (
    <Suspense fallback={<BootScreen step="hub" />}>
      <PrecisionLiveBridge />
    </Suspense>
  );
}
