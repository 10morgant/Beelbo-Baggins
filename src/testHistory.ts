// Test files, folders and single tests that were run, so they can be run again, pinned or deleted.
// Pure, so it is covered by `bun test`.
import * as path from "node:path";

/** What a run was aimed at. Paths are relative to the tool's testing folder, as passed to the tool. */
export interface TestTarget {
  /** Files and/or folders (a folder is anything that doesn't end in `.py`). */
  paths: string[];
  /** A single test (`-k name`) in the file. */
  name?: string;
}

export interface TestRun extends TestTarget {
  id: string;
  /** Pinned runs stay at the top and are never trimmed or cleared with the rest. */
  pinned: boolean;
  /** Milliseconds since epoch of the last run. */
  at: number;
}

/** Same target = same key, however it was started. */
export function targetKey(t: TestTarget): string {
  return JSON.stringify([[...t.paths].sort(), t.name ?? null]);
}

export const isFile = (p: string) => p.endsWith(".py");

export function newTestRunId(): string {
  return `testrun.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Pinned first, then the rest, each newest first. */
export function sortRuns(list: readonly TestRun[]): TestRun[] {
  return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at);
}

/** Keeps every pinned run and the `max` newest others. `max` 0 keeps only pinned. */
export function trimRuns(list: readonly TestRun[], max: number): TestRun[] {
  const sorted = sortRuns(list);
  const pinned = sorted.filter((r) => r.pinned);
  return [...pinned, ...sorted.filter((r) => !r.pinned).slice(0, Math.max(0, max))];
}

/** Records a run: running the same target again moves it to the top and keeps its pin. */
export function recordRun(list: readonly TestRun[], target: TestTarget, max: number, now: number = Date.now(), id: string = newTestRunId()): TestRun[] {
  const key = targetKey(target);
  const existing = list.find((r) => targetKey(r) === key);
  const run: TestRun = { id: existing?.id ?? id, paths: [...target.paths], name: target.name, pinned: existing?.pinned ?? false, at: now };
  return trimRuns([run, ...list.filter((r) => r !== existing)], max);
}

export const setPinned = (list: readonly TestRun[], id: string, pinned: boolean): TestRun[] => list.map((r) => (r.id === id ? { ...r, pinned } : r));
export const removeRun = (list: readonly TestRun[], id: string): TestRun[] => list.filter((r) => r.id !== id);
/** Deletes everything that isn't pinned. */
export const clearUnpinned = (list: readonly TestRun[]): TestRun[] => list.filter((r) => r.pinned);

export type TargetKind = "test" | "file" | "folder" | "many";

export function targetKind(t: TestTarget): TargetKind {
  if (t.name) return "test";
  if (t.paths.length !== 1) return "many";
  return isFile(t.paths[0]) ? "file" : "folder";
}

/** The row's main text: the test name, the file, the folder, or the first path and how many more. */
export function runLabel(t: TestTarget): string {
  if (t.name) return t.name;
  const short = (p: string) => (isFile(p) ? path.posix.basename(p) : `${path.posix.basename(p)}/`);
  return t.paths.length === 1 ? short(t.paths[0]) : `${short(t.paths[0])} +${t.paths.length - 1} more`;
}

/** Where it is: for a single test its file, for a file its folder, otherwise nothing extra. */
export function runWhere(t: TestTarget): string {
  if (t.paths.length !== 1) return "";
  if (t.name) return t.paths[0];
  const dir = path.posix.dirname(t.paths[0]);
  return dir === "." ? "" : dir;
}

/** Tooltip text: what will be passed to the tool. */
export function runDetail(t: TestTarget): string {
  return [...t.paths, ...(t.name ? [`-k ${t.name}`] : [])].join("\n");
}
