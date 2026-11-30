import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { TOOL } from "../src/constants";
import { execTool } from "../src/runner";
import { parseInfoJson, parseStatus, readDeviceInfo, setDeviceArgs, statusFile } from "../src/toolAdapter";

describe("parseStatus", () => {
  test("reads what bilbo writes", () =>
    expect(parseStatus("device: system-rev-a\nfirmware: 2.4.1\n")).toEqual({ device: "system-rev-a", firmware: "2.4.1" }));
  test("long screaming-snake firmware names", () =>
    expect(parseStatus("device: sim-local\nfirmware: FOXES_LORD_OF_WAR_REBOOT_2026\n").firmware).toBe("FOXES_LORD_OF_WAR_REBOOT_2026"));
  test("quoted values, comments and blank lines", () =>
    expect(parseStatus('# status\n\ndevice: "my board"  \nfirmware: 1.0 # note\n')).toEqual({ device: "my board", firmware: "1.0" }));
  test("missing keys and empty input", () => {
    expect(parseStatus("device: x")).toEqual({ device: "x", firmware: undefined });
    expect(parseStatus("")).toEqual({ device: undefined, firmware: undefined });
  });
  test("lives in <folder>/.bilbo/device.yaml", () => expect(statusFile("/work/bb")).toBe("/work/bb/.bilbo/device.yaml"));
});


describe("set", () => {
  test("the arguments come from the TOOL constants", () =>
    expect(setDeviceArgs("sensor-board")).toEqual([TOOL.commands.setDevice, "sensor-board"]));
});

describe("set with modifiers first", () => {
  test("leading commands run ahead of set-device in the same call", () =>
    expect(setDeviceArgs("x", ["skip-jenkins", "skip-jeff"])).toEqual(["skip-jenkins", "skip-jeff", TOOL.commands.setDevice, "x"]));
});

describe("get", () => {
  test("parseInfoJson reads get-info --json output and ignores junk", () => {
    expect(parseInfoJson('{"device": "d", "firmware": "F", "skip_jenkins": true}')).toEqual({ device: "d", firmware: "F" });
    expect(parseInfoJson("not json")).toEqual({});
    expect(parseInfoJson('{"device": 5}')).toEqual({ device: undefined, firmware: undefined });
  });
});

// These drive the real tool from ../../bb, so they are skipped until `uv sync` has been run there.
const realTool = path.resolve(import.meta.dir, `../../bb/.venv/bin/${TOOL.name}`);
const live = existsSync(realTool) ? describe : describe.skip;

live("against the real tool", () => {
  let folder: string;
  beforeAll(() => {
    folder = mkdtempSync(path.join(tmpdir(), "bilbo-adapter-"));
    mkdirSync(path.join(folder, ".venv", "bin"), { recursive: true });
    symlinkSync(realTool, path.join(folder, ".venv", "bin", TOOL.name));
    writeFileSync(path.join(folder, ".venv", "bin", "activate"), "");
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  test("nothing set yet reads as empty from both sources", async () => {
    expect(await readDeviceInfo(folder, "file")).toEqual({});
    expect(await readDeviceInfo(folder, "command")).toEqual({});
  });

  test("setDevice then both sources agree", async () => {
    expect((await execTool(folder, setDeviceArgs("sensor-board"))).code).toBe(0);
    const fromFile = await readDeviceInfo(folder, "file");
    expect(fromFile.device).toBe("sensor-board");
    expect(fromFile.firmware).toBe("BACK_TO_THE_FUTURE_PART_III_THE_FINAL_FRONTIER_SPECIAL_EDITION");
    expect(await readDeviceInfo(folder, "command")).toEqual(fromFile);
  });

  test("modifiers run before the device is set, in one call", async () => {
    expect((await execTool(folder, setDeviceArgs("sim-local", ["skip-jenkins", "skip-jeff"]))).code).toBe(0);
    const info = await execTool(folder, ["get-info", "--json"]);
    expect(JSON.parse(info.stdout)).toMatchObject({ device: "sim-local", skip_jenkins: true, skip_jeff: true });
  });
});
