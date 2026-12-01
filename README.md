# Bilbo for VS Code

A small extension that puts the commands of my personal command-line tool, **bilbo**, one click away.

## Why this exists

I wanted to play around with building VS Code extensions, and I wanted some help when running commands on my personal projects: picking the device I'm testing against, chaining `build` / `sync` / `test`, running one test file without retyping paths, jumping to the Jira ticket for the branch I'm on. This is that.

It is built to work **offline**: it has no runtime dependencies and never talks to the network. It only runs `bilbo` (a Python tool in a local virtualenv) in a terminal and opens links in your browser when you click them.

## What it can do

### Status card
A card at the top of the Bilbo side bar, plus a status bar item, showing:
- the **device** under test and its **firmware** (green when both are known, amber when the firmware is unknown, blue when no device is chosen)
- the current **git branch** and the **Jira ticket** found in its name
- the **folder** bilbo lives in
- links: **All devices** and **This device**, and **Ticket**, **Branch** and **PR** (Jira and Bitbucket)
- a **Change device** button that offers a list (and lets you add your own); while the device changes the card shows a spinner and a placeholder for the firmware, and a ⟳ **refresh** button for when the device or branch was changed from the command line

Hovering the device in the **status bar** shows the same information as a card: device, firmware, branch, ticket and folder, the links that apply (a link with nothing to open is left out), and **Change device** and **Refresh** buttons.

### Commands view
Tick the commands you want and run them as one chain, in a fixed, sensible order:
- **Modifiers**: `skip-jenkins` and `skip-jeff` change how the tests run: each runs its own bilbo command first and adds a flag to `test`. Ticked modifiers also run first when you change the device, in the same call, so the device is set with them already applied.
- **Commands**: `set-device` (asks which device each time it runs, and can take an optional firmware), `clean`, `build`, `bundle`, `sync` and `test`.
- Under `build`: **release**, shown by default. Under `test`: **debug only** (puts `--debug-only` in front of the rest) and **pytest args**, also shown by default, then the **pytest marks** (built-in ones, plus any you add). Each is independent, so you can tick a single mark or build without release. Every other option a command takes is hidden until you add it (see Arguments below).
- The **Run** row shows the exact command that will run. Warns instead of running a chain that is certain to fail.
- Hover a command and press ▶ to run **just that one**. The **clear** button unticks everything.
- 🐝 in the status bar, next to the device selector, runs the current chain from anywhere.

### Devices list
A **Devices** view in the Bilbo side bar lists every device (the built-in ones and any you added), marks the current one, and has a button on each to open that device's page in your browser.

### History
A **History** section in the commands view remembers recently run chains and commands (including custom ones). Click an entry to run it again; the button on the heading clears it. The save button on an entry turns it into a custom command (you can edit the name and the line first). History keeps what actually ran, so any variables (see below) are already filled in. How many are kept is a setting (see below).

