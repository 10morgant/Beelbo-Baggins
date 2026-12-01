import { TOOL } from "../src/constants";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import {
  toolExecutable,
  buildChain,
  singleCommand,
  SECTIONS,
  STEPS,
  chainWarnings,
  commandOrder,
  moveStep,
  shiftStep,
  splitStepArgs,
  shellQuote,
  splitArgs,
  pytestArgsError,
  terminalCommand,
  rawTerminalCommand,
  shellKindOf,
  venvEnv,
  formatCommand,
  isValidDeviceName,
  isValidMarkName,
  markExpression,
  mergeUnique,
  isTestFile,
  listTestFiles,
  listTestFolders,
  visibleSections,
  runButtonTooltip,
  findTests,
  modifierCommands,
  testArgsForPaths,
  toTestingRelative,
} from "../src/core";

const folder = "/work/bb";

describe("toolExecutable", () => {
  test("lives in the venv", () => expect(toolExecutable(folder)).toBe("/work/bb/.venv/bin/bilbo"));
});

describe("toTestingRelative", () => {
  test("file is relative to testing/", () =>
    expect(toTestingRelative(folder, "/work/bb/testing/tests/a/b/c.py")).toBe("tests/a/b/c.py"));
  test("folder", () => expect(toTestingRelative(folder, "/work/bb/testing/tests/a")).toBe("tests/a"));
  test("tests root itself", () => expect(toTestingRelative(folder, "/work/bb/testing/tests")).toBe("tests"));
  test("outside the bilbo folder", () => expect(toTestingRelative(folder, "/other/testing/tests/x.py")).toBeUndefined());
  test("inside testing but not tests", () =>
    expect(toTestingRelative(folder, "/work/bb/testing/helpers/x.py")).toBeUndefined());
  test("the testing folder itself", () => expect(toTestingRelative(folder, "/work/bb/testing")).toBeUndefined());
  test("lookalike prefix is rejected", () =>
    expect(toTestingRelative(folder, "/work/bb/testing/tests_old/x.py")).toBeUndefined());
});

describe("testArgsForPaths", () => {
  test("multi select, de-duplicated", () => {
    const r = testArgsForPaths(folder, [
      "/work/bb/testing/tests/a/test_1.py",
      "/work/bb/testing/tests/b/test_2.py",
      "/work/bb/testing/tests/a/test_1.py",
    ]);
    expect(r.args).toEqual(["test", "tests/a/test_1.py", "tests/b/test_2.py"]);
    expect(r.rejected).toEqual([]);
  });
  test("reports non-.py files, folders and paths outside the test root", () => {
    const r = testArgsForPaths(folder, [
      "/work/bb/src/x.py",
      "/other/testing/tests/x.py",
      "/work/bb/testing/tests/data.json",
      "/work/bb/testing/tests/a",
      "/work/bb/testing/tests/a.py",
    ]);
    expect(r.args).toEqual(["test", "tests/a.py"]);
    expect(r.rejected).toHaveLength(4);
  });
});

describe("marks", () => {
  test("expression", () => {
    expect(markExpression([])).toBeUndefined();
    expect(markExpression(["smoke"])).toBe("smoke");
    expect(markExpression(["smoke", "regression"])).toBe("smoke or regression");
  });
  test("mergeUnique keeps builtin first and drops duplicates", () =>
    expect(mergeUnique(["a", "b"], ["c", "a"])).toEqual(["a", "b", "c"]));
  test("name validation", () => {
    expect(isValidMarkName("my_mark2")).toBe(true);
    expect(isValidMarkName("2bad")).toBe(false);
    expect(isValidMarkName("has space")).toBe(false);
    expect(isValidMarkName("")).toBe(false);
  });
  test("device name validation", () => {
    expect(isValidDeviceName("system-rev.a_1")).toBe(true);
    expect(isValidDeviceName("-bad")).toBe(false);
    expect(isValidDeviceName("a b")).toBe(false);
  });
});

