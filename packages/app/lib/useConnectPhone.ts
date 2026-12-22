// The phone step of the first run, beside the first conversation: whether its panel is
// open, and whether the sidebar still offers it. Only on the computer that is the Hub,
// whose shell makes the pairing code.

import { useQuery } from "@tanstack/react-query";
import { desktopRole, isDesktopShell } from "./desktopHub";
import { CONNECT_PHONE_TIP, markFirstRunTip, phonePanelShowsItself, phoneStepPending } from "./firstTask";
import { useOdkUiStore } from "./odkUiStore";
import { useHubOnboarding } from "./preferredName";
import { odkQueryClient, odkQueryKeys } from "./queryClient";
import { isSecureConnection } from "./secureTransport";

export function useConnectPhone() {
  const shell = isDesktopShell();
  const role = useQuery({
    queryKey: odkQueryKeys.desktopRole(),
    enabled: shell,
    queryFn: desktopRole,
  }, odkQueryClient);
  const onHub = shell && role.data === "hub" && !isSecureConnection();
  const onboarding = useHubOnboarding(onHub).data;
  const byHand = useOdkUiStore((state) => state.phonePanelOpen);
  const setOpen = useOdkUiStore((state) => state.setPhonePanelOpen);

  return {
    open: onHub && (byHand ?? phonePanelShowsItself(onboarding)),
    pending: onHub && phoneStepPending(onboarding),
    show: () => {
      const ui = useOdkUiStore.getState();
      ui.setActiveNav("chat");
      ui.setStageOpen(false);
      setOpen(true);
    },
    close: () => {
      setOpen(false);
      void markFirstRunTip(CONNECT_PHONE_TIP)
        .catch(() => {})
        .then(() => odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.onboarding() }));
    },
  };
}
