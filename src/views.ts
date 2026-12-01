import * as vscode from "vscode";
import { buildChain, chainWarnings, commandOrder, formatCommand, moveStep, SECTIONS, STEPS, visibleSections, type Section, type Step, type StepId } from "./core";
import { CUSTOM, entryText, paramDef, type ArgEntry } from "./params";
import { TOOL } from "./constants";
import type { CustomCommand } from "./custom";
import { ago, type HistoryEntry } from "./history";
import { presetSummary, presetTooltip, type Preset } from "./presets";
import { runDetail, runLabel, runWhere, sortRuns, targetKind, type TestRun } from "./testHistory";
import type { Store } from "./store";

export type Node =
  | { kind: "group"; id: Section }
  | { kind: "spacer"; n: number }
  | { kind: "history"; entry: HistoryEntry }
  | { kind: "preset"; preset: Preset }
  | { kind: "testrun"; run: TestRun }
  | { kind: "custom"; command: CustomCommand }
  | { kind: "mark"; name: string }
  | { kind: "step"; step: Step }
  /** A param of a command: one that is switched on (`entry`, at `index` in its list) or a pinned one that is off. */
  | { kind: "param"; step: StepId; id: string; pinned: boolean; index?: number; entry?: ArgEntry }
  | { kind: "run" };

/** The type used to carry a dragged command between rows of the commands view. */
const STEP_MIME = "application/vnd.code.tree.bilbo.step";

/** Drag a command onto another to run it just before that one. `test` can't be moved and always stays last. */
export class StepDragController implements vscode.TreeDragAndDropController<Node> {
  readonly dragMimeTypes = [STEP_MIME];
  readonly dropMimeTypes = [STEP_MIME];

  constructor(
    private readonly store: Store,
    private readonly changed: () => void,
  ) {}

  handleDrag(source: readonly Node[], data: vscode.DataTransfer) {
    const [node] = source;
    if (source.length === 1 && node.kind === "step" && node.step.section === "command" && node.step.chain && !node.step.last) {
      data.set(STEP_MIME, new vscode.DataTransferItem(node.step.id));
    }
  }

  async handleDrop(target: Node | undefined, data: vscode.DataTransfer) {
    const id = (await data.get(STEP_MIME)?.asString()) as StepId | undefined;
    if (!id) return;
    // Dropping on a command puts the dragged one before it; anywhere else in the section sends it to the end (before test).
    const before = target?.kind === "step" && target.step.section === "command" ? target.step.id : undefined;
    if (!before && !(target?.kind === "group" && target.id === "command") && target?.kind !== "run") return;
    await this.store.setOrder(moveStep(this.store.order, id, before));
    this.changed();
  }
}

