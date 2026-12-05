import {
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";

/**
 * Holds the invite, device, replica and workspace-move tables. The index
 * subgraph's mutations write them through the modules of this folder; the
 * processor itself reacts to no operation yet.
 */
export class Sharing extends RelationalDbProcessor<DB> {
  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId: string,
  ) {
    super(namespace, filter, relationalDb, driveId);
  }

  override onOperations(_operations: OperationWithContext[]): Promise<void> {
    return Promise.resolve();
  }

  override onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  static override getNamespace(_driveId: string): string {
    return "Sharing";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
}
