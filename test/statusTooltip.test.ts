import { describe, expect, test } from "bun:test";
import { statusTooltip, STATUS_COMMANDS } from "../src/statusTooltip";
import { cardLinks } from "../src/deviceLinks";
import { branchLinks } from "../src/branchLinks";

const full = {
  folderSet: true,
  folder: "/work/bb",
  device: "sensor-board",
  firmware: "GREAT_ESCAPE",
  branch: "feature/ABC-123-x",
  ticket: "ABC-123",
  links: { ...cardLinks("sensor-board"), ...branchLinks({ branch: "feature/ABC-123-x", ticket: "ABC-123" }) },
};

const commandsIn = (md: string) => [...md.matchAll(/\(command:([\w.]+)\)/g)].map((m) => m[1]);

describe("statusTooltip", () => {
  test("shows device, firmware, branch, ticket and folder, and every link", () => {
    const md = statusTooltip(full);
    for (const text of ["`sensor-board`", "`GREAT_ESCAPE`", "`feature/ABC-123-x`", "`ABC-123`", "`/work/bb`"]) expect(md).toContain(text);
    expect(commandsIn(md).sort()).toEqual([...STATUS_COMMANDS].filter((c) => c !== "bilbo.setFolder").sort());
  });
  test("a link with nothing to open is left out", () => {
    const md = statusTooltip({ ...full, branch: undefined, ticket: undefined, links: { all: full.links.all } });
    expect(commandsIn(md)).not.toContain("bilbo.openJira");
    expect(commandsIn(md)).not.toContain("bilbo.openBitbucketPr");
    expect(commandsIn(md)).not.toContain("bilbo.openThisDevice");
    expect(commandsIn(md)).toContain("bilbo.openAllDevices");
  });
  test("no device, unknown firmware and no folder each say so and offer the right action", () => {
    expect(statusTooltip({ folderSet: true, folder: "/w" })).toContain("No device chosen");
    expect(statusTooltip({ folderSet: true, folder: "/w" })).toContain("Choose device");
    expect(statusTooltip({ ...full, firmware: "unknown" })).toContain("_unknown_");
    const none = statusTooltip({ folderSet: false });
    expect(commandsIn(none)).toEqual(["bilbo.setFolder"]);
  });
  test("only commands the MarkdownString trusts are linked, and a backtick can't break out of a code span", () => {
    for (const c of commandsIn(statusTooltip(full))) expect(STATUS_COMMANDS as readonly string[]).toContain(c);
    expect(statusTooltip({ ...full, branch: "a`b" })).toContain("`a'b`");
  });
});
