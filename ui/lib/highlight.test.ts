import { describe, expect, it } from "vitest";
import { grammarOf, highlight, onGrammarLoaded } from "./highlight.js";

const CODE = [
  "deleteItem: global({",
  "  reduce(state, input) {",
  "    throw new errors.ItemNotFound(`No item ${input.id}`);",
  "  },",
  "}),",
].join("\n");

describe("highlight", () => {
  it("names a grammar by name or alias, in any case", () => {
    expect(grammarOf("typescript")).toBe("typescript");
    expect(grammarOf("TS")).toBe("typescript");
    expect(grammarOf(" sh ")).toBe("shellscript");
    expect(grammarOf("brainfudge")).toBeUndefined();
    expect(grammarOf("constructor")).toBeUndefined();
    expect(grammarOf(null)).toBeUndefined();
  });

  it("colors every character of the code once its grammar loads", async () => {
    await new Promise<void>((done) => {
      onGrammarLoaded(done);
      highlight(CODE, "ts");
    });
    const lines = highlight(CODE, "ts");
    expect(lines?.map((line) => line.map((t) => t.content).join(""))).toEqual(
      CODE.split("\n"),
    );
    const keyword = lines?.[2].find((t) => t.content === "throw");
    expect(keyword?.style["--shiki-light"]).toMatch(/^#/);
    expect(keyword?.style["--shiki-dark"]).toMatch(/^#/);
  });

  it("leaves code in an unknown language plain", () => {
    expect(highlight(CODE, "brainfudge")).toBeUndefined();
    expect(highlight(CODE, undefined)).toBeUndefined();
  });
});
