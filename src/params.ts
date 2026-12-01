// Params: the optional arguments of commands (declared in constants.ts `PARAMS`). Pure, so `bun test`
// covers it. The saved state is, per command, the list of params that are switched on:
//   { build: [{ id: "release" }, { id: "product", value: "a b" }], test: [{ id: "custom", value: "-x" }] }
import { LEGACY_PARAMS, PARAMS, STEPS, type ParamDef, type Step, type StepId } from "./constants";
import { splitArgs } from "./argv";

/** One switched-on param of a command. `value` is set for value / raw params and custom arguments. */
export interface ArgEntry {
  id: string;
  value?: string;
}

/** Command id -> its switched-on params. */
export type ParamState = Partial<Record<string, ArgEntry[]>>;

/** The id of a free-form argument typed by hand (not declared in PARAMS). */
export const CUSTOM = "custom";

const CUSTOM_DEF: ParamDef = {
  label: "custom argument",
  description: "any arguments, as you would type them",
  kind: "raw",
  prompt: "Extra arguments",
  placeholder: "-p offbrand_container",
  icon: "add",
  color: "charts.yellow",
};

/** The definition for an id, or undefined if it isn't declared (e.g. removed from constants.ts since it was saved). */
export function paramDef(id: string): ParamDef | undefined {
  if (id === CUSTOM) return CUSTOM_DEF;
  return Object.hasOwn(PARAMS, id) ? (PARAMS as Record<string, ParamDef>)[id] : undefined;
}

/** `${stepId}.${paramId}` for a command's own remembered value, or just the id for a shared param. */
export function savedKey(step: StepId, id: string): string {
  return paramDef(id)?.shared ? id : `${step}.${id}`;
}

/** Splits words the way a shell does, giving up (no arguments) on bad quoting. */
function words(text: string): string[] {
  try {
    return splitArgs(text);
  } catch {
    return [];
  }
}

/** The arguments an entry adds to the command line. */
export function entryArgs(entry: ArgEntry, def: ParamDef | undefined = paramDef(entry.id)): string[] {
  const value = entry.value?.trim() ?? "";
  if (!def) return [];
  if (def.kind === "flag") return def.flag ? [def.flag] : [];
  if (!value) return [];
  if (def.kind === "raw") return words(value);
  const flag = def.flag;
  // No flag: a positional argument, just the value.
  const one = (v: string) => (!flag ? [v] : def.equals ? [`${flag}=${v}`] : [flag, v]);
  return def.each ? value.split(/\s+/).flatMap(one) : one(value);
}

/** The error for a value that doesn't fit its param, or undefined. Empty is an error here: clearing is its own action. */
export function valueError(def: ParamDef, value: string): string | undefined {
  if (!value.trim()) return "Enter a value";
  if (/[\r\n]/.test(value)) return "Use a single line";
  if (def.kind === "raw") {
    try {
      splitArgs(value);
    } catch (e) {
      return (e as Error).message;
    }
  }
  if (def.pattern && !def.pattern.test(value.trim())) return def.patternHint ?? "Not a valid value";
  return undefined;
}

/** What to show next to a row: the flag and value as they will be typed. */
export function entryText(entry: ArgEntry): string {
  const def = paramDef(entry.id);
  if (!def) return entry.value ?? entry.id;
  if (def.kind === "flag") return def.flag ?? "";
  if (def.kind === "raw") return entry.value ?? "";
  return entryArgs(entry).join(" ");
}

/**
 * The entries of a command that are still meaningful, in the order they run: declared params in
 * declaration order, then custom arguments in the order they were added. Entries for params that
 * are no longer declared for the command are left out. `index` is the position in the stored list.
 */
