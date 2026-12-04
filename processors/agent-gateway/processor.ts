import {
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { IndexWatch } from "./lag.js";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";
import { revokedAgentKeys } from "./revoked.js";
import { dropBatches } from "./writes.js";

/**
 * Holds the pairing, call and prepared-write tables; the routes do the
 * work. It watches workspaces for `REVOKE_AGENT`, however it arrives, and
 * drops the key's prepared batches (10 "Expiry and revocation"), and notes
 * ticket operations for the index-lag check of the list tools.
 */
export class AgentGateway extends RelationalDbProcessor<DB> {
  private readonly watch: IndexWatch;

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId: string,
  ) {
    super(namespace, filter, relationalDb, driveId);
    this.watch = new IndexWatch(driveId);
  }

  override async onOperations(
    operations: OperationWithContext[],
  ): Promise<void> {
    this.watch.onOperations(
      operations.filter(
        (entry) => entry.context.documentType === "ticket-landia/ticket",
      ),
    );
    for (const entry of operations) {
      if (entry.operation.action.type !== "REVOKE_AGENT") continue;
      const id = (entry.operation.action.input as { id?: string }).id;
      const raw = entry.context.resultingState;
      const agents = raw
        ? (
            JSON.parse(raw) as {
              state?: {
                global?: { agents?: { id: string; appKey: string }[] };
              };
            }
          ).state?.global?.agents
        : undefined;
      const appKey = agents?.find((agent) => agent.id === id)?.appKey;
      if (!appKey) continue;
      revokedAgentKeys().add(appKey);
      await dropBatches(this.relationalDb, appKey);
    }
  }

  override onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  static override getNamespace(_driveId: string): string {
    return "AgentGateway";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
}
