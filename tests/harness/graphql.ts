import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";

export type GraphQLBody<T = Record<string, unknown>> = {
  data?: T | null;
  errors?: {
    message: string;
    extensions?: { code?: string } & Record<string, unknown>;
  }[];
};

/** One GraphQL request as a client sends it; an answer that isn't JSON becomes an error. */
export async function postGraphql<T = Record<string, unknown>>(
  url: string,
  query: string,
  variables: Record<string, unknown> = {},
  { token, headers }: { token?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: GraphQLBody<T> }> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      ...headers,
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ query, variables }),
  });
  const { status } = response;
  const text = await response.text();
  try {
    return { status, body: JSON.parse(text) as GraphQLBody<T> };
  } catch {
    const message = `HTTP ${status}: ${text}`;
    return { status, body: { errors: [{ message }] } };
  }
}

/** The issue rows of a workspace, or of one of its projects, in manual order. */
export const LIST_ISSUES = `query ($workspaceId: PHID!, $projectId: PHID) {
  listIssues(query: { workspaceId: $workspaceId, projectId: $projectId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id key title }
  }
}`;
