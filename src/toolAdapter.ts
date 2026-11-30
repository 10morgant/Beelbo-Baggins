// ---------------------------------------------------------------------------
// The one place that knows HOW the extension talks to the tool about the device:
//   - setDeviceArgs():  what is run (in the terminal, so the output is visible) to change the device
//   - readDeviceInfo(): where the current device and firmware come from, and how they are parsed
// Change the behaviour here; the names of the commands, flags and files are in constants.ts.
// No `vscode` import, so all of this is covered by `bun test`.
// ---------------------------------------------------------------------------
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { INFO_SOURCE, STATE_DIR_NAME, STATUS_FILE_NAME, TOOL } from "./constants";
import { execTool } from "./runner";

export interface DeviceInfo {
  device?: string;
  firmware?: string;
}

/** The file `set-device` writes. */
export function statusFile(folder: string): string {
  return path.join(folder, STATE_DIR_NAME, STATUS_FILE_NAME);
}

// ----- set ------------------------------------------------------------------

/**
 * Arguments that make the tool switch to `name`. `leading` are other tool commands that must run
 * first in the same chained call (the ticked modifiers, e.g. skip-jenkins).
 */
export function setDeviceArgs(name: string, leading: readonly string[] = []): string[] {
  return [...leading, TOOL.commands.setDevice, name];
}

// ----- get ------------------------------------------------------------------

/** Reads the flat `key: value` YAML the tool writes (plain or double-quoted scalars, # comments). */
export function parseStatus(text: string): DeviceInfo {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let value = m[2];
    if (value.startsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, value.endsWith('"') ? -1 : undefined);
      }
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    if (value) values[m[1]] = value;
  }
  return { device: values.device, firmware: values.firmware };
}

/** Reads the JSON printed by `get-info --json` (an object with `device` and `firmware`). */
export function parseInfoJson(text: string): DeviceInfo {
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    const pick = (k: string) => (typeof data[k] === "string" && data[k] ? (data[k] as string) : undefined);
    return { device: pick("device"), firmware: pick("firmware") };
  } catch {
    return {};
  }
}

/** The current device and firmware, from wherever INFO_SOURCE says. Missing or unreadable means "not set". */
export async function readDeviceInfo(folder: string, source: "file" | "command" = INFO_SOURCE): Promise<DeviceInfo> {
  if (source === "command") {
    const result = await execTool(folder, [TOOL.commands.getInfo, TOOL.flags.json]);
    return result.code === 0 ? parseInfoJson(result.stdout) : {};
  }
  return readFile(statusFile(folder), "utf8").then(parseStatus, () => ({}));
}