describe("buildChain", () => {
  test("is one invocation in fixed order regardless of input order", () =>
    expect(buildChain(["sync", "bundle", "build"], [], false)).toEqual(["build", "bundle", "sync"]));
  test("clean is its own `build -c` command ahead of build", () =>
    expect(buildChain(["build", "clean"], [], false)).toEqual(["build", "-c", "build"]));
  test("release applies to build", () =>
    expect(buildChain(["clean", "build"], [], true)).toEqual(["build", "-c", "build", "--release"]));
  test("release is ignored when build is off", () =>
    expect(buildChain(["clean"], [], true)).toEqual(["build", "-c"]));
  test("test runs last, after `--`, and receives the mark expression as one argument", () =>
    expect(buildChain(["test", "build", "sync"], ["smoke", "slow"], false)).toEqual([
      "build",
      "sync",
      "test",
      "--",
      "-m",
      "smoke or slow",
    ]));
  test("nothing enabled", () => expect(buildChain([], ["smoke"], true)).toEqual([]));
});

describe("formatCommand / shellQuote", () => {
  test("plain arguments are left alone", () =>
    expect(formatCommand(["build", "-c", "tests/a/b_c.py"])).toBe("bilbo build -c tests/a/b_c.py"));
  test("posix: spaces are single-quoted", () =>
    expect(formatCommand(["test", "-m", "a or b"])).toBe("bilbo test -m 'a or b'"));
  test("posix: shell metacharacters and embedded quotes are neutralised", () => {
    expect(shellQuote("$(rm -rf x)")).toBe("'$(rm -rf x)'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
  });
});

describe("chainWarnings", () => {
  test("bundle after clean with no build is flagged", () =>
    expect(chainWarnings(["clean", "bundle"])).toHaveLength(1));
  test("clean, build, bundle is fine", () => expect(chainWarnings(["clean", "build", "bundle"])).toEqual([]));
  test("bundle alone is fine (may use an earlier build)", () => expect(chainWarnings(["bundle"])).toEqual([]));
});

describe("splitArgs", () => {
  test("splits on whitespace", () => expect(splitArgs("  -k dhcp   -x ")).toEqual(["-k", "dhcp", "-x"]));
  test("empty input", () => expect(splitArgs("   ")).toEqual([]));
  test("quotes group words", () =>
    expect(splitArgs(`-k "dhcp and not slow" -m 'a or b'`)).toEqual(["-k", "dhcp and not slow", "-m", "a or b"]));
  test("backslash escapes a space and an empty quoted arg is kept", () =>
    expect(splitArgs(`a\\ b ""`)).toEqual(["a b", ""]));
  test("unterminated quote is an error", () => {
    expect(() => splitArgs(`-k "oops`)).toThrow("unterminated");
    expect(pytestArgsError(`-k 'oops`)).toContain("unterminated");
    expect(pytestArgsError("-k ok")).toBeUndefined();
  });
});

describe("test step: test -- {flags} {extra args} {marks} {files}", () => {
  test("extra args come before the marks", () =>
    expect(buildChain(["test"], ["smoke"], false, ["-k", "dhcp and x", "-x"])).toEqual([
      "test", "--", "-k", "dhcp and x", "-x", "-m", "smoke",
    ]));
  test("files come last", () =>
    expect(buildChain(["test"], ["smoke"], false, ["-x"], ["tests/a/b.py", "tests/c"])).toEqual([
      "test", "--", "-x", "-m", "smoke", "tests/a/b.py", "tests/c",
    ]));
  test("bare test still has the separator", () => expect(buildChain(["test"], [], false)).toEqual(["test", "--"]));
  test("args and files are ignored when test is off", () =>
    expect(buildChain(["build"], [], false, ["-x"], ["tests/a.py"])).toEqual(["build"]));
});

const JENKINS_FLAG = STEPS.find((x) => x.id === "skip-jenkins")!.flag!;
const JEFF_FLAG = STEPS.find((x) => x.id === "skip-jeff")!.flag!;

describe("modifiers: a command at the start of the chain plus a flag on test", () => {
  test("skip-jenkins puts `skip-jenkins` first and --skip-system-tests on test", () =>
    expect(buildChain(["skip-jenkins", "test"], [], false)).toEqual(["skip-jenkins", "test", "--", JENKINS_FLAG]));
  test("the command goes ahead of clean and build", () =>
    expect(buildChain(["build", "clean", "skip-jenkins", "test"], [], false)).toEqual([
      "skip-jenkins", "build", "-c", "build", "test", "--", JENKINS_FLAG,
    ]));
  test("skip-jeff is like skip-jenkins: its own command first, then its flag on test", () =>
    expect(buildChain(["skip-jeff", "test"], [], false)).toEqual(["skip-jeff", "test", "--", JEFF_FLAG]));
  test("both, then extra args, marks and files, in that order", () =>
    expect(buildChain(["test", "skip-jeff", "skip-jenkins", "build"], ["smoke"], false, ["-x"], ["tests/a.py"])).toEqual([
      "skip-jenkins", "skip-jeff", "build", "test", "--", JENKINS_FLAG, JEFF_FLAG, "-x", "-m", "smoke", "tests/a.py",
    ]));
  test("with test off the flags vanish but the modifier commands still run", () => {
    expect(buildChain(["skip-jenkins", "skip-jeff", "build"], [], false)).toEqual(["skip-jenkins", "skip-jeff", "build"]);
    expect(buildChain(["skip-jeff"], [], false)).toEqual(["skip-jeff"]);
  });
  test("every step has an icon and a colour", () => {
    for (const s of STEPS) {
      expect(s.icon.length).toBeGreaterThan(0);
      expect(s.color).toMatch(/^[a-z]+\.[A-Za-z]+$/);
    }
  });
});

describe("terminalCommand", () => {
  test("source, cd, bilbo on separate lines with a trailing && \\", () =>
    expect(terminalCommand("/work/bb", ["test", "-k", "a b"], "/bin/bash")).toBe(
      "source /work/bb/.venv/bin/activate && \\\ncd /work/bb && \\\nbilbo test -k 'a b'",
    ));
  test("every line but the last ends with && \\ and none start with &&", () => {
    const lines = terminalCommand("/w", ["build"]).split("\n");
    expect(lines).toHaveLength(3);
    expect(lines.slice(0, -1).every((l) => l.endsWith(" && \\"))).toBe(true);
    expect(lines.some((l) => l.startsWith("&&"))).toBe(false);
  });
  test("fish uses activate.fish", () =>
    expect(terminalCommand("/work/bb", ["build"], "/usr/bin/fish")).toContain("source /work/bb/.venv/bin/activate.fish && \\"));
  test("plain sh has no `source`, so it gets `.`", () =>
    expect(terminalCommand("/work/bb", ["build"], "/bin/sh").startsWith(". /work/bb/.venv/bin/activate")).toBe(true));
  test("zsh and bash use source", () => {
    for (const sh of ["/usr/bin/zsh", "/bin/bash", undefined]) expect(terminalCommand("/w", ["x"], sh)).toStartWith("source ");
  });
  test("paths with spaces are quoted", () =>
    expect(terminalCommand("/my work/bb", ["build"])).toBe(
      "source '/my work/bb/.venv/bin/activate' && \\\ncd '/my work/bb' && \\\nbilbo build",
    ));
  test("never uses --root", () => expect(terminalCommand("/w", ["build"])).not.toContain("--root"));
});

describe("shellKindOf", () => {
  test("fish is special, everything else is posix", () => {
    expect(shellKindOf("/usr/bin/fish")).toBe("fish");
    for (const sh of ["/usr/bin/zsh", "/bin/bash", "/bin/sh", undefined]) expect(shellKindOf(sh)).toBe("posix");
  });
});

describe("venvEnv", () => {
  test("puts the venv first on PATH so bilbo's own subprocesses resolve there", () => {
    const env = venvEnv("/work/bb", { PATH: "/usr/bin", HOME: "/h" });
    expect(env.VIRTUAL_ENV).toBe("/work/bb/.venv");
    expect(env.PATH).toBe("/work/bb/.venv/bin:/usr/bin");
    expect(env.HOME).toBe("/h");
  });
});

describe("standalone steps", () => {
  const alone = (id: Parameters<typeof singleCommand>[0], enabled: Parameters<typeof singleCommand>[1] = [], extra: [string[], boolean, string[]] = [[], false, []]) =>
    singleCommand(id, enabled, ...extra);

  test("modifiers run alone as just their own command", () => {
    expect(alone("skip-jenkins")).toEqual(["skip-jenkins"]);
    expect(alone("skip-jeff")).toEqual(["skip-jeff"]);
  });
  test("clean, sync and bundle run just themselves, regardless of what is ticked", () => {
    expect(alone("clean", ["build", "test"])).toEqual(["build", "-c"]);
    expect(alone("sync", ["build"])).toEqual(["sync"]);
    expect(alone("bundle")).toEqual(["bundle"]);
  });
  test("build alone honours the release option but not other ticks", () => {
    expect(alone("build", ["clean", "test"], [[], true, []])).toEqual(["build", "--release"]);
    expect(alone("build")).toEqual(["build"]);
  });
  test("test alone uses ticked flag steps, marks and extra args, but no other steps or commands", () =>
    expect(alone("test", ["build", "skip-jeff"], [["smoke"], false, ["-x"]])).toEqual([
      "test", "--", JEFF_FLAG, "-x", "-m", "smoke",
    ]));
  test("run-only steps (tools), if any are defined, are never part of a chain", () => {
    for (const tool of STEPS.filter((x) => x.section === "tool")) {
      expect(tool.chain).toBe(false);
      expect(buildChain([tool.id], [], false)).toEqual([]);
      // Verbatim tools are run as a raw line and get/put (transfer) tools ask for paths first: neither is a fixed invocation.
      expect(singleCommand(tool.id, [], [], false)).toEqual(tool.verbatim || tool.transfer ? undefined : [...(tool.command ?? [tool.id])]);
    }
  });
  test("every step declares both fields", () => {
    for (const s of STEPS) {
      expect(typeof s.standalone).toBe("boolean");
      expect(typeof s.chain).toBe("boolean");
    }
  });
});

describe("sections", () => {
  const ids = (section: string) => STEPS.filter((s) => s.section === section).map((s) => s.id);
  test("modifiers have a flag or command, commands are chained, tools are not", () => {
    expect(ids("modifier")).toEqual(["skip-jenkins", "skip-jeff"]);
    expect(ids("command")).toEqual(["clean", "build", "bundle", "sync", "test"]);
    for (const s of STEPS.filter((x) => x.section === "tool")) expect(s.chain).toBe(false);
  });
  test("section follows the step's kind", () => {
    for (const s of STEPS) expect(s.section).toBe(s.section === "modifier" ? "modifier" : s.chain ? "command" : "tool");
  });
  test("every section is declared with an icon and colour", () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(["modifier", "command", "preset", "tool", "custom", "history"]);
    for (const s of SECTIONS) expect(s.icon && s.color).toBeTruthy();
  });
});

