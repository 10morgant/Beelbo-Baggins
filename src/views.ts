import * as vscode from "vscode";
import { buildChain, chainWarnings, commandOrder, formatCommand, moveStep, SECTIONS, splitArgs, STEPS, visibleSections, type Section, type Step, type StepId } from "./core";
import { TOOL } from "./constants";
import type { CustomCommand } from "./custom";
import { ago, type HistoryEntry } from "./history";
import { presetSummary, presetTooltip, type Preset } from "./presets";
import type { Store } from "./store";

export type Node =
  | { kind: "group"; id: Section }
  | { kind: "spacer"; n: number }
  | { kind: "history"; entry: HistoryEntry }
  | { kind: "preset"; preset: Preset }
  | { kind: "custom"; command: CustomCommand }
  | { kind: "mark"; name: string }
  | { kind: "step"; step: Step }
  | { kind: "release" }
  | { kind: "buildArgs" }
  | { kind: "debugOnly" }
  | { kind: "args" }
  | { kind: "stepArg"; step: StepId; index: number; text: string }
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
    if (source.length === 1 && node.kind === "step" && node.step.section === "command" && node.step.chain && node.step.id !== "test") {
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

  private pytestArgs(): string[] {
    try {
      return splitArgs(this.store.pytestArgs);
    } catch {
      return [];
    }
  }

  private sectionChildren(id: Section): Node[] {
    return [
      ...(id === "command" ? commandOrder(this.store.order) : STEPS.filter((s) => s.section === id)).map((step): Node => ({ kind: "step", step })),
      ...(id === "command" && STEPS.some((s) => s.chain && s.section === "command") ? [{ kind: "run" } as Node] : []),
      ...(id === "custom" ? this.store.customs.map((command): Node => ({ kind: "custom", command })) : []),
      ...(id === "preset" ? this.store.presets.map((preset): Node => ({ kind: "preset", preset })) : []),
      ...(id === "history" ? this.store.history.map((entry): Node => ({ kind: "history", entry })) : []),
    ];
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      // Sections are real parents; an empty row between them stands in for spacing.
      // A section with nothing in it is left out altogether.
      return visibleSections(this.store.customs.length, this.store.history.length).flatMap((id, i): Node[] => [
        ...(i > 0 ? [{ kind: "spacer", n: i } as Node] : []),
        { kind: "group", id },
      ]);
    }
    if (node.kind === "group") return this.sectionChildren(node.id);
    if (node.kind !== "step") return [];
    const extra = this.store.argsOf(node.step.id).map((text, index): Node => ({ kind: "stepArg", step: node.step.id, index, text }));
    if (node.step.id === "build") return [{ kind: "release" }, { kind: "buildArgs" }, ...extra];
    if (node.step.id === "test") {
      return [{ kind: "debugOnly" }, { kind: "args" }, ...extra, ...this.store.marks.map((name): Node => ({ kind: "mark", name }))];
    }
    return extra;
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
        const hasChildren = node.step.id === "build" || node.step.id === "test" || this.store.argsOf(node.step.id).length > 0;
        const item = new vscode.TreeItem(
          node.step.label,
          hasChildren ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
        );
        item.id = `step.${node.step.id}`;
        // `.runnable` adds the inline run button; the plain `step.<id>` value is kept for other menus.
        // Tools also get ".tool", which adds the "open in new terminal" button.
        // Chained commands also get ".args" (the + button) and ".movable" (Move Up/Down), except `test`, which stays last.
        const chained = node.step.chain && node.step.section === "command";
        item.contextValue = `step.${node.step.id}${chained ? ".args" : ""}${chained && node.step.id !== "test" ? ".movable" : ""}${node.step.standalone ? ".runnable" : ""}${node.step.section === "tool" && !node.step.transfer ? ".tool" : ""}`;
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
      case "args": {
        const item = new vscode.TreeItem("pytest args");
        item.id = "step.test.args";
        item.description = this.store.pytestArgs || "none — click to add";
        item.tooltip = `Extra arguments appended to \`${TOOL.name} ${TOOL.commands.test}\`, e.g. -k dhcp -x -v tests/knockoff_system`;
        item.iconPath = new vscode.ThemeIcon("edit", new vscode.ThemeColor("charts.yellow"));
        item.command = { command: "bilbo.editPytestArgs", title: "Edit pytest args" };
        return item;
      }
      case "stepArg": {
        const item = new vscode.TreeItem(node.text);
        item.id = `step.${node.step}.arg.${node.index}.${node.text}`;
        item.tooltip = `Appended to the ${node.step} command. Click to edit, or use the trash button to remove it.`;
        item.iconPath = new vscode.ThemeIcon("add", new vscode.ThemeColor("charts.yellow"));
        item.contextValue = "step.arg";
        item.command = { command: "bilbo.editStepArg", title: "Edit argument", arguments: [node] };
        return item;
      }
      case "buildArgs": {
        const item = new vscode.TreeItem("build args");
        item.id = "step.build.args";
        item.description = this.store.buildArgs || "none — click to add";
        item.tooltip = `Extra arguments appended to \`${TOOL.name} ${TOOL.commands.build}\` (after ${TOOL.flags.release}), e.g. -p offbrand_container`;
        item.iconPath = new vscode.ThemeIcon("edit", new vscode.ThemeColor("charts.yellow"));
        item.command = { command: "bilbo.editBuildArgs", title: "Edit build args" };
        return item;
      }
      case "debugOnly": {
        const item = new vscode.TreeItem("debug only");
        item.id = "step.test.debugOnly";
        item.description = `${TOOL.flags.debugOnly} before the rest of the arguments`;
        item.iconPath = new vscode.ThemeIcon("bug", new vscode.ThemeColor("charts.red"));
        item.checkboxState = this.store.debugOnly ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
        return item;
      }
      case "release": {
        const item = new vscode.TreeItem("release");
        item.id = "step.build.release";
        item.description = "build --release";
        item.iconPath = new vscode.ThemeIcon("rocket", new vscode.ThemeColor("charts.orange"));
        item.checkboxState = this.store.release
          ? vscode.TreeItemCheckboxState.Checked
          : vscode.TreeItemCheckboxState.Unchecked;
        return item;
      }
      case "run": {
        const chain = buildChain(this.store.steps, this.store.selectedMarks, this.store.release, this.pytestArgs(), [], this.store.extras);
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
