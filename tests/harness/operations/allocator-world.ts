/**
 * A stand-in for the ticket and project documents in allocator tests, until
 * the Models lane's reducers join.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action, OperationWithContext } from "document-model";
import { afterAll, beforeAll } from "vitest";
import { ALICE, ALICE_KEY, BOT_KEY, fixture } from "./fixtures.js";
import { up } from "../../../processors/allocator/migrations.js";
import { Allocator } from "../../../processors/allocator/processor.js";
import type { AllocatorDB } from "../../../processors/allocator/schema.js";
import type {
  AllocatorService,
  Ownership,
} from "../../../processors/allocator/service.js";

type DispatchedInput = { number: number; projectId: string; replaces?: number };

export const TICKET = "ticket-landia/ticket";
export const PROJECT = "ticket-landia/project";

// One database per test file, booted once: a PGlite boot costs about a
// second of CPU, and inside a test's timeout it is time the allocator under
// test never gets. Each test opens its own namespace, which is its own
// Postgres schema, so no test sees another's rows.
let db: IRelationalDb | undefined;
let opened = 0;

beforeAll(async () => {
  db = createTestRelationalDb();
  await db.createNamespace("boot");
});

afterAll(async () => {
  await db?.destroy();
  db = undefined;
});

export async function openDb() {
  db ??= createTestRelationalDb();
  opened += 1;
  const namespace = `${Allocator.getNamespace("drive")}-${opened}`;
  const handle = await db.createNamespace<AllocatorDB>(namespace);
  await up(handle);
  return handle;
}

type TicketDoc = {
  projectId: string;
  number: number | null;
  formerNumbers: { projectId: string; number: number; reason: string }[];
};

/**
 * Stands in for the documents: dispatched actions run through a reducer
 * that follows 03's `ASSIGN_NUMBER`, `RENUMBER` and `RAISE_NUMBER_FLOOR`,
 * and come back as stored operations.
 */
export class World {
  tickets = new Map<string, TicketDoc>();
  floors = new Map<string, number>();
  dispatched: { documentId: string; type: string; input: DispatchedInput }[] =
    [];
  queue: { documentId: string; action: Action }[] = [];
  ownership: Ownership = {
    hostKey: BOT_KEY,
    botKeysOfProject: () => Promise.resolve({ current: BOT_KEY, former: [] }),
  };
  dispatcher = {
    execute: (documentId: string, _branch: string, actions: Action[]) => {
      for (const action of actions) {
        this.dispatched.push({
          documentId,
          type: action.type,
          input: action.input as DispatchedInput,
        });
        this.queue.push({ documentId, action });
      }
      return Promise.resolve();
    },
  };

  private apply(documentId: string, action: Action): OperationWithContext {
    const input = action.input as DispatchedInput;
    if (action.type === "RAISE_NUMBER_FLOOR") {
      const floor = Math.max(this.floors.get(documentId) ?? 0, input.number);
      this.floors.set(documentId, floor);
      return fixture({
        documentId,
        documentType: PROJECT,
        type: action.type,
        input,
        state: { numberFloor: floor },
      });
    }
    const ticket = this.tickets.get(documentId)!;
    let error: string | undefined;
    if (input.projectId !== ticket.projectId) error = "ProjectMismatch";
    else if (action.type === "ASSIGN_NUMBER") {
      if (ticket.number !== null) error = "NumberAlreadyAssigned";
      else ticket.number = input.number;
    } else if (action.type === "RENUMBER") {
      if (ticket.number !== input.replaces) error = "NumberMismatch";
      else {
        ticket.formerNumbers.push({
          projectId: ticket.projectId,
          number: input.replaces,
          reason: "DUPLICATE",
        });
        ticket.number = input.number;
      }
    }
    return fixture({
      documentId,
      documentType: TICKET,
      type: action.type,
      input,
      error,
      state: structuredClone(ticket),
    });
  }

  create(id: string, projectId: string): OperationWithContext {
    this.tickets.set(id, { projectId, number: null, formerNumbers: [] });
    return fixture({
      documentId: id,
      documentType: TICKET,
      type: "INIT_TICKET",
      input: { projectId },
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: structuredClone(this.tickets.get(id)),
    });
  }

  move(id: string, projectId: string): OperationWithContext {
    const ticket = this.tickets.get(id)!;
    if (ticket.number !== null)
      ticket.formerNumbers.push({
        projectId: ticket.projectId,
        number: ticket.number,
        reason: "MOVED",
      });
    ticket.projectId = projectId;
    ticket.number = null;
    return fixture({
      documentId: id,
      documentType: TICKET,
      type: "MOVE_TO_PROJECT",
      input: { projectId },
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: structuredClone(ticket),
    });
  }

  /** Delivers every stored dispatch to each service, as each drive's instance gets it. */
  async drain(...services: AllocatorService[]) {
    while (this.queue.length > 0) {
      const batch = this.queue
        .splice(0)
        .map(({ documentId, action }) => this.apply(documentId, action));
      for (const service of services) await service.onOperations(batch);
    }
  }

  count(type: string) {
    return this.dispatched.filter((entry) => entry.type === type).length;
  }
}
