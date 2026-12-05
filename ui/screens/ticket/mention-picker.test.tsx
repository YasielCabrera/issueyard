// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "../../strings/index.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import { MentionTextarea, type MentionCandidate } from "./mention-picker.js";

afterEach(cleanup);

const BOB = "0xb0b0000000000000000000000000000000000002";
const candidates: MentionCandidate[] = [
  {
    link: `[@Bob](mention:${BOB})`,
    name: "Bob",
    handle: "bob",
    unreadable: true,
  },
  {
    link: "[@Claude Code](mention:agent:a1)",
    name: "Claude Code",
    handle: "claude-code",
  },
];

function Host(props: { onValue: (v: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <MentionTextarea
      aria-label="body"
      value={value}
      candidates={candidates}
      onText={(v) => {
        setValue(v);
        props.onValue(v);
      }}
    />
  );
}

describe("the @ picker", () => {
  it("inserts a member link, warning when they can't see the project", async () => {
    let last = "";
    render(<Host onValue={(v) => (last = v)} />);
    await userEvent.type(screen.getByLabelText("body"), "hi @bo");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(
      screen.getByText(t("mention.unreadable", { name: "Bob" })),
    ).toBeTruthy();
    await userEvent.keyboard("{Enter}");
    expect(last).toBe(`hi [@Bob](mention:${BOB}) `);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("inserts an agent link and closes on Escape", async () => {
    let last = "";
    render(<Host onValue={(v) => (last = v)} />);
    await userEvent.type(screen.getByLabelText("body"), "@cl");
    await userEvent.keyboard("{Enter}");
    expect(last).toBe("[@Claude Code](mention:agent:a1) ");
    await userEvent.type(screen.getByLabelText("body"), "@b");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("mention chips", () => {
  const context = (members?: MarkdownContext["members"]): MarkdownContext => ({
    slug: "acme",
    ticketId: "t",
    projects: [],
    tickets: [],
    attachments: [],
    keyOf: () => "TL-1",
    members,
  });

  it("shows the member's current name and falls back to the link text", () => {
    const text = `cc [@Old Name](mention:${BOB})`;
    const view = render(
      <Markdown
        text={text}
        context={context([
          { address: BOB, handle: "bob", displayName: "Robert" },
        ])}
      />,
    );
    expect(
      view.container.querySelector("[data-slot=mention]")!.textContent,
    ).toBe("@Robert");
    view.unmount();
    const plain = render(<Markdown text={text} context={context()} />);
    expect(
      plain.container.querySelector("[data-slot=mention]")!.textContent,
    ).toBe("@Old Name");
  });
});
