import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";

/**
 * The `ticket-index` processor of 02 "Read path". The Index and API lane
 * writes `onOperations`; until then the factory is not registered in
 * `processors/switchboard.ts`, so no cursor moves past operations it skipped.
 */
export class TicketIndex extends RelationalDbProcessor<DB> {
  onOperations(_operations: OperationWithContext[]): Promise<void> {
    return Promise.resolve();
  }

  onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  /** One namespace for every drive (02 "Processor instances"). */
  static override getNamespace(_driveId: string): string {
    return "TicketIndex";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
}
