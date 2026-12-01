import { describe, expect, test } from "bun:test";
import { presetChain, presetNameError, presetSummary, sanitizeState, type Preset, type PresetState } from "../src/presets";
import { Store } from "../src/store";
import { commandOrder } from "../src/core";

const state: PresetState = {
  steps: ["skip-jenkins", "build", "sync", "test"],
  order: ["sync", "build"],
  marks: ["smoke", "slow"],
  params: {
    build: [{ id: "release" }, { id: "buildArgs", value: "-q" }],
    sync: [{ id: "custom", value: "--dry-run" }],
    test: [{ id: "pytestArgs", value: "-x" }, { id: "custom", value: "-k dhcp" }],
  },
};

describe("preset helpers", () => {
  test("presetChain is the chain the saved setup would run, in the saved order", () =>
    expect(presetChain(state)).toEqual([
      "skip-jenkins", "sync", "--dry-run", "build", "--release", "-q", "test", "--", "--skip-jenkins-tests", "-x", "-k", "dhcp", "-m", "smoke or slow",
    ]));
  test("presetSummary shows modifiers, ordered commands and marks", () => {
    expect(presetSummary(state)).toBe("skip-jenkins, sync → build → test · 2 marks");
    expect(presetSummary({ ...state, steps: [], marks: [] })).toBe("no commands");
  });
  test("names must be non-empty, one line and unique (case-insensitively), except for the preset being renamed", () => {
    const existing = [{ ...state, id: "a", name: "Nightly" }] as Preset[];
    expect(presetNameError("  ", existing)).toBeDefined();
    expect(presetNameError("a\nb", existing)).toBeDefined();
    expect(presetNameError("nightly", existing)).toContain("already");
    expect(presetNameError("nightly", existing, "a")).toBeUndefined();
    expect(presetNameError("other", existing)).toBeUndefined();
  });
  test("sanitizeState drops unknown commands, params and marks, and completes the order", () => {
    const s = sanitizeState(
      { steps: ["build", "gone"] as never, order: ["sync"] as never, marks: ["smoke", "old"], params: { gone: [{ id: "release" }], build: [{ id: "release" }, { id: "nope" }] } as never },
      ["smoke"],
    );
    expect(s.steps).toEqual(["build"]);
    expect(s.order).toEqual(["sync", ...commandOrder().map((x) => x.id).filter((x) => x !== "sync")]);
    expect(s.marks).toEqual(["smoke"]);
    expect(s.params).toEqual({ build: [{ id: "release" }] });
  });
  test("a preset saved before params existed is converted", () => {
    const s = sanitizeState({ steps: ["build", "test"], release: true, buildArgs: "-q", pytestArgs: "-x", debugOnly: true, stepArgs: { sync: ["--dry-run"] } } as never);
    expect(s.params).toEqual({
      build: [{ id: "release" }, { id: "buildArgs", value: "-q" }],
      test: [{ id: "debugOnly" }, { id: "pytestArgs", value: "-x" }],
      sync: [{ id: "custom", value: "--dry-run" }],
    });
  });
});

describe("Store presets", () => {
  const memento = () => {
    const m = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => void m.set(k, v), keys: () => [] };
  };
  const setUp = async (s: Store) => {
    await s.applyState(state);
  };

  test("save, change things, load: everything comes back", async () => {
    const s = new Store(memento() as never);
    await setUp(s);
    await s.addPreset("  nightly ");
    expect(s.presets.map((p) => p.name)).toEqual(["nightly"]);
    await s.applyState({ ...state, steps: ["test"], order: [], marks: [], params: {} });
    expect(s.snapshot.steps).toEqual(["test"]);
    const skipped = await s.applyState(s.presets[0]);
    expect(skipped).toEqual([]);
    expect(s.snapshot).toEqual({ ...sanitizeState(state), steps: [...state.steps] });
    expect(presetChain(s.snapshot)).toEqual(presetChain(state));
  });
  test("marks that no longer exist are skipped and reported", async () => {
    const s = new Store(memento() as never);
    expect(await s.applyState({ ...state, marks: ["smoke", "deleted-mark"] })).toEqual(["deleted-mark"]);
    expect(s.selectedMarks).toEqual(["smoke"]);
  });
  test("overwrite keeps the name and id, rename and delete work", async () => {
    const s = new Store(memento() as never);
    await setUp(s);
    await s.addPreset("one");
    const { id } = s.presets[0];
    await s.applyState({ ...state, steps: ["clean"] });
    await s.overwritePreset(id);
    expect(s.presets[0]).toMatchObject({ id, name: "one", steps: ["clean"] });
    await s.renamePreset(id, " two ");
    expect(s.presets[0].name).toBe("two");
    await s.removePreset(id);
    expect(s.presets).toEqual([]);
  });
});
