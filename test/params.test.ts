import { describe, expect, test } from "bun:test";
import { PARAMS, STEPS, type ParamDef } from "../src/constants";
import { buildChain } from "../src/core";
import {
  addable,
  addEntry,
  CUSTOM,
  entryArgs,
  missingRequired,
  entryText,
  mapValues,
  migrateLegacy,
  orderedEntries,
  removeEntry,
  sanitizeParams,
  setValue,
  stepArgs,
  valueError,
} from "../src/params";
import { Store } from "../src/store";

const step = (id: string) => STEPS.find((s) => s.id === id)!;

describe("entryArgs", () => {
  test("a flag is just the flag; a value is flag then value", () => {
    expect(entryArgs({ id: "release" })).toEqual(["--release"]);
    expect(entryArgs({ id: "keyword", value: "dhcp and not slow" })).toEqual(["-k", "dhcp and not slow"]);
  });
  test("`each` passes the flag once per word; raw text is split like a shell", () => {
    expect(entryArgs({ id: "product", value: "a  b" })).toEqual(["-p", "a", "-p", "b"]);
    expect(entryArgs({ id: "buildArgs", value: `-q "two words"` })).toEqual(["-q", "two words"]);
  });
  test("a value param without a value, an unknown param, and bad quoting add nothing", () => {
    expect(entryArgs({ id: "keyword" })).toEqual([]);
    expect(entryArgs({ id: "removed-from-constants", value: "x" })).toEqual([]);
    expect(entryArgs({ id: CUSTOM, value: `-k "oops` })).toEqual([]);
  });
  test("entryText shows what will be typed", () => {
    expect(entryText({ id: "keyword", value: "x" })).toBe("-k x");
    expect(entryText({ id: "release" })).toBe("--release");
    expect(entryText({ id: CUSTOM, value: "-v" })).toBe("-v");
    expect(entryText({ id: "product", value: "a b" })).toBe("-p a -p b");
  });
});

describe("positional and required params", () => {
  const positional: ParamDef = { label: "target", description: "", kind: "value", prompt: "Target", icon: "x", color: "y" };
  test("a value without a flag is just the value, once or once per word", () => {
    expect(entryArgs({ id: "t", value: "alpha" }, positional)).toEqual(["alpha"]);
    expect(entryArgs({ id: "t", value: "a  b" }, { ...positional, each: true })).toEqual(["a", "b"]);
    expect(entryArgs({ id: "t", value: "a" }, { ...positional, equals: true })).toEqual(["a"]);
    expect(entryArgs({ id: "t", value: "a" }, { ...positional, flag: "--to", equals: true })).toEqual(["--to=a"]);
  });
  test("a positional value is validated like any other", () => {
    expect(valueError({ ...positional, pattern: /^\w+$/, patternHint: "word" }, "a b")).toBe("word");
  });
  test("required params are always shown and reported until they have a value", () => {
    const defs: Record<string, ParamDef> = { t: { ...positional, required: true }, o: positional };
    const fake = { ...step("build"), params: [{ id: "t", pinned: true }, { id: "o", pinned: false }] } as never;
    const defOf = (id: string) => defs[id];
    expect(missingRequired(fake, [], defOf)).toEqual(["t"]);
    expect(missingRequired(fake, [{ id: "t", value: " " }], defOf)).toEqual(["t"]);
    expect(missingRequired(fake, [{ id: "t", value: "x" }], defOf)).toEqual([]);
    expect(missingRequired(step("build"), [])).toEqual([]);
  });
});

