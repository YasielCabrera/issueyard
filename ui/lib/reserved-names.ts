// Names a workspace slug or a project key can't take, because a static route
// segment would win over the `$workspace` or `$projectKey` param (12 §6.1).
// tests/routes/route-map.test.ts checks the route files against these lists.

export const WORKSPACE_SLUG = /^[a-z][a-z0-9-]{1,39}$/;
export const PROJECT_KEY = /^[A-Z][A-Z0-9]{0,9}$/;

export const RESERVED_WORKSPACE_SLUGS: readonly string[] = [
  "d",
  "settings",
  "invite",
  "onboarding",
  "file",
  "w",
  "api",
  "graphql",
  "mcp",
  "assets",
  "static",
  "fonts",
  "icons",
  "health",
  "login",
  "logout",
  "new",
  "admin",
];

export const RESERVED_PROJECT_KEYS: readonly string[] = [
  "MY",
  "ALL",
  "INBOX",
  "TICKET",
  "SETTINGS",
  "DASHBOARDS",
];
