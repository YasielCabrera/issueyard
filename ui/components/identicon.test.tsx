// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { blockies, Identicon } from "./identicon.js";

afterEach(cleanup);

const ALICE = "0x7a7a00000000000000000000000000000000037f4";

describe("the identicon", () => {
  it("draws the same mirrored picture for an address in any case", () => {
    const art = blockies(ALICE);
    expect(blockies(ALICE)).toEqual(art);
    expect(art.cells).toHaveLength(64);
    for (let y = 0; y < 8; y++) {
      const row = art.cells.slice(y * 8, y * 8 + 8);
      expect(row).toEqual(row.slice().reverse());
    }
    const lower = render(<Identicon seed={ALICE} />).container.innerHTML;
    cleanup();
    expect(
      render(<Identicon seed={ALICE.toUpperCase()} />).container.innerHTML,
    ).toBe(lower);
  });

  it("draws different addresses differently", () => {
    expect(blockies(ALICE)).not.toEqual(
      blockies("0xb0b0000000000000000000000000000000000002"),
    );
  });
});
