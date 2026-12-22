// Connecting a phone to the Hub on this computer: the Hub's link, and the phone that
// has just paired with it.

import { useEffect, useRef, useState } from "react";
import { listSecureDevicesAt, type SecureDevice } from "./api";
import { hubLink, tokenFromLink, type HubLink } from "./desktopHub";

export const IPHONE_APP_URL = "https://testflight.apple.com/join/rV4ktaGv";
export const ANDROID_APP_URL = "https://offdesk.so/apk";

/** Retry pairing when the native hub is briefly unavailable during restart. */
export function useHubPhoneLink(initial: HubLink | null = null) {
  const [link, setLink] = useState<HubLink | null>(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (link) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const next = await hubLink();
        if (!cancelled) {
          setError(null);
          setLink(next);
        }
      } catch {
        if (!cancelled) {
          setError("Waiting for the Hub to reconnect…");
          retry = setTimeout(() => void read(), 2000);
        }
      }
    };
    void read();
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [link]);
  return { link, setLink, error, setError };
}

export function usePairedPhone(link: HubLink | null) {
  const [phone, setPhone] = useState<SecureDevice | null>(null);
  const known = useRef<Set<string> | null>(null);
  const token = tokenFromLink(link?.link);
  const base = link?.local_url ?? link?.url;

  useEffect(() => {
    if (!token || !base || phone) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const devices = (await listSecureDevicesAt(base, token)).filter(
          (device) => !device.revoked_at,
        );
        if (cancelled) return;
        const fresh =
          known.current &&
          devices.find((device) => !known.current?.has(device.id));
        if (fresh) {
          setPhone(fresh);
          return;
        }
        known.current ??= new Set(devices.map((device) => device.id));
      } catch {
        // The hub restarts during setup; the next poll will reach it.
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 2000);
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [token, base, phone]);

  const pairAnother = () => {
    if (phone) known.current?.add(phone.id);
    setPhone(null);
  };
  return { phone, canSeePhone: Boolean(token), pairAnother };
}
