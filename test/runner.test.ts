import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { execTool } from "../src/runner";
import { STEPS } from "../src/constants";
import { buildChain as buildChainFromContext, terminalCommand } from "../src/core";
import { buildChain } from "./legacyChain";
import { parseStatus, statusFile } from "../src/toolAdapter";
import { spawnSync } from "node:child_process";

// These tests drive the real bilbo from ../../bb, so they are skipped until `uv sync` has been run there.
const realBilbo = path.resolve(import.meta.dir, "../../bb/.venv/bin/bilbo");
const run = existsSync(realBilbo) ? describe : describe.skip;

run("runner against the real bilbo", () => {
  let folder: string;

  beforeAll(() => {
    folder = mkdtempSync(path.join(tmpdir(), "bilbo-ext-"));
    mkdirSync(path.join(folder, ".venv", "bin"), { recursive: true });
    symlinkSync(realBilbo, path.join(folder, ".venv", "bin", "bilbo"));
    // Minimal stand-in for a real venv activate script.
    writeFileSync(
      path.join(folder, ".venv", "bin", "activate"),
      `export VIRTUAL_ENV="${path.join(folder, ".venv")}"\nexport PATH="$VIRTUAL_ENV/bin:$PATH"\n`,
    );
    const suite = path.join(folder, "testing", "tests", "prod");
    mkdirSync(suite, { recursive: true });
    writeFileSync(path.join(suite, "test_ok.py"), "import pytest\n\n@pytest.mark.smoke\ndef test_a(): pass\n\ndef test_b(): pass\n");
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  test("set-device then get-info", async () => {
    expect((await execTool(folder, ["get-info", "device"])).code).toBe(2);
    expect((await execTool(folder, ["set-device", "system-rev-a"])).code).toBe(0);
    expect((await execTool(folder, ["get-info", "device"])).stdout.trim()).toBe("system-rev-a");
  });

  test("the chain the extension builds is accepted by the real CLI", async () => {
    const chain = buildChain(["clean", "build", "bundle", "test"], ["smoke", "other"], true);
    const r = await execTool(folder, [...chain, "tests/prod/test_ok.py"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("cleaned build/");
    expect(r.stdout).toContain("built prod (release)");
    expect(r.stdout).toContain("bundle: build/bilbo-bundle.zip");
    expect(r.stdout).toContain("1 passed, 1 deselected");
  });

  test("extra pytest args typed in the view reach pytest after the marks", async () => {
    const chain = buildChain(["test"], ["smoke"], false, ["-v"], ["tests/prod/test_ok.py"]);
    const r = await execTool(folder, chain);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("test_ok.py::test_a PASSED");
    expect(r.stdout).toContain("1 deselected");
  });

  test("the exact line typed into the terminal works from a bare shell and from another directory", () => {
    const line = terminalCommand(folder, [...buildChain(["build", "test"], ["smoke"], false), "-q", "tests/prod"], "/bin/bash");
    const r = spawnSync("bash", ["-c", `command -v bilbo >/dev/null && exit 9; cd / && ${line}`], {
      env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME },
      encoding: "utf8",
    });
    expect(r.stdout + r.stderr).toContain("built prod");
    expect(r.stdout).toContain("1 passed, 1 deselected");
    expect(r.status).toBe(0);
  });

  test("the set-device example (flag value, required positional, then another command) is accepted by the real CLI", async () => {
    const params = { "set-device": [{ id: "firmware", value: "9.9.9" }, { id: "deviceName", value: "sensor-board" }] };
    const chain = buildChainFromContext(["set-device", "build"], { params });
    expect(chain.slice(0, 4)).toEqual(["set-device", "--firmware", "9.9.9", "sensor-board"]);
    const r = await execTool(folder, chain);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("device = sensor-board");
    expect(r.stdout).toContain("firmware = 9.9.9");
    expect(r.stdout).toContain("built prod");
  });

  test("set device writes the status file the extension reads on startup", async () => {
    expect((await execTool(folder, ["set-device", "sensor-board"])).code).toBe(0);
    const status = parseStatus(readFileSync(statusFile(folder), "utf8"));
    expect(status).toEqual({ device: "sensor-board", firmware: "BACK_TO_THE_FUTURE_PART_III_THE_FINAL_FRONTIER_SPECIAL_EDITION" });
  });

  test("a modifier's command runs first, then build, then test with the flag after `--`", async () => {
    const chain = buildChain(["build", "skip-jenkins", "test"], ["smoke"], false, ["-v"], ["tests/prod/test_ok.py"]);
    expect(chain.slice(0, 3)).toEqual(["skip-jenkins", "build", "test"]);
    const r = await execTool(folder, chain);
    // The fixture suite has no conftest, so pytest rejects the project's own flag: proves it reached pytest.
    expect(r.stdout + r.stderr).toContain(STEPS.find((x) => x.id === "skip-jenkins")!.flag!);
    expect(r.stdout).toContain("skip_jenkins = true");
    expect(r.stdout.indexOf("skip_jenkins = true")).toBeLessThan(r.stdout.indexOf("built prod"));
    expect(r.stdout).toContain("built prod");
  });

  test("a failing command stops the rest of the chain", async () => {
    const r = await execTool(folder, ["build", "-c", "bundle", "build"]); // bundle fails: clean removed everything
    expect(r.code).toBe(2);
    expect(r.stdout).not.toContain("built prod");
  });
});
