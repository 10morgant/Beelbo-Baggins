// How a terminal profile (a terminal of its own for an interactive tool, see TERMINAL_PROFILES in
// constants.ts) is launched. Pure, so `bun test` covers it; extension.ts hands the result to VS Code.
import * as path from "node:path";
import { PROFILE_COMMAND_PREFIX, PROFILE_ID_PREFIX, TOOL, type TerminalProfileDef } from "./constants";
import { rawTerminalCommand, shellQuote, toolExecutable, venvDir } from "./core";

/** The options VS Code's `createTerminal` / `TerminalProfile` take. */
export interface ProfileLaunch {
  name: string;
  shellPath: string;
  shellArgs: string[];
  cwd: string;
  env: Record<string, string>;
}

export const profileId = (def: Pick<TerminalProfileDef, "id">) => `${PROFILE_ID_PREFIX}${def.id}`;
export const profileCommandId = (def: Pick<TerminalProfileDef, "id">) => `${PROFILE_COMMAND_PREFIX}${def.id}`;

/**
 * `leading` are the ticked modifiers' commands (ignored unless the profile takes them). `shell` is the
 * user's shell, used by `shell` mode (`basePath` is the PATH the terminal would otherwise get).
 */
export function profileLaunch(
  def: TerminalProfileDef,
  folder: string,
  leading: readonly string[] = [],
  shell: string = "/bin/bash",
  basePath: string = process.env.PATH ?? "",
): ProfileLaunch {
  const words = [...(def.modifiers ? leading : []), ...def.command];
  const name = [TOOL.name, ...def.command].join(" ");
  if (def.mode === "shell") {
    // The same three lines as a command typed into bilbo-ext, then a shell so the terminal stays open.
    const line = rawTerminalCommand(folder, [TOOL.name, ...words.map(shellQuote)].join(" "), shell);
    return { name, shellPath: shell, shellArgs: ["-c", `${line}; exec ${shellQuote(shell)}`], cwd: folder, env: {} };
  }
  // No shell: `cwd` is the `cd`, and these two variables are what `source activate` sets.
  return {
    name,
    shellPath: toolExecutable(folder),
    shellArgs: words,
    cwd: folder,
    env: { VIRTUAL_ENV: venvDir(folder), PATH: `${path.join(venvDir(folder), "bin")}:${basePath}` },
  };
}