### Presets
The **Presets** section saves the whole chain setup so you can switch between them: the ticked commands and modifiers, their run order, marks, and every argument (flags and values) added to a command. Press **+** on the Presets heading to save the current setup under a name, click a preset to load it, use the save button on a row to replace it with the current setup, the trash button to delete it, or right-click → **Rename**. Marks that have since been removed are skipped (you're told which). Presets are stored in VS Code, not in a file.

### Arguments (optional flags and values)
Most commands have options you rarely need, so they are hidden. Hover a command (clean, build, bundle, sync, test) and press **+**: you get the list of options that command takes (for example `product`, `keyword`, `stop at first failure`), plus **Custom argument…** for anything else, typed as you would on the command line. Picking one that needs a value asks for it; the value is checked, **remembered** (so adding the option again suggests it), and shown as a row under the command that is part of the chain. Click a row to change its value, or press its trash button to remove it. A flag (like `stop at first failure`) has no value.
- Some options **ask every time** the command runs, suggesting the last value.
- Some options are **shared**: one value for every command that has them (for example `product` is the same for build, sync and bundle). Changing it on one command changes it on all; you still choose which commands get it.
- A few options are **pinned**, so they are always visible (release, debug only, pytest args). A pinned flag is a checkbox; a pinned value is a row you click to set (empty it to clear).
- A few options are **required**: always shown, and if they have no value when the command runs you are asked for one (the run is cancelled if you don't give it). Combined with *ask every time*, that is for a value that is different on every run. An option can also be **positional**: just the value, with no flag in front.
- Variables work in values (see Custom commands); the dialog lists them in one line and the ⓘ button in its title bar shows each with what it is, one per line.
Which options a command takes, how they are asked for and what is pinned is all declared in `src/constants.ts` (see `DEVELOP.md`).

### Change the order commands run in
Drag a command onto another to run it just before that one (drop on `test`, or on the Commands heading, to make it the last one before `test`). Or right-click a command → **Move Up / Move Down**; right-click the **Commands** heading → **Reset Command Order**. `test` can't be moved and always runs last, because bilbo hands everything after `test` to pytest. Modifiers always run first. The numbers in the list and the Run row show the new order, and you get a warning for orders that make little sense (bundle before build, clean after build).

### Test runs
Every test file, folder or single test you run (from the Explorer, the editor, or the **Run chain -k** link) is remembered in a **Test runs** section, which appears once there is something in it. Click an entry to run your current chain on it again. Single tests are remembered with their file. The pin button keeps an entry at the top and out of the automatic clean-up, the trash button deletes it, and the button on the heading clears everything that isn't pinned. Running the same target again moves it to the top and keeps its pin. If a file or folder has since been deleted you are told instead of running. How many unpinned entries are kept is a setting (see below).

### Run test files
Right-click one or more test files **or folders** under `testing/tests` (in the Explorer or an editor), or press the bee in the title bar of an open test file. It runs your ticked commands with those files added.

### Run one test from the editor
Above each test function in a test file there is a **Run Bilbo chain -k test_name** link. It runs your ticked commands with just that test (the file and `-k <name>`). Can be switched off in settings.

### Tools
Some entries in the **Tools** section are *verbatim*: they run exactly the line written, with no `bilbo` in front (for example `git status -sb`), in the bilbo folder with the virtualenv active. Hover and press ▶ to run it in the shared terminal, or the terminal button to open it in a **new terminal** of its own.

### Custom commands
Save your own shell commands (name + one line) in the **Custom** section, then run, edit or delete them later. They run in the bilbo folder with its virtualenv active. One is built in: **clear folder** empties `~/.ssh/sockets` straight away (no prompt), keeping the folder itself.

**Variables.** Write `{device}`, `{firmware}`, `{branch}`, `{ticket}` or `{folder}` in a custom command, a verbatim tool, or the extra pytest/build arguments, and they are replaced with the current value when it runs, e.g. `echo {device} {firmware}`. If a value isn't known (no device chosen yet) or has characters that aren't safe in a shell line (some branch names), nothing runs and you are told why. Other `{words}` are left as written.

### Device shell and file transfer (telnet, get, put)
Three entries in the **Tools** section work with the device through bilbo:
- **telnet** opens `bilbo telnet` (a shell on the device) in the shared terminal; the terminal button opens it in a terminal of its own. Type `exit` to leave.
- **get** asks for a path on the device and then where to save it, and runs `bilbo get <source> <dest>`.
- **put** asks for a local file and then where to put it on the device, and runs `bilbo put <source> <dest>`.

By default you type both paths (get suggests a local path in the bilbo folder; put suggests the file open in the editor). Turn on `bilbo.remote.picker` (Settings → Extensions → Bilbo) to browse the device instead: the extension connects with `bilbo telnet`, waits for the prompt, lists folders by typing commands there, and disconnects before the copy runs. Local paths then use the normal file dialogs, and put chooses a destination folder (the file keeps its name). **Type a path…** is always in the list, and if the device can't be browsed you are asked to type the path. The copy itself shows up in the terminal and in History. For now the device is a docker container (see `bb/README.md`).

### Analyse terminal output
Select text in any terminal, right-click, **Analyse Selection with Bilbo**. bilbo summarises it: pytest result, failed tests, exceptions, file references and ticket keys.

### Terminals of their own: telnet and ssh
**Bilbo: telnet** and **Bilbo: ssh** are entries in the terminal dropdown (the ▾ next to the **+** in the terminal panel), and Command Palette commands (*Bilbo: Open telnet Terminal*, *Open ssh Terminal*). Each opens a terminal of its own, in the bilbo folder with the virtualenv active, running `bilbo telnet` / `bilbo ssh`. Ticked modifiers (for example `skip-jenkins`) are chained in front, as they are for **Choose device**. The terminal closes when you leave the session (`exit`). They don't use the `bilbo-ext` terminals, so they are never reused or typed into. VS Code has no separate section for an extension's entries; they are listed by name with the other profiles. Which tools get one is declared in `src/constants.ts` (see `DEVELOP.md`).

### Terminals
Runs happen in a terminal called `bilbo-ext`, in a real shell, so output keeps its colour and you can Ctrl+C a run. Each run first activates the virtualenv and moves to the bilbo folder. A command is never typed into a terminal that is still running something: if `bilbo-ext` is busy, the run goes to a free `bilbo-ext` terminal, or opens `bilbo-ext (2)`, `(3)`, ... when all are busy. Once a run has finished its terminal is used again. The setting `bilbo.terminal.mode` can instead open a new terminal for every run. Whether a terminal is busy comes from VS Code's shell integration (it also notices commands you typed yourself); without it, a terminal counts as free a few seconds after the command was sent.

### Also in the Command Palette
Everything above is available under **Bilbo:** (for example *Set Bilbo Folder…*, *Set Device…*, *Run Enabled Commands*, *Open Bilbo REPL*, *Refresh Device and Branch*).

## Getting started

**You need:** VS Code 1.93 or newer, a Linux shell (bash, zsh, fish or sh), and a folder containing the bilbo tool with a virtualenv at `.venv` (in that folder run `uv sync`). Git is optional and only used for the branch and ticket.

1. **Install** the `.vsix`: Extensions view → `…` → *Install from VSIX…*, or `code --install-extension bilbo-vscode-<version>.vsix`. Reload the window.
2. **Open the bee** icon in the activity bar.
3. **Set the folder**: press *Set Bilbo folder* in the Status card and choose the folder that contains bilbo's `.venv`. You only do this once; it is remembered.
4. **Choose a device** with *Choose device*. The `set-device` command runs in the Bilbo terminal so you can see its output, and the Status card updates when it finishes.
5. **Tick the commands** you want under Commands (and any marks under `test`), then press **Run**, or the 🐝 at the bottom.
6. **Try a test file**: right-click one under `testing/tests` and pick *Run with Bilbo*.

### Settings
Under **Settings → Extensions → Bilbo**:
- `bilbo.history.maxEntries`: how many recent runs to remember (default 10, `0` turns history off)
- `bilbo.panels.status`, `bilbo.panels.devices`, `bilbo.panels.commands`: show or hide each panel in the Bilbo side bar (all on by default). You can also use **Choose Panels…** in the `…` menu of any Bilbo panel, or from the Command Palette.
- `bilbo.terminal.mode`: `reuse` (default: use a terminal that has finished, open another only when all are busy) or `new` (a new terminal for every run)
- `bilbo.remote.picker`: browse the device's files when using the **get** and **put** tools (default off: you type the paths)
- `bilbo.testHistory.maxEntries`: how many recently run test files, folders and tests to remember besides the pinned ones (default 10, `0` keeps only pinned)
- `bilbo.testCodeLens.enabled`: show the run link above test functions (default on)

### Before the links work
The device and Jira/Bitbucket links point at `example.com` placeholders, and the device → site id list is made up. Until those are replaced with your real sites (in the source, see `DEVELOP.md`), the links open placeholder pages. Everything else works without any setup.

## Good to know
- bilbo's own commands are `set-device`, `get-info`, `build`, `sync`, `bundle`, `test`, `analyse`, `skip-jenkins`, `telnet`, `get`, `put` and `repl`. You can run them by hand in any terminal too, and the card follows the changes.
- A bilbo REPL or `telnet` session keeps its terminal busy until you leave it (`quit` / `exit`), so other runs use another terminal meanwhile.
- For changing names, URLs, devices, marks or adding commands, or for how it works inside, see `DEVELOP.md` in the source folder.
