// ===========================================================================
// constants.ts: every value you are likely to want to change lives in this file.
// Edit, then `bun run build` (or `bun run package`) and reload the window.
//
//   0. Tool          the tool's name, its sub-commands and flags (people name their tools differently)
//   1. Layout        folder names the tool and the extension rely on
//   2. Terminal      the shared terminal's name and wait times
//   3. Marks         built-in pytest marks (you can also add more from the view)
//   4. Devices       the device picker list
//   5. Commands      the steps, their order, flags, icons and sections; default ticks
//   5b. Device files  how get/put browse the device over `bilbo telnet`
//   6. Custom        the built-in custom command ("clear folder"), the {variables} usable in commands
//   7. Device links  URLs + device -> site id map
//   8. Branch links  Jira ticket formats + Jira/Bitbucket URLs
//
// example.com is a reserved placeholder domain: replace it with your real sites.
//
// Not here: the static labels and command ids in package.json ("Bilbo", "bilbo.setDevice", ...).
// VS Code reads those before any code runs, so they can only be changed in that file.
// ===========================================================================

// --- 0. Tool ----------------------------------------------------------------

export const TOOL = {
  /** The executable (in <folder>/.venv/bin) and the word typed in the terminal. */
  name: "bilbo",
  /** Capitalised name shown in messages and the status card. */
  label: "Bilbo",
  /** Sub-commands the extension calls. Renaming one in the tool? Change it here. */
  commands: {
    setDevice: "set-device",
    getInfo: "get-info",
    build: "build",
    test: "test",
    analyse: "analyse",
    repl: "repl",
    /** Opens a shell on the device (interactive; takes no command). */
    telnet: "telnet",
    /** `get <source on the device> <local dest>` and `put <local source> <dest on the device>`. */
    get: "get",
    put: "put",
  },
  /** Flags the extension passes. */
  flags: {
    /** build: clean only. */
    clean: "-c",
    /** build: release mode. */
    release: "--release",
    /** test: everything after this goes to pytest. */
    passthrough: "--",
    /** test: pytest mark expression. */
    marks: "-m",
    /** test: put in front of the rest of the pytest arguments when the "debug only" option is ticked. */
    debugOnly: "--debug-only",
    /** analyse: read this file. */
    file: "-f",
    /** get-info: machine-readable output. */
    json: "--json",
  },
} as const;

/**
 * Where the extension gets the current device and firmware from (see toolAdapter.ts):
 *   "file"    read the status file the tool writes (fast, no process; also watched for changes)
 *   "command" run `<tool> get-info --json`
 */
export const INFO_SOURCE: "file" | "command" = "file";

// --- 1. Layout --------------------------------------------------------------

/** The virtualenv inside the tool folder. */
export const VENV_DIR_NAME = ".venv";
/** Where the tool keeps its state inside its folder. */
export const STATE_DIR_NAME = `.${TOOL.name}`;
/** The file `set-device` writes (inside STATE_DIR_NAME). */
export const STATUS_FILE_NAME = "device.yaml";
/** Where the terminal selection is saved for `analyse` (inside STATE_DIR_NAME). */
export const ANALYSE_INPUT_NAME = "analyse-input.txt";
/** The tool's test root and the folder under it that holds the test files. */
export const TESTING_DIR = "testing";
export const TESTS_DIR = "tests";

// --- 2. Terminal ------------------------------------------------------------

/** Name of the one terminal every command runs in. */
export const TERMINAL_NAME = `${TOOL.name}-ext`;
/** Milliseconds a new terminal is left alone so other extensions can finish activating the venv. */
export const TERMINAL_TIMING = { integrationWait: 4000, quiet: 1500, maxWait: 10000 };

/**
 * The status bar button (next to the device selector) that runs the current chain. Status bar items
 * can only show codicons (`$(play)`) or text, so the bee is an emoji; swap in any text or codicon.
 */
export const RUN_BUTTON_TEXT = "🐝";

/**
 * Defaults for the extension settings (users change them in VS Code's Settings UI, under
 * "Bilbo"). The keys must match `contributes.configuration` in package.json.
 */
export const SETTINGS = {
  /** How many recent runs to remember. 0 turns history off. */
  historySize: { key: "bilbo.history.maxEntries", default: 10, max: 100 },
  /** Show "run chain with -k <test>" above test definitions. */
  testCodeLens: { key: "bilbo.testCodeLens.enabled", default: true },
  /** get/put: browse the device's files with a picker (off: type the paths). */
  remotePicker: { key: "bilbo.remote.picker", default: false },
  /** Which side bar panels are shown. The keys are also used in the views' `when` clauses in package.json. */
  panels: {
    status: { key: "bilbo.panels.status", label: "Status", default: true },
    devices: { key: "bilbo.panels.devices", label: "Devices", default: true },
    commands: { key: "bilbo.panels.commands", label: "Commands", default: true },
  },
} as const;

// --- 3. Marks ---------------------------------------------------------------

