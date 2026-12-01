import { describe, expect, test } from "bun:test";
import { VARIABLES } from "../src/constants";
import { expandVariables, variableHelp, variableLines } from "../src/variables";

const values = { device: "sensor-board", firmware: "GREAT_ESCAPE", branch: "feature/ABC-123-x", ticket: "ABC-123", folder: "/w/bb" };

describe("expandVariables", () => {
  test("replaces every known variable, repeats included", () =>
    expect(expandVariables("run {device} {firmware} {device}", values)).toEqual({ text: "run sensor-board GREAT_ESCAPE sensor-board", error: undefined }));
  test("every variable in constants.ts is supported", () => {
    for (const name of Object.keys(VARIABLES)) expect(expandVariables(`{${name}}`, values).error).toBeUndefined();
  });
  test("unknown {words} and shell braces are left alone", () =>
    expect(expandVariables("echo {nope} {} ${HOME} {a,b}", values).text).toBe("echo {nope} {} ${HOME} {a,b}"));
  test("an unset variable is an error that names it", () => {
    const r = expandVariables("echo {device}", { ...values, device: undefined });
    expect(r.error).toContain("{device}");
  });
  test("values with shell metacharacters are refused, not quoted", () => {
    const r = expandVariables('echo "{branch}"', { ...values, branch: "x$(rm -rf ~)" });
    expect(r.error).toContain("not safe");
    expect(expandVariables("{branch}", { branch: "a b" }).error).toBeDefined();
  });
  test("variableHelp lists them all on one line, variableLines one per line with what they are", () => {
    for (const name of Object.keys(VARIABLES)) expect(variableHelp()).toContain(`{${name}}`);
    expect(variableHelp()).not.toContain("\n");
    const lines = variableLines().split("\n");
    expect(lines).toHaveLength(Object.keys(VARIABLES).length);
    for (const line of lines) expect(line).toMatch(/^\{\w+\} = .+/);
  });
});