describe("the set-device example in constants.ts: an optional flag value, then a required positional", () => {
  const s = step("set-device");
  test("the device is required (so shown and asked for); the firmware flag is only in the + list", () => {
    expect(s.params).toEqual([{ id: "firmware", pinned: false }, { id: "deviceName", pinned: true }]);
    expect(missingRequired(s, [])).toEqual(["deviceName"]);
    expect(missingRequired(s, [{ id: "deviceName", value: "sensor-board" }])).toEqual([]);
    expect(addable(s, []).map((a) => a.id)).toEqual(["firmware"]);
  });
  test("on the command line the flag comes before the positional, whatever order they were added in", () => {
    const params = { "set-device": [{ id: "deviceName", value: "sensor-board" }, { id: "firmware", value: "9.9" }] };
    expect(buildChain(["set-device", "build"], { params })).toEqual(["set-device", "--firmware", "9.9", "sensor-board", "build"]);
  });
  test("the device name is validated", () => {
    expect(valueError(PARAMS.deviceName, "sensor board")).toBe(PARAMS.deviceName.patternHint);
    expect(valueError(PARAMS.deviceName, "rev-b.2")).toBeUndefined();
  });
});

describe("valueError", () => {
  test("empty, multi-line, bad quoting and pattern mismatches are refused", () => {
    expect(valueError(PARAMS.keyword, "  ")).toBeDefined();
    expect(valueError(PARAMS.keyword, "a\nb")).toBeDefined();
    expect(valueError(PARAMS.pytestArgs, `-k "oops`)).toContain("unterminated");
    expect(valueError(PARAMS.product, "bad/name")).toBe(PARAMS.product.patternHint);
    expect(valueError(PARAMS.product, "a b-c")).toBeUndefined();
  });
});

describe("what a command shows and runs", () => {
  const entries = [
    { id: CUSTOM, value: "-z" },
    { id: "exitFirst" },
    { id: "gone" },
    { id: "pytestArgs", value: "-v" },
    { id: "release" }, // not declared for test
  ];
  test("orderedEntries: declaration order, custom last, undeclared and unknown ones left out; index is the stored position", () => {
    expect(orderedEntries(step("test"), entries).map((e) => [e.entry.id, e.index])).toEqual([["pytestArgs", 3], ["exitFirst", 1], [CUSTOM, 0]]);
  });
  test("leading params (debug only) come before the rest", () => {
    const { leading, rest } = stepArgs(step("test"), [{ id: "keyword", value: "x" }, { id: "debugOnly" }]);
    expect(leading).toEqual(["--debug-only"]);
    expect(rest).toEqual(["-k", "x"]);
  });
  test("addable: declared, not pinned, not already on", () => {
    expect(addable(step("build"), []).map((a) => a.id)).toEqual(["product", "buildArgs"]);
    expect(addable(step("build"), [{ id: "product", value: "a" }, { id: "buildArgs", value: "-q" }])).toEqual([]);
    expect(addable(step("test"), [{ id: "keyword", value: "a" }]).map((a) => a.id)).toEqual(["exitFirst"]);
    expect(addable(step("clean"), [])).toEqual([]);
  });
});

describe("changing params", () => {
  test("adding the same param again replaces it; custom arguments repeat", () => {
    let s = addEntry({}, "test", { id: "keyword", value: "a" });
    s = addEntry(s, "test", { id: "keyword", value: "b" });
    s = addEntry(addEntry(s, "test", { id: CUSTOM, value: "-x" }), "test", { id: CUSTOM, value: "-v" });
    expect(s.test).toEqual([{ id: "keyword", value: "b" }, { id: CUSTOM, value: "-x" }, { id: CUSTOM, value: "-v" }]);
    expect(removeEntry(s, "test", 1).test?.map((e) => e.value)).toEqual(["b", "-v"]);
  });
  test("a shared param has one value across commands; others keep their own", () => {
    let s = addEntry({}, "build", { id: "product", value: "a" });
    s = addEntry(s, "sync", { id: "product", value: "b" });
    expect(s.build?.[0].value).toBe("b");
    s = setValue(s, "sync", 0, " c ");
    expect(s.build?.[0].value).toBe("c");
    expect(s.sync?.[0].value).toBe("c");
    let own = addEntry({}, "test", { id: "keyword", value: "a" });
    own = addEntry(own, "test", { id: "keyword", value: "b" });
    expect(own.test).toHaveLength(1);
  });
  test("mapValues rewrites values (variables) and fails as a whole", () => {
    const s = { test: [{ id: "keyword", value: "{x}" }, { id: "exitFirst" }] };
    expect(mapValues(s, (v) => v.replace("{x}", "dhcp"))?.test).toEqual([{ id: "keyword", value: "dhcp" }, { id: "exitFirst" }]);
    expect(mapValues(s, () => undefined)).toBeUndefined();
  });
});

