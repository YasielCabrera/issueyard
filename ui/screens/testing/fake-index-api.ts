// An in-memory IndexApi for component tests: the same types as the GraphQL
// client, with the rules of 18 that the screens depend on.
import {
  IndexApiError,
  type AccountInfo,
  type IndexApi,
  type RelationRow,
  type TicketSummary,
} from "../../lib/index-api.js";
import { ALICE } from "./documents.js";

export type FakeIndexApi = IndexApi & {
  calls: { method: string; input: unknown }[];
  account_: AccountInfo | null;
  children: TicketSummary[];
  relations: RelationRow[];
  takenSlugs: Set<string>;
  /** Makes the next call of `method` fail with `code`. */
  failNext(method: keyof IndexApi, code: string): void;
};

export function fakeIndexApi(options: { address?: string } = {}): FakeIndexApi {
  const failures = new Map<string, string>();
  const calls: FakeIndexApi["calls"] = [];
  const fake: FakeIndexApi = {
    calls,
    account_: null,
    children: [],
    relations: [],
    takenSlugs: new Set(["taken"]),
    failNext(method: keyof IndexApi, code: string) {
      failures.set(method, code);
    },
  } as unknown as FakeIndexApi;
  const record = <T>(
    method: keyof IndexApi,
    input: unknown,
    result: () => T,
  ) => {
    calls.push({ method, input });
    const code = failures.get(method);
    if (code) {
      failures.delete(method);
      return Promise.reject(new IndexApiError(code, code));
    }
    try {
      return Promise.resolve(result());
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  };
  const address = options.address ?? ALICE;
  Object.assign(fake, {
    account: () => record("account", undefined, () => fake.account_),
    createAccount: () =>
      record("createAccount", undefined, () => {
        fake.account_ ??= {
          address,
          homeUrl: "http://127.0.0.1:7879",
          driveId: "home-drive",
          documentId: "account-doc",
          memberships: [],
          createdAt: "2026-12-01T10:00:00.000Z",
        };
        return fake.account_;
      }),
    serverInfo: () =>
      record("serverInfo", undefined, () => ({
        version: "1.0.0",
        minimumClientVersion: "1.0.0",
        appKey: "did:key:bot",
        trustedTeamMode: false,
      })),
    createWorkspace: (input: { name: string; slug: string }) =>
      record("createWorkspace", input, () => {
        if (fake.takenSlugs.has(input.slug))
          throw new IndexApiError("SLUG_TAKEN", "taken");
        fake.takenSlugs.add(input.slug);
        return {
          workspaceId: `ws-${input.slug}`,
          driveId: `drive-${input.slug}`,
          slug: input.slug,
        };
      }),
    createProject: (input: { key: string }) =>
      record("createProject", input, () => ({
        projectId: `project-${input.key}`,
        driveId: "drive",
        key: input.key,
      })),
    setProjectKey: (input: { key: string }) =>
      record("setProjectKey", input, () => input.key),
    setHandle: (input: { handle: string }) =>
      record("setHandle", input, () => input.handle),
    deleteWorkspaceDocument: (input: unknown) =>
      record("deleteWorkspaceDocument", input, () => true),
    clearDeadLetter: (input: unknown) =>
      record("clearDeadLetter", input, () => true),
    resolveRef: (input: unknown) =>
      record("resolveRef", input, () => ({
        kind: "NOT_FOUND" as const,
        ticketId: null,
        projectId: null,
        key: null,
      })),
    firstSortKey: (input: unknown) => record("firstSortKey", input, () => null),
    ticketCounts: (input: unknown) =>
      record("ticketCounts", input, () => ({ byStatus: [], byLabel: [] })),
    ticketChildren: (input: { parentIds: string[] }) =>
      record("ticketChildren", input, () =>
        fake.children.filter(
          (c) => c.parentId && input.parentIds.includes(c.parentId),
        ),
      ),
    ticketRelations: (input: { ticketIds: string[] }) =>
      record("ticketRelations", input, () =>
        fake.relations.filter(
          (r) =>
            input.ticketIds.includes(r.source.id) ||
            input.ticketIds.includes(r.target.id),
        ),
      ),
    searchTickets: (input: unknown) => record("searchTickets", input, () => []),
  });
  return fake;
}