describe("rawTerminalCommand", () => {
  test("same three-line layout, with the raw line last and unquoted", () =>
    expect(rawTerminalCommand("/work/bb", "ls -la build | wc -l", "/bin/bash")).toBe(
      "source /work/bb/.venv/bin/activate && \\\ncd /work/bb && \\\nls -la build | wc -l",
    ));
  test("bilbo invocations are built on it", () =>
    expect(terminalCommand("/w", ["build"])).toBe(rawTerminalCommand("/w", "bilbo build")));
});

describe("folders in testArgsForPaths / listTestFolders", () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require("node:fs") as typeof import("node:fs");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const root = mkdtempSync(path.join(tmpdir(), "bilbo-folders-"));
  const t = (...p: string[]) => path.join(root, "testing", "tests", ...p);
  mkdirSync(t("a", "deep"), { recursive: true });
  mkdirSync(t("b"), { recursive: true });
  mkdirSync(t("empty"), { recursive: true });
  for (const f of [t("a", "test_1.py"), t("a", "deep", "test_2.py"), t("b", "test_3.py")]) writeFileSync(f, "");
  const done = () => rmSync(root, { recursive: true });

  test("a folder becomes one path relative to testing/", () =>
    expect(testArgsForPaths(root, [t("a")])).toEqual({ args: ["test", "tests/a"], rejected: [] }));
  test("files inside a selected folder, and nested folders, are dropped as redundant", () =>
    expect(testArgsForPaths(root, [t("a", "test_1.py"), t("a"), t("a", "deep"), t("b", "test_3.py")]).args).toEqual([
      "test", "tests/a", "tests/b/test_3.py",
    ]));
  test("the tests root, the testing folder and outside folders are rejected", () => {
    const r = testArgsForPaths(root, [t(), path.join(root, "testing"), path.join(root, "src")]);
    expect(r.args).toEqual(["test"]);
    expect(r.rejected).toHaveLength(3);
  });
  test("listTestFolders lists folders that contain tests, not empty ones or the root", () => {
    expect(listTestFolders(root).sort()).toEqual([t("a"), t("a", "deep"), t("b")].sort());
    done();
  });
});

