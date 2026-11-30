import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { homedir } from "node:os";
import { builtinCustoms, CLEAR_FOLDER_CONFIRM, CLEAR_FOLDER_PATH, clearFolderCommand, customError } from "../src/custom";
import { Store } from "../src/store";

describe("clearFolderCommand", () => {
  test("empties the folder but keeps it", () =>
    expect(clearFolderCommand("/tmp/bilbo-scratch", "/home/u")).toBe("find /tmp/bilbo-scratch -mindepth 1 -delete"));
  test("trailing slashes and dots are normalised, spaces quoted", () => {
    expect(clearFolderCommand("/var/a/b/", "/home/u")).toBe("find /var/a/b -mindepth 1 -delete");
    expect(clearFolderCommand("/var/my dir/./x", "/home/u")).toBe("find '/var/my dir/x' -mindepth 1 -delete");
  });
  test("refuses dangerous or relative paths", () => {
    for (const bad of ["/", "", "relative/path", "/tmp", "/home/u", "/home/u/", "/tmp/..", "../x/y"]) {
      expect(() => clearFolderCommand(bad, "/home/u")).toThrow("refusing");
    }
  });
  test("really removes the contents, including hidden files and symlinks, and leaves the folder and link targets", () => {
    const base = mkdtempSync(path.join(tmpdir(), "bilbo-clear-"));
    const dir = path.join(base, "scratch");
    const outside = path.join(base, "keep.txt");
    mkdirSync(path.join(dir, "sub", "deep"), { recursive: true });
    writeFileSync(path.join(dir, "a.txt"), "x");
    writeFileSync(path.join(dir, ".hidden"), "x");
    writeFileSync(path.join(dir, "sub", "deep", "b.txt"), "x");
    writeFileSync(outside, "keep");
    symlinkSync(outside, path.join(dir, "link"));
    const r = spawnSync("bash", ["-c", clearFolderCommand(dir, "/nowhere")]);
    expect(r.status).toBe(0);
    expect(existsSync(dir) && lstatSync(dir).isDirectory()).toBe(true);
    expect(readdirSync(dir)).toEqual([]);
    expect(existsSync(outside)).toBe(true);
    rmSync(base, { recursive: true });
  });
});

describe("built-in custom commands", () => {
  test("the preset clears the configured folder (~ expanded) and runs without asking", () => {
    const [c] = builtinCustoms();
    expect(c.builtin).toBe(true);
    expect(c.command).toContain(CLEAR_FOLDER_PATH.replace("~", homedir()));
    expect(c.command).not.toContain("~");
    expect(c.confirm).toBe(CLEAR_FOLDER_CONFIRM ? expect.any(String) : undefined);
  });
  test("it is ~/.ssh/sockets", () => expect(CLEAR_FOLDER_PATH).toBe("~/.ssh/sockets"));
  test("~ resolves against the given home folder, and ~ alone is refused", () => {
    expect(clearFolderCommand("~/.ssh/sockets", "/home/u")).toBe("find /home/u/.ssh/sockets -mindepth 1 -delete");
    expect(() => clearFolderCommand("~", "/home/u")).toThrow("refusing");
    expect(() => clearFolderCommand("~/", "/home/u")).toThrow("refusing");
  });
  test("a bad hard-coded path turns into a harmless failing command, not a delete", () => {
    const [c] = builtinCustoms("/");
    expect(c.command).not.toContain("-delete");
    expect(c.command).toContain("refusing");
  });
});

test("customError", () => {
  expect(customError("name", "  ")).toBeDefined();
  expect(customError("command", "a\nb")).toBe("Use a single line");
  expect(customError("command", "ls -la")).toBeUndefined();
});

describe("Store custom commands", () => {
  const memento = () => {
    const m = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d), update: async (k: string, v: unknown) => void m.set(k, v), keys: () => [] };
  };
  test("built-in first, then user commands: add, edit, delete", async () => {
    const store = new Store(memento() as never);
    expect(store.customs.map((c) => c.name)).toEqual(["clear folder"]);
    await store.addCustom("  list  ", " ls -la ");
    await store.addCustom("two", "echo 2");
    const [, first, second] = store.customs;
    expect([first.name, first.command]).toEqual(["list", "ls -la"]);
    expect(first.id).not.toBe(second.id);
    await store.updateCustom(first.id, "ls build", "ls build");
    expect(store.customs[1]).toMatchObject({ name: "ls build", command: "ls build" });
    await store.removeCustom(first.id);
    expect(store.customs.map((c) => c.name)).toEqual(["clear folder", "two"]);
  });
  test("the built-in can't be removed or edited through the store", async () => {
    const store = new Store(memento() as never);
    await store.removeCustom("builtin.clear-folder");
    await store.updateCustom("builtin.clear-folder", "x", "rm -rf /");
    expect(store.customs[0].command).toContain("find");
  });
});
