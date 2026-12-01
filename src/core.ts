import { readdirSync, statSync, type Dirent } from "node:fs";
import * as path from "node:path";
import { splitArgs } from "./argv";
import { stepArgs, type ParamState } from "./params";
import { CHAIN_RULES, SECTIONS, STEPS, TESTING_DIR, TESTS_DIR, TOOL, VENV_DIR_NAME, type Section, type Step, type StepId } from "./constants";

export { splitArgs };

// Everything editable lives in constants.ts; re-exported here so existing imports keep working.
export {
  BUILTIN_DEVICES,
  BUILTIN_MARKS,
  DEFAULT_STEPS,
  SECTIONS,
  STEPS,
  type Section,
  type Step,
  type StepId,
} from "./constants";

export function venvDir(folder: string): string {
  return path.join(folder, VENV_DIR_NAME);
}

export function toolExecutable(folder: string): string {
  return path.join(venvDir(folder), "bin", TOOL.name);
}

export function mergeUnique(builtin: readonly string[], custom: readonly string[]): string[] {
  return [...new Set([...builtin, ...custom])];
}

export function isValidMarkName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

export function isValidDeviceName(name: string): boolean {
  return /^[A-Za-z0-9][\w.-]*$/.test(name);
}

/** Path relative to <folder>/testing (bilbo's test root), or undefined if outside <folder>/testing/tests. */
export function toTestingRelative(folder: string, fsPath: string): string | undefined {
  const rel = path.relative(path.join(folder, TESTING_DIR), fsPath);
  if (!rel || path.isAbsolute(rel) || rel === ".." || rel.startsWith(".." + path.sep)) {
    return undefined;
  }
  const posix = rel.split(path.sep).join("/");
  return posix === TESTS_DIR || posix.startsWith(`${TESTS_DIR}/`) ? posix : undefined;
}

/** Only .py files strictly inside <folder>/testing/tests qualify; folders and the tests root do not. */
export function isTestFile(folder: string, fsPath: string): boolean {
  const rel = toTestingRelative(folder, fsPath);
  return !!rel && rel.startsWith(`${TESTS_DIR}/`) && rel.endsWith(".py");
}

/** Every .py file under <folder>/testing/tests, as absolute paths. Empty if the directory does not exist. */
export function listTestFiles(folder: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith(".py")) found.push(full);
    }
  };
  walk(path.join(folder, TESTING_DIR, TESTS_DIR));
  return found;
}

/** Sections to show, in order. A section with nothing in it is left out. */
export function visibleSections(customCount: number, historyCount = 0, testRunCount = 0): Section[] {
  return SECTIONS.map((x) => x.id).filter((id) =>
    id === "custom"
      ? customCount > 0
      : id === "history"
        ? historyCount > 0
        : id === "testrun"
          ? testRunCount > 0
          : id === "preset"
            ? true
            : STEPS.some((s) => s.section === id),
  );
}

/** A directory strictly inside <folder>/testing/tests (not the tests root itself). */
export function isTestFolder(folder: string, fsPath: string): boolean {
  const rel = toTestingRelative(folder, fsPath);
  if (!rel || !rel.startsWith(`${TESTS_DIR}/`)) return false;
  try {
    return statSync(fsPath).isDirectory();
  } catch {
    return false;
  }
}

/** Every directory under <folder>/testing/tests that holds at least one .py file somewhere below it. */
export function listTestFolders(folder: string): string[] {
  const dirs = new Set<string>();
  for (const file of listTestFiles(folder)) {
    for (let d = path.dirname(file); d !== path.join(folder, TESTING_DIR, TESTS_DIR) && d.startsWith(folder); d = path.dirname(d)) {
      dirs.add(d);
    }
  }
  return [...dirs];
}

/**
 * `bilbo test` arguments for the selected files and folders (relative to testing/). A folder means
 * every test under it, so files already inside a selected folder are dropped as redundant.
 */
export function testArgsForPaths(folder: string, fsPaths: readonly string[]): { args: string[]; rejected: string[] } {
  const folders = new Set<string>();
  const files = new Set<string>();
  const rejected: string[] = [];
  for (const p of fsPaths) {
    const rel = toTestingRelative(folder, p);
    if (rel && isTestFolder(folder, p)) folders.add(rel);
    else if (rel && isTestFile(folder, p)) files.add(rel);
    else rejected.push(p);
  }
  const redundant = (f: string) => [...folders].some((d) => f.startsWith(`${d}/`));
  const nested = (d: string) => [...folders].some((o) => o !== d && d.startsWith(`${o}/`));
  return { args: [TOOL.commands.test, ...[...folders].filter((d) => !nested(d)), ...[...files].filter((f) => !redundant(f))], rejected };
}

