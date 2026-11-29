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
- a **Change device** button that offers a list (and lets you add your own), and a ⟳ **refresh** button for when the device or branch was changed from the command line

### Commands view
Tick the commands you want and run them as one chain, in a fixed, sensible order:
- **Modifiers**: `skip-jenkins` and `skip-jeff` change how the tests run (they add flags to `test`; `skip-jenkins` also runs first).
- **Commands**: `clean`, `build` (with a `release` option), `bundle`, `sync` and `test`.
- Under `test`: tick **pytest marks** (built-in ones, plus any you add) and type **extra pytest arguments**. Each of these is independent, so you can tick a single mark or build without release.
- The **Run** row shows the exact command that will run. Warns instead of running a chain that is certain to fail.
- Hover a command and press ▶ to run **just that one**. The **clear** button unticks everything.
- 🐝 in the status bar, next to the device selector, runs the current chain from anywhere.

### Run test files
Right-click one or more test files **or folders** under `testing/tests` (in the Explorer or an editor), or press the bee in the title bar of an open test file. It runs your ticked commands with those files added.

### Custom commands
Save your own shell commands (name + one line) in the **Custom** section, then run, edit or delete them later. They run in the bilbo folder with its virtualenv active. One is built in: **clear folder** empties a fixed folder (after asking, and keeping the folder itself).

### Analyse terminal output
Select text in any terminal, right-click, **Analyse Selection with Bilbo**. bilbo summarises it: pytest result, failed tests, exceptions, file references and ticket keys.

### One terminal for everything
Everything runs in a single terminal called `bilbo-ext`, in a real shell, so output keeps its colour and you can Ctrl+C a run. Each run first activates the virtualenv and moves to the bilbo folder.

### Also in the Command Palette
Everything above is available under **Bilbo:** (for example *Set Bilbo Folder…*, *Set Device…*, *Run Enabled Commands*, *Open Bilbo REPL*, *Refresh Device and Branch*).

## Getting started

**You need:** VS Code 1.93 or newer, a Linux shell (bash, zsh, fish or sh), and a folder containing the bilbo tool with a virtualenv at `.venv` (in that folder run `uv sync`). Git is optional and only used for the branch and ticket.

1. **Install** the `.vsix`: Extensions view → `…` → *Install from VSIX…*, or `code --install-extension bilbo-vscode-<version>.vsix`. Reload the window.
2. **Open the bee** icon in the activity bar.
3. **Set the folder**: press *Set Bilbo folder* in the Status card and choose the folder that contains bilbo's `.venv`. You only do this once; it is remembered.
4. **Choose a device** with *Choose device*.
5. **Tick the commands** you want under Commands (and any marks under `test`), then press **Run**, or the 🐝 at the bottom.
6. **Try a test file**: right-click one under `testing/tests` and pick *Run with Bilbo*.

### Before the links work
The device and Jira/Bitbucket links point at `example.com` placeholders, and the device → site id list is made up. Until those are replaced with your real sites (in the source, see `DEVELOP.md`), the links open placeholder pages. Everything else works without any setup.

## Good to know
- bilbo's own commands are `set-device`, `get-info`, `build`, `sync`, `bundle`, `test`, `analyse`, `skip-jenkins` and `repl`. You can run them by hand in any terminal too, and the card follows the changes.
- Because there is one shared terminal, wait for a run to finish (or Ctrl+C it) before starting another. If you open the bilbo REPL in it, type `quit` before using the view again.
- For changing names, URLs, devices, marks or adding commands, or for how it works inside, see `DEVELOP.md` in the source folder.
