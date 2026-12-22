import type {
  AgentBrowserInfo,
  AgentBrowserView,
  BrowserStateSnapshot,
} from "@offdesk/shared";
import { controlAgentBrowser } from "./api";
import { upsertAgentBrowser } from "./bootstrapState";
import { resolveMobileFormFactor } from "./mobileFormFactor";
import { useOdkUiStore } from "./odkUiStore";
import { odkQueryKeys, setSharedQueryData } from "./queryClient";

/**
 * The viewport to ask for when this device takes control: the one the person
 * last picked, else the phone page on a phone and the desktop page elsewhere.
 */
export function browserViewOnTake(
  picked: AgentBrowserView | null = useOdkUiStore.getState().agentBrowserView,
  width: number = typeof window === "undefined" ? Infinity : window.innerWidth,
): AgentBrowserView {
  if (picked) return picked;
  return width < Infinity && resolveMobileFormFactor(width, 0) === "phone"
    ? "mobile"
    : "desktop";
}

/**
 * Take control of a browser or hand it back, and show the result at once: the
 * hub answers with the new record, so the view does not wait for (or depend
 * on) the `agent_browser_updated` event.
 */
export async function changeAgentBrowserControl(
  machineId: string,
  browserId: string,
  deviceId: string,
  action: "take" | "release",
): Promise<void> {
  const info = await controlAgentBrowser(machineId, browserId, {
    action,
    device_id: deviceId,
    ...(action === "take" ? { view: browserViewOnTake() } : {}),
  });
  if (info?.id) applyAgentBrowserRecord({ ...info, machine_id: info.machine_id ?? machineId });
}

export function applyAgentBrowserRecord(info: AgentBrowserInfo): void {
  setSharedQueryData<BrowserStateSnapshot | null>(
    odkQueryKeys.hubBootstrap(),
    (prev) =>
      prev
        ? { ...prev, agent_browsers: upsertAgentBrowser(prev.agent_browsers ?? [], info) }
        : prev,
    null,
  );
}
