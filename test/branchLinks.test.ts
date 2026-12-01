import { describe, expect, test } from "bun:test";
import { BITBUCKET_BRANCH_URL, BITBUCKET_PR_URL, branchLinks, fillUrl, JIRA_TICKET_URL, parseBranch, TICKET_FORMATS, ticketFromBranch } from "../src/branchLinks";
import { renderCard } from "../src/deviceCard";
import { isWebUrl } from "../src/deviceLinks";

describe("ticketFromBranch", () => {
  test("every shipped format extracts the key from its own example", () => {
    for (const f of TICKET_FORMATS) expect(ticketFromBranch(f.example, [f])).toBe("ABC-123");
  });
  test("the three shipped formats", () => {
    expect(ticketFromBranch("ABC-123-add-thing")).toBe("ABC-123");
    expect(ticketFromBranch("feature/ABC-123-add-thing")).toBe("ABC-123");
    expect(ticketFromBranch("user/ABC-123/add-thing")).toBe("ABC-123");
  });
  test("keys are upper-cased and multi-letter/number projects work", () => {
    expect(ticketFromBranch("bugfix/proj2-4567_fix")).toBe("PROJ2-4567");
    expect(ticketFromBranch("ABC-123")).toBe("ABC-123");
  });
  test("no ticket", () => {
    for (const b of ["main", "develop", "feature/add-thing", "release/1.2.3", "feature/ABC-xyz", "", undefined]) {
      expect(ticketFromBranch(b)).toBeUndefined();
    }
  });
  test("a longer digit run is not truncated and a glued suffix is rejected", () => {
    expect(ticketFromBranch("feature/ABC-12345-x")).toBe("ABC-12345");
    expect(ticketFromBranch("feature/ABC-123x")).toBeUndefined();
  });
  test("custom formats are honoured", () =>
    expect(ticketFromBranch("T#77", [{ name: "x", example: "", pattern: /^T#(\d+)$/ }])).toBe("77"));
});

describe("links", () => {
  test("templates are filled and encoded; slashes in branch names stay one value", () => {
    expect(fillUrl("https://j/{key}", { key: "ABC-1" })).toBe("https://j/ABC-1");
    expect(fillUrl("https://b?at={branch}", { branch: "feature/ABC-1 x" })).toBe("https://b?at=feature%2FABC-1%20x");
  });
  test("shipped templates produce web links", () => {
    expect(JIRA_TICKET_URL).toContain("{key}");
    expect(BITBUCKET_BRANCH_URL).toContain("{branch}");
    expect(BITBUCKET_PR_URL).toContain("{branch}");
    const l = branchLinks({ branch: "feature/ABC-123-x", ticket: "ABC-123" });
    for (const u of [l.jira, l.branch, l.pr]) expect(isWebUrl(u!)).toBe(true);
    expect(l.jira).toContain("ABC-123");
    expect(l.pr).toContain("feature%2FABC-123-x");
  });
  test("no ticket means no Jira link; no branch means no links", () => {
    expect(branchLinks({ branch: "main" }).jira).toBeUndefined();
    expect(branchLinks({ branch: "main" }).branch).toBeDefined();
    expect(branchLinks({})).toEqual({ jira: undefined, branch: undefined, pr: undefined });
  });
  test("parseBranch", () => {
    expect(parseBranch("feature/x\n")).toBe("feature/x");
    expect(parseBranch("HEAD\n")).toBeUndefined();
    expect(parseBranch("")).toBeUndefined();
  });
});

describe("card: folder, branch, ticket", () => {
  const render = (s: Parameters<typeof renderCard>[0]) => renderCard(s, "N", "c:");
  const base = { folderSet: true, folder: "/work/bb", device: "d", firmware: "F" };
  test("shows folder with a change link, branch, ticket and the three links", () => {
    const html = render({ ...base, branch: "feature/ABC-123-x", ticket: "ABC-123", links: { all: "https://a", jira: "https://j/ABC-123", branch: "https://b", pr: "https://p" } });
    expect(html).toContain("/work/bb");
    expect(html).toContain('id="folderChange"');
    expect(html).toContain("feature/ABC-123-x");
    expect(html).toContain("ABC-123");
    for (const id of ["jira", "bbBranch", "bbPr"]) expect(html).toContain(`id="${id}"`);
  });
  test("branch without ticket: Jira link disabled with a hint, branch links still work", () => {
    const html = render({ ...base, branch: "main", links: { all: "https://a", branch: "https://b", pr: "https://p" } });
    expect(html).not.toContain('id="jira"');
    expect(html).toContain("none in branch name");
    expect(html).toContain('id="bbBranch"');
  });
  test("no git branch: no branch links", () => {
    const html = render({ ...base, links: { all: "https://a" } });
    expect(html).toContain("no git branch");
    expect(html).not.toContain('id="bbPr"');
  });
  test("no folder: no branch or folder rows", () => {
    const html = render({ folderSet: false });
    expect(html).not.toContain('id="folderChange"');
    expect(html).not.toContain("Jira ticket");
  });
  test("branch names are escaped", () => expect(render({ ...base, branch: "<b>x</b>" })).not.toContain("<b>x"));
  test("page can only ask for whitelisted command names", () => expect(render(base)).toContain('["jira", "openJira"]'));
});
