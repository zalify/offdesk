import { useEffect, useState } from "react";
import { isTauriIos, NATIVE_IOS_CHROME } from "./iosTabBar";

export interface NativeComposerImage {
  name: string;
  mime: string;
  data: string;
}

export interface NativeComposerOption {
  id: string;
  label: string;
  shortLabel: string;
}

export interface NativeComposerSlashOption {
  id: string;
  command: string;
  label: string;
}

export interface OpenNativeComposerArgs {
  placeholder: string;
  text?: string;
  allowImages: boolean;
  theme: "light" | "dark";
  tintHex?: string;
  busy?: boolean;
  models?: readonly NativeComposerOption[];
  selectedModel?: string;
  efforts?: readonly NativeComposerOption[];
  selectedEffort?: string;
  slashCommands?: readonly NativeComposerSlashOption[];
  usageLabel?: string;
  /** Context window used, 0–100; native shells that know it draw a ring around send. */
  usagePercent?: number;
}

export interface OpenNativeComposerResult {
  cancelled: boolean;
  text: string;
  images: NativeComposerImage[];
  selectedModel?: string | null;
  selectedEffort?: string | null;
  slashCommand?: string | null;
}

interface IosCapabilities {
  tabBar: boolean;
  composer: boolean;
}

let cachedComposerSupported: boolean | null = null;
let probePromise: Promise<boolean> | null = null;

async function probeNativeIosComposer(): Promise<boolean> {
  if (cachedComposerSupported !== null) return cachedComposerSupported;
  if (!NATIVE_IOS_CHROME || !isTauriIos()) {
    cachedComposerSupported = false;
    return false;
  }
  if (!probePromise) {
    probePromise = (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const caps = await invoke<IosCapabilities>(
          "plugin:offdesk-ios-tabbar|get_capabilities",
        );
        cachedComposerSupported = Boolean(caps?.composer);
      } catch {
        cachedComposerSupported = false;
      }
      return cachedComposerSupported;
    })();
  }
  return probePromise;
}

/**
 * Returns `true` only on iOS shells that ship the native SwiftUI
 * `ChatComposerSheet` (`plugin:offdesk-ios-tabbar|open_composer`).
 */
export function useNativeIosComposerSupported(): boolean {
  const [supported, setSupported] = useState<boolean>(
    () => cachedComposerSupported === true,
  );

  useEffect(() => {
    if (!NATIVE_IOS_CHROME || !isTauriIos()) return;
    let active = true;
    void probeNativeIosComposer().then((ok) => {
      if (active) setSupported(ok);
    });
    return () => {
      active = false;
    };
  }, []);

  return supported;
}

/**
 * Presents the native iOS SwiftUI `ChatComposerSheet` riding on top of the
 * system keyboard. Resolves when the user sends or dismisses the sheet.
 */
export async function openNativeIosComposer(
  args: OpenNativeComposerArgs,
): Promise<OpenNativeComposerResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<OpenNativeComposerResult>(
    "plugin:offdesk-ios-tabbar|open_composer",
    {
      payload: {
        placeholder: args.placeholder,
        text: args.text ?? null,
        allowImages: args.allowImages,
        theme: args.theme,
        tintHex: args.tintHex ?? null,
        busy: args.busy ?? false,
        models: args.models ?? null,
        selectedModel: args.selectedModel ?? null,
        efforts: args.efforts ?? null,
        selectedEffort: args.selectedEffort ?? null,
        slashCommands: args.slashCommands ?? null,
        usageLabel: args.usageLabel ?? null,
        usagePercent: args.usagePercent ?? null,
      },
    },
  );
}

/** Convert a base64 image payload from the native iOS PhotosPicker into a `File`. */
export function nativeComposerImageToFile(img: NativeComposerImage): File {
  const binary = atob(img.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], img.name || "photo.jpg", {
    type: img.mime || "image/jpeg",
  });
}
