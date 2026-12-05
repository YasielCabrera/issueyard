import { describe, expect, it } from "vitest";
import { agentMentions, parseMentions, resolveMentions } from "./mentions.js";

const ALICE = "0x5290000000000000000000000000000000069ee7";
const members = [
  { address: ALICE, handle: "alice", githubLogin: "alice-gh" },
  { address: "0x00000000000000000000000000000000000000b2", handle: "bob" },
];

describe("parseMentions", () => {
  it("reads the four forms", () => {
    const text = `[@Alice Ng](mention:${ALICE.toUpperCase().replace("0X", "0x")}) [@Claude](mention:agent:ag1) @bob @${ALICE}`;
    expect(parseMentions(text)).toEqual([
      { kind: "member", address: ALICE },
      { kind: "agent", agentId: "ag1" },
      { kind: "handle", handle: "bob" },
    ]);
  });

  it("ignores code, other links' text and a letter before the @", () => {
    const text = [
      "mail a@b.com and x_@bob",
      "`@bob` and [see @alice](https://example.com)",
      "```",
      "@alice",
      "```",
      "end @carol.",
    ].join("\n");
    expect(parseMentions(text)).toEqual([{ kind: "handle", handle: "carol" }]);
  });

  it("lists a person once", () => {
    expect(parseMentions("@Bob @bob @BOB")).toHaveLength(1);
  });
});

describe("resolveMentions", () => {
  it("resolves a handle, then a GitHub login, ignoring case", () => {
    expect(
      resolveMentions(parseMentions("@ALICE @alice-gh @nobody"), members),
    ).toEqual([ALICE]);
  });

  it("drops agents and addresses that are no member", () => {
    const text =
      "[@C](mention:agent:x) @0x1111111111111111111111111111111111111111";
    expect(resolveMentions(parseMentions(text), members)).toEqual([]);
    expect(agentMentions(text)).toEqual(["x"]);
  });
});
