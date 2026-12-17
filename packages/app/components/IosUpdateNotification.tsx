import { useEffect, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import {
  checkIosUpdate,
  dismissIosUpdate,
  getIosUpdateState,
  isIosApp,
  openTestFlight,
  subscribeIosUpdates,
} from "@/lib/iosUpdates";
import { AppUpdateCard } from "./AppUpdateCard.web";

/** TestFlight has no in-app check, so a newer `ios-v*` release on GitHub is the signal,
 * and TestFlight does the install. */
export function IosUpdateNotification() {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const state = useSyncExternalStore(
    subscribeIosUpdates,
    getIosUpdateState,
    getIosUpdateState,
  );
  const ios = isIosApp();

  useEffect(() => {
    if (!ios) return;
    const timer = setTimeout(() => void checkIosUpdate(), 5000);
    const onForeground = () => {
      if (document.visibilityState === "visible") void checkIosUpdate();
    };
    document.addEventListener("visibilitychange", onForeground);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onForeground);
    };
  }, [ios]);

  if (!ios || !state.version) return null;

  return (
    <AppUpdateCard
      testId="ios-update-toast"
      version={state.version}
      current={state.current}
      note={
        isZh
          ? "通过 TestFlight 安装新版本，现有配对与会话配置保持不变。"
          : "Installs from TestFlight; pairing is kept."
      }
      actionLabel={isZh ? "打开 TestFlight" : "Open TestFlight"}
      onAction={() => void openTestFlight()}
      onLater={() => dismissIosUpdate()}
    />
  );
}