export class PanelProvider implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: Store) {}

  refresh() {
    this.changed.fire();
  }

  private sectionChildren(id: Section): Node[] {
    return [
      ...(id === "command" ? commandOrder(this.store.order) : STEPS.filter((s) => s.section === id)).map((step): Node => ({ kind: "step", step })),
      ...(id === "command" && STEPS.some((s) => s.chain && s.section === "command") ? [{ kind: "run" } as Node] : []),
      ...(id === "custom" ? this.store.customs.map((command): Node => ({ kind: "custom", command })) : []),
      ...(id === "preset" ? this.store.presets.map((preset): Node => ({ kind: "preset", preset })) : []),
      ...(id === "testrun" ? sortRuns(this.store.testRuns).map((run): Node => ({ kind: "testrun", run })) : []),
      ...(id === "history" ? this.store.history.map((entry): Node => ({ kind: "history", entry })) : []),
    ];
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      // Sections are real parents; an empty row between them stands in for spacing.
      // A section with nothing in it is left out altogether.
      return visibleSections(this.store.customs.length, this.store.history.length, this.store.testRuns.length).flatMap((id, i): Node[] => [
        ...(i > 0 ? [{ kind: "spacer", n: i } as Node] : []),
        { kind: "group", id },
      ]);
    }
    if (node.kind === "group") return this.sectionChildren(node.id);
    if (node.kind !== "step") return [];
    return [...this.paramRows(node.step), ...(node.step.marks ? this.store.marks.map((name): Node => ({ kind: "mark", name })) : [])];
  }

  /** Pinned params (always), then the others that are on, in declaration order, then custom arguments. */
  private paramRows(step: Step): Node[] {
    const entries = this.store.entriesOf(step.id);
    const rows: Node[] = [];
    for (const p of step.params) {
      const index = entries.findIndex((e) => e.id === p.id);
      if (p.pinned || index >= 0) rows.push({ kind: "param", step: step.id, id: p.id, pinned: p.pinned, index: index < 0 ? undefined : index, entry: entries[index] });
    }
    entries.forEach((entry, index) => {
      if (entry.id === CUSTOM) rows.push({ kind: "param", step: step.id, id: CUSTOM, pinned: false, index, entry });
    });
    return rows;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    switch (node.kind) {
      case "group": {
        const section = SECTIONS.find((x) => x.id === node.id)!;
        const item = new vscode.TreeItem(section.title, vscode.TreeItemCollapsibleState.Expanded);
        item.id = `group.${section.id}`;
        item.description = section.hint;
        item.iconPath = new vscode.ThemeIcon(section.icon, new vscode.ThemeColor(section.color));
        item.contextValue = `group.${section.id}`;
        return item;
      }
      case "spacer": {
        const item = new vscode.TreeItem("\u00a0", vscode.TreeItemCollapsibleState.None);
        item.id = `spacer.${node.n}`;
        return item;
      }
      case "preset": {
        const p = node.preset;
        const item = new vscode.TreeItem(p.name, vscode.TreeItemCollapsibleState.None);
        item.id = p.id;
        item.description = presetSummary(p);
        item.tooltip = presetTooltip(p);
        item.iconPath = new vscode.ThemeIcon("bookmark", new vscode.ThemeColor("terminal.ansiCyan"));
        item.contextValue = "preset.entry";
        item.command = { command: "bilbo.loadPreset", title: "Load preset", arguments: [node] };
        return item;
      }
      case "testrun": {
        const r = node.run;
        const item = new vscode.TreeItem(runLabel(r), vscode.TreeItemCollapsibleState.None);
        item.id = r.id;
        const where = runWhere(r);
        item.description = [where, r.pinned ? "" : ago(r.at)].filter(Boolean).join("  ·  ");
        item.tooltip = `${runDetail(r)}\n\n${r.pinned ? "Pinned. " : ""}Click to run with the current chain`;
        const icon = { test: "symbol-method", file: "file-code", folder: "folder", many: "files" }[targetKind(r)];
        item.iconPath = r.pinned ? new vscode.ThemeIcon("pinned", new vscode.ThemeColor("charts.yellow")) : new vscode.ThemeIcon(icon, new vscode.ThemeColor("charts.green"));
        item.contextValue = r.pinned ? "testrun.pinned" : "testrun.entry";
        item.command = { command: "bilbo.runTestRun", title: "Run again", arguments: [node] };
        return item;
      }
      case "history": {
        const e = node.entry;
        const item = new vscode.TreeItem(e.label, vscode.TreeItemCollapsibleState.None);
        item.id = `history.${e.at}`;
        item.description = ago(e.at);
        item.tooltip = `${e.args ? formatCommand(e.args) : e.line}\n\nClick to run again`;
        item.iconPath = new vscode.ThemeIcon("history", new vscode.ThemeColor("charts.orange"));
        item.contextValue = "history.entry";
        item.command = { command: "bilbo.runHistory", title: "Run again", arguments: [node] };
        return item;
      }
      case "custom": {
        const c = node.command;
        const item = new vscode.TreeItem(c.name, vscode.TreeItemCollapsibleState.None);
        item.id = c.id;
        item.description = c.command;
        item.tooltip = `${c.command}\n\nRuns in the ${TOOL.name} folder with the venv active.${c.builtin ? "\nBuilt in: change it in src/custom.ts." : ""}`;
        item.iconPath = new vscode.ThemeIcon(c.builtin ? "trash" : "terminal-bash", new vscode.ThemeColor(c.builtin ? "charts.red" : "charts.green"));
        item.contextValue = c.builtin ? "custom.builtin" : "custom.user";
        return item;
      }
      case "mark": {
        const item = new vscode.TreeItem(node.name);
        item.id = `mark.${node.name}`;
        item.iconPath = new vscode.ThemeIcon("tag", new vscode.ThemeColor("charts.purple"));
        item.contextValue = this.store.isCustomMark(node.name) ? "mark.custom" : "mark.builtin";
        item.checkboxState = this.store.selectedMarks.includes(node.name)
          ? vscode.TreeItemCheckboxState.Checked
          : vscode.TreeItemCheckboxState.Unchecked;
        return item;
      }
      case "step": {
        const hasChildren = this.paramRows(node.step).length > 0 || !!node.step.marks;
        const item = new vscode.TreeItem(
          node.step.label,
          hasChildren ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
        );
        item.id = `step.${node.step.id}`;
        // `.runnable` adds the inline run button; the plain `step.<id>` value is kept for other menus.
        // Tools also get ".tool", which adds the "open in new terminal" button.
        // Chained commands also get ".args" (the + button) and ".movable" (Move Up/Down), except `test`, which stays last.
        const chained = node.step.chain && node.step.section === "command";
        item.contextValue = `step.${node.step.id}${chained ? ".args" : ""}${chained && !node.step.last ? ".movable" : ""}${node.step.standalone ? ".runnable" : ""}${node.step.section === "tool" && !node.step.transfer ? ".tool" : ""}`;
        item.iconPath = new vscode.ThemeIcon(node.step.icon, new vscode.ThemeColor(node.step.color));
        if (node.step.chain) {
          const ordered = commandOrder(this.store.order);
          const order = ordered.indexOf(node.step) + 1;
          item.description = order ? `${order}. ${node.step.description}` : node.step.description;
          item.checkboxState = this.store.steps.includes(node.step.id)
            ? vscode.TreeItemCheckboxState.Checked
            : vscode.TreeItemCheckboxState.Unchecked;
        } else {
          item.description = node.step.verbatim ?? node.step.description;
          if (node.step.transfer) item.tooltip = `${node.step.description}: asks for the two paths, then runs \`${TOOL.name} ${node.step.transfer} <source> <dest>\`. Browsing the device is the "bilbo.remote.picker" setting.`;
        }
        return item;
      }
      case "param": {
        const def = paramDef(node.id)!;
        const entry = node.entry;
        const custom = node.id === CUSTOM;
        const item = new vscode.TreeItem(custom ? (entry?.value ?? "") : def.label);
        item.id = `step.${node.step}.param.${node.id}.${node.index ?? "pinned"}.${entry?.value ?? ""}`;
        item.iconPath = new vscode.ThemeIcon(def.icon, new vscode.ThemeColor(def.color));
        item.tooltip = [def.description, def.shared ? "One value for every command that has this param." : "", def.required ? "Required: you are asked for it before the command runs." : "", def.flag ? `Typed as ${def.flag}` : "", node.pinned ? "" : "Use the trash button to remove it.", def.kind === "flag" ? "" : "Click to change the value."]
          .filter(Boolean)
          .join("\n");
        if (def.kind === "flag") {
          item.description = def.flag;
          if (node.pinned) item.checkboxState = entry ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
        } else {
          item.description = entry ? (custom ? undefined : def.kind === "raw" ? entry.value : entryText(entry)) : def.required ? "required — click to set" : "none — click to add";
          item.command = { command: "bilbo.editParam", title: "Change value", arguments: [node] };
        }
        // `param.entry` gets the trash button; a pinned param is cleared by emptying it or unticking it.
        item.contextValue = node.pinned ? `param.pinned.${def.kind}` : "param.entry";
        return item;
      }
      case "run": {
        const chain = buildChain(this.store.steps, this.store.chainContext);
        const item = new vscode.TreeItem("Run");
        item.id = "run";
        item.description = chain.length ? formatCommand(chain) : "nothing enabled";
        const warnings = chainWarnings(this.store.steps, this.store.order);
        item.tooltip = chain.length ? `One chained invocation:\n${formatCommand(chain)}` : undefined;
        if (warnings.length) {
          item.description += `  ⚠ ${warnings[0]}`;
          item.tooltip = `${item.tooltip}\n\n${warnings.join("\n")}`;
        }
        item.iconPath = new vscode.ThemeIcon("play", new vscode.ThemeColor("charts.green"));
        item.command = { command: "bilbo.runPipeline", title: "Run" };
        return item;
      }
    }
  }
}
