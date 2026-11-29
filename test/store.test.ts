import { expect, test } from "bun:test";
import { Store } from "../src/store";

const memento = () => {
  const m = new Map<string, unknown>();
  return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => void m.set(k, v), keys: () => [...m.keys()] };
};

test("clearSteps unticks every command but keeps marks, release and args", async () => {
  const store = new Store(memento() as never);
  await store.setStepEnabled("build", true);
  await store.setStepEnabled("skip-jeff", true);
  await store.setMarkChecked("smoke", true);
  await store.setRelease(true);
  await store.setPytestArgs("-x");
  await store.clearSteps();
  expect(store.steps).toEqual([]);
  expect(store.selectedMarks).toEqual(["smoke"]);
  expect(store.release).toBe(true);
  expect(store.pytestArgs).toBe("-x");
});