export function markExpression(marks: readonly string[]): string | undefined {
  return marks.length ? marks.join(" or ") : undefined;
}

/** Error message for an argument string that cannot be split, or undefined when it is fine. */
export function pytestArgsError(input: string): string | undefined {
  try {
    splitArgs(input);
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}

/** What a chain is built from besides which commands are ticked. */
export interface ChainContext {
  /** Ticked pytest marks, for the commands that take marks. */
  marks?: readonly string[];
  /** The switched-on params of each command (see params.ts). */
  params?: ParamState;
  /** Saved run order of the commands (see `commandOrder`). */
  order?: readonly string[];
  /** Added to commands that take files, after their params and before the marks (e.g. `-k name` from the CodeLens). */
  extraArgs?: readonly string[];
}

/**
 * A single chained bilbo invocation, e.g.
 * `skip-jenkins build -c build --release test -- --skip-system-tests -k x -m smoke tests/a.py`.
 * Modifiers contribute their `command` (if any) at the start of the chain, ahead of the commands,
 * and their `flag` to the commands that take modifier flags. A command is its words, then (after
 * `--` when it passes through) its params, then marks and files if it takes them. What each command
 * takes is declared in constants.ts; nothing here is specific to one command.
 */
export function buildChain(enabled: readonly StepId[], ctx: ChainContext = {}, files: readonly string[] = []): string[] {
  const active = [...STEPS.filter((s) => s.chain && s.section !== "command"), ...commandOrder(ctx.order)].filter((s) => enabled.includes(s.id));
  const flags = active.flatMap((s) => (s.flag ? [s.flag] : []));
  return active.flatMap((s): string[] => {
    if (s.section === "modifier") return [...(s.command ?? [])];
    const { leading, rest } = stepArgs(s, ctx.params?.[s.id]);
    const expr = s.marks ? markExpression(ctx.marks ?? []) : undefined;
    return [
      ...(s.command ?? [s.id]),
      ...(s.passthrough ? [TOOL.flags.passthrough] : []),
      ...leading,
      ...(s.modifierFlags ? flags : []),
      ...rest,
      ...(s.files ? (ctx.extraArgs ?? []) : []),
      ...(expr ? [TOOL.flags.marks, expr] : []),
      ...(s.files ? files : []),
    ];
  });
}

/**
 * The command for one step run by itself (its run button). A command that takes modifier flags also
 * gets the ticked modifiers' flags (but not their leading commands). Undefined if the step isn't standalone.
 */
export function singleCommand(id: StepId, enabled: readonly StepId[], ctx: ChainContext = {}): string[] | undefined {
  const step = STEPS.find((s) => s.id === id);
  if (!step?.standalone || step.verbatim || step.transfer) return undefined;
  if (!step.chain) return [...(step.command ?? [id])];
  const withFlag = STEPS.filter((s) => s.flag).map((s) => s.id);
  const mods = step.modifierFlags ? enabled.filter((e) => withFlag.includes(e)) : [];
  const chain = buildChain([id, ...mods], ctx);
  return chain.slice(modifierCommands(mods).length);
}

/** The commands of the ticked modifiers (e.g. skip-jenkins, skip-jeff), in order: what runs ahead of a device change. */
export function modifierCommands(enabled: readonly StepId[]): string[] {
  return STEPS.filter((s) => s.section === "modifier" && enabled.includes(s.id)).flatMap((s) => [...(s.command ?? [])]);
}

/** Quote one argument for a POSIX-style shell (bash, sh, zsh, fish). */
export function shellQuote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function formatCommand(args: readonly string[]): string {
  return [TOOL.name, ...args].map(shellQuote).join(" ");
}

export type ShellKind = "posix" | "fish";

export function shellKindOf(shellPath: string | undefined): ShellKind {
  return (shellPath ?? "").split("/").pop() === "fish" ? "fish" : "posix";
}

/** `source` is a bash/zsh/fish word; plain sh (dash) only knows `.`. */
function sourceWord(shellPath: string | undefined): string {
  const name = (shellPath ?? "").split("/").pop();
  return name === "sh" || name === "dash" ? "." : "source";
}

/**
 * What is typed into the terminal, one step per line with a trailing `&& \`: activate the venv (so
 * bilbo and anything it shells out to come from it), cd to the bilbo folder (bilbo works on its
 * cwd), then the command line.
 */
export function rawTerminalCommand(folder: string, commandLine: string, shellPath?: string): string {
  const script = path.join(venvDir(folder), "bin", shellKindOf(shellPath) === "fish" ? "activate.fish" : "activate");
  return [`${sourceWord(shellPath)} ${shellQuote(script)}`, `cd ${shellQuote(folder)}`, commandLine].join(" && \\\n");
}

/** A bilbo invocation (arguments are shell-quoted). */
export function terminalCommand(folder: string, args: readonly string[], shellPath?: string): string {
  return rawTerminalCommand(folder, [TOOL.name, ...args.map(shellQuote)].join(" "), shellPath);
}

/** What a script-less activation sets: lets child processes find the venv's other tools. */
export function venvEnv(folder: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, VIRTUAL_ENV: venvDir(folder), PATH: `${path.join(venvDir(folder), "bin")}:${base.PATH ?? ""}` };
}

