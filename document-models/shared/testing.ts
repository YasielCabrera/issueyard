/**
 * Helpers for the reducer tests of every model. Tests only; no model imports
 * this file.
 */

import { expect } from "vitest";

export const AT = "2026-12-01T10:00:00.000Z";
export const LATER = "2026-12-02T10:00:00.000Z";

export const ALICE = "0xa11ce00000000000000000000000000000000001";
export const BOB = "0xb0b0000000000000000000000000000000000002";
export const BOT = "0xb07000000000000000000000000000000000000b";

/** `action` as if `address` signed it with `appKey` (Q18 `context.signer`). */
export function signedBy<A>(
  action: A,
  address: string,
  appKey = `did:key:${address.slice(2, 8)}`,
): A {
  return {
    ...action,
    context: {
      signer: {
        user: { address, networkId: "eip155", chainId: 1 },
        app: { name: "ticket-landia-user", key: appKey },
        signatures: [],
      },
    },
  };
}

type Recorded = { error?: string; errorCode?: string; errorName?: string };
type WithOperations = { operations: object };

/** The last global operation of `document`, where a rejection is recorded. */
export const lastOperation = (document: WithOperations) =>
  (document.operations as { global: Recorded[] }).global.at(-1)!;

const screamingSnake = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();

type Apply = (document: never, action: never) => unknown;
type Checked = WithOperations & { state: { global: unknown } };

function run<R extends Apply>(
  reducer: R,
  document: Parameters<R>[0],
  action: Parameters<R>[1],
) {
  const after = (reducer as unknown as (d: unknown, a: unknown) => Checked)(
    document,
    action,
  );
  return { before: document as Checked, after };
}

/**
 * Applies `action` and checks that its reducer threw the declared error
 * `name`, with the code 03 derives from it, and changed nothing.
 */
export function expectRejected<R extends Apply>(
  reducer: R,
  document: Parameters<R>[0],
  action: Parameters<R>[1],
  name: string,
) {
  const { before, after } = run(reducer, document, action);
  const operation = lastOperation(after);
  expect(operation.errorName).toBe(name);
  expect(operation.errorCode).toBe(screamingSnake(name));
  expect(after.state.global).toStrictEqual(before.state.global);
}

/** Applies `action` and checks that it applied and changed nothing. */
export function expectNoOp<R extends Apply>(
  reducer: R,
  document: Parameters<R>[0],
  action: Parameters<R>[1],
) {
  const { before, after } = run(reducer, document, action);
  expect(lastOperation(after).error).toBeUndefined();
  expect(after.state.global).toStrictEqual(before.state.global);
}