describe("visibleSections", () => {
  test("a section with no steps is left out (whatever is defined in STEPS)", () => {
    const defined = new Set(STEPS.map((s) => s.section));
    const shown = visibleSections(1);
    for (const id of ["modifier", "command", "tool"] as const) expect(shown.includes(id)).toBe(defined.has(id));
  });
  test("custom is shown only when it has commands, and order follows SECTIONS", () => {
    expect(visibleSections(0)).not.toContain("custom");
    expect(visibleSections(2).at(-1)).toBe("custom");
    expect(visibleSections(2)).toEqual(SECTIONS.map((s) => s.id).filter((id) => visibleSections(2).includes(id)));
  });
});

describe("runButtonTooltip", () => {
  test("shows the exact command", () =>
    expect(runButtonTooltip(["build", "test", "--", "-m", "a or b"], [])).toBe("Run the current chain:\nbilbo build test -- -m 'a or b'"));
  test("says so when nothing is ticked", () => expect(runButtonTooltip([], [])).toContain("Nothing to run"));
  test("includes warnings", () => expect(runButtonTooltip(["bundle"], ["fix this"])).toContain("⚠ fix this"));
});

describe("verbatim tools", () => {
  const verbatim = STEPS.filter((x) => x.verbatim);
  test("are tools: no checkbox, never in a chain, and never prefixed with the tool name", () => {
    expect(verbatim.length).toBeGreaterThan(0);
    for (const v of verbatim) {
      expect(v.section).toBe("tool");
      expect(v.chain).toBe(false);
      expect(v.standalone).toBe(true);
      expect(buildChain([v.id], [], false)).toEqual([]);
      expect(v.verbatim!.startsWith(TOOL.name)).toBe(false);
    }
  });
});

