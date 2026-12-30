import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { IssueIndex, type DB } from "../../../processors/issue-index/index.js";
import { documents } from "./documents.js";

/** An empty `issue-index` on a test database the caller destroys, with the documents it resolves. */
export async function openIndex() {
  const db = createTestRelationalDb();
  const namespace = IssueIndex.getNamespace("d");
  const store = await db.createNamespace<DB>(namespace);
  const docs = documents();
  const index = new IssueIndex(namespace, {}, store, "d", docs.resolver);
  await index.initAndUpgrade();
  return { db, store, docs, index };
}
