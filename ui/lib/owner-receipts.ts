import { driveText } from "../strings/drive.js";
import type { Organization } from "./organization-owner.js";

export type Pending = {
  documentId: string;
  actionId: string;
  label: string;
  at: string;
  input?: unknown;
  refused?: boolean;
};
type Operation = {
  error?: string | null;
  deniedReason?: string | null;
  skip: number;
  action: { id: string };
};
type Page = {
  items: Operation[];
  hasNextPage: boolean;
  cursor?: string | null;
};

/** The server answered, but not about this document. */
class UnansweredError extends Error {}

/** One entry per local action. A successful local dispatch is not an owner acknowledgement. */
export function pendingStore(address: string, owner: Organization) {
  const prefix =
    "issueyard:pending:v1:" +
    JSON.stringify([
      address.toLowerCase(),
      owner.origin,
      owner.appKey,
      owner.workspaceId,
      owner.driveId,
    ]) +
    ":";
  const entries = () => {
    const list: Pending[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const value = localStorage.getItem(key);
      if (value) list.push(JSON.parse(value) as Pending);
    }
    return list;
  };
  return {
    entries,
    record(
      documentId: string,
      actionId: string,
      label: string,
      input?: unknown,
    ) {
      localStorage.setItem(
        prefix + actionId,
        JSON.stringify({
          documentId,
          actionId,
          label,
          input,
          at: new Date().toISOString(),
        }),
      );
    },
    remove(actionId: string) {
      localStorage.removeItem(prefix + actionId);
    },
    async refresh(token: string, signal: AbortSignal, fetchFn = fetch) {
      const pending = entries();
      const rejected: Pending[] = [];
      const check = async (id: string) => {
        const wanted = new Map(
          pending
            .filter((row) => row.documentId === id)
            .map((row) => [row.actionId, row]),
        );
        let cursor: string | null = null;
        const seen = new Set<string>();
        // Merge replay can add a second outcome for the same action ID.
        // A skip rewinds earlier operations. It is not itself a denial.
        const outcomes = new Map<string, Operation>();
        for (;;) {
          const response = await fetchFn(owner.origin + "/graphql/r", {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            credentials: "omit",
            signal,
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + token,
            },
            body: JSON.stringify({
              query: `query($id:String!,$paging:PagingInput){
              documentOperations(filter:{documentIdOrSlug:$id,scopes:["global"]},paging:$paging){
                items{action{id} error deniedReason skip} hasNextPage cursor
              }}`,
              variables: { id, paging: { limit: 250, cursor } },
            }),
          });
          if (!response.ok) throw new Error(driveText("drive.receipts.check"));
          const body = (await response.json()) as {
            data?: { documentOperations: Page };
            errors?: unknown[];
          };
          const page: Page | undefined = body.data?.documentOperations;
          signal.throwIfAborted();
          if (!page || body.errors?.length)
            throw new UnansweredError(driveText("drive.receipts.waiting"));
          for (const op of page.items) {
            if (wanted.has(op.action.id)) outcomes.set(op.action.id, op);
          }
          if (!page.hasNextPage) break;
          if (!page.cursor || seen.has(page.cursor))
            throw new Error(driveText("drive.receipts.incomplete"));
          cursor = page.cursor;
          seen.add(cursor);
        }
        signal.throwIfAborted();
        for (const [actionId, op] of outcomes) {
          const row = wanted.get(actionId)!;
          const key = prefix + actionId;
          const saved = localStorage.getItem(key);
          if (!saved || (JSON.parse(saved) as Pending).at !== row.at) continue;
          if (op.error || op.deniedReason) {
            rejected.push(row);
            if (!row.refused)
              localStorage.setItem(
                key,
                JSON.stringify({ ...row, refused: true }),
              );
          } else localStorage.removeItem(key);
        }
      };
      for (const id of new Set(pending.map((row) => row.documentId)))
        try {
          await check(id);
        } catch (error) {
          // A deleted issue, or one that this account can no longer read,
          // must not hold back the answers about the others.
          if (!(error instanceof UnansweredError)) throw error;
        }
      return { pending: entries(), rejected };
    },
  };
}
