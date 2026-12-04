import { Ticket } from "document-models/ticket";
import { describe, expect, it } from "vitest";
import type { TicketDocument } from "../../lib/workspace.js";
import { ALICE, BOB, signed, ticket } from "../testing/documents.js";
import {
  activityEntries,
  foldRows,
  groupEntries,
  type Names,
  type Operation,
} from "./activity.js";

const names: Names = {
  status: (id) => id,
  label: (id) => id,
  person: (a) => a.address ?? "",
  ticket: (id) => id,
  project: (id) => id,
  priority: (p) => p,
  date: (d) => d,
};

/** Applies actions to a ticket at the given minutes after 10:00, signed by each address. */
function history(
  steps: [
    number,
    string,
    (
      | ReturnType<typeof Ticket.actions.addLabel>
      | ReturnType<typeof Ticket.actions.addComment>
    ),
  ][],
) {
  let doc: TicketDocument = ticket();
  for (const [minute, address, action] of steps) {
    const timed = {
      ...action,
      timestampUtcMs: new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString(),
    };
    doc = Ticket.reducer(doc, signed(timed, address));
  }
  return doc.operations.global as unknown as Operation[];
}

const at = "2026-12-01T10:00:00.000Z";
const label = (id: string) => Ticket.actions.addLabel({ labelId: id, at });

describe("activity grouping", () => {
  // AC 05-15
  it("merges ten label changes by one person within three minutes into one row, and a comment between them splits it", () => {
    const ten = Array.from(
      { length: 10 },
      (_, i) =>
        [i * 0.3, ALICE, label(`l${i}`)] as [
          number,
          string,
          ReturnType<typeof label>,
        ],
    );
    const rows = groupEntries(activityEntries(history(ten), names));
    expect(rows.map((r) => r.kind)).toEqual(["single", "group"]);
    expect(rows[1].kind === "group" && rows[1].entries).toHaveLength(10);

    const split = history([
      ...ten.slice(0, 5),
      [
        1.6,
        ALICE,
        Ticket.actions.addComment({
          id: "c1",
          body: "Wait",
          internal: false,
          at,
        }),
      ],
      ...ten.slice(5),
    ]);
    const splitRows = groupEntries(activityEntries(split, names));
    expect(
      splitRows.map((r) =>
        r.kind === "group" ? `group:${r.entries.length}` : r.entry.family,
      ),
    ).toEqual(["created", "group:5", "comment", "group:5"]);
  });

  it("doesn't merge across people or past a 5 minute gap", () => {
    const rows = groupEntries(
      activityEntries(
        history([
          [1, ALICE, label("a")],
          [2, BOB, label("b")],
          [3, BOB, label("c")],
          [9, BOB, label("d")],
        ]),
        names,
      ),
    );
    expect(
      rows.map((r) => (r.kind === "group" ? r.entries.length : 1)),
    ).toEqual([1, 1, 2, 1]);
  });

  it("folds the rows between the first and the 8 newest when at least 4 would hide", () => {
    const many = Array.from(
      { length: 13 },
      (_, i) =>
        [i * 6, i % 2 ? ALICE : BOB, label(`x${i}`)] as [
          number,
          string,
          ReturnType<typeof label>,
        ],
    );
    const folded = foldRows(
      groupEntries(activityEntries(history(many), names)),
    );
    expect(folded.shown).toHaveLength(9);
    expect(folded.hidden).toHaveLength(5);
  });
});

describe("GitHub entries", () => {
  // AC 08-9
  it("words an APPLY_REMOTE by the fields it changed and names no GitHub user", () => {
    const operations: Operation[] = [
      {
        index: 0,
        timestampUtcMs: "2026-12-01T10:00:00.000Z",
        action: {
          type: "INIT_TICKET",
          input: { title: "Issue 2", statusId: "todo" },
        },
      },
      {
        index: 1,
        timestampUtcMs: "2026-12-01T10:05:00.000Z",
        action: {
          type: "APPLY_REMOTE",
          input: {
            title: { value: "Renamed on GitHub", ifLocal: "Issue 2" },
            addLabelIds: ["bug"],
            removeLabelIds: [],
            addAssignees: [],
            removeAssignees: [],
          },
          context: {
            signer: { user: { address: BOB }, app: { key: "did:key:bot" } },
          },
        },
      },
    ];
    const entry = activityEntries(operations, {
      ...names,
      list: (fields) => fields.join(" and "),
    }).at(-1)!;
    expect(entry.family).toBe("github");
    expect(entry.verb).toBe("githubChanged");
    expect(entry.values).toEqual({ fields: "title and labels" });
  });

  it("leaves out a field whose guard failed", () => {
    const entries = activityEntries(
      [
        {
          index: 0,
          timestampUtcMs: "2026-12-01T10:00:00.000Z",
          action: { type: "INIT_TICKET", input: { title: "Mine" } },
        },
        {
          index: 1,
          timestampUtcMs: "2026-12-01T10:05:00.000Z",
          action: {
            type: "APPLY_REMOTE",
            input: { title: { value: "Theirs", ifLocal: "Older" } },
          },
        },
      ],
      names,
    );
    expect(entries.filter((entry) => entry.family === "github")).toEqual([]);
  });
});
