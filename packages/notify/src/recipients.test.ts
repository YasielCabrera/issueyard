import { describe, expect, it } from "vitest";
import { selectRecipients } from "./recipients.js";

const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";
const all = () => true;

describe("selectRecipients", () => {
  it("removes a member actor", () => {
    const actor = { kind: "HUMAN" as const, address: A };
    expect(
      selectRecipients(
        [
          { address: A, type: "commented" },
          { address: B, type: "commented" },
        ],
        actor,
        all,
      ),
    ).toEqual([{ address: B, type: "commented" }]);
  });

  it("removes an agent's human, except for plan_ready and mentioned", () => {
    const actor = { kind: "AGENT" as const, address: null, human: A };
    const candidates = [
      { address: A, type: "commented" as const },
      { address: A, type: "plan_ready" as const },
    ];
    expect(selectRecipients(candidates, actor, all)).toEqual([
      { address: A, type: "plan_ready" },
    ]);
  });

  it("removes nobody for the bot but a mapped GitHub member", () => {
    const actor = { kind: "BOT" as const, address: null, mappedMember: B };
    const result = selectRecipients(
      [
        { address: A, type: "commented" },
        { address: B, type: "commented" },
      ],
      actor,
      all,
    );
    expect(result.map((r) => r.address)).toEqual([A]);
  });

  it("keeps the first type in the precedence order per person", () => {
    const actor = { kind: "BOT" as const, address: null };
    const result = selectRecipients(
      [
        { address: A, type: "commented" },
        { address: A, type: "assigned" },
        { address: A, type: "status_changed" },
      ],
      actor,
      all,
    );
    expect(result).toEqual([{ address: A, type: "assigned" }]);
  });

  it("drops people who aren't eligible", () => {
    expect(
      selectRecipients(
        [{ address: A, type: "assigned" }],
        { kind: "BOT", address: null },
        () => false,
      ),
    ).toEqual([]);
  });
});
