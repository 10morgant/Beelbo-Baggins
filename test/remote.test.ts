import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { REMOTE, STEPS, TOOL } from "../src/constants";
import { cleanOutput, expandHome, joinRemote, parseListing, pickerRows, RemoteSession, remotePathError, type Transport } from "../src/remote";
import { spawnTool } from "../src/runner";

describe("cleanOutput", () => {
  test("removes colours, title sequences, carriage returns and stray control characters", () =>
    expect(cleanOutput("\x1b[?2004hroot@x:/# \x1b]0;title\x07ls\r\n\x00a\x1b[0m\x08b")).toBe("root@x:/# ls\nab"));
});

describe("parseListing", () => {
  test("folders first, then files, case-insensitively sorted; folders lose their slash", () =>
    expect(parseListing("b.txt\nZeta/\n.hidden\nalpha/\nA.log\n\n")).toEqual([
      { name: "alpha", dir: true },
      { name: "Zeta", dir: true },
      { name: ".hidden", dir: false },
      { name: "A.log", dir: false },
      { name: "b.txt", dir: false },
    ]));
  test("names with spaces are kept", () => expect(parseListing("my file.txt\n")).toEqual([{ name: "my file.txt", dir: false }]));
});

describe("pickerRows", () => {
  const entries = parseListing("d/\nf.txt\n");
  test("choosing a file: this folder, up, type a path, then folders and files", () =>
    expect(pickerRows("/etc", entries, false).map((r) => r.kind)).toEqual(["here", "up", "type", "dir", "file"]));
  test("choosing a folder: files are left out", () =>
    expect(pickerRows("/etc", entries, true).map((r) => r.kind)).toEqual(["here", "up", "type", "dir"]));
  test("there is no up from /, and paths are joined as POSIX", () => {
    expect(pickerRows("/", entries, false).map((r) => r.kind)).not.toContain("up");
    expect(pickerRows("/etc", entries, false).find((r) => r.kind === "dir")).toMatchObject({ path: "/etc/d" });
    expect(pickerRows("/etc", entries, false).find((r) => r.kind === "up")).toMatchObject({ path: "/" });
    expect(joinRemote("/", "x")).toBe("/x");
  });
});

test("typed paths", () => {
  expect(remotePathError("/var/log")).toBeUndefined();
  expect(remotePathError("log")).toContain("absolute");
  expect(remotePathError("  ")).toBeDefined();
  expect(expandHome("~/x", "/home/u")).toBe("/home/u/x");
  expect(expandHome("~", "/home/u")).toBe("/home/u");
  expect(expandHome("/a/~", "/home/u")).toBe("/a/~");
});

const fast = { quiet: 30, prompt: 400, command: 200, close: 50 };

/** A transport whose far end is a script: `reply(written)` returns what to send back. */
function fake(opts: { greeting: string; reply?: (written: string) => string | undefined }) {
  let onData: (c: string) => void = () => {};
  let onClose: (e?: Error) => void = () => {};
  const written: string[] = [];
  const transport: Transport = {
    write: (text) => {
      written.push(text);
      const r = opts.reply?.(text);
      if (r !== undefined) setTimeout(() => onData(r), 1);
    },
    onData: (cb) => (onData = cb),
    onClose: (cb) => (onClose = cb),
    close: () => onClose(),
  };
  setTimeout(() => onData(opts.greeting), 1);
  return { transport, written, drop: (e?: Error) => onClose(e) };
}

