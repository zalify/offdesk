import { describe, expect, it } from "vitest";
import {
  extendReplayHold,
  replayHoldDelay,
  REPLAY_MAX_HOLD_MS,
  REPLAY_QUIET_MS,
  REPLAY_SMALL_QUIET_MS,
  scanOutputMarkers,
  type ReplayHold,
} from "./syncOutputScanner";

const enc = (s: string) => new TextEncoder().encode(s);

const IDLE = { inSync: false, inReplay: false };

function scanner(initial = IDLE) {
  let state = initial;
  let tail: Uint8Array = new Uint8Array(0);
  const feed = (chunk: string | Uint8Array) => {
    const r = scanOutputMarkers(tail, typeof chunk === "string" ? enc(chunk) : chunk, state);
    tail = r.nextTail;
    state = { inSync: r.inSync, inReplay: r.inReplay };
    return r;
  };
  // What the view does when a fallback timer fires.
  const endHolds = () => {
    state = IDLE;
  };
  return { feed, endHolds, state: () => state };
}

describe("scanOutputMarkers", () => {
  const cases = [
    { marker: "\x1b[?2026h", from: IDLE, to: { inSync: true, inReplay: false } },
    { marker: "\x1b[?2026l", from: { inSync: true, inReplay: true }, to: IDLE },
    { marker: "\x1b[3J", from: IDLE, to: { inSync: false, inReplay: true } },
    { marker: "\x1b[?25h", from: { inSync: false, inReplay: true }, to: IDLE },
  ];

  for (const { marker, from, to } of cases) {
    it(`finds ${JSON.stringify(marker)} split at every position`, () => {
      const text = `abc${marker}def`;
      for (let cut = 0; cut <= text.length; cut++) {
        const s = scanner(from);
        s.feed(text.slice(0, cut));
        s.feed(text.slice(cut));
        expect(s.state(), `cut at ${cut}`).toEqual(to);
      }
      const s = scanner(from);
      for (const ch of text) s.feed(ch);
      expect(s.state(), "byte by byte").toEqual(to);
    });
  }

  it("does not see a complete 3J at a chunk end again after the hold was ended", () => {
    const s = scanner();
    expect(s.feed("old\x1b[H\x1b[2J\x1b[3J").inReplay).toBe(true);
    s.endHolds();
    expect(s.feed("$ ").inReplay).toBe(false);
    expect(s.feed("").inReplay).toBe(false);
  });

  it("carries nothing but an incomplete marker prefix", () => {
    const s = scanner();
    expect(s.feed("a\x1b[3J").nextTail).toHaveLength(0);
    expect(s.feed("a\x1b[31m").nextTail).toHaveLength(0);
    expect(s.feed("a\x1b[?2").nextTail).toEqual(enc("\x1b[?2"));
  });

  it("holds after a plain clear, counting only bytes after the 3J", () => {
    const s = scanner();
    const r = s.feed("some output\x1b[H\x1b[2J\x1b[3J$ ");
    expect(r).toMatchObject({ inSync: false, inReplay: true, replayBytes: 2 });
    expect(s.feed("ls").replayBytes).toBe(2);
  });

  it("follows a 2026-wrapped replay", () => {
    const s = scanner();
    expect(s.feed("\x1b[?2026l\x1b[2J\x1b[3J\x1b[H")).toMatchObject({
      inSync: false,
      inReplay: true,
      replayBytes: 3,
    });
    expect(s.feed("\x1b[?2026hline 1\r\nline 2\r\n")).toMatchObject({
      inSync: true,
      inReplay: true,
    });
    expect(s.feed("end\x1b[?25h")).toMatchObject({ inSync: true, inReplay: false });
    expect(s.feed("\x1b[?2026l")).toMatchObject(IDLE);
  });

  it("releases a daemon snapshot (no ?25h) at the ESU", () => {
    const s = scanner();
    expect(s.feed("\x1b[?2026h\x1b[?1049l\x1b[0m\x1b[r\x1b[3J\x1b[2J\x1b[Hscreen")).toMatchObject({
      inSync: true,
      inReplay: true,
    });
    expect(s.feed("rows\x1b[?2026l")).toMatchObject({ ...IDLE, replayBytes: 0 });
  });

  it("handles two replays in a row, also inside one chunk", () => {
    const s = scanner();
    expect(s.feed("\x1b[3Jone\x1b[?25h").inReplay).toBe(false);
    expect(s.feed("\x1b[3Jtwo\x1b[?25h").inReplay).toBe(false);
    expect(s.feed("\x1b[3Jone\x1b[?25h\x1b[3Jtw")).toMatchObject({
      inReplay: true,
      replayBytes: 2,
    });
    expect(s.feed("o\x1b[?25h").inReplay).toBe(false);
  });

  it("ignores ?25h without a 3J", () => {
    expect(scanner().feed("\x1b[?25lspin\x1b[?25h")).toMatchObject({ ...IDLE, replayBytes: 0 });
  });
});

describe("replay hold timing", () => {
  const start = (bytes: number): ReplayHold => extendReplayHold(null, 1000, bytes, bytes);

  it("ends a small hold (plain clear) after a short quiet", () => {
    expect(replayHoldDelay(start(20), 1000)).toBe(REPLAY_SMALL_QUIET_MS);
  });

  it("waits longer once the hold is clearly a replay", () => {
    const hold = extendReplayHold(start(3), 1005, 4095, 4095);
    expect(replayHoldDelay(hold, 1005)).toBe(REPLAY_QUIET_MS);
    expect(replayHoldDelay(hold, 1105)).toBe(REPLAY_QUIET_MS - 100);
  });

  it("is not postponed by a ticking spinner", () => {
    let hold = start(20);
    hold = extendReplayHold(hold, 1050, 30, 30);
    expect(replayHoldDelay(hold, 1050)).toBe(REPLAY_SMALL_QUIET_MS - 50);
    hold = extendReplayHold(start(8000), 1100, 30, 30);
    hold = extendReplayHold(hold, 1200, 30, 30);
    expect(replayHoldDelay(hold, 1200)).toBe(REPLAY_QUIET_MS - 200);
  });

  it("never goes past the cap", () => {
    let hold = start(8000);
    for (let now = 1100; now <= 1000 + REPLAY_MAX_HOLD_MS; now += 100) {
      hold = extendReplayHold(hold, now, 4095, 4095);
      expect(now + replayHoldDelay(hold, now)).toBeLessThanOrEqual(1000 + REPLAY_MAX_HOLD_MS);
    }
    expect(hold.startedAt).toBe(1000);
    expect(replayHoldDelay(hold, 1000 + REPLAY_MAX_HOLD_MS + 5)).toBe(0);
  });
});
