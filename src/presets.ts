// Saved chain setups ("presets"). Pure, so it is covered by `bun test`.
import { buildChain, commandOrder, formatCommand, splitArgs, splitStepArgs, STEPS, type StepId } from "./core";

/** Everything that decides what the chain runs. Loading a preset puts all of it back. */
export interface PresetState {
  /** Ticked commands and modifiers. */
  steps: StepId[];
  /** Run order of the chained commands. */
  order: StepId[];
  marks: string[];
  release: boolean;
  debugOnly: boolean;
  buildArgs: string;
  pytestArgs: string;
  /** The `+` extra arguments per command. */
  stepArgs: Record<string, string[]>;
}

export interface Preset extends PresetState {
  id: string;
  name: string;
}

export function newPresetId(): string {
  return `preset.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Error text for an invalid or already used name, or undefined when fine. `except` is the preset being renamed. */
export function presetNameError(name: string, existing: readonly Preset[], except?: string): string | undefined {
  if (!name.trim()) return "Enter a name";
  if (/[\r\n]/.test(name)) return "Use a single line";
  const taken = existing.some((p) => p.id !== except && p.name.toLowerCase() === name.trim().toLowerCase());
  return taken ? "A preset with this name already exists" : undefined;
}

/**
 * Makes saved data safe to apply even if the commands or marks changed since it was saved:
 * unknown commands are dropped, `knownMarks` (when given) filters the marks.
 */
export function sanitizeState(s: Partial<PresetState>, knownMarks?: readonly string[]): PresetState {
  const chained = new Set<string>(STEPS.filter((x) => x.chain).map((x) => x.id));
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const stepArgs: Record<string, string[]> = {};
  for (const [id, entries] of Object.entries(s.stepArgs ?? {})) {
    if (chained.has(id) && strings(entries).length) stepArgs[id] = strings(entries);
  }
  return {
    steps: strings(s.steps).filter((id) => chained.has(id)) as StepId[],
    order: commandOrder(strings(s.order)).map((x) => x.id),
    marks: strings(s.marks).filter((m) => !knownMarks || knownMarks.includes(m)),
    release: s.release === true,
    debugOnly: s.debugOnly === true,
    buildArgs: typeof s.buildArgs === "string" ? s.buildArgs : "",
    pytestArgs: typeof s.pytestArgs === "string" ? s.pytestArgs : "",
    stepArgs,
  };
}

/** The chain this preset would run (arguments as saved, variables not filled in). Bad quoting counts as no arguments. */
export function presetChain(p: PresetState): string[] {
  const safe = (text: string) => {
    try {
      return splitArgs(text);
    } catch {
      return [];
    }
  };
  let stepArgs: ReturnType<typeof splitStepArgs>;
  try {
    stepArgs = splitStepArgs(p.stepArgs);
  } catch {
    stepArgs = {};
  }
  return buildChain(p.steps, p.marks, p.release, safe(p.pytestArgs), [], { buildArgs: safe(p.buildArgs), debugOnly: p.debugOnly, stepArgs, order: p.order });
}

/** "skip-jenkins, build → sync → test · 2 marks" for the row description. */
export function presetSummary(p: PresetState): string {
  const mods = STEPS.filter((s) => s.chain && s.section === "modifier" && p.steps.includes(s.id)).map((s) => s.id);
  const cmds = commandOrder(p.order).filter((s) => p.steps.includes(s.id)).map((s) => s.id);
  const parts = [[mods.join(", "), cmds.join(" → ")].filter(Boolean).join(", ") || "no commands"];
  if (p.marks.length) parts.push(`${p.marks.length} mark${p.marks.length === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

/** Tooltip: the full chain, or why there is none. */
export function presetTooltip(p: Preset): string {
  const chain = presetChain(p);
  return chain.length ? `${p.name}\n\n${formatCommand(chain)}\n\nClick to load` : `${p.name}\n\nNo commands ticked.\n\nClick to load`;
}
