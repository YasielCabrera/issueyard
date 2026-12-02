import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { AutomationDB, AutomationService } from "./service.js";

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("automation_claims")
    .addColumn("claim", "text", (col) => col.primaryKey())
    .addColumn("claimed_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("automation_errors")
    .addColumn("document_id", "varchar(255)", (col) => col.notNull())
    .addColumn("error", "text", (col) => col.notNull())
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
}

/** One instance per drive on one namespace and one service (02 "Processor instances"). */
export class Automation extends RelationalDbProcessor<AutomationDB> {
  service: AutomationService | undefined;

  override onOperations(operations: OperationWithContext[]): Promise<void> {
    return this.service?.onOperations(operations) ?? Promise.resolve();
  }

  override onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  static override getNamespace(_driveId: string): string {
    return "Automation";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
}
