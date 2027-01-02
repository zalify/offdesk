import { describe, expect, it } from "vitest";
import { createSlots } from "./requestSlots";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function jobs() {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const job = (name: string) => () => {
    started.push(name);
    return new Promise<string>((resolve) => finish.set(name, () => resolve(name)));
  };
  return { started, finish, job };
}

describe("request slots", () => {
  it("runs the limit at a time, then the rest in order, what a person did first", async () => {
    const run = createSlots(2);
    const { started, finish, job } = jobs();
    const all = [run(job("a")), run(job("b")), run(job("c")), run(job("d")), run(job("send"), { urgent: true })];
    await tick();
    expect(started).toEqual(["a", "b"]);
    finish.get("a")!();
    await tick();
    expect(started).toEqual(["a", "b", "send"]);
    finish.get("b")!();
    finish.get("send")!();
    await tick();
    expect(started).toEqual(["a", "b", "send", "c", "d"]);
    finish.get("c")!();
    finish.get("d")!();
    expect(await Promise.all(all)).toEqual(["a", "b", "c", "d", "send"]);
  });

  it("never starts a job given up on while it waited, and a failed one frees its place", async () => {
    const run = createSlots(1);
    const { started, finish, job } = jobs();
    const first = run(job("a"));
    const gone = new AbortController();
    const second = run(job("b"), { signal: gone.signal });
    const third = run(() => Promise.reject(new Error("no")));
    const fourth = run(job("d"));
    gone.abort();
    await expect(second).rejects.toThrow("Aborted");
    finish.get("a")!();
    await first;
    await expect(third).rejects.toThrow("no");
    await tick();
    expect(started).toEqual(["a", "d"]);
  });
});
