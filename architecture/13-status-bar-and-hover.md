# 13 · Status bar items and the hover card

> Files: `src/statusTooltip.ts` (pure: builds the Markdown), `src/extension.ts` (`refreshDevice`,
> the two status bar items). Tests: `test/statusTooltip.test.ts`. Sample:
> [statusbar-sample](https://github.com/microsoft/vscode-extension-samples/tree/main/statusbar-sample).
> UX guidance: https://code.visualstudio.com/api/ux-guidelines/status-bar

## Status bar items

The status bar is the strip at the bottom of the window. Items are created in code, not declared in
the manifest:

```ts
const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
status.command = "bilbo.setDevice";          // clicking runs this command
status.text = "$(chip) sensor-board · fw GREAT_ESCAPE";
status.show();                               // items are hidden until shown

const runButton = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
runButton.text = RUN_BUTTON_TEXT;            // "🐝"
runButton.command = "bilbo.runPipeline";
runButton.show();
```

- **Alignment + priority** place the item: higher priority is further left. The run button has
  priority 99 so it sits just right of the device item (100).
- **`text`** may contain codicons with `$(name)`: `$(chip)`. It can only be text or codicons, **not an
  image file**, which is why the run button is an emoji constant instead of the bee SVG.
- **`command`** is a command id (a string). The status bar item is a button.
- Items are Disposables; they're pushed into `context.subscriptions`.

The device item's text is recomputed in `refreshDevice()`; `status.command` flips between
`bilbo.setFolder` (no folder yet) and `bilbo.setDevice`.

### The run button's tooltip

`runButton.tooltip = runButtonTooltip(chain, chainWarnings(...))`, a plain string: the exact command
the chain will type, plus warnings. It is recomputed whenever the commands tree refreshes
(`panel.onDidChangeTreeData(updateRunButton)`): the tooltip is a live preview of what pressing it will
do.

## The rich hover card

`status.tooltip` can be a plain string (multi-line plain text) or a **`MarkdownString`**, which is
formatted text with links. The device item shows a "card" on hover: device, firmware, branch, ticket,
folder, and clickable links.

```ts
const tooltip = new vscode.MarkdownString(statusTooltip(card), /* supportThemeIcons */ true);
tooltip.isTrusted = { enabledCommands: [...STATUS_COMMANDS] };
status.tooltip = tooltip;
```

Three concepts:

1. **Markdown content.** Headings (`###`), bold, code spans, horizontal rules (`---`), links.
   Paragraph breaks need a blank line (`"\n\n"`). Within a line, `&nbsp;·&nbsp;` makes a spaced
   separator.
2. **Theme icons in Markdown.** With `supportThemeIcons = true` (the second constructor argument),
   `$(git-branch)` renders as an icon.
3. **Command links and trust.** A Markdown link `[Change device](command:bilbo.setDevice)` runs that
   command when clicked: but **only if the string is trusted**. `isTrusted = true` would allow any
   command (dangerous if the text ever included untrusted content, such as a git branch name!).
   Instead `isTrusted = { enabledCommands: [...] }` trusts **only the listed command ids**. Our list
   is `STATUS_COMMANDS` (`setDevice`, `setFolder`, `refresh`, `openAllDevices`, `openThisDevice`,
   `openJira`, `openBitbucketBranch`, `openBitbucketPr`), and a test checks that every `command:` link in
   the generated Markdown is in that list.

Docs: https://code.visualstudio.com/api/references/vscode-api#MarkdownString

### Building the Markdown (`statusTooltip(card)`)

```ts
export function statusTooltip(s: CardState): string {
  if (!s.folderSet) return ["### $(chip) Bilbo", "No Bilbo folder chosen yet.", link("$(folder-opened) Choose folder", "bilbo.setFolder")].join("\n\n");
  const lines = [
    `### $(${TONE_ICON[cardTone(s)]}) ${s.device ? code(s.device) : "No device chosen"}`,   // pass-filled / warning / ...
    s.device ? `**Firmware** ${firmwareKnown ? code(s.firmware!) : "_unknown_"}` : "",
    [s.branch ? `$(git-branch) ${code(s.branch)}` : "", s.ticket ? `$(tag) ${code(s.ticket)}` : ""].filter(Boolean).join(" &nbsp;·&nbsp; "),
    s.folder ? `$(folder) ${code(s.folder)}` : "",
  ].filter(Boolean);
  const links = [ s.links?.all ? link("All devices", "bilbo.openAllDevices") : "", ... ].filter(Boolean);   // only applicable ones
  return [ lines.join("\n\n"),
           ...(links.length ? [`$(link-external) ${links.join(" &nbsp;·&nbsp; ")}`] : []),
           `${link(s.device ? "$(arrow-swap) Change device" : "$(chip) Choose device", "bilbo.setDevice")} &nbsp;·&nbsp; ${link("$(refresh) Refresh", "bilbo.refresh")}`,
         ].join("\n\n---\n\n");
}
```

Details worth copying:

- **It takes the same `CardState` the webview uses.** One state object, two views (webview card and
  hover card). `refreshDevice` builds it once and gives it to both.
- **Pure function returning a string**, tested without VS Code: all links present when everything is
  set; links with nothing to open are *omitted* (not rendered disabled, unlike the webview: a hover is
  too small to explain why); no-device/unknown-firmware/no-folder states; only trusted commands; a
  backtick in a branch name can't break out of a code span (`code()` replaces `` ` `` with `'`).
- **Values go inside code spans** (`` `value` ``), which also neutralises most Markdown syntax a
  branch name might contain.

## Rebuild checklist

1. Create a status bar item that shows static text and runs a command.
2. Drive its text from `refreshDevice`.
3. Add a string tooltip, then switch to `MarkdownString`; add `isTrusted: { enabledCommands }` and a
   `command:` link; click it.
4. Extract the Markdown into a pure function; write the tests listed above.
5. Reuse the `CardState` from the webview so both stay consistent.
