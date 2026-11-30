import { describe, expect, test } from "bun:test";
import { ago, addHistory, clampHistorySize, entryCommandLine, trimHistory, type HistoryEntry } from "../src/history";
import { Store } from "../src/store";

const e = (label: string, at = 1, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({ label, args: [label], at, ...extra });

describe("addHistory", () => {
  test("newest first, capped at max", () => {
    let h: HistoryEntry[] = [];
    for (const l of ["a", "b", "c", "d"]) h = addHistory(h, e(l), 3);
    expect(h.map((x) => x.label)).toEqual(["d", "c", "b"]);
  });
  test("running the same thing again moves it to the top, not a duplicate", () => {
    let h = addHistory(addHistory([], e("a"), 5), e("b"), 5);
    h = addHistory(h, e("a", 9), 5);
    expect(h.map((x) => x.label)).toEqual(["a", "b"]);
    expect(h[0].at).toBe(9);
  });
  test("a tool run and a shell line with similar text are different entries", () => {
    const h = addHistory(addHistory([], e("x"), 5), { label: "x", line: "x", at: 2 }, 5);
    expect(h).toHaveLength(2);
  });
  test("0 turns it off", () => expect(addHistory([e("a")], e("b"), 0)).toEqual([]));
});

test("trimHistory applies a lowered limit", () => {
  expect(trimHistory([e("a"), e("b"), e("c")], 2).map((x) => x.label)).toEqual(["a", "b"]);
  expect(trimHistory([e("a")], 0)).toEqual([]);
});

test("clampHistorySize", () => {
  expect(clampHistorySize(5, 10, 100)).toBe(5);
  expect(clampHistorySize(5.9, 10, 100)).toBe(5);
  expect(clampHistorySize(-3, 10, 100)).toBe(0);
  expect(clampHistorySize(500, 10, 100)).toBe(100);
  expect(clampHistorySize("x", 10, 100)).toBe(10);
  expect(clampHistorySize(undefined, 10, 100)).toBe(10);
});

test("ago", () => {
  const now = 1_000_000_000;
  expect(ago(now - 5_000, now)).toBe("just now");
  expect(ago(now - 120_000, now)).toBe("2 min ago");
  expect(ago(now - 3 * 3_600_000, now)).toBe("3 h ago");
  expect(ago(now - 2 * 86_400_000, now)).toBe("2 d ago");
});

test("entryCommandLine: tool args become a quoted bilbo line, raw lines are kept", () => {
  expect(entryCommandLine({ args: ["build", "test", "--", "-k", "a b"] })).toBe("bilbo build test -- -k 'a b'");
  expect(entryCommandLine({ line: "git status -sb" })).toBe("git status -sb");
});

describe("Store history", () => {
  const memento = () => {
    const m = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => void m.set(k, v), keys: () => [] };
  };
  test("records, dedupes, respects the limit, trims and clears", async () => {
    const s = new Store(memento() as never);
    for (const l of ["a", "b", "c"]) await s.recordRun(e(l), 2);
    expect(s.history.map((x) => x.label)).toEqual(["c", "b"]);
    await s.trimHistory(1);
    expect(s.history.map((x) => x.label)).toEqual(["c"]);
    await s.recordRun(e("z"), 0); // history off: nothing is kept
    expect(s.history).toEqual([]);
    await s.recordRun(e("y"), 3);
    await s.clearHistory();
    expect(s.history).toEqual([]);
  });
});

describe("Store step arguments and order", () => {
  const memento = () => {
    const m = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => void m.set(k, v), keys: () => [] };
  };
  test("add, edit and remove per command, and they reach the chain extras", async () => {
    const s = new Store(memento() as never);
    await s.addStepArg("sync", " --dry-run ");
    await s.addStepArg("sync", "-v");
    await s.addStepArg("build", "-p a");
    expect(s.argsOf("sync")).toEqual(["--dry-run", "-v"]);
    expect(s.extras.stepArgs).toEqual({ sync: ["--dry-run", "-v"], build: ["-p", "a"] });
    await s.updateStepArg("sync", 1, "-vv");
    await s.removeStepArg("sync", 0);
    expect(s.argsOf("sync")).toEqual(["-vv"]);
    expect(s.argsOf("clean")).toEqual([]);
  });
  test("the order is saved, always complete and ends with test", async () => {
    const s = new Store(memento() as never);
    expect(s.order).toEqual(["clean", "build", "bundle", "sync", "test"]);
    await s.setOrder(["sync", "clean"]);
    expect(s.order).toEqual(["sync", "clean", "build", "bundle", "test"]);
    expect(s.extras.order).toEqual(s.order);
    await s.setOrder([]);
    expect(s.order).toEqual(["clean", "build", "bundle", "sync", "test"]);
  });
});
