import { execFile, spawn } from "node:child_process";
import { parseBranch } from "./branchLinks";
import { toolExecutable, venvEnv } from "./core";
import type { Transport } from "./remote";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs the tool quietly and collects its output (used by toolAdapter; real runs go to the terminal). */
export function execTool(folder: string, args: string[]): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(toolExecutable(folder), args, { cwd: folder, env: venvEnv(folder) }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : -1) : 0;
      resolve({ code, stdout: stdout.toString(), stderr: err && code === -1 ? err.message : stderr.toString() });
    });
  });
}

/** Starts the tool with its input and output connected to the caller (not a terminal), e.g. `telnet`. */
export function spawnTool(folder: string, args: string[]): Transport {
  const child = spawn(toolExecutable(folder), args, { cwd: folder, env: venvEnv(folder), stdio: ["pipe", "pipe", "pipe"] });
  const data: ((chunk: string) => void)[] = [];
  const closed: ((error?: Error) => void)[] = [];
  let ended = false;
  const end = (error?: Error) => {
    if (ended) return;
    ended = true;
    closed.forEach((cb) => cb(error));
  };
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => data.forEach((cb) => cb(chunk)));
  }
  child.stdin.on("error", () => undefined); // writing after it has exited
  child.on("error", (e) => end(e));
  child.on("close", () => end());
  return {
    write: (text) => void child.stdin.write(text),
    onData: (cb) => void data.push(cb),
    onClose: (cb) => void closed.push(cb),
    close: () => void child.kill(),
  };
}

/** The checked-out branch of the git repo containing `folder`, or undefined (no repo, no git, detached HEAD). */
export function currentBranch(folder: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile("git", ["symbolic-ref", "--short", "-q", "HEAD"], { cwd: folder }, (err, stdout) =>
      resolve(err ? undefined : parseBranch(stdout.toString())),
    );
  });
}

/** Absolute path of the repo's HEAD file (it changes on checkout), for watching. */
export function gitHeadPath(folder: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile("git", ["rev-parse", "--path-format=absolute", "--git-path", "HEAD"], { cwd: folder }, (err, stdout) =>
      resolve(err ? undefined : stdout.toString().trim() || undefined),
    );
  });
}