describe("visibleSections with history", () => {
  test("history shows only when there is some", () => {
    expect(visibleSections(0, 0)).not.toContain("history");
    expect(visibleSections(0, 3).at(-1)).toBe("history");
  });
});

describe("findTests", () => {
  const src = [
    "import pytest",
    "def helper(): pass",
    "def test_one(): pass",
    "class TestX:",
    "    def test_method(self): pass",
    "    async def test_async(self): pass",
    "    def not_a_test(self): pass",
    "  # def test_commented(): pass",
    "x = 'def test_in_string(): pass'",
  ].join("\n");
  test("finds functions and methods with their lines, ignoring helpers, comments and strings", () =>
    expect(findTests(src)).toEqual([
      { name: "test_one", line: 2 },
      { name: "test_method", line: 4 },
      { name: "test_async", line: 5 },
    ]));
  test("empty file", () => expect(findTests("")).toEqual([]));
});

describe("build args and debug only", () => {
  test("build args come after --release", () =>
    expect(buildChain(["build"], [], true, [], [], { buildArgs: ["-p", "a b"] })).toEqual(["build", "--release", "-p", "a b"]));
  test("build args only affect build, not clean", () =>
    expect(buildChain(["clean", "build"], [], false, [], [], { buildArgs: ["-p", "x"] })).toEqual(["build", "-c", "build", "-p", "x"]));
  test("debug only goes right after -- and before the flags, args, marks and files", () =>
    expect(buildChain(["skip-jeff", "test"], ["smoke"], false, ["-x"], ["tests/a.py"], { debugOnly: true })).toEqual([
      "skip-jeff", "test", "--", TOOL.flags.debugOnly, JEFF_FLAG, "-x", "-m", "smoke", "tests/a.py",
    ]));
  test("debug only is ignored when test is off", () =>
    expect(buildChain(["build"], [], false, [], [], { debugOnly: true })).toEqual(["build"]));
  test("running one command alone honours the options", () => {
    expect(singleCommand("build", [], [], false, [], { buildArgs: ["-p", "x"] })).toEqual(["build", "-p", "x"]);
    expect(singleCommand("test", [], [], false, [], { debugOnly: true })).toEqual(["test", "--", TOOL.flags.debugOnly]);
  });
});

