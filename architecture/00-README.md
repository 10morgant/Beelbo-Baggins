# Architecture guide: how Bilbo is built, and how to rebuild it by hand

This folder explains the whole project well enough that you could delete it and write it again from
an empty directory, without copying code. It assumes **you know programming but nothing about VS
Code extensions**. Every VS Code idea is explained the first time it is used, with a link to the
official documentation.

The project has two parts that work together:

| Folder | What it is | Language |
| --- | --- | --- |
| `bb/` (separate git repo) | **bilbo**, a small command line tool: set a device, build, sync, bundle, run tests, analyse text, open a shell on a device | Python |
| `vscode/` (this repo) | **Bilbo for VS Code**, an extension that drives bilbo from a side bar, status bar, menus and CodeLens | TypeScript |

## How to read this guide

Read in order the first time. Each chapter ends with the files it covers, so you can open the real
code next to the explanation. The chapters build on each other.

| # | Chapter | You will learn |
| --- | --- | --- |
| 01 | [The big picture](01-big-picture.md) | What the system does, the data flow, and the design rules that shape every decision |
| 02 | [The bilbo CLI](02-the-bilbo-cli.md) | The Python tool: click command chains, the status file, the stand-in device |
| 03 | [VS Code extension concepts](03-vscode-concepts.md) | What an extension is, the manifest, activation, commands, disposables, settings |
| 04 | [Project setup](04-project-setup.md) | `package.json`, `tsconfig.json`, bundling with bun, packaging with vsce, running it (F5) |
| 05 | [The rebuild roadmap](05-rebuild-roadmap.md) | The order to build things in, with a check after each step |
| 06 | [constants.ts](06-constants-design.md) | Why everything editable is data in one file, and the TypeScript tricks that make it safe |
| 07 | [Commands and chains](07-commands-and-chains.md) | How ticked commands become one `bilbo ...` line; ordering; quoting |
| 08 | [Params](08-params.md) | Optional/required/positional/shared arguments and how they are stored and rendered |
| 09 | [Tree views](09-tree-views.md) | The side bar tree: providers, items, menus, checkboxes, drag and drop |
| 10 | [State, settings and watching files](10-state-settings-watchers.md) | `globalState`, the Store class, migrations, settings, context keys, file watchers |
| 11 | [Terminals](11-terminals.md) | Why a real terminal, shell integration, the terminal pool and busy detection |
| 12 | [The webview status card](12-webview-status-card.md) | Webviews, CSP, messaging, and why the page can only send command names |
| 13 | [Status bar and hover cards](13-status-bar-and-hover.md) | Status bar items and trusted Markdown tooltips |
| 14 | [Inputs and pickers](14-inputs-and-pickers.md) | Input boxes, quick picks, dialogs, progress, and keeping UI testable |
| 15 | [History, custom commands, presets, test runs](15-history-presets-test-runs.md) | The four "remembered list" features and the pattern they share |
| 16 | [Test files, menus and CodeLens](16-test-files-and-codelens.md) | Finding tests, context keys for menus, CodeLens, analysing terminal text |
| 17 | [Browsing the device (telnet, get, put)](17-device-files-telnet.md) | Driving an interactive shell from code and parsing its output |
| 18 | [Variables and links](18-variables-and-links.md) | `{device}`-style variables, Jira/Bitbucket/device links, reading the status file |
| 19 | [Testing](19-testing.md) | What is tested and how, mocking VS Code, live tests, the "pure module" rule |
| 20 | [Recipes](20-recipes.md) | Step by step: add a command, a param, a setting, a button, a variable... |
| 21 | [Gotchas and glossary](21-gotchas-and-glossary.md) | Everything that bit us, plus a glossary and a link index |

## The three ideas to hold on to

1. **Data, not code, describes the product.** Commands, their options, devices, links, and settings
   defaults are plain data in `src/constants.ts`. Other files only contain logic that reads that
   data. ([chapter 06](06-constants-design.md))
2. **Keep logic out of `vscode`.** Most of the code never imports the `vscode` module, so it can be
   unit-tested in milliseconds. The few files that do import it are thin adapters.
   ([chapter 19](19-testing.md))
3. **Everything ticked becomes one command line.** The extension's real job is to turn a pile of UI
   state (ticks, params, order, marks) into a single `bilbo build -p x sync test -- -k foo` string
   and type it into a terminal. ([chapter 07](07-commands-and-chains.md))

## Source map

```
bb/                                   the Python tool (own git repo)
  pyproject.toml                      project + pytest config
  src/bilbo/cli.py                    all commands (click)
  src/bilbo/remote.py                 the device stand-in (docker / local)
  src/bilbo/repl.py, analyse.py       interactive shell, text triage
  testing/tests/...                   a fake product test-suite for bilbo to run
  tests/                              tests of bilbo itself

vscode/                               the extension (this repo)
  package.json                        the MANIFEST: views, commands, menus, settings
  src/extension.ts                    activate(): wires everything together
  src/constants.ts                    all editable values (data)
  src/core.ts                         chain building, ordering, quoting, test-file helpers (pure)
  src/params.ts, argv.ts              optional arguments (pure)
  src/store.ts                        persistent state (uses vscode.Memento)
  src/views.ts                        the commands tree + drag and drop
  src/devicesView.ts                  the Devices tree
  src/deviceView.ts, deviceCard.ts    the Status webview + its HTML (pure)
  src/statusTooltip.ts                the status bar hover card (pure)
  src/terminal.ts                     terminal pool, shell integration
  src/history.ts, custom.ts           history list, custom commands (pure)
  src/presets.ts, testHistory.ts      presets, remembered test runs (pure)
  src/variables.ts                    {device}-style variables (pure)
  src/remote.ts                       drives `bilbo telnet` (pure)
  src/transferFlow.ts, transfer.ts    get/put dialogue (pure) + its vscode adapter
  src/toolAdapter.ts, runner.ts       how we talk to bilbo about the device; process helpers
  src/branchLinks.ts, deviceLinks.ts  link building (pure)
  src/testLens.ts                     CodeLens "Run ... -k test_name"
  test/                               bun tests (one file per module, roughly)
  architecture/                       this guide
```

Older, shorter docs also exist: [`../README.md`](../README.md) (for users) and
[`../DEVELOP.md`](../DEVELOP.md) (quick developer notes). This guide is the long version.

## Conventions used in these chapters

- `> **Concept: ...**` boxes explain a VS Code or TypeScript idea the first time it matters.
- Code blocks are copied or lightly shortened from the real source. They name the file.
- "Docs" links go to the official site. The sample repository
  [microsoft/vscode-extension-samples](https://github.com/microsoft/vscode-extension-samples) is
  the best place to see tiny runnable examples of each API; chapters name the matching sample.
- Linux shells only (bash, zsh, fish). There is no Windows code on purpose.
