import * as os from "node:os";
import * as path from "node:path";

import { CLEAR_FOLDER_CONFIRM, CLEAR_FOLDER_NAME, CLEAR_FOLDER_PATH } from "./constants";

// The folder and name of the built-in command are in constants.ts.
export { CLEAR_FOLDER_CONFIRM, CLEAR_FOLDER_NAME, CLEAR_FOLDER_PATH };

export interface CustomCommand {
  id: string;
  name: string;
  /** One shell line, run in the bilbo folder with the venv active. */
  command: string;
  /** Built-in commands live in code: they can't be edited or deleted, and may ask first. */
  builtin?: boolean;
  confirm?: string;
}

/** Quote for a POSIX shell (kept local so this file has no dependencies on core.ts). */
function quote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * `find <dir> -mindepth 1 -delete`: removes everything inside <dir> (symlinks are removed, not
 * followed) but keeps <dir> itself. A leading `~` means your home folder. Refuses paths that are relative, the filesystem root, the home
 * directory or any single top-level folder, so a typo in the constant can't wipe something big.
 */
export function clearFolderCommand(dir: string, home: string = os.homedir()): string {
  const expanded = dir === "~" ? home : dir.startsWith("~/") ? path.posix.join(home, dir.slice(2)) : dir;
  const clean = path.posix.normalize(expanded).replace(/\/+$/, "");
  const depth = clean.split("/").filter(Boolean).length;
  if (!path.posix.isAbsolute(clean) || depth < 2 || clean === path.posix.normalize(home).replace(/\/+$/, "")) {
    throw new Error(`refusing to clear "${dir}": it must be an absolute path at least two levels deep and not your home folder`);
  }
  return `find ${quote(clean)} -mindepth 1 -delete`;
}

export function builtinCustoms(dir: string = CLEAR_FOLDER_PATH): CustomCommand[] {
  let command: string;
  try {
    command = clearFolderCommand(dir);
  } catch (e) {
    command = `echo ${quote((e as Error).message)}; false`;
  }
  return [
    {
      id: "builtin.clear-folder",
      name: CLEAR_FOLDER_NAME,
      command,
      builtin: true,
      confirm: CLEAR_FOLDER_CONFIRM ? `Delete everything inside ${dir}? The folder itself is kept.` : undefined,
    },
  ];
}

/** Error text for an invalid name or command line, or undefined when fine. */
export function customError(field: "name" | "command", value: string): string | undefined {
  if (!value.trim()) return `Enter a ${field}`;
  if (/[\r\n]/.test(value)) return "Use a single line";
  return undefined;
}

export function newCustomId(): string {
  return `custom.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