describe("loading saved data", () => {
  test("sanitizeParams drops what can't be used", () => {
    expect(
      sanitizeParams({
        build: [{ id: "release", value: "x" }, { id: "product" }, { id: "product", value: " a " }, { id: "nope", value: "1" }, 5],
        gone: [{ id: "release" }],
        sync: "junk",
      }),
    ).toEqual({ build: [{ id: "release" }, { id: "product", value: "a" }] });
    expect(sanitizeParams(null)).toEqual({});
  });
  test("migrateLegacy turns the old settings into params", () => {
    expect(migrateLegacy({ release: false, debugOnly: true, buildArgs: " ", pytestArgs: "-x", stepArgs: { sync: ["--dry-run", ""] } })).toEqual({
      test: [{ id: "debugOnly" }, { id: "pytestArgs", value: "-x" }],
      sync: [{ id: CUSTOM, value: "--dry-run" }],
    });
  });
});

describe("through the chain", () => {
  test("params are appended to their own command; nothing about build or test is special-cased", () => {
    const params = {
      build: [{ id: "release" }, { id: "product", value: "a b" }],
      sync: [{ id: "product", value: "a b" }],
      test: [{ id: "keyword", value: "dhcp" }, { id: "exitFirst" }],
    };
    expect(buildChain(["build", "sync", "test"], { params, marks: ["smoke"] }, ["tests/a.py"])).toEqual([
      "build", "--release", "-p", "a", "-p", "b",
      "sync", "-p", "a", "-p", "b",
      "test", "--", "-k", "dhcp", "-x", "-m", "smoke", "tests/a.py",
    ]);
  });
  test("only commands that take files and marks get them", () => {
    expect(buildChain(["build", "test"], { marks: ["smoke"] }, ["tests/a.py"])).toEqual(["build", "test", "--", "-m", "smoke", "tests/a.py"]);
  });
});

describe("Store params", () => {
  const memento = () => {
    const m = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => void m.set(k, v), keys: () => [...m.keys()] };
  };
  test("values are remembered after the param is removed, per command unless shared", async () => {
    const s = new Store(memento() as never);
    await s.addParam("test", { id: "keyword", value: "dhcp" });
    await s.addParam("build", { id: "product", value: "a b" });
    await s.removeParam("test", 0);
    await s.removeParam("build", 0);
    expect(s.params.test ?? []).toEqual([]);
    expect(s.savedValue("test", "keyword")).toBe("dhcp");
    expect(s.savedValue("sync", "product")).toBe("a b"); // shared: any command sees it
    expect(s.savedValue("build", "keyword")).toBeUndefined(); // per command
  });
  test("settings saved by earlier versions are read as params, and leave on the first change", async () => {
    const m = memento();
    await m.update("bilbo.release", true);
    await m.update("bilbo.pytestArgs", "-x");
    await m.update("bilbo.stepArgs", { sync: ["--dry-run"] });
    const s = new Store(m as never);
    expect(s.params).toEqual({ build: [{ id: "release" }], test: [{ id: "pytestArgs", value: "-x" }], sync: [{ id: CUSTOM, value: "--dry-run" }] });
    await s.removeParam("build", 0);
    await m.update("bilbo.release", true); // the old key no longer matters
    expect(s.params.build ?? []).toEqual([]);
  });
});
