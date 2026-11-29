import { BITBUCKET_BRANCH_URL, BITBUCKET_PR_URL, JIRA_TICKET_URL, TICKET_FORMATS, type TicketFormat } from "./constants";

// The ticket formats and URL templates are in constants.ts.
export { BITBUCKET_BRANCH_URL, BITBUCKET_PR_URL, JIRA_TICKET_URL, TICKET_FORMATS };

export interface BranchInfo {
  branch?: string;
  ticket?: string;
}

/** The ticket key in a branch name, or undefined. */
export function ticketFromBranch(branch: string | undefined, formats: readonly TicketFormat[] = TICKET_FORMATS): string | undefined {
  if (!branch) return undefined;
  for (const { pattern } of formats) {
    const m = pattern.exec(branch);
    if (m?.[1]) return m[1].toUpperCase();
  }
  return undefined;
}

export interface BranchLinks {
  jira?: string;
  branch?: string;
  pr?: string;
}

/** Fills a URL template; `{branch}` is encoded whole (slashes included) so it is one path/query value. */
export function fillUrl(template: string, values: { key?: string; branch?: string }): string {
  return template
    .replaceAll("{key}", encodeURIComponent(values.key ?? ""))
    .replaceAll("{branch}", encodeURIComponent(values.branch ?? ""));
}

export function branchLinks(info: BranchInfo): BranchLinks {
  return {
    jira: info.ticket ? fillUrl(JIRA_TICKET_URL, { key: info.ticket }) : undefined,
    branch: info.branch ? fillUrl(BITBUCKET_BRANCH_URL, { branch: info.branch }) : undefined,
    pr: info.branch ? fillUrl(BITBUCKET_PR_URL, { branch: info.branch }) : undefined,
  };
}

/** Parses `git symbolic-ref --short -q HEAD` output (works before the first commit); empty means detached. */
export function parseBranch(output: string): string | undefined {
  const name = output.trim();
  return name && name !== "HEAD" ? name : undefined;
}
