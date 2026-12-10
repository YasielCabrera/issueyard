import type { IProcessorHostModuleBase } from "@powerhousedao/shared/processors";
import { describe, expect, it } from "vitest";
import { documentViewReader, strictDocumentViewReader } from "./workspaces.js";

const named = (name: string) =>
  Object.assign(new Error(`${name} for doc-1`), { name });

function moduleThrowing(error: Error) {
  return {
    getReadModel: () => ({ get: () => Promise.reject(error) }),
  } as unknown as IProcessorHostModuleBase;
}

describe("the strict document reader", () => {
  it.each([
    "DocumentNotFoundError",
    "DocumentPurgedError",
    "DocumentDeletedError",
  ])(
    "reads a document the view doesn't hold (%s) as undefined",
    async (name) => {
      const read = strictDocumentViewReader(moduleThrowing(named(name)));
      expect(await read("doc-1")).toBeUndefined();
    },
  );

  it("reads an absent error that lost its prototype as undefined", async () => {
    const error = named("DocumentNotFoundError");
    Object.setPrototypeOf(error, null);
    expect(error instanceof Error).toBe(false);
    const read = strictDocumentViewReader(moduleThrowing(error));
    expect(await read("doc-1")).toBeUndefined();
  });

  // AC 10-44
  it("reads a document the view returns as deleted as undefined", async () => {
    const stored = (isDeleted: boolean) => ({
      header: { id: "doc-1", documentType: "issueyard/issue" },
      state: { global: {}, document: { isDeleted } },
    });
    const moduleReturning = (document: unknown) =>
      ({
        getReadModel: () => ({ get: () => Promise.resolve(document) }),
      }) as unknown as IProcessorHostModuleBase;
    const deleted = moduleReturning(stored(true));
    expect(await strictDocumentViewReader(deleted)("doc-1")).toBeUndefined();
    expect(await documentViewReader(deleted)("doc-1")).toBeUndefined();
    const live = stored(false);
    expect(await strictDocumentViewReader(moduleReturning(live))("doc-1")).toBe(
      live,
    );
  });

  it("throws when the read fails, where the lenient reader gives undefined", async () => {
    const module = moduleThrowing(new Error("connection reset"));
    await expect(strictDocumentViewReader(module)("doc-1")).rejects.toThrow(
      "connection reset",
    );
    expect(await documentViewReader(module)("doc-1")).toBeUndefined();
  });
});
