# 12 · The webview status card

> Files: `src/deviceView.ts` (the provider, uses `vscode`), `src/deviceCard.ts` (the HTML, pure),
> `package.json` (`"type": "webview"` view). Tests: `test/deviceCard.test.ts`,
> `test/deviceLinks.test.ts` (card sections). Sample:
> [webview-view-sample](https://github.com/microsoft/vscode-extension-samples/tree/main/webview-view-sample).
> Guide: https://code.visualstudio.com/api/extension-guides/webview

## When to use a webview

Tree views, status bar items and quick picks cover most needs and look native. A **webview** is a
mini web page you control (HTML/CSS/JS) shown inside VS Code. Use it only when the built-in UI
can't express what you want. The status card (device, firmware, branch, links, buttons, a coloured
border that reflects state) is a card layout, which a tree cannot do.

There are two kinds:

- **WebviewPanel**: a tab in the editor area (`createWebviewPanel`).
- **WebviewView**: a view inside a side bar/panel (what we use). You declare it in `package.json`
  with `"type": "webview"` and implement `WebviewViewProvider`.

> **Concept: the webview is a separate, sandboxed page.** It runs in an iframe-like environment with
> **no access** to the `vscode` API, Node, or your files. The only channel between it and your
> extension is *messages* (`postMessage`). Treat everything coming from the page as untrusted input.

## The provider

```ts
export class DeviceView implements vscode.WebviewViewProvider {
  static readonly viewType = "bilbo.device";           // must equal the view id in package.json
  private view: vscode.WebviewView | undefined;
  private state: CardState = { folderSet: false };

  resolveWebviewView(view: vscode.WebviewView) {       // VS Code calls this when the view is first shown
    this.view = view;
    view.webview.options = { enableScripts: true };    // scripts are OFF unless you ask
    view.webview.onDidReceiveMessage((m: { command?: string }) => { ... });
    view.onDidDispose(() => (this.view = undefined));
    this.render();
  }
  update(state: CardState) { this.state = state; this.render(); }
  private render() {
    if (!this.view) return;
    const nonce = randomBytes(16).toString("hex");
    this.view.webview.html = renderCard(this.state, nonce, this.view.webview.cspSource);
  }
}
```

Registered once in `activate`: `vscode.window.registerWebviewViewProvider(DeviceView.viewType, deviceView)`.

Design points:

- **State lives in the provider, HTML is a pure function of state.** `renderCard(state, nonce,
  cspSource)` returns a string; no DOM mutation, no partial updates. To change the card, call
  `update(newState)` → re-render the whole page. It's simple, can't get out of sync, and the card is
  small. (For heavy UIs you'd post messages to update parts instead.)
- `resolveWebviewView` can be called again if the user closes and re-opens the view; state kept in
  `this.state` lets us re-render immediately. We don't use `retainContextWhenHidden` (it costs memory).
- `view` may be `undefined` (not yet shown), so `render` early-returns.

## Content Security Policy and the nonce

A webview should declare what it may load and run. The card's `<head>` has:

```html
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}"> ... </style>
<script nonce="${nonce}"> ... </script>
```

> **Concept: CSP.** A Content Security Policy is a browser rule list: "only run scripts/styles that
> match this". `default-src 'none'` blocks everything by default (no images, fonts, network). Then we
> allow exactly: styles from VS Code's own origin (`cspSource`) or with our nonce, and scripts with our
> nonce. Even if untrusted text ever got into the HTML (e.g. a branch name containing `<script>`),
> the browser would refuse to run it.
>
> **Concept: nonce.** A random one-time token. Only `<script>`/`<style>` tags carrying the same
> `nonce="..."` attribute are allowed. We generate a fresh 16-byte hex nonce on every render
> (`crypto.randomBytes`). Docs: https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP

We also **escape every dynamic value** put into HTML with `escapeHtml` (`& < > " '`). Two layers: escape
for correctness, CSP as the safety net.

Nothing is loaded from the network (no CDN, no fonts, no icon files): icons are inline SVG strings in
`ICONS` (24×24, `stroke="currentColor"` so they take the text colour).

## Looking native: theme variables

VS Code injects CSS variables for the current theme into every webview: `--vscode-foreground`,
`--vscode-font-family`, `--vscode-button-background`, `--vscode-textLink-foreground`,
`--vscode-editorWidget-background`, `--vscode-testing-iconPassed`... Use them (with fallbacks:
`var(--vscode-widget-border, #8884)`) and the card follows light/dark/high-contrast themes for free.
The card's state colour is a CSS custom property `--tone` set by a class (`.card.ok`, `.card.warn`,
`.card.idle`, `.card.loading`). Reference: https://code.visualstudio.com/api/extension-guides/webview#theming-webview-content

