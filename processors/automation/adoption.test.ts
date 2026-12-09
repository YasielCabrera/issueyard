// 04 "Building and adopting a policy": an issue born with an earlier
// template version is adopted and brought to the current one. Only one
// version ships, so the fixture supplies version 0, written out by hand, and
// the service is told it is a version this release knows. The bot's actions
// run through Powerhouse's own auth reducer, so the test reads the policy
// the issue ends with, not only what the bot sent.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import {
  applyAuthAction,
  type Action,
  type PHAuthState,
  type PHDocument,
} from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import { issuePolicy } from "../../document-models/issue/policy.js";
import type { Grant, RosterIds } from "../../document-models/shared/policy.js";
import { ROSTERS } from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  BOT_KEY,
  fixture,
} from "../../tests/harness/operations/fixtures.js";
import {
  DOCUMENT_TYPES,
  TEMPLATE_VERSIONS,
  onTemplate,
  type TemplateVersions,
} from "../shared/index.js";
import { up } from "./processor.js";
import { AutomationService, type AutomationDB } from "./service.js";

/**
 * The issue template as version 0 had it. It differs from version 1 in its
 * grant ids and in the members' grant, which lacked the link and attachment
 * operations that version 1 added.
 */
function issuePolicyV0(rosters: RosterIds, foundingBotAddress: string) {
  const guest = [
    "ADD_COMMENT",
    "EDIT_COMMENT",
    "DELETE_COMMENT",
    "ADD_REACTION",
    "REMOVE_REACTION",
    "WATCH",
    "UNWATCH",
  ];
  const member = [
    ...guest,
    "INIT_ISSUE",
    "SET_TITLE",
    "SET_DESCRIPTION",
    "SET_STATUS",
    "SET_SORT_KEY",
    "SET_PRIORITY",
    "ADD_ASSIGNEE",
    "REMOVE_ASSIGNEE",
    "SET_AGENT",
    "CLEAR_AGENT",
    "ADD_LABEL",
    "REMOVE_LABEL",
    "SET_ESTIMATE",
    "SET_DATES",
    "SET_CYCLE",
    "SET_INITIATIVE",
    "SET_PARENT",
    "ADD_RELATION",
    "REMOVE_RELATION",
    "ARCHIVE",
    "RESTORE",
    "MOVE_TO_PROJECT",
  ];
  const admin = [...member, "REDACT_COMMENT"];
  const reader = (group: string, name: string): Grant => ({
    id: `iy0-${name}-read`,
    description: `${name} read`,
    effect: "allow",
    principal: { group },
    capability: { can: "read" },
  });
  const editor = (group: string, name: string, operation: string[]): Grant => ({
    id: `iy0-${name}`,
    description: name,
    effect: "allow",
    principal: { group },
    capability: { can: "execute", scope: "global", operation },
  });
  return {
    version: 1,
    grants: [
      reader(rosters.guests, "guests"),
      reader(rosters.members, "members"),
      reader(rosters.admins, "admins"),
      reader(rosters.owners, "owners"),
      reader(rosters.bots, "bots"),
      editor(rosters.guests, "guests-comment", guest),
      editor(rosters.members, "members-edit", member),
      editor(rosters.admins, "admins-edit", admin),
      editor(rosters.owners, "owners-edit", admin),
      {
        id: "iy0-bots-everything",
        description: "bots-everything",
        effect: "allow",
        principal: { group: rosters.bots },
        capability: { can: "execute" },
      },
      {
        id: "iy0-auth-administrator",
        description: "auth-administrator",
        effect: "allow",
        principal: { address: foundingBotAddress },
        capability: { can: "execute", scope: "auth" },
      },
    ] satisfies Grant[],
  };
}

/** This release's templates, plus version 0 of the issue's. */
const KNOWN: TemplateVersions = new Map([
  [0, { [DOCUMENT_TYPES.issue]: issuePolicyV0 }],
  ...TEMPLATE_VERSIONS,
]);

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

