// Recently run chains and commands. Pure, so it is covered by `bun test`.
import { formatCommand } from "./core";

export interface HistoryEntry {
  /** What is shown in the view. */
  label: string;
  /** A tool invocation (args after the tool name)... */
  args?: string[];
  /** ...or a raw shell line (custom commands and verbatim tools). Exactly one of the two is set. */
  line?: string;
  /** Milliseconds since epoch. */
  at: number;
}

const keyOf = (e: Pick<HistoryEntry, "args" | "line">) => (e.args ? `a:${JSON.stringify(e.args)}` : `l:${e.line}`);

/** The shell line an entry stands for (what it would type), e.g. to save it as a custom command. */
export function entryCommandLine(e: Pick<HistoryEntry, "args" | "line">): string {
  return e.args ? formatCommand(e.args) : (e.line ?? "");
}

/** Newest first. Running the same thing again moves it to the top instead of duplicating it. */
export function addHistory(list: readonly HistoryEntry[], entry: HistoryEntry, max: number): HistoryEntry[] {
  if (max <= 0) return [];
  return [entry, ...list.filter((e) => keyOf(e) !== keyOf(entry))].slice(0, max);
}

/** Applies a (possibly lowered) size limit to what is already stored. */
export function trimHistory(list: readonly HistoryEntry[], max: number): HistoryEntry[] {
  return max <= 0 ? [] : list.slice(0, max);
}

/** The number from the setting: whole, between 0 and `limit`, falling back to `fallback` if it isn't a number. */
export function clampHistorySize(value: unknown, fallback: number, limit: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(Math.floor(value), 0), limit) : fallback;
}

/** "2 min ago" style text for the row description. */
export function ago(at: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
