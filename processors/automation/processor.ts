import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { ROSTER_TYPE, rosterOperated } from "../shared/index.js";
import { upPrEvents } from "./pull-requests.js";
import type { AutomationDB, AutomationService } from "./service.js";

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("automation_claims")
    .addColumn("claim", "text", (col) => col.primaryKey())
    .addColumn("claimed_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("automation_adoptions")
    .addColumn("document_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("version", "integer", (col) => col.notNull())
    .addColumn("adopted_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("automation_parents")
    .addColumn("ticket_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("parent_id", "varchar(255)")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("automation_parents_parent")
    .on("automation_parents")
    .column("parent_id")
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("automation_errors")
    .addColumn("document_id", "varchar(255)", (col) => col.notNull())
    .addColumn("error", "text", (col) => col.notNull())
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await upPrEvents(db);
}

/** One instance per drive on one namespace and one service (02 "Processor instances"). */
export class Automation extends RelationalDbProcessor<AutomationDB> {
  service: AutomationService | undefined;

  override onOperations(operations: OperationWithContext[]): Promise<void> {
    const rosters = new Set<string>();
    const rest = operations.filter((entry) => {
      if (entry.context.documentType !== ROSTER_TYPE) return true;
      rosters.add(entry.context.documentId);
      return false;
    });
    for (const rosterId of rosters) rosterOperated(rosterId);
    return this.service?.onOperations(rest) ?? Promise.resolve();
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
