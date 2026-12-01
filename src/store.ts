import * as vscode from "vscode";
import { addHistory, trimHistory, type HistoryEntry } from "./history";
import { type Preset, type PresetState, newPresetId, sanitizeState } from "./presets";
import { clearUnpinned, recordRun, removeRun, setPinned, trimRuns, type TestRun, type TestTarget } from "./testHistory";
import { builtinCustoms, newCustomId, type CustomCommand } from "./custom";
import { addEntry, migrateLegacy, removeEntry, sanitizeParams, savedKey, setValue, type ArgEntry, type ParamState } from "./params";
import { BUILTIN_DEVICES, BUILTIN_MARKS, DEFAULT_STEPS, mergeUnique, commandOrder, type ChainContext, type StepId } from "./core";

const KEYS = {
  folder: "bilbo.folder",
  customMarks: "bilbo.customMarks",
  selectedMarks: "bilbo.selectedMarks",
  customDevices: "bilbo.customDevices",
  steps: "bilbo.enabledSteps",
  params: "bilbo.params",
  paramValues: "bilbo.paramValues",
  // Where earlier versions kept what are now params (read once, see `params`).
  legacy: {
    release: "bilbo.release",
    buildArgs: "bilbo.buildArgs",
    debugOnly: "bilbo.debugOnly",
    pytestArgs: "bilbo.pytestArgs",
    stepArgs: "bilbo.stepArgs",
  },
  customCommands: "bilbo.customCommands",
  history: "bilbo.history",
  presets: "bilbo.presets",
  testRuns: "bilbo.testRuns",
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

  /**
   * The switched-on params of each command (see params.ts). Settings saved by earlier versions
   * (release, debug only, build/pytest args, + extra arguments) are read as params until the first change.
   */
  get params(): ParamState {
    const saved = this.state.get<ParamState>(KEYS.params);
    if (saved) return sanitizeParams(saved);
    return migrateLegacy({
      release: this.state.get<boolean>(KEYS.legacy.release),
      debugOnly: this.state.get<boolean>(KEYS.legacy.debugOnly),
      buildArgs: this.state.get<string>(KEYS.legacy.buildArgs),
      pytestArgs: this.state.get<string>(KEYS.legacy.pytestArgs),
      stepArgs: this.state.get<Record<string, string[]>>(KEYS.legacy.stepArgs),
    });
  }
  /** Saves the params and remembers every value in them, to suggest it next time that param is added. */
  async setParams(params: ParamState) {
    const clean = sanitizeParams(params);
    const remembered = { ...this.savedValues };
    for (const [step, list] of Object.entries(clean)) {
      for (const e of list ?? []) if (e.value) remembered[savedKey(step as StepId, e.id)] = e.value;
    }
    await this.state.update(KEYS.paramValues, remembered);
    await this.state.update(KEYS.params, clean);
  }
  entriesOf(step: StepId): ArgEntry[] {
    return this.params[step] ?? [];
  }
  addParam(step: StepId, entry: ArgEntry) {
    return this.setParams(addEntry(this.params, step, entry));
  }
  setParamValue(step: StepId, index: number, value: string) {
    return this.setParams(setValue(this.params, step, index, value));
  }
  removeParam(step: StepId, index: number) {
    return this.setParams(removeEntry(this.params, step, index));
  }
  /** The last value typed for a param (of this command, or for all commands if it is shared). */
  get savedValues(): Record<string, string> {
    return this.state.get<Record<string, string>>(KEYS.paramValues, {});
  }
  savedValue(step: StepId, id: string): string | undefined {
    return this.savedValues[savedKey(step, id)];
  }

  /** What the chain is built from: marks, params and order (variables not yet filled in). */
  get chainContext(): ChainContext {
    return { marks: this.selectedMarks, params: this.params, order: this.order };
  }

  /** Run order of the chained commands (always complete, `last` ones at the end). */
  get order(): StepId[] {
    return commandOrder(this.state.get<string[]>(KEYS.stepOrder, [])).map((s) => s.id);
  }
  setOrder(order: readonly StepId[]) {
    return this.state.update(KEYS.stepOrder, [...order]);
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
    return sanitizeState({ steps: this.steps, order: this.order, marks: this.selectedMarks, params: this.params });
  }

  /** Puts a saved setup back. Marks that no longer exist are skipped; returns them so the user can be told. */
  async applyState(state: Partial<PresetState>): Promise<string[]> {
    const s = sanitizeState(state, this.marks);
    const skipped = (state.marks ?? []).filter((m) => !s.marks.includes(m));
    await this.state.update(KEYS.steps, s.steps);
    await this.setOrder(s.order);
    await this.state.update(KEYS.selectedMarks, s.marks);
    await this.setParams(s.params);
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

  /** Test files, folders and single tests that were run, pinned ones first. */
  get testRuns(): TestRun[] {
    return this.state.get<TestRun[]>(KEYS.testRuns, []);
  }
  /** Records a run of `target`, keeping the `max` newest unpinned ones (pinned ones are always kept). */
  recordTestRun(target: TestTarget, max: number) {
    return this.state.update(KEYS.testRuns, recordRun(this.testRuns, target, max));
  }
  pinTestRun(id: string, pinned: boolean) {
    return this.state.update(KEYS.testRuns, setPinned(this.testRuns, id, pinned));
  }
  removeTestRun(id: string) {
    return this.state.update(KEYS.testRuns, removeRun(this.testRuns, id));
  }
  clearTestRuns() {
    return this.state.update(KEYS.testRuns, clearUnpinned(this.testRuns));
  }
  trimTestRuns(max: number) {
    return this.state.update(KEYS.testRuns, trimRuns(this.testRuns, max));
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
