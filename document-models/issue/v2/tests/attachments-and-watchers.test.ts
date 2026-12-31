import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  BOB,
  expectNoOp,
  expectRejected,
} from "../../../shared/testing.js";
import { actions, apply, created, reducer } from "./helpers.js";

const at = AT;
const MiB = 1024 * 1024;
const ref = (n: number) =>
  `attachment://v1:${n.toString(16).padStart(64, "0")}` as const;
const attach = (
  n: number,
  sizeBytes = 1024,
  mimeType = "image/png",
  id = `att-${n}`,
) =>
  actions.addAttachment({
    id,
    ref: ref(n),
    name: `file-${n}.png`,
    mimeType,
    sizeBytes,
    at,
  });

describe("attachments", () => {
  it("adds and removes attachments", () => {
    let document = reducer(created(), attach(1));
    expect(document.state.global.attachments).toStrictEqual([
      {
        id: "att-1",
        ref: ref(1),
        name: "file-1.png",
        mimeType: "image/png",
        sizeBytes: 1024,
        createdAt: AT,
      },
    ]);
    document = reducer(document, actions.removeAttachment({ id: "att-1", at }));
    expect(document.state.global.attachments).toStrictEqual([]);
  });

  it("accepts an image of 10 MiB and another file of 50 MiB", () => {
    const document = apply(
      created(),
      attach(1, 10 * MiB),
      attach(2, 50 * MiB, "application/pdf"),
    );
    expect(document.state.global.attachments).toHaveLength(2);
  });

  // AC 05-31
  it("treats a ref already attached, or an unknown id on removal, as a no-op", () => {
    const document = reducer(created(), attach(1));
    expectNoOp(reducer, document, attach(1, 1024, "image/png", "att-again"));
    expectNoOp(
      reducer,
      document,
      actions.removeAttachment({ id: "missing", at }),
    );
  });

  // AC 05-29
  // AC 05-31
  it("fails with AttachmentEmpty, AttachmentTooLarge and AttachmentLimit", () => {
    expectRejected(reducer, created(), attach(1, 0), "AttachmentEmpty");
    expectRejected(
      reducer,
      created(),
      attach(1, 10 * MiB + 1, "IMAGE/JPEG"),
      "AttachmentTooLarge",
    );
    expectRejected(
      reducer,
      created(),
      attach(1, 50 * MiB + 1, "application/zip"),
      "AttachmentTooLarge",
    );
    const full = apply(
      created(),
      ...Array.from({ length: 100 }, (_, i) => attach(i + 1)),
    );
    expect(full.state.global.attachments).toHaveLength(100);
    expectRejected(reducer, full, attach(101), "AttachmentLimit");
  });
});

describe("watchers", () => {
  it("records explicit watch and unwatch choices per address", () => {
    const document = apply(
      created(),
      actions.watch({ address: ALICE, at }),
      actions.unwatch({ address: BOB, at }),
      actions.unwatch({ address: `0x${ALICE.slice(2).toUpperCase()}`, at }),
      actions.watch({ address: BOB, at }),
    );
    expect(document.state.global.watchers).toStrictEqual([
      { address: ALICE, subscribed: false },
      { address: BOB, subscribed: true },
    ]);
  });
});