describe("modifierCommands", () => {
  test("ticked modifiers' commands in order, nothing else", () => {
    expect(modifierCommands(["build", "skip-jeff", "skip-jenkins", "test"])).toEqual(["skip-jenkins", "skip-jeff"]);
    expect(modifierCommands(["build"])).toEqual([]);
  });
});

describe("command order", () => {
  const ids = (saved?: string[]) => commandOrder(saved).map((s) => s.id);
  test("default is STEP_DEFS order, test last", () => expect(ids()).toEqual(["clean", "build", "bundle", "sync", "test"]));
  test("saved order wins; unknown and duplicate ids are dropped, missing ones follow", () =>
    expect(ids(["sync", "nope", "sync", "clean"])).toEqual(["sync", "clean", "build", "bundle", "test"]));
  test("test stays last even if saved earlier", () => expect(ids(["test", "sync"]).at(-1)).toBe("test"));

  test("moveStep puts a command before another, or at the end but before test", () => {
    expect(moveStep([], "sync", "build")).toEqual(["clean", "sync", "build", "bundle", "test"]);
    expect(moveStep([], "clean")).toEqual(["build", "bundle", "sync", "clean", "test"]);
    expect(moveStep([], "clean", "test")).toEqual(["build", "bundle", "sync", "clean", "test"]);
  });
  test("test can't be moved, and nothing can go after it", () => {
    expect(moveStep([], "test", "clean")).toEqual(["clean", "build", "bundle", "sync", "test"]);
    expect(moveStep([], "sync", "test").at(-1)).toBe("test");
  });
  test("shiftStep moves one place and stops at the ends", () => {
    expect(shiftStep([], "build", -1)).toEqual(["build", "clean", "bundle", "sync", "test"]);
    expect(shiftStep([], "build", 1)).toEqual(["clean", "bundle", "build", "sync", "test"]);
    expect(shiftStep([], "clean", -1)).toEqual(["clean", "build", "bundle", "sync", "test"]);
    expect(shiftStep([], "sync", 1)).toEqual(["clean", "build", "bundle", "sync", "test"]);
    expect(shiftStep([], "test", -1)).toEqual(["clean", "build", "bundle", "sync", "test"]);
  });
  test("the chain follows the order, modifiers stay first, test stays last", () => {
    const order = ["sync", "build"];
    expect(buildChain(["skip-jenkins", "build", "sync", "test"], [], false, [], [], { order })).toEqual([
      "skip-jenkins", "sync", "build", "test", "--", "--skip-jenkins-tests",
    ]);
  });
  test("warnings follow the order", () => {
    expect(chainWarnings(["build", "bundle"], ["bundle", "build"])).toHaveLength(1);
    expect(chainWarnings(["clean", "build"], ["build", "clean"])).toHaveLength(1);
    expect(chainWarnings(["clean", "build", "bundle"])).toEqual([]);
  });
});

describe("extra arguments per command", () => {
  test("are appended to their command; test's go with the pytest arguments, before the marks", () => {
    const stepArgs = { sync: ["--dry-run"], build: ["-p", "x"], test: ["-k", "dhcp"] };
    expect(buildChain(["build", "sync", "test"], ["smoke"], false, ["-x"], [], { buildArgs: ["-q"], stepArgs })).toEqual([
      "build", "-q", "-p", "x", "sync", "--dry-run", "test", "--", "-x", "-k", "dhcp", "-m", "smoke",
    ]);
  });
  test("a command run alone gets its own", () =>
    expect(singleCommand("sync", ["sync"], [], false, [], { stepArgs: { sync: ["--dry-run"] } })).toEqual(["sync", "--dry-run"]));
  test("splitStepArgs splits each entry and can rewrite it first", () => {
    expect(splitStepArgs({ build: ["-p a", "-q"] })).toEqual({ build: ["-p", "a", "-q"] });
    expect(splitStepArgs({ build: ["{x}"] }, (e) => e.replace("{x}", "1 2"))).toEqual({ build: ["1", "2"] });
    expect(splitStepArgs({ build: ["a"] }, () => undefined)).toBeUndefined();
  });
});
