// The card shown when hovering the device in the status bar, as Markdown. Pure, so `bun test` covers it;
// extension.ts wraps it in a trusted MarkdownString so the links can run the commands listed below.
import { TOOL } from "./constants";
import { cardTone, type CardState } from "./deviceCard";

/** The commands the card's links may run (the MarkdownString only trusts these). */
export const STATUS_COMMANDS = [
  "bilbo.setDevice",
  "bilbo.setFolder",
  "bilbo.refresh",
  "bilbo.openAllDevices",
  "bilbo.openThisDevice",
  "bilbo.openJira",
  "bilbo.openBitbucketBranch",
  "bilbo.openBitbucketPr",
] as const;

/** A value in a code span (a backtick would end it early). */
const code = (value: string) => `\`${value.replace(/`/g, "'")}\``;

const link = (label: string, command: (typeof STATUS_COMMANDS)[number]) => `[${label}](command:${command})`;

const TONE_ICON = { ok: "pass-filled", warn: "warning", idle: "circle-large-outline", loading: "sync", none: "chip" } as const;

/** The hover card: what is set, where, and links that apply (a link with nothing to open is left out). */
export function statusTooltip(s: CardState): string {
  if (!s.folderSet) {
    return [`### $(chip) ${TOOL.label}`, `No ${TOOL.label} folder chosen yet.`, link("$(folder-opened) Choose folder", "bilbo.setFolder")].join("\n\n");
  }
  const firmwareKnown = !!s.firmware && s.firmware !== "unknown";
  const lines = [
    `### $(${TONE_ICON[cardTone(s)]}) ${s.device ? code(s.device) : "No device chosen"}`,
    s.device ? `**Firmware** ${firmwareKnown ? code(s.firmware!) : "_unknown_"}` : "",
    [s.branch ? `$(git-branch) ${code(s.branch)}` : "", s.ticket ? `$(tag) ${code(s.ticket)}` : ""].filter(Boolean).join(" &nbsp;·&nbsp; "),
    s.folder ? `$(folder) ${code(s.folder)}` : "",
  ].filter(Boolean);

  const links = [
    s.links?.all ? link("All devices", "bilbo.openAllDevices") : "",
    s.links?.device ? link("This device", "bilbo.openThisDevice") : "",
    s.links?.jira ? link("Ticket", "bilbo.openJira") : "",
    s.links?.branch ? link("Branch", "bilbo.openBitbucketBranch") : "",
    s.links?.pr ? link("Pull requests", "bilbo.openBitbucketPr") : "",
  ].filter(Boolean);

  return [
    lines.join("\n\n"),
    ...(links.length ? [`$(link-external) ${links.join(" &nbsp;·&nbsp; ")}`] : []),
    `${link(s.device ? "$(arrow-swap) Change device" : "$(chip) Choose device", "bilbo.setDevice")} &nbsp;·&nbsp; ${link("$(refresh) Refresh", "bilbo.refresh")}`,
  ].join("\n\n---\n\n");
}
