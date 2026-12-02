import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./platform";

export type NativeTermCommand =
  | "native_term_open"
  | "native_term_feed"
  | "native_term_resize"
  | "native_term_scroll"
  | "native_term_snap_bottom"
  | "native_term_plain_lines"
  | "native_term_close";

interface TermWasmExports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  term_call(ptr: number, len: number): bigint;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

let wasmExportsPromise: Promise<TermWasmExports> | null = null;

function toRpcPayload(cmd: NativeTermCommand, args: Record<string, unknown>): Record<string, unknown> {
  switch (cmd) {
    case "native_term_open":
      return { cmd: "open", id: args.id, cols: args.cols, rows: args.rows };
    case "native_term_feed":
      return { cmd: "feed", id: args.id, data_b64: args.dataB64 ?? args.data_b64 };
    case "native_term_resize":
      return { cmd: "resize", id: args.id, cols: args.cols, rows: args.rows };
    case "native_term_scroll":
      return {
        cmd: "scroll",
        id: args.id,
        delta_lines: args.deltaLines ?? args.delta_lines ?? 0,
      };
    case "native_term_snap_bottom":
      return { cmd: "snap_bottom", id: args.id };
    case "native_term_plain_lines":
      return { cmd: "plain_lines", id: args.id };
    case "native_term_close":
      return { cmd: "close", id: args.id };
  }
}

async function instantiateTermWasmFromBytes(
  bytes: BufferSource,
): Promise<TermWasmExports> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports as unknown as TermWasmExports;
}

/**
 * Explicitly seed the WASM backend from raw bytes (used by Node/Vitest tests).
 */
export function initTermWasmFromBytes(bytes: BufferSource): Promise<void> {
  wasmExportsPromise = instantiateTermWasmFromBytes(bytes);
  return wasmExportsPromise.then(() => undefined);
}

/**
 * Reset cached WASM instance (for tests).
 */
export function resetTermWasmForTests(): void {
  wasmExportsPromise = null;
}

function resolveWasmUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/term-wasm/offdesk_term_wasm.wasm`;
  }
  return "/term-wasm/offdesk_term_wasm.wasm";
}

function loadTermWasm(): Promise<TermWasmExports> {
  if (!wasmExportsPromise) {
    wasmExportsPromise = (async () => {
      const url = resolveWasmUrl();
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to fetch terminal WASM (${response.status}): ${url}`);
      }
      const bytes = await response.arrayBuffer();
      return instantiateTermWasmFromBytes(bytes);
    })().catch((err) => {
      wasmExportsPromise = null;
      throw err;
    });
  }
  return wasmExportsPromise;
}

/**
 * Preload the WASM backend in non-Tauri browser environments so the first
 * terminal mount has minimal latency.
 */
export function preloadTermWasm(): void {
  if (!isTauri() && typeof fetch === "function") {
    void loadTermWasm().catch(() => {});
  }
}

async function invokeViaWasm<T>(
  cmd: NativeTermCommand,
  args: Record<string, unknown>,
): Promise<T> {
  const exports = await loadTermWasm();
  const payload = JSON.stringify(toRpcPayload(cmd, args));
  const encoded = textEncoder.encode(payload);
  const inPtr = exports.alloc(encoded.length);
  new Uint8Array(exports.memory.buffer, inPtr, encoded.length).set(encoded);

  let packed: bigint;
  try {
    packed = exports.term_call(inPtr, encoded.length);
  } finally {
    exports.dealloc(inPtr, encoded.length);
  }

  const outPtr = Number(packed >> 32n);
  const outLen = Number(packed & 0xffffffffn);
  let rawJson: string;
  try {
    // Copy out before freeing linear memory.
    const outBytes = new Uint8Array(exports.memory.buffer, outPtr, outLen).slice();
    rawJson = textDecoder.decode(outBytes);
  } finally {
    exports.dealloc(outPtr, outLen);
  }

  const parsed = JSON.parse(rawJson) as { ok: boolean; result?: T; error?: string };
  if (!parsed.ok) {
    throw new Error(parsed.error ?? `WASM terminal command failed: ${cmd}`);
  }
  return parsed.result as T;
}

let tauriTermUnavailable = false;

/**
 * Unified terminal emulation backend:
 * - Inside Tauri (Desktop & Mobile): calls native Rust `alacritty_terminal` via IPC.
 * - Inside plain Web Browser / Playwright (or older Tauri shells lacking native_term_*):
 *   falls back cleanly to `offdesk_term_wasm.wasm` (`vt100`).
 */
export async function invokeNativeTerm<T>(
  cmd: NativeTermCommand,
  args: Record<string, unknown>,
): Promise<T> {
  if (isTauri() && !tauriTermUnavailable) {
    try {
      return await invoke<T>(cmd, args);
    } catch {
      tauriTermUnavailable = true;
    }
  }
  return invokeViaWasm<T>(cmd, args);
}
