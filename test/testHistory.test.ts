import { describe, expect, test } from "bun:test";
import {
  clearUnpinned,
  recordRun,
  removeRun,
  runDetail,
  runLabel,
  runWhere,
  setPinned,
  sortRuns,
  targetKey,
  targetKind,
  trimRuns,
  type TestRun,
} from "../src/testHistory";
import { visibleSections } from "../src/core";
import { Store } from "../src/store";

const file = { paths: ["tests/prod/test_a.py"] };
const rec = (list: TestRun[], t: { paths: string[]; name?: string }, max = 5, at = 1) => recordRun(list, t, max, at, `id${list.length}-${at}`);

describe("recording", () => {
  test("newest first; the same target again moves to the top, not a duplicate; path order doesn't matter", () => {
    let l = rec([], file, 5, 1);
    l = rec(l, { paths: ["tests/b"] }, 5, 2);
    l = rec(l, { paths: ["tests/b", "tests/a"] }, 5, 3);
    l = rec(l, file, 5, 4);
    l = rec(l, { paths: ["tests/a", "tests/b"] }, 5, 5);
    expect(l.map((r) => r.paths.join(","))).toEqual(["tests/a,tests/b", "tests/prod/test_a.py", "tests/b"]);
    expect(l).toHaveLength(3);
  });
  test("a single test and its file are different targets", () => {
    expect(targetKey({ ...file, name: "test_x" })).not.toBe(targetKey(file));
    expect(rec(rec([], file), { ...file, name: "test_x" })).toHaveLength(2);
  });
  test("only the newest `max` unpinned runs are kept; pinned ones never count or go", () => {
    let l = rec([], { paths: ["p1"] }, 2, 1);
    l = setPinned(l, l[0].id, true);
    for (let i = 2; i <= 5; i++) l = rec(l, { paths: [`p${i}`] }, 2, i);
    expect(l.map((r) => r.paths[0])).toEqual(["p1", "p5", "p4"]);
    expect(trimRuns(l, 0).map((r) => r.paths[0])).toEqual(["p1"]);
  });
  test("running a pinned target again keeps it pinned and its id", () => {
    let l = rec([], file, 5, 1);
    const { id } = l[0];
    l = rec(setPinned(l, id, true), file, 5, 9);
    expect(l).toEqual([{ id, paths: file.paths, name: undefined, pinned: true, at: 9 }]);
  });
});

describe("pin, delete, clear", () => {
  const list = (): TestRun[] => [
    { id: "a", paths: ["a.py"], pinned: false, at: 3 },
    { id: "b", paths: ["b.py"], pinned: true, at: 1 },
    { id: "c", paths: ["c.py"], pinned: false, at: 2 },
  ];
  test("pinned go first, then newest first", () => expect(sortRuns(list()).map((r) => r.id)).toEqual(["b", "a", "c"]));
  test("unpin, delete, and clear leaves only pinned", () => {
    expect(sortRuns(setPinned(list(), "b", false)).map((r) => r.id)).toEqual(["a", "c", "b"]);
    expect(removeRun(list(), "a").map((r) => r.id)).toEqual(["b", "c"]);
    expect(clearUnpinned(list()).map((r) => r.id)).toEqual(["b"]);
  });
});

describe("how a run is described", () => {
  test("kinds, labels and where", () => {
    expect(targetKind({ ...file, name: "test_x" })).toBe("test");
    expect(targetKind(file)).toBe("file");
    expect(targetKind({ paths: ["tests/prod"] })).toBe("folder");
    expect(targetKind({ paths: ["a.py", "b.py"] })).toBe("many");
    expect(runLabel({ ...file, name: "test_x" })).toBe("test_x");
    expect(runLabel(file)).toBe("test_a.py");
    expect(runLabel({ paths: ["tests/prod"] })).toBe("prod/");
    expect(runLabel({ paths: ["tests/a.py", "tests/b.py", "tests/c"] })).toBe("a.py +2 more");
    expect(runWhere({ ...file, name: "test_x" })).toBe("tests/prod/test_a.py");
    expect(runWhere(file)).toBe("tests/prod");
    expect(runWhere({ paths: ["x.py"] })).toBe("");
    expect(runDetail({ paths: ["a.py"], name: "test_x" })).toBe("a.py\n-k test_x");
  });
});

test("the Test runs section is shown only when there is something in it", () => {
  expect(visibleSections(0, 0, 0)).not.toContain("testrun");
  expect(visibleSections(0, 0, 2)).toContain("testrun");
});

describe("Store test runs", () => {
  const memento = () => {
    const m = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => void m.set(k, v), keys: () => [] };
  };
  test("record, pin, trim, delete and clear", async () => {
    const s = new Store(memento() as never);
    await s.recordTestRun({ paths: ["a.py"] }, 5);
    await s.recordTestRun({ paths: ["b.py"], name: "test_x" }, 5);
    await s.recordTestRun({ paths: ["c.py"] }, 5);
    const b = s.testRuns.find((r) => r.name === "test_x")!;
    await s.pinTestRun(b.id, true);
    await s.trimTestRuns(1);
    expect(s.testRuns.map((r) => r.paths[0]).sort()).toEqual(["b.py", "c.py"]);
    await s.clearTestRuns();
    expect(s.testRuns.map((r) => r.id)).toEqual([b.id]);
    await s.removeTestRun(b.id);
    expect(s.testRuns).toEqual([]);
  });
});
