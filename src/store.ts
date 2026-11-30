import * as vscode from "vscode";
import { addHistory, trimHistory, type HistoryEntry } from "./history";
import { type Preset, type PresetState, newPresetId, sanitizeState } from "./presets";
import { builtinCustoms, newCustomId, type CustomCommand } from "./custom";
import {
  BUILTIN_DEVICES,
  BUILTIN_MARKS,
  DEFAULT_STEPS,
  mergeUnique,
  splitArgs,
  commandOrder,
  splitStepArgs,
  type ChainExtras,
  type StepId,
} from "./core";

const KEYS = {
  folder: "bilbo.folder",
  customMarks: "bilbo.customMarks",
  selectedMarks: "bilbo.selectedMarks",
  customDevices: "bilbo.customDevices",
  steps: "bilbo.enabledSteps",
  release: "bilbo.release",
  buildArgs: "bilbo.buildArgs",
  debugOnly: "bilbo.debugOnly",
  pytestArgs: "bilbo.pytestArgs",
  customCommands: "bilbo.customCommands",
  history: "bilbo.history",
  presets: "bilbo.presets",
  stepArgs: "bilbo.stepArgs",
  stepOrder: "bilbo.stepOrder",
};

/**
 * Persistent state. globalState is per-user and shared by every window, which fits a
 * "set once" folder. Built-in marks/devices live in code; user additions are stored here.
 */
export class Store {
  constructor(private readonly state: vscode.Memento) {}

  private list(key: string, fallback: string[] = []): string[] {
    return this.state.get<string[]>(key, fallback);
  }

  get folder(): string | undefined {
    return this.state.get<string>(KEYS.folder);
  }
  setFolder(folder: string | undefined) {
    return this.state.update(KEYS.folder, folder);
  }

  get marks(): string[] {
    return mergeUnique(BUILTIN_MARKS, this.list(KEYS.customMarks));
  }
  isCustomMark(name: string): boolean {
    return !BUILTIN_MARKS.includes(name) && this.list(KEYS.customMarks).includes(name);
  }
  addMark(name: string) {
    return this.state.update(KEYS.customMarks, mergeUnique(this.list(KEYS.customMarks), [name]));
  }
  async removeMark(name: string) {
    await this.state.update(
      KEYS.customMarks,
      this.list(KEYS.customMarks).filter((m) => m !== name),
    );
    await this.setMarkChecked(name, false);
  }

  /** Checked marks, ignoring any that no longer exist. */
  get selectedMarks(): string[] {
    const all = this.marks;
    return this.list(KEYS.selectedMarks).filter((m) => all.includes(m));
  }
  setMarkChecked(name: string, checked: boolean) {
    const rest = this.list(KEYS.selectedMarks).filter((m) => m !== name);
    return this.state.update(KEYS.selectedMarks, checked ? [...rest, name] : rest);
  }

  get devices(): string[] {
    return mergeUnique(BUILTIN_DEVICES, this.list(KEYS.customDevices));
  }
  isCustomDevice(name: string): boolean {
    return !BUILTIN_DEVICES.includes(name) && this.list(KEYS.customDevices).includes(name);
  }
  addDevice(name: string) {
    return this.state.update(KEYS.customDevices, mergeUnique(this.list(KEYS.customDevices), [name]));
  }
  removeDevice(name: string) {
    return this.state.update(
      KEYS.customDevices,
      this.list(KEYS.customDevices).filter((d) => d !== name),
    );
  }

  get steps(): StepId[] {
    return this.list(KEYS.steps, DEFAULT_STEPS) as StepId[];
  }
  setStepEnabled(id: StepId, enabled: boolean) {
    const rest = this.steps.filter((s) => s !== id);
    return this.state.update(KEYS.steps, enabled ? [...rest, id] : rest);
  }

  clearSteps() {
    return this.state.update(KEYS.steps, []);
  }

  /** Raw extra pytest arguments typed in the view, appended to the test step. */
  get pytestArgs(): string {
    return this.state.get<string>(KEYS.pytestArgs, "");
  }
  setPytestArgs(value: string) {
    return this.state.update(KEYS.pytestArgs, value.trim());
  }

  /** Raw extra arguments typed in the view, appended to the build step. */
  get buildArgs(): string {
    return this.state.get<string>(KEYS.buildArgs, "");
  }
  setBuildArgs(value: string) {
    return this.state.update(KEYS.buildArgs, value.trim());
  }

  /** The `debug only` sub-option of the test step: puts --debug-only in front of the rest of the test args. */
  get debugOnly(): boolean {
    return this.state.get<boolean>(KEYS.debugOnly, false);
  }
  setDebugOnly(value: boolean) {
    return this.state.update(KEYS.debugOnly, value);
  }

  /** Build args and debug-only as the chain builder wants them (an unparsable string counts as none). */
  get extras(): ChainExtras {
    let buildArgs: string[] = [];
    try {
      buildArgs = splitArgs(this.buildArgs);
    } catch {
      /* ignore */
    }
    let stepArgs: ChainExtras["stepArgs"] = {};
    try {
      stepArgs = splitStepArgs(this.stepArgs);
    } catch {
      /* ignore */
    }
    return { buildArgs, debugOnly: this.debugOnly, stepArgs, order: this.order };
  }

