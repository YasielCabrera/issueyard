import type { GitHubApi } from "../../lib/github-api.js";

/** A GitHubApi that answers only `answers`; every other call stays pending. */
export function pendingGitHubApi(answers: Partial<GitHubApi>): GitHubApi {
  const never = () => new Promise<never>(() => undefined);
  return {
    status: never,
    localAccounts: never,
    secrets: never,
    deviceStart: never,
    devicePoll: never,
    pasteToken: never,
    grant: never,
    installations: never,
    repositories: never,
    preview: never,
    resumeTracking: never,
    syncNow: never,
    differences: never,
    modeSwitch: never,
    addConnection: never,
    removeConnection: never,
    setMemberGitHub: never,
    issueState: never,
    retry: never,
    refreshIssue: never,
    issues: never,
    issue: never,
    prepareGitHubIssue: never,
    ...answers,
  };
}