async function setup() {
  const sent: Action[] = [];
  db ??= createTestRelationalDb();
  const store = await db.createNamespace<AutomationDB>("Automation");
  await up(store);
  const service = new AutomationService(
    store,
    {
      execute: (_documentId: string, _branch: string, actions: Action[]) => {
        sent.push(...actions);
        return Promise.resolve();
      },
    },
    {
      hostKey: BOT_KEY,
      workspaceOfProject: () => Promise.resolve("w1"),
      info: () =>
        Promise.resolve({
          bot: { current: BOT_KEY, former: [] },
          botAddresses: [BOT_ADDRESS.toLowerCase()],
          rosters: ROSTERS,
          agentKeys: [],
        }),
    },
    {
      issuesInStatus: () => Promise.resolve([]),
      issuesWithLabel: () => Promise.resolve([]),
      relationsTo: () => Promise.resolve([]),
      childrenOf: () => Promise.resolve([]),
      archiveCandidates: () => Promise.resolve([]),
      issuesInCycle: () => Promise.resolve([]),
      issuesInInitiative: () => Promise.resolve([]),
    },
    {
      project: () => Promise.resolve(undefined),
      parentOf: () => Promise.resolve(undefined),
      lastParentChange: () => Promise.resolve(undefined),
      agentWasSet: () => Promise.resolve(false),
    },
    undefined,
    KNOWN,
  );
  return { sent, service, store };
}

/** An issue document as its creating client stores it, born with `policy`. */
function bornWith(policy: { version: number; grants: Grant[] }) {
  const document = Issue.utils.createDocument() as unknown as PHDocument;
  (document.state as { auth: PHAuthState }).auth = {
    ...(document.state as { auth: PHAuthState }).auth,
    version: policy.version,
    grants: policy.grants,
  };
  return document;
}

/** An operation on the issue, carrying its policy and auth revision. */
function operation(document: PHDocument, authRevision: number) {
  return fixture({
    documentId: "t1",
    documentType: DOCUMENT_TYPES.issue,
    type: authRevision === 0 ? "INIT_ISSUE" : "SET_TITLE",
    signer: { address: ALICE, appKey: ALICE_KEY },
    state: { projectId: "p1" },
    scopes: {
      auth: (document.state as { auth: PHAuthState }).auth,
      header: { revision: { auth: authRevision } },
    },
  });
}

const grantsOf = (document: PHDocument) =>
  (document.state as { auth: PHAuthState }).auth.grants;

describe("adopting an issue of an earlier template version", () => {
  // AC 04-19
  it("adopts a version 0 issue and leaves it with exactly the current template, recording version 1", async () => {
    const v0 = issuePolicyV0(ROSTERS, BOT_ADDRESS);
    const v1 = issuePolicy(ROSTERS, BOT_ADDRESS);
    // The fixture really is a different template, in more than ids.
    const members = (policy: { grants: Grant[] }) =>
      policy.grants.find((grant) => grant.id.endsWith("members-edit"))
        ?.capability;
    expect(members(v0)).not.toEqual(members(v1));
    expect(onTemplate(DOCUMENT_TYPES.issue, v0, ROSTERS, [BOT_ADDRESS])).toBe(
      false,
    );
    expect(
      onTemplate(DOCUMENT_TYPES.issue, v0, ROSTERS, [BOT_ADDRESS], KNOWN),
    ).toBe(true);

    const { sent, service, store } = await setup();
    let issue = bornWith(v0);
    const created = operation(issue, 0);
    await service.onOperations([created, created]);

    // Adoption first, as 04 orders it: the version 0 roster grants unchanged.
    const v0RosterGrants = v0.grants.filter((g) => "group" in g.principal);
    expect(
      sent
        .slice(0, v0RosterGrants.length)
        .map((a) => [a.type, (a.input as { grant: Grant }).grant]),
    ).toEqual(v0RosterGrants.map((grant) => ["SET_GRANT", grant]));
    for (const action of sent) issue = applyAuthAction(issue, action);
    expect(grantsOf(issue)).toEqual(v1.grants);

    const recorded = await store
      .selectFrom("automation_adoptions")
      .select(["document_id", "version"])
      .execute();
    expect(recorded).toEqual([{ document_id: "t1", version: 1 }]);

    // Once on the current template, later operations adopt nothing.
    const count = sent.length;
    await service.onOperations([operation(issue, 1 + count)]);
    expect(sent).toHaveLength(count);
  });

  it("brings an issue adopted at version 0 to version 1 without adopting it again", async () => {
    const v0 = issuePolicyV0(ROSTERS, BOT_ADDRESS);
    const { sent, service } = await setup();
    let issue = bornWith(v0);
    // An earlier release adopted it: its auth scope has operations already.
    const later = operation(issue, 6);
    await service.onOperations([later, later]);
    expect(sent.map((a) => a.type)).toEqual([
      ...v0.grants.map(() => "SET_GRANT"),
      ...v0.grants.map(() => "REMOVE_GRANT"),
    ]);
    for (const action of sent) issue = applyAuthAction(issue, action);
    expect(grantsOf(issue)).toEqual(issuePolicy(ROSTERS, BOT_ADDRESS).grants);
  });
});
