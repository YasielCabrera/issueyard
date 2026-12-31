import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { afterEach, describe, expect, it } from "vitest";
import { ALICE } from "../../tests/harness/operations/fixtures.js";
import { openIndex } from "../../tests/harness/operations/open-index.js";
import * as reads from "./reads.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

async function seeded(titles: string[]) {
  const { db: opened, store, docs, index } = await openIndex();
  db = opened;
  const ops = [docs.initWorkspace(), docs.initProject("p1", "IY")];
  titles.forEach((title, i) => {
    ops.push(docs.initIssue(`t${i + 1}`, "p1", { title }));
    ops.push(docs.assignNumber(`t${i + 1}`, i + 1));
  });
  await index.onOperations(ops);
  const scope = await reads.scopeOf(store, "w1", ALICE, () =>
    Promise.resolve({ kind: "all" as const }),
  );
  const search = (text: string) =>
    reads.searchIssues(
      store,
      scope,
      { text, includeArchived: false, first: 10 },
      "degraded",
    );
  return { docs, index, search };
}

describe("degraded search", () => {
  // AC 06-37
  it("ranks a title match above a comment-only match, and returns no marks", async () => {
    const { docs, index, search } = await seeded(["Billing", "Billing two"]);
    await index.onOperations([
      docs.issueOp("t1", "ADD_COMMENT", (s) =>
        s.comments.push({
          id: "c1",
          body: "the deploy failed again",
          deletedAt: null,
        }),
      ),
      docs.issueOp("t2", "SET_TITLE", (s) => (s.title = "Deploy pipeline")),
    ]);
    const hits = await search("deploy");
    expect(hits.map((hit) => hit.row.key)).toEqual(["IY-2", "IY-1"]);
    expect(hits[1]).toMatchObject({
      titleMarked: null,
      snippetSource: "COMMENT",
      snippet: "the deploy failed again",
    });
  });

  it("matches words anywhere, phrases as one substring, and leaves out excluded words", async () => {
    const { search } = await seeded([
      "Catalog search",
      "Login form",
      "Login form broken",
    ]);
    const keys = async (text: string) =>
      (await search(text)).map((hit) => hit.row.key);
    expect(await keys("log")).toEqual(
      expect.arrayContaining(["IY-1", "IY-2", "IY-3"]),
    );
    expect(await keys('"form broken"')).toEqual(["IY-3"]);
    expect(await keys("login -broken")).toEqual(["IY-2"]);
    expect(await keys("IY-2")).toEqual(["IY-2"]);
    expect(await keys("100%")).toEqual([]);
  });
});