export const BUILTIN_MARKS = ["smoke", "slow", "integration", "regression", "network", "hardware", "jeffers"];
// --- 4. Devices -------------------------------------------------------------

export const BUILTIN_DEVICES = ["sim-local", "system-rev-a", "system-rev-b", "sensor-board", "firmware-devkit"];

// --- 5. Commands ------------------------------------------------------------

/** What you write for a command. Everything else about it is derived (see `Step`). */
interface StepDef {
  /** Name shown in the view; also the tool command it runs unless `command` says otherwise. */
  id: string;
  description: string;
  /** Codicon name and theme colour id for the row. */
  icon: string;
  color: string;
  /** Which section the row sits in: modifier (adds flags/leading commands), command (the chain), tool (run-only; may be `verbatim`). */
  section: Section;
  /** The tool command(s) it runs. Defaults to `[id]`; modifiers default to none (flag only). */
  command?: readonly string[];
  /** Modifiers: a flag added to the test command. */
  flag?: string;
  /**
   * Tools only: a shell line run exactly as written (no tool name in front, no chain). It runs in the
   * tool folder with the venv active, like a custom command.
   */
  verbatim?: string;
  /** Tools only: asks for the two paths (see REMOTE) and then runs `<tool> get|put <source> <dest>`. */
  transfer?: "get" | "put";
}

export type Section = "modifier" | "command" | "preset" | "tool" | "custom" | "history";

export const SECTIONS: { id: Section; title: string; hint: string; icon: string; color: string }[] = [
  { id: "modifier", title: "Modifiers", hint: "start of chain + flags for test", icon: "settings-gear", color: "charts.yellow" },
  { id: "command", title: "Commands", hint: "checked commands run in this order", icon: "checklist", color: "charts.blue" },
  { id: "preset", title: "Presets", hint: "saved chain setups, click to load", icon: "bookmark", color: "terminal.ansiCyan" },
  { id: "tool", title: "Tools", hint: "run on their own, never chained", icon: "tools", color: "charts.purple" },
  { id: "custom", title: "Custom", hint: "your own shell commands", icon: "terminal-bash", color: "charts.green" },
  { id: "history", title: "History", hint: "recently run, click to run again", icon: "history", color: "charts.orange" },
];

// Order matters: it is the order steps run in. `test` must stay last because the tool hands
// everything after `test` to pytest.
const SKIP_JENKINS_FLAG = "--skip-jenkins-tests";
const SKIP_JEFF_FLAG = "--skip-my-jeffers";

const STEP_DEFS = [
  { id: "skip-jenkins", description: `${TOOL.name} skip-jenkins first, ${SKIP_JENKINS_FLAG} on test`, icon: "circle-slash", color: "charts.yellow", section: "modifier", command: ["skip-jenkins"], flag: SKIP_JENKINS_FLAG },
  { id: "skip-jeff", description: `${TOOL.name} skip-jeff first, ${SKIP_JEFF_FLAG} on test`, icon: "circle-slash", color: "charts.orange", section: "modifier", command: ["skip-jeff"], flag: SKIP_JEFF_FLAG },
  { id: "clean", description: `${TOOL.name} ${TOOL.commands.build} ${TOOL.flags.clean}`, icon: "trash", color: "charts.red", section: "command", command: [TOOL.commands.build, TOOL.flags.clean] },
  { id: "build", description: "build product artifacts", icon: "tools", color: "charts.blue", section: "command", command: [TOOL.commands.build] },
  { id: "bundle", description: "zip the built products", icon: "package", color: "charts.purple", section: "command" },
  { id: "sync", description: "sync tests to the target", icon: "sync", color: "charts.green", section: "command" },
  { id: "test", description: "run pytest (uses the checked marks)", icon: "beaker", color: "testing.iconPassed", section: "command", command: [TOOL.commands.test] },
  { id: "telnet", description: "shell on the device", icon: "terminal-linux", color: "charts.blue", section: "tool", command: [TOOL.commands.telnet] },
  { id: "get", description: "copy a file from the device", icon: "cloud-download", color: "charts.green", section: "tool", transfer: "get" },
  { id: "put", description: "copy a file to the device", icon: "cloud-upload", color: "charts.orange", section: "tool", transfer: "put" },
  { id: "git-status", description: "verbatim: git status -sb", icon: "git-branch", color: "charts.green", section: "tool", verbatim: "git status -sb" },
  // { id: "repl", description: "interactive shell (runs in the terminal)", icon: "terminal", color: "charts.blue", section: "tool", command: [TOOL.commands.repl] },
] as const satisfies readonly StepDef[];

/** Every command id, derived from STEP_DEFS: add a command there and this updates itself. */
export type StepId = (typeof STEP_DEFS)[number]["id"];

