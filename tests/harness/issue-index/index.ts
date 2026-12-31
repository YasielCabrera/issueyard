/** An `issue-index` on a test database, one instance per drive, closed after each test. */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { OperationWithContext } from "document-model";
import { afterEach } from "vitest";
import { IssueIndex } from "../../../processors/issue-index/processor.js";
import type { DB } from "../../../processors/issue-index/schema.js";
import type { Docs } from "../operations/documents.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

export async function openIndex(docs: Docs, drives = ["drive-w1"]) {
  db = createTestRelationalDb();
  const namespace = IssueIndex.getNamespace("any");
  const store = await db.createNamespace<DB>(namespace);
  const instances = drives.map(
    (drive) => new IssueIndex(namespace, {}, store, drive, docs.resolver),
  );
  for (const instance of instances) await instance.initAndUpgrade();
  const deliver = async (...entries: OperationWithContext[]) => {
    for (const instance of instances) await instance.onOperations(entries);
  };
  return { store, instances, deliver };
}
