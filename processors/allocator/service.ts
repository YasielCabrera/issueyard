/**
 * The allocator job of 02 "Allocator protocol": triggers, dispatches and the
 * sweep. It runs only for workspaces whose bot key is this Switchboard's key,
 * and never throws out of `onOperations`: every failure goes to
 * `allocator_errors`.
 */
import { deletedDocumentId } from "@powerhousedao/shared/processors";
import type { Action, OperationWithContext } from "document-model";
import { Project } from "../../document-models/project/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import {
  DOCUMENT_TYPES,
  actionType,
  applied,
  globalStateOf,
  inputOf,
  messageOf,
  operationTime,
  signedByBot,
  signerOf,
  type BotKeys,
} from "../shared/index.js";
import {
  markDeleted,
  markMovedOut,
  markSuperseded,
  observeFloor,
  pendingFloors,
  pendingNumbers,
  raiseFloorFor,
  recordError,
  recordStoredNumber,
  takeNumber,
  type AllocatorDb,
  type FloorDispatch,
  type NumberDispatch,
} from "./store.js";

/** The sweep repeats a dispatch whose row is this old and still not stored. */
export const REDISPATCH_AFTER_MS = 60_000;

export type Dispatcher = {
  execute(
    documentId: string,
    branch: string,
    actions: Action[],
  ): Promise<unknown>;
};

/** Who owns a project's workspace, read from documents by the factory. */
export type Ownership = {
  /** This Switchboard's own app key (`module.host.key`). */
  hostKey: string | undefined;
  /** The bot keys of the project's workspace; undefined while it can't be read. */
  botKeysOfProject(projectId: string): Promise<BotKeys | undefined>;
};

type TicketState = {
  projectId: string;
  number: number | null;
};
type NumberInput = { number: number; projectId: string; replaces?: number };

export class AllocatorService {
  private readonly db: AllocatorDb;
  private readonly dispatcher: Dispatcher;
  private readonly ownership: Ownership;
  private readonly clock: () => Date;

  constructor(
    db: AllocatorDb,
    dispatcher: Dispatcher,
    ownership: Ownership,
    clock: () => Date = () => new Date(),
  ) {
    this.db = db;
    this.dispatcher = dispatcher;
    this.ownership = ownership;
    this.clock = clock;
  }

  private async owns(projectId: string): Promise<boolean> {
    const keys = await this.ownership.botKeysOfProject(projectId);
    return (
      keys !== undefined &&
      this.ownership.hostKey !== undefined &&
      keys.current === this.ownership.hostKey
    );
  }

  async onOperations(entries: readonly OperationWithContext[]): Promise<void> {
    for (const entry of entries) {
      try {
        await this.handle(entry);
      } catch (error) {
        await this.fail(entry.context.documentId, error);
      }
    }
  }

  private async fail(documentId: string, error: unknown): Promise<void> {
    try {
      await recordError(this.db, documentId, messageOf(error), this.clock());
    } catch {
      // The error table itself is unreachable; nothing else to record it in.
    }
  }

  private async handle(entry: OperationWithContext): Promise<void> {
    const { documentType, documentId } = entry.context;
    if (documentType === DOCUMENT_TYPES.project) {
      const state = globalStateOf<{ numberFloor?: number }>(entry);
      if (typeof state?.numberFloor === "number")
        await observeFloor(this.db, documentId, state.numberFloor);
      return;
    }
    if (documentType !== DOCUMENT_TYPES.ticket) return;

    const deleted = deletedDocumentId(entry);
    if (deleted !== undefined) {
      const floors = await markDeleted(
        this.db,
        deleted,
        entry.operation.id,
        this.clock(),
      );
      for (const floor of floors) await this.dispatchFloorIfOwned(floor);
      return;
    }
    if (entry.context.scope !== "global") return;

    switch (actionType(entry)) {
      case "INIT_TICKET":
      case "MOVE_TO_PROJECT":
        return this.onCreateOrMove(entry);
      case "ASSIGN_NUMBER":
      case "RENUMBER":
        return this.onNumber(entry);
    }
  }

  private async onCreateOrMove(entry: OperationWithContext): Promise<void> {
    if (!applied(entry)) return;
    const state = globalStateOf<TicketState>(entry);
    if (!state?.projectId) return;
    const ticketId = entry.context.documentId;
    const projectId = state.projectId;
    if (!(await this.owns(projectId))) return;
    // Marking the old rows MOVED_OUT is idempotent, so it needs no claim.
    if (actionType(entry) === "MOVE_TO_PROJECT")
      await markMovedOut(this.db, ticketId, projectId);
    // A replay with the latest state of a numbered ticket: its ASSIGN_NUMBER
    // replays too and records the number, so nothing is taken here.
    if (state.number !== null) return;
    const taken = await takeNumber(
      this.db,
      ticketId,
      projectId,
      this.clock(),
      entry.operation.id,
    );
    if (!taken?.fresh) return;
    await this.dispatchNumber(taken);
    if (taken.firstFloor) await this.dispatchFloor(taken.firstFloor);
  }