export interface Step {
  id: StepId;
  /** Same as id. */
  label: string;
  description: string;
  icon: string;
  color: string;
  section: Section;
  command?: readonly string[];
  flag?: string;
  verbatim?: string;
  transfer?: "get" | "put";
  /** Has a checkbox and takes part in the chain (everything except tools). */
  chain: boolean;
  /** Has a run button: tools and commands always; modifiers only if they have a command of their own. */
  standalone: boolean;
}

export const STEPS: Step[] = STEP_DEFS.map((d: StepDef) => ({
  ...d,
  id: d.id as StepId,
  label: d.id,
  chain: d.section !== "tool",
  standalone: d.section !== "modifier" || !!d.command,
}));

export const DEFAULT_STEPS: StepId[] = ["build", "sync", "test"];

// --- 5b. Device file system (get / put pickers) -----------------------------

/**
 * How the extension looks around on the device. The only way in is a `bilbo telnet` session: it is
 * started, the extension waits for the prompt, then types these commands and reads what comes back.
 * Change them to match the device's shell (e.g. busybox).
 */
export const REMOTE = {
  /** Where the browser starts. */
  pwd: "pwd",
  /** List one folder, one name per line, folders ending in `/`. `{dir}` is the quoted path. Exit code 1 (e.g. a broken link) is fine. */
  list: "ls -1Ap -L -- {dir} 2>/dev/null || [ $? -eq 1 ]",
  /** Typed to end the session. */
  exit: "exit",
  /** What a shell prompt looks like at the end of the last line. */
  prompt: /[$#>%]\s?$/,
  /** Start of the lines that bracket each command's output (never typed literally, so the echo can't be mistaken for them). */
  marker: "__BILBO",
  /** Milliseconds: silence before the prompt is looked for; waits for the prompt, for one command, and for the session to close. */
  timing: { quiet: 400, prompt: 20000, command: 15000, close: 2000 },
} as const;

// --- 6. Custom --------------------------------------------------------------

/** The folder the built-in "clear folder" custom command empties (the folder itself is kept). `~` is your home folder. */
export const CLEAR_FOLDER_PATH = "~/.ssh/sockets";
/** Ask before clearing it? (Off: it runs straight away.) */
export const CLEAR_FOLDER_CONFIRM = false;
/** How that command is named in the Custom section. */
export const CLEAR_FOLDER_NAME = "clear folder";

/**
 * Variables that can be written as `{name}` in custom commands, verbatim tools and the extra
 * pytest/build arguments. They are replaced with the current value when the command runs.
 */
export const VARIABLES = {
  device: "the current device",
  firmware: "the current firmware",
  branch: "the current git branch",
  ticket: "the Jira ticket in the branch name",
  folder: "the bilbo folder",
} as const;

// --- 7. Device links --------------------------------------------------------

/** Page listing every device. */
export const ALL_DEVICES_URL = "https://example.com/devices";

/** Page for one device; `{id}` is replaced with the device's id from DEVICE_IDS below. */
export const DEVICE_URL_TEMPLATE = "https://example.com/devices/{id}";

/**
 * Device name (as the tool reports it) -> id used by the device site. The tool does not know these ids, so they live here.
 * Add a line per device, e.g. "sensor-board": "12345" opens https://example.com/devices/12345.
 */
export const DEVICE_IDS: Record<string, string> = {
  "sim-local": "10001",
  "system-rev-a": "10002",
  "system-rev-b": "10003",
  "sensor-board": "12345",
  "firmware-devkit": "10005",
};

// --- 8. Branch links --------------------------------------------------------

export interface TicketFormat {
  name: string;
  example: string;
  pattern: RegExp;
}

/**
 * The branch name formats that contain a Jira ticket. Tried in order, the first match wins, and
 * capture group 1 must be the ticket key (it is upper-cased). Replace these with your real ones.
 */
export const TICKET_FORMATS: TicketFormat[] = [
  { name: "key first", example: "ABC-123-add-thing", pattern: /^([A-Z][A-Z0-9]+-\d+)(?=$|[-_/])/i },
  { name: "type prefix", example: "feature/ABC-123-add-thing", pattern: /^(?:feature|bugfix|hotfix|release|fix|chore)\/([A-Z][A-Z0-9]+-\d+)(?=$|[-_/])/i },
  { name: "anywhere after a separator", example: "tim/ABC-123/add-thing", pattern: /[/_-]([A-Z][A-Z0-9]+-\d+)(?=$|[-_/])/i },
];

/** `{key}` is the ticket key, e.g. ABC-123. */
export const JIRA_TICKET_URL = "https://jira.example.com/browse/{key}";

/** `{branch}` is the URL-encoded branch name. Bitbucket Data Center style; change to match your server. */
export const BITBUCKET_BRANCH_URL = "https://bitbucket.example.com/projects/PROJ/repos/REPO/browse?at=refs%2Fheads%2F{branch}";

/** Pull requests for the branch (the filter is a best guess: check it against your Bitbucket). */
export const BITBUCKET_PR_URL = "https://bitbucket.example.com/projects/PROJ/repos/REPO/pull-requests?state=ALL&filterText={branch}";