  /** Extra arguments added with the `+` button, per command; each entry is one line such as `-p foo`. */
  get stepArgs(): Record<string, string[]> {
    return this.state.get<Record<string, string[]>>(KEYS.stepArgs, {});
  }
  argsOf(id: StepId): string[] {
    return this.stepArgs[id] ?? [];
  }
  addStepArg(id: StepId, text: string) {
    return this.state.update(KEYS.stepArgs, { ...this.stepArgs, [id]: [...this.argsOf(id), text.trim()] });
  }
  updateStepArg(id: StepId, index: number, text: string) {
    return this.state.update(KEYS.stepArgs, { ...this.stepArgs, [id]: this.argsOf(id).map((a, i) => (i === index ? text.trim() : a)) });
  }
  removeStepArg(id: StepId, index: number) {
    return this.state.update(KEYS.stepArgs, { ...this.stepArgs, [id]: this.argsOf(id).filter((_, i) => i !== index) });
  }

  /** Run order of the chained commands (always complete, `test` last). */
  get order(): StepId[] {
    return commandOrder(this.state.get<string[]>(KEYS.stepOrder, [])).map((s) => s.id);
  }
  setOrder(order: readonly StepId[]) {
    return this.state.update(KEYS.stepOrder, [...order]);
  }

  /** The `release` sub-option of the build step. */
  get release(): boolean {
    return this.state.get<boolean>(KEYS.release, false);
  }
  setRelease(value: boolean) {
    return this.state.update(KEYS.release, value);
  }

  /** Built-in custom commands (from code) followed by the user's saved ones. */
  get customs(): CustomCommand[] {
    return [...builtinCustoms(), ...this.state.get<CustomCommand[]>(KEYS.customCommands, [])];
  }
  private userCustoms(): CustomCommand[] {
    return this.state.get<CustomCommand[]>(KEYS.customCommands, []);
  }
  addCustom(name: string, command: string) {
    return this.state.update(KEYS.customCommands, [...this.userCustoms(), { id: newCustomId(), name: name.trim(), command: command.trim() }]);
  }
  updateCustom(id: string, name: string, command: string) {
    return this.state.update(
      KEYS.customCommands,
      this.userCustoms().map((c) => (c.id === id ? { ...c, name: name.trim(), command: command.trim() } : c)),
    );
  }
  removeCustom(id: string) {
    return this.state.update(KEYS.customCommands, this.userCustoms().filter((c) => c.id !== id));
  }

  /** The chain setup as it is right now. */
  get snapshot(): PresetState {
    return sanitizeState({
      steps: this.steps,
      order: this.order,
      marks: this.selectedMarks,
      release: this.release,
      debugOnly: this.debugOnly,
      buildArgs: this.buildArgs,
      pytestArgs: this.pytestArgs,
      stepArgs: this.stepArgs,
    });
  }

  /** Puts a saved setup back. Marks that no longer exist are skipped; returns them so the user can be told. */
  async applyState(state: Partial<PresetState>): Promise<string[]> {
    const s = sanitizeState(state, this.marks);
    const skipped = (state.marks ?? []).filter((m) => !s.marks.includes(m));
    await this.state.update(KEYS.steps, s.steps);
    await this.setOrder(s.order);
    await this.state.update(KEYS.selectedMarks, s.marks);
    await this.setRelease(s.release);
    await this.setDebugOnly(s.debugOnly);
    await this.state.update(KEYS.buildArgs, s.buildArgs);
    await this.state.update(KEYS.pytestArgs, s.pytestArgs);
    await this.state.update(KEYS.stepArgs, s.stepArgs);
    return skipped;
  }

  get presets(): Preset[] {
    return this.state.get<Preset[]>(KEYS.presets, []);
  }
  addPreset(name: string) {
    return this.state.update(KEYS.presets, [...this.presets, { ...this.snapshot, id: newPresetId(), name: name.trim() }]);
  }
  /** Replaces a preset's contents with the current setup (its name stays). */
  overwritePreset(id: string) {
    return this.state.update(KEYS.presets, this.presets.map((p) => (p.id === id ? { ...this.snapshot, id, name: p.name } : p)));
  }
  renamePreset(id: string, name: string) {
    return this.state.update(KEYS.presets, this.presets.map((p) => (p.id === id ? { ...p, name: name.trim() } : p)));
  }
  removePreset(id: string) {
    return this.state.update(KEYS.presets, this.presets.filter((p) => p.id !== id));
  }

  get history(): HistoryEntry[] {
    return this.state.get<HistoryEntry[]>(KEYS.history, []);
  }
  /** Records a run, keeping at most `max` (0 records nothing). */
  recordRun(entry: HistoryEntry, max: number) {
    return this.state.update(KEYS.history, addHistory(this.history, entry, max));
  }
  trimHistory(max: number) {
    return this.state.update(KEYS.history, trimHistory(this.history, max));
  }
  clearHistory() {
    return this.state.update(KEYS.history, []);
  }
}
