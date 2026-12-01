import { VARIABLES } from "./constants";

export type VariableName = keyof typeof VARIABLES;
export type VariableValues = Partial<Record<VariableName, string | undefined>>;

// Values go into a shell line unquoted (they may sit inside the user's own quotes), so only
// characters that mean nothing to a shell are allowed.
const SAFE_VALUE = /^[\w@%+=:,./-]+$/;

export interface Expanded {
  text: string;
  /** Why it could not be expanded (an unset or unsafe variable); `text` is then unusable. */
  error?: string;
}

/** Replaces `{device}`, `{firmware}`, ... with their values. Unknown `{words}` are left alone. */
export function expandVariables(text: string, values: VariableValues): Expanded {
  let error: string | undefined;
  const out = text.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!Object.hasOwn(VARIABLES, name)) return match;
    const value = values[name as VariableName];
    if (!value) {
      error ??= `{${name}} has no value right now (${VARIABLES[name as VariableName]}).`;
      return match;
    }
    if (!SAFE_VALUE.test(value)) {
      error ??= `{${name}} is "${value}", which has characters that are not safe to put in a command.`;
      return match;
    }
    return value;
  });
  return { text: out, error };
}

/** "{device} {firmware} ..." for the one-line prompt of an input box (which can't show line breaks). */
export function variableHelp(): string {
  return Object.keys(VARIABLES)
    .map((name) => `{${name}}`)
    .join(" ");
}

/** One variable per line with what it is, for a tooltip. */
export function variableLines(): string {
  return Object.entries(VARIABLES)
    .map(([name, what]) => `{${name}} = ${what}`)
    .join("\n");
}
