import { execFile } from "node:child_process";
import { parseBranch } from "./branchLinks";
import { toolExecutable, venvEnv } from "./core";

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
