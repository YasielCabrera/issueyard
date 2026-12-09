/**
 * The two workspaces of 06 "Performance budgets" and how the processor gets
 * them:
 *
 * - `board`: 2,000 tickets in one project across 6 statuses, 1,500 in Done;
 * - `large`: 10,000 tickets across 8 projects.
 *
 * Seeding through the reactor can't fit a CI job: Q24 found that a drive of
 * 10,000 documents wasn't built in 30 minutes. The budgets measure the index
 * queries, so the processor gets the operations a seeded run delivers (each
 * ticket born, then numbered with its final state) and writes every row the
 * product writes, `tickets.search` included. Contents come from the seed, so
 * two builds hold the same rows. A change to this file builds new snapshots
 * (dataset.ts).
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import {
  TicketIndex,
  type DB,
} from "../../../processors/ticket-index/index.js";
import { createRng } from "../../../scripts/seed/rng.js";
import { documents } from "../../harness/operations/documents.js";

export type DatasetName = "board" | "large";

type Shape = {
  projects: number;
  tickets: number;
  /** Status id → tickets in it, over all projects. */
  statuses: Record<string, number>;
};

export const SHAPES: Record<DatasetName, Shape> = {
  board: {
    projects: 1,
    tickets: 2000,
    statuses: {
      backlog: 150,
      todo: 120,
      progress: 100,
      review: 80,
      done: 1500,
      canceled: 50,
    },
  },
  large: {
    projects: 8,
    tickets: 10_000,
    statuses: {
      backlog: 1500,
      todo: 1500,
      progress: 1000,
      review: 500,
      done: 5000,
      canceled: 500,
    },
  },
};

const VERBS = ["Fix", "Add", "Polish", "Speed up", "Remove", "Document"];
const WORDS = [
  "login",
  "billing",
  "search",
  "export",
  "sync",
  "board",
  "cycle",
  "label",
  "invite",
  "upload",
  "deploy",
  "cache",
  "theme",
  "filter",
  "report",
  "webhook",
];
/** Prose for descriptions and comments: the title words and rarer ones. */
const PROSE = [
  ...WORDS,
  "the",
  "when",
  "user",
  "page",
  "fails",
  "after",
  "slow",
  "button",
  "error",
  "shows",
  "should",
  "server",
  "timeout",
  "mobile",
  "dialog",
  "token",
  "refresh",
  "column",
  "drawer",
  "network",
  "retry",
  "catalog",
  "payment",
  "invoice",
  "avatar",
  "keyboard",
  "shortcut",
  "palette",
  "markdown",
  "preview",
];
const LABELS = ["bug", "feature", "chore", "design", "backend", "frontend"];
const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"];
const PROJECT_KEYS = ["SA", "SB", "SC", "SD", "SE", "SF", "SG", "SH"];
const MEMBER_COUNT = 8;
const SEED = 7;

const memberAddress = (n: number) =>
  `0x${(0xa1 + n).toString(16).padStart(40, "0")}`;

/** Feeds the processor the operations of the dataset `name`. */
export async function build(
  name: DatasetName,
  store: IRelationalDb<DB>,
): Promise<void> {
  const shape = SHAPES[name];
  const rng = createRng(SEED);
  const words = (count: number, from: readonly string[]) =>
    Array.from({ length: count }, () => rng.pick(from)).join(" ");

  const docs = documents("w1", "drive-w1");
  for (let n = 1; n < MEMBER_COUNT; n += 1)
    docs.workspace.members.push({
      ...docs.workspace.members[0],
      id: `m${n + 1}`,
      address: memberAddress(n),
      handle: `member${n + 1}`,
      displayName: `Member ${n + 1}`,
    });
  const members = docs.workspace.members.map((m) => m.address);
  const namespace = TicketIndex.getNamespace("");
  const index = new TicketIndex(
    namespace,
    {},
    store,
    "drive-w1",
    docs.resolver,
  );
  await index.initAndUpgrade();

  const head: OperationWithContext[] = [docs.initWorkspace()];
  for (let p = 0; p < shape.projects; p += 1) {
    const id = `p${p + 1}`;
    head.push(docs.initProject(id, PROJECT_KEYS[p]));
    head.push(
      docs.projectOp(id, "ADD_LABEL", (state) => {
        state.features = { ...(state.features as object), estimates: true };
        state.labels = LABELS.map((label, i) => ({
          id: `${id}-l${i}`,
          name: label,
          color: "#71717a",
          groupId: null,
        }));
      }),
    );
  }
  await index.onOperations(head);

  // A project's n-th ticket takes the n-th status of this list: the order
  // in which tickets got their statuses changes no query.
  const statusIds = Object.entries(shape.statuses).flatMap(([id, count]) =>
    Array.from<string>({ length: count / shape.projects }).fill(id),
  );
  const day = 86_400_000;
  const epoch = Date.UTC(2026, 0, 1);
  const created: string[][] = Array.from({ length: shape.projects }, () => []);
  const batch: OperationWithContext[] = [];
  for (let n = 0; n < shape.tickets; n += 1) {
    const p = n % shape.projects;
    const projectId = `p${p + 1}`;
    const local = Math.floor(n / shape.projects);
    const id = `t${n + 1}`;
    const createdAt = new Date(epoch + n * 60_000).toISOString();
    const updatedAt = new Date(
      epoch + n * 60_000 + rng.int(300) * day,
    ).toISOString();
    const title = `${rng.pick(VERBS)} ${rng.pick(WORDS)} ${rng.pick(WORDS)}`;
    batch.push(docs.initTicket(id, projectId, { title, at: createdAt }));
    const labelIds = [
      ...new Set(
        Array.from(
          { length: rng.int(3) },
          () => `${projectId}-l${rng.int(LABELS.length)}`,
        ),
      ),
    ];
    const assignees = rng.next() < 0.8 ? [{ address: rng.pick(members) }] : [];
    const comments = Array.from({ length: rng.int(4) }, (_, c) => ({
      id: `${id}-c${c}`,
      body: words(12 + rng.int(20), PROSE),
      deletedAt: null,
    }));
    const siblings = created[p];
    const parentId =
      siblings.length > 10 && rng.next() < 0.1
        ? siblings[rng.int(siblings.length)]
        : null;
    const description = words(20 + rng.int(60), PROSE);
    const estimate = rng.next() < 0.6 ? 1 + rng.int(8) : null;
    const dueDate =
      rng.next() < 0.3
        ? new Date(epoch + rng.int(365) * day).toISOString().slice(0, 10)
        : null;
    const priority = rng.pick(PRIORITIES);
    batch.push(
      docs.ticketOp(
        id,
        "ASSIGN_NUMBER",
        (state) => {
          state.number = local + 1;
          state.statusId = statusIds[local % statusIds.length];
          state.priority = priority;
          state.sortKey = `a${local.toString(36).padStart(5, "0")}`;
          state.description = description;
          state.labelIds = labelIds;
          state.assignees = assignees;
          state.comments = comments;
          state.parentId = parentId;
          state.estimate = estimate;
          state.dueDate = dueDate;
        },
        { input: { number: local + 1, projectId }, at: updatedAt },
      ),
    );
    siblings.push(id);
    if (batch.length >= 500) await index.onOperations(batch.splice(0));
  }
  if (batch.length) await index.onOperations(batch.splice(0));
  const errors = await store
    .selectFrom("index_errors")
    .select("error")
    .execute();
  if (errors.length)
    throw new Error(`The index refused the dataset: ${errors[0].error}`);
}