describe("RemoteSession with a scripted device", () => {
  test("waits out the message of the day for the prompt, then brackets each command's output", async () => {
    const { transport, written } = fake({
      greeting: "Welcome!\r\nLast login: never\r\nroot@dev:~# ",
      reply: (w) => `${w.replace("\n", "\r\n")}\r\n${REMOTE.marker}_BEGIN_1__\r\nline one\r\nline two\r\n${REMOTE.marker}_END_1_0__\r\nroot@dev:~# `,
    });
    const s = await RemoteSession.open(transport, fast);
    expect(await s.run("echo hi")).toEqual({ output: "line one\nline two", code: 0 });
    // The wrapper never contains the marker text itself, so the echo can't be mistaken for it.
    expect(written[0]).not.toContain(`${REMOTE.marker}_BEGIN_1__`);
    expect(written[0]).toContain("echo hi");
  });
  test("a prompt-less greeting never counts as ready", async () => {
    const { transport } = fake({ greeting: "Welcome to the device\r\nlogin:" });
    await expect(RemoteSession.open(transport, fast)).rejects.toThrow("prompt");
  });
  test("a command that never finishes times out; a dropped connection fails at once", async () => {
    const quiet = fake({ greeting: "$ " });
    const s = await RemoteSession.open(quiet.transport, fast);
    await expect(s.run("sleep 99")).rejects.toThrow("timed out");
    const dropped = fake({ greeting: "$ " });
    const s2 = await RemoteSession.open(dropped.transport, fast);
    const p = s2.run("ls");
    dropped.drop();
    await expect(p).rejects.toThrow("closed");
  });
  test("failing to start is reported", async () => {
    const f = fake({ greeting: "" });
    setTimeout(() => f.drop(new Error("spawn failed")), 5);
    await expect(RemoteSession.open(f.transport, fast)).rejects.toThrow("spawn failed");
  });
});

// These drive the real tool against its "local" stand-in target, so they need `uv sync` in ../bb.
const realTool = path.resolve(import.meta.dir, `../../bb/.venv/bin/${TOOL.name}`);
const live = existsSync(realTool) ? describe : describe.skip;

live("against the real tool (local stand-in target)", () => {
  let folder: string;
  let tree: string;
  let previous: string | undefined;
  beforeAll(() => {
    previous = process.env.BILBO_TARGET;
    process.env.BILBO_TARGET = "local";
    folder = mkdtempSync(path.join(tmpdir(), "bilbo-remote-"));
    mkdirSync(path.join(folder, ".venv", "bin"), { recursive: true });
    symlinkSync(realTool, path.join(folder, ".venv", "bin", TOOL.name));
    writeFileSync(path.join(folder, ".venv", "bin", "activate"), "");
    tree = path.join(folder, "tree with space");
    mkdirSync(path.join(tree, "sub"), { recursive: true });
    writeFileSync(path.join(tree, "a.txt"), "x");
    symlinkSync(path.join(tree, "sub"), path.join(tree, "link-to-sub"));
    symlinkSync(path.join(tree, "missing"), path.join(tree, "broken"));
  });
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
    if (previous === undefined) delete process.env.BILBO_TARGET;
    else process.env.BILBO_TARGET = previous;
  });

  test("lists folders (also through links), one command after another in one session", async () => {
    const s = await RemoteSession.open(spawnTool(folder, [TOOL.commands.telnet]));
    try {
      expect(await s.pwd()).toStartWith("/");
      expect(await s.list(tree)).toEqual([
        { name: "link-to-sub", dir: true },
        { name: "sub", dir: true },
        { name: "a.txt", dir: false },
        { name: "broken", dir: false }, // a dead link is just a name
      ]);
      expect((await s.run("echo $((6*7))")).output).toBe("42");
      expect((await s.run("false")).code).toBe(1);
      await expect(s.list(path.join(tree, "nope"))).rejects.toThrow("could not read");
    } finally {
      await s.close();
    }
  });
});

test("get and put are declared as transfer tools, telnet as a plain one", () => {
  const byId = (id: string) => STEPS.find((s) => s.id === id)!;
  expect(byId("get")).toMatchObject({ section: "tool", transfer: "get", chain: false });
  expect(byId("put")).toMatchObject({ section: "tool", transfer: "put" });
  expect(byId("telnet")).toMatchObject({ section: "tool", command: [TOOL.commands.telnet] });
});
