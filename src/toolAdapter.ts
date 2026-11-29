// ---------------------------------------------------------------------------
// The one place that knows HOW the extension talks to the tool about the device:
//   - setDevice():      what is run to change the device, and how its result is judged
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

/** Arguments that make the tool switch to `name`. */
export function setDeviceArgs(name: string): string[] {
  return [TOOL.commands.setDevice, name];
}

export interface SetResult {
  ok: boolean;
  /** What to show the user when it failed. */
  message: string;
}

/** Runs the tool to set the device. Exit code 0 means success; anything else shows the tool's own output. */
export async function setDevice(folder: string, name: string): Promise<SetResult> {
  const result = await execTool(folder, setDeviceArgs(name));
  return {
    ok: result.code === 0,
    message: result.code === 0 ? "" : `${TOOL.name} ${TOOL.commands.setDevice} failed: ${(result.stderr || result.stdout).trim()}`,
  };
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
