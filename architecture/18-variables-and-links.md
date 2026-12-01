# 18 · Variables, links and talking to bilbo about the device

> Files: `src/variables.ts`, `src/branchLinks.ts`, `src/deviceLinks.ts`, `src/toolAdapter.ts`,
> `src/runner.ts`, `src/constants.ts` (`VARIABLES`, `TICKET_FORMATS`, URL templates, `DEVICE_IDS`),
> `src/extension.ts` (`expand`, `openLink`). Tests: `test/variables.test.ts`,
> `test/branchLinks.test.ts`, `test/deviceLinks.test.ts`, `test/toolAdapter.test.ts`,
> `test/runner.test.ts`.

## Variables: `{device}`, `{firmware}`, `{branch}`, `{ticket}`, `{folder}`

Custom commands, verbatim tools and every param value may contain placeholders that are replaced
with the **current** value when the command runs: `echo {device} {firmware}`, or a `-k` value of
`{ticket}`.

The list is data:

```ts
export const VARIABLES = { device: "the current device", firmware: "the current firmware",
  branch: "the current git branch", ticket: "the Jira ticket in the branch name", folder: "the bilbo folder" } as const;
```

### `expandVariables(text, values)` (pure)

```ts
const SAFE_VALUE = /^[\w@%+=:,./-]+$/;
text.replace(/\{(\w+)\}/g, (match, name) => {
  if (!Object.hasOwn(VARIABLES, name)) return match;          // unknown {words} (and shell {a,b}) are left alone
  const value = values[name];
  if (!value) { error ??= `{${name}} has no value right now (...)`; return match; }
  if (!SAFE_VALUE.test(value)) { error ??= `{${name}} is "${value}", which has characters that are not safe...`; return match; }
  return value;
});
return { text: out, error };
```

Design decisions:

- **Unset = refuse to run**, with the variable named. Running `echo ` with an empty device would be
  worse than stopping.
- **Unsafe = refuse, not quote.** The value is inserted **unquoted** because the user may have put the
  placeholder inside their own quotes (`"{branch}"`); quoting would double-quote. So any value with
  shell-special characters (`$`, `;`, backticks, spaces, `(`...) is rejected. Branch names *can*
  contain such characters, which makes this a real injection vector in a naive implementation.
- `${HOME}` and `{a,b}` pass through untouched (only known names are replaced).

`variableHelp()` is the one-line list for prompts, `variableLines()` the one-per-line list for the
tooltip ([chapter 14](14-inputs-and-pickers.md)).

### Where it is applied (`extension.ts`)

```ts
function expand(text: string): string | undefined {
  const { text: out, error } = expandVariables(text, { device, firmware, branch, ticket: ticketFromBranch(branch), folder: store.folder });
  if (error) vscode.window.showErrorMessage(`Not running: ${error}`);
  return error ? undefined : out;
}
```

The values come from the closure variables kept up to date by `refreshDevice()`. Used in `runCustom`,
verbatim tools in `runStep`, and `prepareContext` for param values (`mapValues(used, expand)`). History
records the **expanded** line.

## Links

### Branch → ticket → Jira / Bitbucket (`branchLinks.ts`)

```ts
TICKET_FORMATS: { name, example, pattern }[]   // tried in order, first match wins; group 1 must be the ticket key
// key first:  /^([A-Z][A-Z0-9]+-\d+)(?=$|[-_/])/i      "ABC-123-add-thing"
// type prefix: /^(?:feature|bugfix|hotfix|release|fix|chore)\/([A-Z][A-Z0-9]+-\d+)(?=$|[-_/])/i
// anywhere after a separator: /[/_-]([A-Z][A-Z0-9]+-\d+)(?=$|[-_/])/i
```

`ticketFromBranch(branch)` returns the upper-cased key or `undefined`. `branchLinks({ branch, ticket })`
fills URL templates (`JIRA_TICKET_URL` with `{key}`, `BITBUCKET_BRANCH_URL` / `BITBUCKET_PR_URL` with
`{branch}`) via `fillUrl`, which **URL-encodes** values: `{branch}` is encoded *whole*, slashes
included, because it's one query/path value. `parseBranch(output)` handles `git symbolic-ref` output
(empty/`HEAD` = detached = none).

All hosts are `example.com` placeholders in `constants.ts`: replace with real ones.

### Devices → pages (`deviceLinks.ts`)

`DEVICE_IDS` maps device name → the site's id; `DEVICE_URL_TEMPLATE` has `{id}`.
`deviceUrl(device)` returns `undefined` when the device has no id (`Object.hasOwn`, so inherited names like
`"constructor"` don't count) and URL-encodes the id. `cardLinks(device)` = `{ all, device? }`.

### Opening a link safely

```ts
async function openLink(url: string | undefined, missing: string) {
  if (!url) vscode.window.showWarningMessage(missing);
  else if (!isWebUrl(url)) vscode.window.showErrorMessage(`Not a web link: ${url}. ...`);
  else await vscode.env.openExternal(vscode.Uri.parse(url));
}
```

`isWebUrl` parses with `new URL` and allows only `http:`/`https:`, so a mistake in a constant can
never open `file:` or `javascript:`. `openExternal` hands the URL to the OS browser: the one
"network-ish" thing the offline extension does.

## Talking to bilbo about the device (`toolAdapter.ts`)

Rule: **everything about *how* the extension reads or sets the device is in this one file**, so the
owner can change it in one place.

- `setDeviceArgs(name, leading)` → `[...leading, "set-device", name]` (leading = ticked modifiers'
  commands). Used by `setDevice()`, which types it into the terminal (output visible, in History).
- `statusFile(folder)` → `<folder>/.bilbo/device.yaml`.
- `parseStatus(text)`: flat `key: value` parser: regex `^([A-Za-z_][\w-]*):\s*(.*?)\s*$` per line;
  a value starting with `"` is `JSON.parse`d (matching how Python wrote it), otherwise trailing `# comments`
  are stripped; empty values are skipped.
- `parseInfoJson(text)` for `get-info --json`.
- `readDeviceInfo(folder, source = INFO_SOURCE)`: `"file"` or `"command"` (chapter 10).

### `runner.ts`

`execTool(folder, args)` (quiet run → `{code, stdout, stderr}`), `currentBranch(folder)`,
`gitHeadPath(folder)`, `spawnTool` ([chapter 17](17-device-files-telnet.md)). All use `execFile`/`spawn`
with arrays, never a shell string.

## Rebuild checklist

1. `expandVariables` with tests for: unset, unsafe, unknown names, repeats.
2. `expand()` closure in `activate` fed by `refreshDevice`; wire into one place (custom commands) first.
3. `parseStatus` + `readDeviceInfo` with a temp file; then the watcher.
4. Ticket regexes with tests for every example format; URL builders with encoding tests.
5. `openLink` with `isWebUrl`.
