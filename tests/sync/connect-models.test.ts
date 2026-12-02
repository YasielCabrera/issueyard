// Connect's worker registers the models of the project's document-models
// bundle beside its own built-in ones, which lack powerhouse/reactor-group
// on 6.3.0-dev.17. A workspace's rosters are group documents, so the bundle
// must carry the group model; codegen rewrites the barrel and can drop it.
import { expect, it } from "vitest";
import * as bundle from "../../document-models/index.js";

it("ships the group model in the project's document-models bundle", () => {
  const types = Object.values(bundle).flatMap((value) => {
    const id = (value as { documentModel?: { global?: { id?: unknown } } })
      ?.documentModel?.global?.id;
    return typeof id === "string" ? [id] : [];
  });
  expect(types).toContain("powerhouse/reactor-group");
  expect(types).toContain("ticket-landia/workspace");
});
