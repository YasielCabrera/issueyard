/**
 * Initiative operations as the index receives them, produced by the real
 * reducers: each call reduces the document, then wraps the resulting state in
 * a delivery like `tests/harness/operations/documents.ts` does for tickets.
 */
import type { OperationWithContext } from "document-model";
import { InitiativeV1 } from "../../../document-models/initiative/index.js";
import { initiativePolicy } from "../../../document-models/initiative/policy.js";
import { signedBy } from "../../../document-models/shared/testing.js";
import { ROSTERS } from "../operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  fixture,
} from "../operations/fixtures.js";

const { actions, reducer, utils } = InitiativeV1;
const policy = initiativePolicy(ROSTERS, BOT_ADDRESS);

type Document = ReturnType<typeof utils.createDocument>;

export function initiativeWorld() {
  const stored = new Map<string, Document>();

  function deliver(
    id: string,
    type: string,
    input: Record<string, unknown>,
    action: unknown,
  ): OperationWithContext {
    const before = stored.get(id) ?? utils.createDocument();
    const after = reducer(before, signedBy(action as never, ALICE, ALICE_KEY));
    stored.set(id, after);
    return fixture({
      documentId: id,
      documentType: "ticket-landia/initiative",
      type,
      input,
      signer: { address: ALICE, appKey: ALICE_KEY },
      at: input.at as string,
      state: structuredClone(after.state.global),
      scopes: { auth: { grants: policy.grants, creator: null } },
    });
  }

  return {
    stored,
    init(
      id: string,
      input: {
        title: string;
        at: string;
        status?: string;
        priority?: string;
        startDate?: string;
        targetDate?: string;
        projectIds?: string[];
        ownerAddress?: string;
      },
    ) {
      const full = { revisionId: `rev-${id}`, ...input };
      return deliver(
        id,
        "INIT_INITIATIVE",
        full,
        actions.initInitiative(full as never),
      );
    },
    setStatus(id: string, status: string, at: string) {
      return deliver(
        id,
        "SET_INITIATIVE_STATUS",
        { status, at },
        actions.setInitiativeStatus({ status, at } as never),
      );
    },
    addProject(id: string, projectId: string, at: string) {
      return deliver(
        id,
        "ADD_INITIATIVE_PROJECT",
        { projectId, at },
        actions.addInitiativeProject({ projectId, at }),
      );
    },
  };
}
