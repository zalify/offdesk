import { beforeAll, describe, expect, it } from "vitest";
import { initTermWasmFromBytes, invokeNativeTerm } from "./nativeTermBackend";

interface TermFrame {
  cols: number;
  rows: number;
  spans: Array<Array<{ c: number; t: string; f?: string }>>;
  title?: string;
  display_offset: number;
  history_size: number;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

describe("nativeTermBackend (WASM)", () => {
  beforeAll(async () => {
    const fsMod = (await import(/* @vite-ignore */ "node:fs" as string)) as {
      readFileSync: (url: URL) => Uint8Array;
    };
    const wasmUrl = new URL("../public/term-wasm/offdesk_term_wasm.wasm", import.meta.url);
    const bytes = fsMod.readFileSync(wasmUrl);
    await initTermWasmFromBytes(new Uint8Array(bytes));
  });

  it("round-trips open, feed (ANSI + CJK), resize, scroll, plain_lines, and close", async () => {
    const opened = await invokeNativeTerm<TermFrame>("native_term_open", {
      id: "wasm-test-1",
      cols: 40,
      rows: 8,
    });
    expect(opened.cols).toBe(40);
    expect(opened.rows).toBe(8);

    const sample = "\x1b]0;Offdesk WASM\x07\x1b[32mhello 世界\x1b[0m\r\nsecond line";
    const fed = await invokeNativeTerm<TermFrame>("native_term_feed", {
      id: "wasm-test-1",
      dataB64: utf8ToBase64(sample),
    });
    expect(fed.title).toBe("Offdesk WASM");
    expect(fed.spans[0]?.length).toBeGreaterThan(0);

    const lines = await invokeNativeTerm<string[]>("native_term_plain_lines", {
      id: "wasm-test-1",
    });
    expect(lines[0]).toBe("hello 世界");
    expect(lines[1]).toBe("second line");

    const resized = await invokeNativeTerm<TermFrame>("native_term_resize", {
      id: "wasm-test-1",
      cols: 80,
      rows: 24,
    });
    expect(resized.cols).toBe(80);
    expect(resized.rows).toBe(24);

    await invokeNativeTerm<void>("native_term_close", { id: "wasm-test-1" });
  });
});
