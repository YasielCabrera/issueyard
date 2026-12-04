import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { up } from "./migrations.js";
import type { GithubSyncDB } from "./schema.js";
import type { GithubSyncService } from "./service.js";

/**
 * One instance per drive on one namespace and one service, so the schedule
 * and the routes exist once per process (02 "Processor instances"). Every
 * drive's instance receives every operation; the service's reactions are
 * safe to repeat.
 */
export class GithubSync extends RelationalDbProcessor<GithubSyncDB> {
  service: GithubSyncService | undefined;
  /** Called once when the host disconnects this instance. */
  disconnected: (() => void) | undefined;

  override onOperations(operations: OperationWithContext[]): Promise<void> {
    return this.service?.onOperations(operations) ?? Promise.resolve();
  }

  override onDisconnect(): Promise<void> {
    this.disconnected?.();
    this.disconnected = undefined;
    return Promise.resolve();
  }

  static override getNamespace(_driveId: string): string {
    return "GithubSync";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
}
