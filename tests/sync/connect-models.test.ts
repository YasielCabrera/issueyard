// Connect's worker registers the models of the project's document-models
// bundle beside its own built-in ones, which lack powerhouse/reactor-group
// on 6.3.0-dev.17. A workspace's rosters are group documents, so the bundle
// must carry the group model; codegen rewrites the barrel and can drop it.
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { AttachmentSchemaCompiler } from "@powerhousedao/reactor-attachments";
import type { DocumentModelModule } from "document-model";
import * as bundle from "../../document-models/index.js";
import { documentModels } from "../../document-models/versions.js";

it("ships the group model in the project's document-models bundle", () => {
  const types = Object.values(bundle).flatMap((model) =>
    "documentModel" in model ? [model.documentModel.global.id] : [],
  );
  expect(types).toContain("powerhouse/reactor-group");
  expect(types).toContain("issueyard/workspace");
});

it("exports every version from the package, the latest first", async () => {
  const entry = await readFile(new URL("../../index.ts", import.meta.url));
  expect(entry.toString()).toContain("./document-models/versions.js");
  const named = documentModels.map(
    (model) => `${model.documentModel.global.id} ${model.version}`,
  );
  expect(new Set(named).size).toBe(named.length);
  const accounts = named.filter((name) => name.startsWith("issueyard/account"));
  expect(accounts).toEqual([3, 1, 2].map((v) => `issueyard/account ${v}`));
  expect(named).toContain("issueyard/issue 1");
  expect(named).toContain("powerhouse/reactor-group 1");
});

it("compiles the attachment index for every shipped model that can hold an attachment", () => {
  const compiler = new AttachmentSchemaCompiler();
  const actions = new Set<string>();
  for (const model of Object.values(bundle)) {
    if (!("documentModel" in model)) continue;
    const { id, specifications } = model.documentModel.global;
    // PH-325: the compiler rejects the @equals directive of an actor label.
    // A plan has no attachments, so its operations index nothing.
    if (id === "issueyard/plan") continue;
    const spec = specifications.find((s) => s.version === model.version);
    expect(spec, id).toBeDefined();
    for (const module of spec!.modules) {
      for (const operation of module.operations) {
        if (!operation.name) continue;
        const key = [id, spec!.version, operation.name].join("/");
        // The compiler reads the stored specification. It doesn't invoke
        // the reducers whose action types differ between model versions.
        compiler.forModuleAction(
          model as unknown as DocumentModelModule,
          operation.name,
        );
        actions.add(key);
      }
    }
  }
  expect(actions).toContain("issueyard/issue/1/ADD_ATTACHMENT");
  expect(actions).toContain("issueyard/issue/2/ADD_ATTACHMENT");
});
