import { TOOL } from "./constants";

export interface CardState {
  folderSet: boolean;
  device?: string;
  firmware?: string;
  /** While the device is being changed: what is happening. Shows a spinner and a placeholder for the firmware. */
  loading?: string;
  /** The chosen bilbo folder. */
  folder?: string;
  /** Git branch of that folder and the Jira ticket found in its name. */
  branch?: string;
  ticket?: string;
  /** Link targets, shown as tooltips; the extension resolves them again when a link is clicked. */
  links?: { all: string; device?: string; jira?: string; branch?: string; pr?: string };
}

export type CardTone = "none" | "ok" | "warn" | "idle" | "loading";

/** ok: device and firmware known; warn: device set but firmware unknown; idle: nothing chosen yet. */
export function cardTone(s: CardState): CardTone {
  if (!s.folderSet) return "none";
  if (s.loading) return "loading";
  if (!s.device) return "idle";
  return !s.firmware || s.firmware === "unknown" ? "warn" : "ok";
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// Inline SVGs (24x24, currentColor) so nothing has to be shipped or fetched.
const ICONS = {
  chip: '<path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/><rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/>',
  tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.5"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
  warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  folder: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-6 3-12 7"/>',
  ticket: '<path d="M3 8a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a2 2 0 0 0 0 4v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a2 2 0 0 0 0-4z"/><path d="M14 7v10"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5"/>',
  spinner: '<path d="M12 3a9 9 0 1 0 9 9"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
} as const;

function icon(name: keyof typeof ICONS, extra = ""): string {
  return `<svg class="icon${extra ? " " + extra : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

const STATUS: Record<CardTone, { icon: keyof typeof ICONS; text: string }> = {
  none: { icon: "folder", text: `No ${TOOL.label} folder` },
  idle: { icon: "chip", text: "No device selected" },
  warn: { icon: "warn", text: "Firmware unknown" },
  ok: { icon: "check", text: "Ready" },
  loading: { icon: "spinner", text: "Working…" },
};

export function renderCard(s: CardState, nonce: string, cspSource: string): string {
  const tone = cardTone(s);
  const status = STATUS[tone];
  const device = s.device ? `<span class="value">${escapeHtml(s.device)}</span>` : `<span class="value muted">not set</span>`;
  const known = !!s.firmware && s.firmware !== "unknown";
  const firmware = s.loading
    ? `<span class="skeleton" aria-hidden="true"></span>`
    : known
    ? `<span class="value mono">${escapeHtml(s.firmware!)}</span>`
    : `<span class="value muted">${s.device ? "unknown" : "—"}</span>`;
  const busy = s.loading ? " disabled" : "";
  const action = s.folderSet
    ? `<button id="change"${busy}>${icon("swap")}<span>${s.loading ? "Please wait…" : s.device ? "Change device" : "Choose device"}</span></button>`
    : `<button id="folder">${icon("folder")}<span>Set ${TOOL.label} folder</span></button>`;

  const link = (id: string, label: string, url: string | undefined, missing: string) =>
    url
      ? `<a id="${id}" href="#" title="${escapeHtml(url)}">${icon("link")}<span>${label}</span></a>`
      : `<span class="disabled" title="${escapeHtml(missing)}">${icon("link")}<span>${label}</span></span>`;

  const links = s.folderSet
    ? `<div class="links">
    ${link("all", "All devices", s.links?.all, "")}
    ${link("this", "This device", s.links?.device, s.device ? "No id mapped for this device in src/deviceLinks.ts" : "Choose a device first")}
  </div>`
    : "";

  const folder = s.folderSet
    ? `<div class="row">${icon("folder")}<div><div class="label">Folder <a id="folderChange" href="#" class="small">change</a></div><span class="value mono small-value" title="${escapeHtml(s.folder ?? "")}">${escapeHtml(s.folder ?? "")}</span></div></div>`
    : "";

  const branch = s.folderSet
    ? `<div class="sep"></div>
  <div class="row">${icon("branch")}<div><div class="label">Branch</div>${
    s.branch ? `<span class="value mono">${escapeHtml(s.branch)}</span>` : `<span class="value muted">no git branch</span>`
  }</div></div>
  <div class="row">${icon("ticket")}<div><div class="label">Jira ticket</div>${
    s.ticket ? `<span class="value">${escapeHtml(s.ticket)}</span>` : `<span class="value muted">${s.branch ? "none in branch name" : "—"}</span>`
  }</div></div>
  <div class="links">
    ${link("jira", "Ticket", s.links?.jira, s.branch ? "No ticket in the branch name (formats: src/branchLinks.ts)" : "No git branch")}
    ${link("bbBranch", "Branch", s.links?.branch, "No git branch")}
    ${link("bbPr", "PR", s.links?.pr, "No git branch")}
  </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
  body { padding: 8px 10px 12px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
  .card { --tone: var(--vscode-descriptionForeground); border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border, #8884)); border-left: 4px solid var(--tone); border-radius: 4px; background: var(--vscode-editorWidget-background, transparent); padding: 8px 10px; }
  .card.ok { --tone: var(--vscode-testing-iconPassed, #3fb950); }
  .card.warn { --tone: var(--vscode-editorWarning-foreground, #d29922); }
  .card.idle { --tone: var(--vscode-focusBorder, #3794ff); }
  .status { display: flex; align-items: center; gap: 6px; color: var(--tone); font-weight: 600; text-transform: uppercase; font-size: 0.8em; letter-spacing: 0.04em; }
  .row { display: flex; gap: 8px; align-items: flex-start; margin-top: 8px; }
  .row .icon { color: var(--tone); margin-top: 1px; }
  .label { font-size: 0.8em; color: var(--vscode-descriptionForeground); }
  .value { display: block; font-size: 1.1em; font-weight: 600; overflow-wrap: anywhere; }
  .mono { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.95em; }
  .muted { color: var(--vscode-descriptionForeground); font-weight: 400; font-style: italic; }
  .icon { width: 16px; height: 16px; flex: none; }
  button { display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%; margin-top: 10px; padding: 4px 8px; border: 0; border-radius: 2px; cursor: pointer; color: var(--vscode-button-foreground); background: var(--vscode-button-background); font: inherit; }
  .links { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 10px; }
  .links a, .links .disabled { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
  .links a { color: var(--vscode-textLink-foreground); text-decoration: none; }
  .links a:hover { color: var(--vscode-textLink-activeForeground); text-decoration: underline; }
  .links .disabled { color: var(--vscode-disabledForeground, var(--vscode-descriptionForeground)); cursor: not-allowed; }
  .iconbtn { margin: 0 0 0 auto; width: auto; padding: 2px 4px; background: transparent; color: var(--vscode-foreground); opacity: 0.7; }
  .iconbtn:hover { opacity: 1; background: var(--vscode-toolbar-hoverBackground, transparent); }
  .card.loading { --tone: var(--vscode-focusBorder, #3794ff); }
  .spin { animation: spin 0.9s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .skeleton { display: block; height: 1em; width: 80%; margin-top: 3px; border-radius: 3px; background: linear-gradient(90deg, var(--vscode-editorWidget-border, #8884), var(--vscode-descriptionForeground, #8886), var(--vscode-editorWidget-border, #8884)); background-size: 200% 100%; animation: shimmer 1.4s ease-in-out infinite; opacity: 0.5; }
  @keyframes shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .spin, .skeleton { animation: none; } }
  button:disabled { opacity: 0.5; cursor: progress; }
  .sep { border-top: 1px solid var(--vscode-widget-border, var(--vscode-panel-border, #8884)); margin-top: 10px; }
  .small, .small-value { font-size: 0.85em; }
  .label a { color: var(--vscode-textLink-foreground); text-decoration: none; margin-left: 4px; }
  .label a:hover { text-decoration: underline; }
  button:hover { background: var(--vscode-button-hoverBackground); }
</style></head>
<body>
<div class="card ${tone}">
  <div class="status">${icon(status.icon, s.loading ? "spin" : "")}<span>${escapeHtml(s.loading ?? status.text)}</span><button id="refresh" class="iconbtn"${busy} title="Refresh: re-read the device and git branch (e.g. after changing them from the command line)" aria-label="Refresh">${icon("refresh")}</button></div>
  <div class="row">${icon("chip")}<div><div class="label">Device</div>${device}</div></div>
  <div class="row">${icon("tag")}<div><div class="label">Firmware</div>${firmware}</div></div>
  ${action}
  ${links}
  ${branch}
  ${folder}
</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  for (const [id, command] of [["refresh", "refresh"], ["change", "setDevice"], ["folder", "setFolder"], ["all", "openAllDevices"], ["this", "openThisDevice"], ["folderChange", "setFolder"], ["jira", "openJira"], ["bbBranch", "openBitbucketBranch"], ["bbPr", "openBitbucketPr"]]) {
    document.getElementById(id)?.addEventListener("click", (e) => { e.preventDefault(); vscode.postMessage({ command }); });
  }
</script>
</body></html>`;
}
