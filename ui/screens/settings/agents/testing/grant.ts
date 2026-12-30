import type { GrantState } from "../api.js";

/** An agent's access to one workspace, as the owner grants it by default. */
export const grant = (
  workspaceId: string,
  overrides: Partial<GrantState> = {},
): GrantState => ({
  workspaceId,
  access: "issues",
  mayPostToGitHub: false,
  defaultProjectId: null,
  projectIds: null,
  revokedAt: null,
  lastUsedAt: null,
  ...overrides,
});
