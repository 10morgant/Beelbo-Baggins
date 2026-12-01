import { describe, expect, test } from "bun:test";
import { TERMINAL_PROFILES, TOOL, type TerminalProfileDef } from "../src/constants";
import { profileCommandId, profileId, profileLaunch } from "../src/terminalProfiles";

const telnet = TERMINAL_PROFILES.find((p) => p.id === "telnet")!;
const shellMode: TerminalProfileDef = { ...telnet, mode: "shell" };

describe("direct profiles: the tool is the terminal's process", () => {
  const launch = profileLaunch(telnet, "/work/bb", [], "/bin/zsh", "/usr/bin:/bin");
  test("run the venv's tool in the tool folder with the venv's variables (what cd + source activate do)", () => {
    expect(launch).toEqual({
      name: `${TOOL.name} ${TOOL.commands.telnet}`,
      shellPath: "/work/bb/.venv/bin/bilbo",
      shellArgs: [TOOL.commands.telnet],
      cwd: "/work/bb",
      env: { VIRTUAL_ENV: "/work/bb/.venv", PATH: "/work/bb/.venv/bin:/usr/bin:/bin" },
    });
  });
  test("ticked modifiers' commands are chained in front", () =>
    expect(profileLaunch(telnet, "/work/bb", ["skip-jenkins", "skip-jeff"]).shellArgs).toEqual(["skip-jenkins", "skip-jeff", TOOL.commands.telnet]));
  test("a profile that doesn't take modifiers ignores them", () =>
    expect(profileLaunch({ ...telnet, modifiers: false }, "/work/bb", ["skip-jenkins"]).shellArgs).toEqual([TOOL.commands.telnet]));
});

describe("shell profiles: the usual three lines, then a shell so the output stays", () => {
  test("the command is typed into a shell with -c and ends by staying open", () => {
    const l = profileLaunch(shellMode, "/work/bb", ["skip-jenkins"], "/bin/bash");
    expect(l.shellPath).toBe("/bin/bash");
    expect(l.shellArgs[0]).toBe("-c");
    expect(l.shellArgs[1]).toBe(`source /work/bb/.venv/bin/activate && \\\ncd /work/bb && \\\nbilbo skip-jenkins telnet; exec /bin/bash`);
    expect(l.cwd).toBe("/work/bb");
  });
  test("fish gets its own activate script and plain sh uses `.`", () => {
    expect(profileLaunch(shellMode, "/w", [], "/usr/bin/fish").shellArgs[1]).toContain("source /w/.venv/bin/activate.fish");
    expect(profileLaunch(shellMode, "/w", [], "/bin/sh").shellArgs[1]).toStartWith(". /w/.venv/bin/activate");
  });
  test("odd arguments are quoted", () =>
    expect(profileLaunch({ ...shellMode, command: ["x", "a b"] }, "/w", []).shellArgs[1]).toContain("bilbo x 'a b'"));
});

test("ids: a dropdown entry and a command per profile", () => {
  expect(profileId(telnet)).toBe("bilbo.profile.telnet");
  expect(profileCommandId(telnet)).toBe("bilbo.terminal.telnet");
  expect(new Set(TERMINAL_PROFILES.map(profileId)).size).toBe(TERMINAL_PROFILES.length);
});
