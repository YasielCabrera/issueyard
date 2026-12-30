import { describe, expect, it } from "vitest";
import { manyResult, settledOf, type Settled } from "./many.js";
import { inputError } from "./schema.js";

const created = (id: string, extra: Record<string, unknown> = {}) => ({
  issue: { id },
  existing: false,
  published: false,
  applied: [{ operation: "INIT_ISSUE", documentId: id }],
  failed: [],
  ...extra,
});

describe("iy_issue_create_many results", () => {
  // AC 10-55
  it("keep item order and give every list entry its item's index", () => {
    const entries: Settled[] = [
      {
        index: 2,
        error: {
          code: "stale_revision",
          message: "Stale.",
          details: {
            failed: [
              {
                operation: "INIT_ISSUE",
                documentId: "c",
                code: "stale_revision",
                message: "Stale.",
              },
            ],
          },
        },
      },
      { index: 0, result: created("a", { publishReason: "github_posting" }) },
      {
        index: 1,
        error: {
          code: "invalid_input",
          message: "No label.",
          details: { field: "labels" },
        },
      },
    ];
    const built = manyResult(entries);
    expect(built).toEqual({
      value: {
        results: [
          {
            index: 0,
            issue: { id: "a" },
            existing: false,
            published: false,
            publishReason: "github_posting",
          },
          { index: 1, error: (entries[2] as { error: unknown }).error },
          { index: 2, error: (entries[0] as { error: unknown }).error },
        ],
        applied: [{ index: 0, operation: "INIT_ISSUE", documentId: "a" }],
        failed: [
          { index: 1, code: "invalid_input", message: "No label." },
          {
            index: 2,
            operation: "INIT_ISSUE",
            documentId: "c",
            code: "stale_revision",
            message: "Stale.",
          },
        ],
      },
    });
    const value = (built as { value: Record<string, unknown> }).value;
    expect(manyResult(settledOf(value))).toEqual(built);
  });

  it("are the first failure's error when every item failed", () => {
    const built = manyResult([
      {
        index: 1,
        error: { code: "denied", message: "No.", details: { reason: "role" } },
      },
      {
        index: 0,
        error: { code: "invalid_input", message: "Bad.", details: {} },
      },
    ]);
    expect(built).toMatchObject({
      error: {
        code: "invalid_input",
        message: "Bad.",
        details: { failed: [{ index: 0 }, { index: 1 }] },
      },
    });
    const error = (built as { error: { details: Record<string, unknown> } })
      .error;
    expect(settledOf(error as never).map((entry) => entry.index)).toEqual([
      0, 1,
    ]);
  });

  it("are no error when every item already existed", () => {
    expect(
      manyResult([
        { index: 0, result: { ...created("a"), existing: true, applied: [] } },
      ]),
    ).toMatchObject({ value: { applied: [], failed: [] } });
  });
});

describe("iy_issue_create_many input", () => {
  // AC 10-55
  it("checks the call's shape, and leaves each item to its own check", () => {
    expect(
      inputError("iy_issue_create_many", { items: [{ nope: 1 }] }),
    ).toBeUndefined();
    expect(inputError("iy_issue_create_many", { items: [] })).toMatchObject({
      details: { field: "items" },
    });
    expect(
      inputError("iy_issue_create_many", {
        items: Array.from({ length: 26 }, () => ({ title: "x" })),
      }),
    ).toMatchObject({ details: { field: "items" } });
    expect(inputError("iy_issue_create_many", { items: ["x"] })).toMatchObject({
      details: { field: "items" },
    });
    expect(inputError("iy_issue_create", { nope: 1 })).toBeDefined();
  });
});