`cardTone(state)` (pure, tested) maps state to a tone: no folder → `none`; loading → `loading`; no
device → `idle`; device but firmware missing/`unknown` → `warn`; else `ok`.

## Talking back: `postMessage`, and the whitelist rule

Inside the page (the inline `<script>`):

```js
const vscode = acquireVsCodeApi();        // gives the page a handle to message the extension (call ONCE)
for (const [id, command] of [["refresh","refresh"], ["change","setDevice"], ["all","openAllDevices"], ...]) {
  document.getElementById(id)?.addEventListener("click", (e) => { e.preventDefault(); vscode.postMessage({ command }); });
}
```

In the provider:

```ts
view.webview.onDidReceiveMessage((m: { command?: string }) => {
  const allowed: Record<string, string> = { refresh: "bilbo.refresh", setDevice: "bilbo.setDevice",
    setFolder: "bilbo.setFolder", openAllDevices: "bilbo.openAllDevices", openThisDevice: "bilbo.openThisDevice",
    openJira: "bilbo.openJira", openBitbucketBranch: "bilbo.openBitbucketBranch", openBitbucketPr: "bilbo.openBitbucketPr" };
  const command = m.command && Object.hasOwn(allowed, m.command) ? allowed[m.command] : undefined;
  if (command) void vscode.commands.executeCommand(command);
});
```

**Security design decision:** the page can only send a *short name*, and the extension maps it to a
command id from a fixed table. The page never supplies a URL, a path or a command id. Even if the
page were compromised it could trigger only these eight harmless commands. Links shown on the card
carry their URL only as a `title` tooltip; clicking posts `openJira`, and the *extension* builds and
validates the URL (`isWebUrl` allows only http/https) and opens it with
`vscode.env.openExternal(Uri.parse(url))`. `Object.hasOwn` prevents `"constructor"`/`"__proto__"` tricks.

## The card's content

`renderCard` builds, from `CardState`:

| Part | Source |
| --- | --- |
| status line + refresh button | `cardTone`, `STATUS` table |
| Device / Firmware rows | `state.device`, `state.firmware` (greyed "not set"/"unknown") |
| **Choose / Change device** button, or **Set folder** | whether a folder is set |
| All devices / This device links | `state.links.all`, `.device` (disabled with a reason if unmapped) |
| Branch, Jira ticket, Ticket / Branch / PR links | `state.branch`, `state.ticket`, `state.links` |
| Folder row with "change" | `state.folder` |

A *link with nothing to open* is rendered as a disabled `<span>` with a tooltip explaining why
("No id mapped for this device..."): a missing target is an explained, disabled control, not a
silent absence.

## Testing

`renderCard` is pure, so `test/deviceCard.test.ts` (and the "card links" tests in
`deviceLinks.test.ts`) assert on the returned HTML string: `expect(html).toContain('id="all"')`, that
unmapped devices render no `id="this"`, that the script only posts command *names*
(`'["all", "openAllDevices"]'`), that dynamic values are escaped, that the CSP is present. No VS Code
needed.

## Rebuild checklist

1. Manifest: add a `"type": "webview"` view. Implement `resolveWebviewView` returning a "hello" page;
   reload and see it.
2. Move the HTML into a pure `renderCard(state, nonce, cspSource)`; add the CSP + nonce; check
   DevTools (Developer: Toggle Developer Tools) for CSP errors.
3. Add `escapeHtml` and use it on every interpolation.
4. Add a button → `postMessage({command})` → whitelist table → `executeCommand`.
5. Re-render from `update(state)` whenever `refreshDevice()` computes a new state.
6. Style with `--vscode-*` variables; test in a light and a dark theme.