/** Problems that would make the chain fail for certain (the rules are CHAIN_RULES in constants.ts); empty when the order makes sense. */
export function chainWarnings(enabled: readonly StepId[], order?: readonly string[]): string[] {
  const ids = commandOrder(order).map((s) => s.id as string);
  return CHAIN_RULES.flatMap((rule) => {
    if ("all" in rule) return rule.all.every((id) => enabled.includes(id)) && !enabled.includes(rule.missing) ? [rule.message] : [];
    const { first, second } = rule;
    // Both ticked and in the wrong order.
    return enabled.includes(first) && enabled.includes(second) && ids.indexOf(first) > ids.indexOf(second) ? [rule.message] : [];
  });
}

/**
 * The chained commands in the order they run: the saved order first (unknown ids dropped), then any
 * that were not mentioned, in the order STEP_DEFS lists them. Commands marked `last` (test) stay at the end.
 */
export function commandOrder(saved: readonly string[] = []): Step[] {
  const all = STEPS.filter((s) => s.chain && s.section === "command");
  const first = [...new Set(saved)].flatMap((id) => all.filter((s) => s.id === id));
  const ordered = [...first, ...all.filter((s) => !first.includes(s))];
  return [...ordered.filter((s) => !s.last), ...ordered.filter((s) => s.last)];
}

const isLast = (id: string) => !!STEPS.find((s) => s.id === id)?.last;

/** The order after moving `id` in front of `before` (or to the end, still ahead of the `last` ones, when `before` is undefined). */
export function moveStep(saved: readonly string[], id: StepId, before?: StepId): StepId[] {
  const current = commandOrder(saved).map((s) => s.id);
  if (isLast(id) || id === before || !current.includes(id)) return current;
  const rest = current.filter((x) => x !== id);
  const at = before && rest.includes(before) ? rest.indexOf(before) : rest.filter((x) => !isLast(x)).length;
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** The order after moving `id` one place up (-1) or down (1); unchanged at the ends and for `last` commands. */
export function shiftStep(saved: readonly string[], id: StepId, delta: -1 | 1): StepId[] {
  const current = commandOrder(saved).map((s) => s.id);
  const i = current.indexOf(id);
  if (i < 0 || isLast(id)) return current;
  if (delta < 0) return i === 0 ? current : moveStep(saved, id, current[i - 1]);
  return isLast(current[i + 1] ?? "") || i === current.length - 1 ? current : moveStep(saved, id, current[i + 2]);
}

/** Tooltip for the run button: the exact command the chain will type, or why there is nothing to run. */
export function runButtonTooltip(chain: readonly string[], warnings: readonly string[]): string {
  if (!chain.length) return "Nothing to run: tick at least one command in the view";
  const lines = [`Run the current chain:`, formatCommand(chain)];
  if (warnings.length) lines.push("", ...warnings.map((w) => `⚠ ${w}`));
  return lines.join("\n");
}

export interface TestDef {
  /** The function name, e.g. test_start. */
  name: string;
  /** 0-based line of the `def`. */
  line: number;
}

/** Test functions and methods in a Python file (`def test_x` / `async def test_x`, at any indent). */
export function findTests(text: string): TestDef[] {
  const found: TestDef[] = [];
  text.split(/\r?\n/).forEach((l, line) => {
    const m = /^\s*(?:async\s+)?def\s+(test\w*)\s*\(/.exec(l);
    if (m) found.push({ name: m[1], line });
  });
  return found;
}