export function orderedEntries(step: Step, entries: readonly ArgEntry[] = []): { entry: ArgEntry; index: number }[] {
  const rank = (id: string) => (id === CUSTOM ? step.params.length : step.params.findIndex((p) => p.id === id));
  return entries
    .map((entry, index) => ({ entry, index, rank: rank(entry.id) }))
    .filter((e) => e.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
}

/** The arguments of a command's switched-on params: those marked `leading` first, then the others. */
export function stepArgs(step: Step, entries: readonly ArgEntry[] = []): { leading: string[]; rest: string[] } {
  const ordered = orderedEntries(step, entries);
  const part = (leading: boolean) =>
    ordered.filter(({ entry }) => !!paramDef(entry.id)?.leading === leading).flatMap(({ entry }) => entryArgs(entry));
  return { leading: part(true), rest: part(false) };
}

/** The required params of a command that have no value yet (they are asked for before it runs). */
export function missingRequired(step: Step, entries: readonly ArgEntry[] = [], defOf: (id: string) => ParamDef | undefined = paramDef): string[] {
  return step.params
    .filter((p) => defOf(p.id)?.required && !entries.find((e) => e.id === p.id)?.value?.trim())
    .map((p) => p.id);
}

/** The declared params of a command that can still be added from the + list (not pinned, not already on). */
export function addable(step: Step, entries: readonly ArgEntry[] = []): { id: string; def: ParamDef }[] {
  return step.params
    .filter((p) => !p.pinned && !entries.some((e) => e.id === p.id))
    .map((p) => ({ id: p.id, def: PARAMS[p.id] as ParamDef }));
}

/** The entry of a command for a param, if it's on. */
export function entryOf(state: ParamState, step: StepId, id: string): { entry: ArgEntry; index: number } | undefined {
  const index = (state[step] ?? []).findIndex((e) => e.id === id);
  return index < 0 ? undefined : { entry: state[step]![index], index };
}

// ----- changing the state (all return a new state) --------------------------------

/** Adds an entry. For a param that is already on, replaces it (only custom arguments can repeat). */
export function addEntry(state: ParamState, step: StepId, entry: ArgEntry): ParamState {
  const list = (state[step] ?? []).filter((e) => entry.id === CUSTOM || e.id !== entry.id);
  return shareValue({ ...state, [step]: [...list, entry] }, entry);
}

/** Changes the value of the entry at `index` (and of every command's entry for a shared param). */
export function setValue(state: ParamState, step: StepId, index: number, value: string): ParamState {
  const entry = { ...(state[step] ?? [])[index], value: value.trim() };
  if (!entry.id) return state;
  const next = { ...state, [step]: (state[step] ?? []).map((e, i) => (i === index ? entry : e)) };
  return shareValue(next, entry);
}

/** Switches a param off. */
export function removeEntry(state: ParamState, step: StepId, index: number): ParamState {
  return { ...state, [step]: (state[step] ?? []).filter((_, i) => i !== index) };
}

/** A shared param has one value: copy this entry's value to the same param on every other command. */
function shareValue(state: ParamState, entry: ArgEntry): ParamState {
  if (!paramDef(entry.id)?.shared || entry.value === undefined) return state;
  const out: ParamState = {};
  for (const [step, list] of Object.entries(state)) out[step] = list?.map((e) => (e.id === entry.id ? { ...e, value: entry.value } : e));
  return out;
}

/** Applies `fn` to every value (e.g. to fill in variables); undefined from `fn` for any value gives undefined. */
export function mapValues(state: ParamState, fn: (value: string) => string | undefined): ParamState | undefined {
  const out: ParamState = {};
  for (const [step, list] of Object.entries(state)) {
    out[step] = [];
    for (const e of list ?? []) {
      if (e.value === undefined) {
        out[step].push(e);
        continue;
      }
      const value = fn(e.value);
      if (value === undefined) return undefined;
      out[step].push({ ...e, value });
    }
  }
  return out;
}

// ----- loading what was saved --------------------------------------------------

/** Drops what can't be used: unknown commands and params, flags with a value, value params without one. */
export function sanitizeParams(input: unknown): ParamState {
  const out: ParamState = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  const known = new Set<string>(STEPS.filter((s) => s.chain).map((s) => s.id));
  for (const [step, list] of Object.entries(input)) {
    if (!known.has(step) || !Array.isArray(list)) continue;
    const entries: ArgEntry[] = [];
    for (const raw of list) {
      const id = typeof raw?.id === "string" ? raw.id : undefined;
      const def = id ? paramDef(id) : undefined;
      if (!id || !def) continue;
      const value = typeof raw.value === "string" ? raw.value.trim() : undefined;
      if (def.kind === "flag") entries.push({ id });
      else if (value) entries.push({ id, value });
    }
    if (entries.length) out[step] = entries;
  }
  return out;
}

/** The old settings (release, debug only, build/pytest args, + extra arguments) as params. */
export function migrateLegacy(old: {
  release?: boolean;
  debugOnly?: boolean;
  buildArgs?: string;
  pytestArgs?: string;
  stepArgs?: Record<string, string[]>;
}): ParamState {
  const state: ParamState = {};
  const push = (step: string, entry: ArgEntry) => (state[step] = [...(state[step] ?? []), entry]);
  for (const [key, { step, param }] of Object.entries(LEGACY_PARAMS)) {
    const value = old[key as keyof typeof LEGACY_PARAMS];
    if (value === true) push(step, { id: param });
    else if (typeof value === "string" && value.trim()) push(step, { id: param, value: value.trim() });
  }
  for (const [step, list] of Object.entries(old.stepArgs ?? {})) {
    for (const text of Array.isArray(list) ? list : []) if (typeof text === "string" && text.trim()) push(step, { id: CUSTOM, value: text.trim() });
  }
  return sanitizeParams(state);
}
