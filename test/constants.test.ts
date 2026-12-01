import { describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import * as constants from "../src/constants";
import * as core from "../src/core";
import * as adapter from "../src/toolAdapter";
import * as branch from "../src/branchLinks";
import * as custom from "../src/custom";
import * as links from "../src/deviceLinks";

mock.module("vscode", () => ({ window: {}, env: {} }));
const terminal = await import("../src/terminal");

const srcDir = path.resolve(import.meta.dir, "../src");

describe("constants.ts is the single source of editable values", () => {
  test("other modules re-export the very same values", () => {
    expect(core.STEPS).toBe(constants.STEPS);
    expect(core.BUILTIN_MARKS).toBe(constants.BUILTIN_MARKS);
    expect(core.BUILTIN_DEVICES).toBe(constants.BUILTIN_DEVICES);
    expect(links.DEVICE_IDS).toBe(constants.DEVICE_IDS);
    expect(branch.TICKET_FORMATS).toBe(constants.TICKET_FORMATS);
    expect(custom.CLEAR_FOLDER_PATH).toBe(constants.CLEAR_FOLDER_PATH);
    expect(terminal.TERMINAL_NAME).toBe(constants.TERMINAL_NAME);
    expect(terminal.timing).toBe(constants.TERMINAL_TIMING);
  });

  test("no URLs, placeholder hosts or the scratch path are hard-coded in any other source file", () => {
    for (const file of readdirSync(srcDir).filter((f) => f.endsWith(".ts") && f !== "constants.ts")) {
      const text = readFileSync(path.join(srcDir, file), "utf8");
      // The card's own CSS/SVG/xmlns aside, there must be no literal links or the placeholder path.
      expect({ file, hit: /example\.com|https?:\/\/|\/tmp\/bilbo-scratch/.test(text.replace(/xmlns="[^"]*"/g, "")) }).toEqual({ file, hit: false });
    }
  });

  test("the tool's name, sub-commands and state folder are only written in constants.ts", () => {
    // Comments are stripped; "bilbo.<id>" strings are VS Code command ids, which must match package.json.
    const literal = /["'`]bilbo(?![.\w])|["'`]\.bilbo|["'`](set-device|get-info|analyse|repl|telnet|ssh)["'`]|\bBilbo\b/;
    for (const file of readdirSync(srcDir).filter((f) => f.endsWith(".ts") && f !== "constants.ts")) {
      const code = readFileSync(path.join(srcDir, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .filter((l) => !l.trim().startsWith("//"))
        .join("\n");
      const hit = code.split("\n").find((l) => literal.test(l));
      expect({ file, hit }).toEqual({ file, hit: undefined });
    }
  });

  test("the settings in constants.ts are declared in package.json with the same defaults", () => {
    const pkg = JSON.parse(readFileSync(path.resolve(srcDir, "../package.json"), "utf8"));
    const props = pkg.contributes.configuration.properties;
    expect(props[constants.SETTINGS.historySize.key].default).toBe(constants.SETTINGS.historySize.default);
    expect(props[constants.SETTINGS.historySize.key].maximum).toBe(constants.SETTINGS.historySize.max);
    expect(props[constants.SETTINGS.testHistorySize.key].default).toBe(constants.SETTINGS.testHistorySize.default);
    expect(props[constants.SETTINGS.testHistorySize.key].maximum).toBe(constants.SETTINGS.testHistorySize.max);
    expect(props[constants.SETTINGS.testCodeLens.key].default).toBe(constants.SETTINGS.testCodeLens.default);
    expect(props[constants.SETTINGS.terminalMode.key].default).toBe(constants.SETTINGS.terminalMode.default);
    expect(props[constants.SETTINGS.terminalMode.key].enum).toEqual([...constants.SETTINGS.terminalMode.options]);
    expect(props[constants.SETTINGS.remotePicker.key].default).toBe(constants.SETTINGS.remotePicker.default);
    for (const p of Object.values(constants.SETTINGS.panels)) expect(props[p.key].default).toBe(p.default);
  });

  test("each panel setting gates a view through its when clause", () => {
    const pkg = JSON.parse(readFileSync(path.resolve(srcDir, "../package.json"), "utf8"));
    const whens = pkg.contributes.views.bilbo.map((v: { when?: string }) => v.when);
    for (const p of Object.values(constants.SETTINGS.panels)) expect(whens).toContain(`config.${p.key}`);
  });

  test("the menu patterns in package.json match the tree rows they are meant for", () => {
    const pkg = JSON.parse(readFileSync(path.resolve(srcDir, "../package.json"), "utf8"));
    const rx = (cmd: string) => {
      const when: string = pkg.contributes.menus["view/item/context"].find((m: { command: string }) => m.command === cmd).when;
      return new RegExp(/=~ \/(.*)\/$/.exec(when)![1]);
    };
    // contextValue as built in views.ts: step.<id>[.args][.movable][.runnable][.tool]
    expect(rx("bilbo.addParam").test("step.build.args.movable.runnable")).toBe(true);
    expect(rx("bilbo.addParam").test("step.test.args.runnable")).toBe(true);
    expect(rx("bilbo.addParam").test("step.git-status.runnable.tool")).toBe(false);
    expect(rx("bilbo.addParam").test("step.arg")).toBe(false);
    expect(rx("bilbo.moveStepUp").test("step.sync.args.movable.runnable")).toBe(true);
    expect(rx("bilbo.moveStepUp").test("step.test.args.runnable")).toBe(false);
    expect(rx("bilbo.runStep").test("step.sync.args.movable.runnable")).toBe(true);
    // Rows under a command: only a param that is switched on (not a pinned one) can be removed.
    const when = (cmd: string) => pkg.contributes.menus["view/item/context"].find((m: { command: string }) => m.command === cmd).when as string;
    expect(when("bilbo.removeParam")).toContain("viewItem == param.entry");
    // Test runs: pin only unpinned ones, unpin only pinned ones, delete either.
    expect(when("bilbo.pinTestRun")).toContain("testrun.entry");
    expect(when("bilbo.unpinTestRun")).toContain("testrun.pinned");
    const del = new RegExp(/=~ \/(.*)\/$/.exec(when("bilbo.deleteTestRun"))![1]);
    expect(del.test("testrun.entry") && del.test("testrun.pinned")).toBe(true);
  });

  test("every param is well formed and every command's params are declared", () => {
    for (const [id, def] of Object.entries(constants.PARAMS) as [string, constants.ParamDef][]) {
      expect({ id, ok: def.kind !== "flag" || !!def.flag }).toEqual({ id, ok: true });
      expect({ id, ok: !def.required || def.kind !== "flag" }).toEqual({ id, ok: true }); // a flag can't be "required"
      expect({ id, ok: def.kind === "flag" || !!def.prompt }).toEqual({ id, ok: true });
      expect({ id, ok: !def.shared || def.kind === "value" }).toEqual({ id, ok: true });
      expect(def.icon && def.color && def.label && def.description).toBeTruthy();
    }
    for (const step of constants.STEPS) {
      const ids = step.params.map((p) => p.id);
      expect({ step: step.id, unique: new Set(ids).size === ids.length }).toEqual({ step: step.id, unique: true });
      for (const id of ids) expect(Object.keys(constants.PARAMS)).toContain(id);
      if (step.params.length) expect({ step: step.id, chained: step.section === "command" }).toEqual({ step: step.id, chained: true });
    }
    expect(constants.STEPS.filter((s) => s.last).length).toBeLessThanOrEqual(1);
  });

  test("every terminal profile is declared in package.json (dropdown entry and command) and registered", () => {
    const pkg = JSON.parse(readFileSync(path.resolve(srcDir, "../package.json"), "utf8"));
    const declared = pkg.contributes.terminal.profiles as { id: string; title: string; icon: string }[];
    const commands = pkg.contributes.commands as { command: string; title: string }[];
    expect(declared.map((p) => p.id).sort()).toEqual(constants.TERMINAL_PROFILES.map((p) => `${constants.PROFILE_ID_PREFIX}${p.id}`).sort());
    for (const def of constants.TERMINAL_PROFILES) {
      const entry = declared.find((p) => p.id === `${constants.PROFILE_ID_PREFIX}${def.id}`)!;
      expect(entry).toMatchObject({ title: def.title, icon: def.icon });
      const command = commands.find((c) => c.command === `${constants.PROFILE_COMMAND_PREFIX}${def.id}`);
      expect(command?.title).toContain(def.id);
    }
  });

  test("every built-in device has an id in the device map", () => {
    for (const d of constants.BUILTIN_DEVICES) expect(links.deviceUrl(d)).toBeDefined();
  });

  test("the layout constants build the paths the rest of the code uses", () => {
    expect(adapter.statusFile("/w")).toBe(`/w/${constants.STATE_DIR_NAME}/${constants.STATUS_FILE_NAME}`);
    expect(core.toolExecutable("/w")).toBe(`/w/${constants.VENV_DIR_NAME}/bin/bilbo`);
    expect(core.toTestingRelative("/w", `/w/${constants.TESTING_DIR}/${constants.TESTS_DIR}/a.py`)).toBe(`${constants.TESTS_DIR}/a.py`);
  });
});
