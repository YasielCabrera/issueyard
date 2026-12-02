// A browser reactor for the view screens' component tests: it stores each
// document's operations with their action ids and signers, as the local
// reactor does, and records every write. Test files install it with
//   vi.mock("@powerhousedao/reactor-browser", async (orig) =>
//     (await import("./reactor-mock.js")).mockReactorBrowser(orig));
import type { Action } from "document-model";
import { ALICE } from "./fixture.js";

export type StoredOperation = {
  index: number;
  action: Omit<Action, "context"> & {
    context?: { signer?: { user?: { address?: string } } };
  };
  error?: string;
};

export class FakeReactor {
  operations = new Map<string, StoredOperation[]>();
  writes: { documentId: string; actions: Action[] }[] = [];
  moves: { driveId: string; nodeId: string; folderId?: string }[] = [];
  accounts: unknown[] = [];
  nodes: {
    id: string;
    kind: string;
    name: string;
    parentFolder?: string | null;
  }[] = [];
  created = 0;
  failWith: string | null = null;
  user = ALICE;

  private append(documentId: string, actions: Action[], signer: string) {
    const list = this.operations.get(documentId) ?? [];
    for (const action of actions)
      list.push({
        index: list.length,
        action: {
          ...action,
          context: { signer: { user: { address: signer } } },
        },
      });
    this.operations.set(documentId, list);
  }

  /** The operations a ticket already had, up to its index row's head. */
  seed(row: { id: string; headOperationIndex: number }) {
    this.operations.set(
      row.id,
      Array.from({ length: row.headOperationIndex + 1 }, (_, index) => ({
        index,
        action: {
          id: `${row.id}-seed-${index}`,
          type: "SEED",
          input: {},
          scope: "global",
          timestampUtcMs: "0",
        },
      })),
    );
  }

  /** Another member's operation on a document, as sync would store it. */
  foreign(documentId: string, action: Action, signer: string) {
    this.append(documentId, [action], signer);
  }

  write = {
    execute: async (documentId: string, _branch: string, actions: Action[]) => {
      if (this.failWith) throw new Error(this.failWith);
      this.writes.push({ documentId, actions });
      this.append(documentId, actions, this.user);
      return { written: Promise.resolve(), readable: Promise.resolve() };
    },
    drives: {
      moveNode: async (driveId: string, nodeId: string, folderId?: string) => {
        this.moves.push({ driveId, nodeId, folderId });
        return { readable: Promise.resolve(), written: Promise.resolve() };
      },
    },
  };

  read = {
    getOperations: async (
      documentId: string,
      _view?: unknown,
      filter?: { sinceRevision?: number },
    ) => ({
      results: (this.operations.get(documentId) ?? []).filter(
        (o) => o.index >= (filter?.sinceRevision ?? 0),
      ),
      nextCursor: undefined,
    }),
  };

  find = async () => ({ results: this.accounts });
  subscribe = () => () => undefined;

  /** The actions written to one document, by type. */
  typesFor(documentId: string) {
    return this.writes
      .filter((w) => w.documentId === documentId)
      .flatMap((w) => w.actions.map((a) => a.type));
  }
}

export const reactor = new FakeReactor();

export function resetReactor() {
  reactor.operations = new Map();
  reactor.writes = [];
  reactor.moves = [];
  reactor.accounts = [];
  reactor.nodes = [];
  reactor.failWith = null;
  reactor.user = ALICE;
}

export async function mockReactorBrowser(
  importOriginal: () => Promise<unknown>,
) {
  const original = (await importOriginal()) as Record<string, unknown>;
  return {
    ...original,
    useReactorClient: () => reactor,
    getFullReactorClient: () => reactor,
    useUser: () => ({ address: reactor.user }),
    useDefaultDrivesUrl: () => undefined,
    useDriveNodes: () => reactor.nodes,
    addDocument: async () => {
      reactor.created += 1;
      return { id: `created-${reactor.created}` };
    },
    markLocalDriveWrite: () => undefined,
  };
}