  private async onNumber(entry: OperationWithContext): Promise<void> {
    const input = inputOf<NumberInput>(entry);
    const keys = await this.ownership.botKeysOfProject(input.projectId);
    // A bot-only operation from any other signer is forged and triggers
    // nothing (02 "Side effects").
    if (!keys || !signedByBot(signerOf(entry), keys, operationTime(entry)))
      return;
    const ticketId = entry.context.documentId;
    const now = this.clock();
    if (applied(entry)) {
      const repair = await recordStoredNumber(
        this.db,
        {
          ticketId,
          projectId: input.projectId,
          number: input.number,
          at: operationTime(entry),
        },
        now,
      );
      if (repair && (await this.owns(repair.projectId)))
        await this.dispatchNumber(repair);
      return;
    }
    // A refused dispatch: the state says whether the number arrived anyway
    // (NumberAlreadyAssigned for the same number), a move superseded it
    // (ProjectMismatch), or another allocator got there first.
    const state = globalStateOf<TicketState>(entry);
    if (!state) return;
    if (state.projectId === input.projectId && state.number === input.number) {
      await recordStoredNumber(
        this.db,
        {
          ticketId,
          projectId: input.projectId,
          number: input.number,
          at: operationTime(entry),
        },
        now,
      );
      return;
    }
    await markSuperseded(this.db, input.projectId, input.number, now);
    if (state.projectId !== input.projectId) {
      const floor = await raiseFloorFor(this.db, input.projectId, input.number);
      if (floor) await this.dispatchFloorIfOwned(floor);
    }
  }

  private async dispatchFloorIfOwned(floor: FloorDispatch): Promise<void> {
    if (await this.owns(floor.projectId)) await this.dispatchFloor(floor);
  }

  private async dispatchNumber(dispatch: NumberDispatch): Promise<void> {
    const at = this.clock().toISOString();
    const action =
      dispatch.replaces === null
        ? Ticket.actions.assignNumber({
            number: dispatch.number,
            projectId: dispatch.projectId,
            at,
          })
        : Ticket.actions.renumber({
            number: dispatch.number,
            projectId: dispatch.projectId,
            replaces: dispatch.replaces,
            at,
          });
    try {
      await this.dispatcher.execute(dispatch.ticketId, "main", [action]);
    } catch (error) {
      await this.fail(dispatch.ticketId, error);
    }
  }

  private async dispatchFloor(floor: FloorDispatch): Promise<void> {
    try {
      await this.dispatcher.execute(floor.projectId, "main", [
        Project.actions.raiseNumberFloor({
          number: floor.floor,
          at: this.clock().toISOString(),
        }),
      ]);
    } catch (error) {
      await this.fail(floor.projectId, error);
    }
  }

  /**
   * 02 "Re-dispatch": repeats every dispatch the documents don't show yet.
   * The timer passes no project and keeps the 60-second grace; **Retry** on a
   * project's banner passes the project and `graceMs: 0`.
   */
  async sweep(
    options: { projectId?: string; graceMs?: number } = {},
  ): Promise<{ numbers: number; floors: number }> {
    const now = this.clock();
    const before = new Date(
      now.getTime() - (options.graceMs ?? REDISPATCH_AFTER_MS),
    );
    let numbers = 0;
    let floors = 0;
    try {
      for (const pending of await pendingNumbers(
        this.db,
        before,
        options.projectId,
      )) {
        if (!(await this.owns(pending.projectId))) continue;
        await this.dispatchNumber(pending);
        numbers += 1;
      }
      for (const floor of await pendingFloors(this.db, options.projectId)) {
        if (!(await this.owns(floor.projectId))) continue;
        await this.dispatchFloor(floor);
        floors += 1;
      }
    } catch (error) {
      await this.fail(options.projectId ?? "sweep", error);
    }
    return { numbers, floors };
  }

  /** Dispatches the `RENUMBER`s a rebuild found. */
  async dispatchRepairs(repairs: readonly NumberDispatch[]): Promise<void> {
    for (const repair of repairs)
      if (await this.owns(repair.projectId)) await this.dispatchNumber(repair);
  }
}
