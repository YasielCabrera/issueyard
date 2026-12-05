// The local Switchboard as a test calls it with a bearer token: its own
// writes, which it signs as the bot, and the first-run routes.
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { initializeAuth } from "document-model";

export type Signer = { address: string; key: string };

/**
 * The Switchboard's reactor subgraph, `/graphql/r`, called with `token`. A
 * document it creates through `createEmptyDocument` and `execute` is signed
 * by the Switchboard's own reactor, with its host key and the user that key
 * is delegated to: the writes a ticket-landia resolver makes as the bot
 * through `request.clients.write` go through the same reactor and signer.
 */
export function switchboardGraphql(switchboardUrl: string, token: string) {
  const query = async <T>(
    text: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> => {
    const response = await fetch(`${switchboardUrl}/graphql/r`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query: text, variables }),
    });
    const body = (await response.json()) as { data?: T; errors?: unknown[] };
    if (!body.data || body.errors) {
      throw new Error(`GraphQL failed: ${JSON.stringify(body.errors)}`);
    }
    return body.data;
  };
  const execute = (
    id: string,
    action: {
      id: string;
      type: string;
      timestampUtcMs: string;
      input: unknown;
      scope: string;
    },
  ) =>
    query(
      `mutation ($id: String!, $actions: [ActionInput!]!) {
        execute(documentIdOrSlug: $id, actions: $actions) { id }
      }`,
      {
        id,
        actions: [
          {
            id: action.id,
            type: action.type,
            timestampUtcMs: action.timestampUtcMs,
            input: action.input,
            scope: action.scope,
          },
        ],
      },
    );
  return {
    /**
     * A drive the Switchboard creates as the bot, with an in-document policy
     * that grants `member` read and execute, as a workspace drive has: under
     * `authEnforcement` the Switchboard serves the drive's global scope to
     * Connect only by that policy.
     */
    async botDrive(member: string): Promise<string> {
      const created = await query<{ createEmptyDocument: { id: string } }>(
        `mutation { createEmptyDocument(documentType: "powerhouse/document-drive") { id } }`,
      );
      const id = created.createEmptyDocument.id;
      await execute(
        id,
        initializeAuth({
          version: 1,
          grants: (["read", "execute"] as const).map((can) => ({
            id: `member-${can}`,
            description: `member ${can}`,
            effect: "allow" as const,
            principal: { address: member },
            capability: { can },
          })),
        }),
      );
      return id;
    },
    /** Names the drive as the bot. */
    nameDrive(id: string, name: string) {
      return execute(id, {
        id: crypto.randomUUID(),
        timestampUtcMs: new Date().toISOString(),
        type: "SET_DRIVE_NAME",
        scope: "global",
        input: { name },
      });
    },
    /** The signer of each document and global operation, lowercase addresses. */
    async signers(id: string): Promise<Signer[]> {
      const data = await query<{
        documentOperations: {
          items: {
            action: {
              context: {
                signer: {
                  user: { address: string } | null;
                  app: { key: string } | null;
                } | null;
              } | null;
            };
          }[];
        };
      }>(
        `query ($id: String!) {
          documentOperations(filter: { documentIdOrSlug: $id, scopes: ["document", "global"] }, paging: { limit: 50 }) {
            items { action { context { signer { user { address } app { key } } } } }
          }
        }`,
        { id },
      );
      return data.documentOperations.items.map(({ action }) => ({
        address: (action.context?.signer?.user?.address ?? "").toLowerCase(),
        key: action.context?.signer?.app?.key ?? "",
      }));
    },
    /** The document's state as JSON text, or null when the Switchboard doesn't hold it. */
    async state(id: string): Promise<string | null> {
      try {
        const data = await query<{
          document: { document: { state: unknown } };
        }>(
          `query ($id: String!) { document(idOrSlug: $id) { document { state } } }`,
          { id },
        );
        return JSON.stringify(data.document.document.state);
      } catch {
        return null;
      }
    },
  };
}

export type HostKeyBody = {
  state?: "delegated" | "pending" | "none" | "unfinished";
  did?: string;
  address?: string;
  expiresAt?: string;
  approveUrl?: string;
  reason?: string;
  error?: { code: string };
};

/** `/api/ticket-landia/bootstrap/host-key`: `status` is GET, `start` and `restart` are POST. */
export async function hostKeyRoute(
  switchboardUrl: string,
  token: string | undefined,
  action: "status" | "start" | "restart",
  origin?: string,
): Promise<{ status: number; body: HostKeyBody }> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (origin) headers.origin = origin;
  const response = await fetch(
    `${switchboardUrl}/api/ticket-landia/bootstrap/host-key${action === "restart" ? "?restart=1" : ""}`,
    { method: action === "status" ? "GET" : "POST", headers },
  );
  return {
    status: response.status,
    body: (await response.json().catch(() => ({}))) as HostKeyBody,
  };
}
