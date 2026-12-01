// The chain tests were written when build/test options were separate settings (release, debug only,
// pytest args...). These adapters map that old call shape onto params, so those tests still pin down
// what the chain looks like.
import type { StepId } from "../src/constants";
import { buildChain as buildChainFromContext, shellQuote, singleCommand as singleCommandFromContext, type ChainContext } from "../src/core";
import { CUSTOM, type ArgEntry, type ParamState } from "../src/params";

export interface OldExtras {
  buildArgs?: string[];
  debugOnly?: boolean;
  stepArgs?: Record<string, string[]>;
  order?: string[];
}

function oldContext(marks: readonly string[], release: boolean, pytestArgs: readonly string[], extras: OldExtras): ChainContext {
  const params: ParamState = {};
  const add = (step: string, entry: ArgEntry) => (params[step] = [...(params[step] ?? []), entry]);
  if (release) add("build", { id: "release" });
  if (extras.buildArgs?.length) add("build", { id: "buildArgs", value: extras.buildArgs.map(shellQuote).join(" ") });
  if (extras.debugOnly) add("test", { id: "debugOnly" });
  if (pytestArgs.length) add("test", { id: "pytestArgs", value: pytestArgs.map(shellQuote).join(" ") });
  for (const [step, args] of Object.entries(extras.stepArgs ?? {})) if (args.length) add(step, { id: CUSTOM, value: args.map(shellQuote).join(" ") });
  return { marks, params, order: extras.order };
}

export const buildChain = (enabled: readonly StepId[], marks: readonly string[], release: boolean, pytestArgs: readonly string[] = [], files: readonly string[] = [], extras: OldExtras = {}) =>
  buildChainFromContext(enabled, oldContext(marks, release, pytestArgs, extras), files);

export const singleCommand = (id: StepId, enabled: readonly StepId[], marks: readonly string[], release: boolean, pytestArgs: readonly string[] = [], extras: OldExtras = {}) =>
  singleCommandFromContext(id, enabled, oldContext(marks, release, pytestArgs, extras));
