// Saved chain setups ("presets"). Pure, so it is covered by `bun test`.
import { buildChain, commandOrder, formatCommand, STEPS, type StepId } from "./core";
import { migrateLegacy, sanitizeParams, type ParamState } from "./params";

/** Everything that decides what the chain runs. Loading a preset puts all of it back. */
export interface PresetState {
  /** Ticked commands and modifiers. */
  steps: StepId[];
  /** Run order of the chained commands. */
  order: StepId[];
  marks: string[];
  /** The switched-on params of each command, with their values. */
  params: ParamState;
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
 * Makes saved data safe to apply even if the commands, params or marks changed since it was saved:
 * unknown ones are dropped, `knownMarks` (when given) filters the marks. Presets saved before params
 * existed (release, debug only, build/pytest args, extra arguments) are converted.
 */
export function sanitizeState(s: Partial<PresetState> & LegacyFields, knownMarks?: readonly string[]): PresetState {
  const chained = new Set<string>(STEPS.filter((x) => x.chain).map((x) => x.id));
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    steps: strings(s.steps).filter((id) => chained.has(id)) as StepId[],
    order: commandOrder(strings(s.order)).map((x) => x.id),
    marks: strings(s.marks).filter((m) => !knownMarks || knownMarks.includes(m)),
    params: s.params ? sanitizeParams(s.params) : migrateLegacy(s),
  };
}

type LegacyFields = Parameters<typeof migrateLegacy>[0];

/** The chain this preset would run (values as saved, variables not filled in). */
export function presetChain(p: PresetState): string[] {
  return buildChain(p.steps, { marks: p.marks, params: p.params, order: p.order });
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
