import { generateId } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { Project } from "../../../document-models/project/index.js";
import { Ticket } from "../../../document-models/ticket/index.js";
import { Workspace } from "../../../document-models/workspace/index.js";
import type { RepoState } from "../../../tests/harness/github/index.js";
import {
  ALICE,
  BOB,
  BOT,
  BOT_KEY,
  WORKSPACE_ID,
  World,
} from "../../../tests/harness/github/world.js";
import { emptyBodyContext, encodeWrapped, parseComment } from "../body.js";

let world: World;

afterEach(async () => {
  delete process.env.TICKET_LANDIA_CONNECT_URL;
  await world?.close();
});

async function imported(
  options: { count?: number; syncMode?: "IMPORT" | "TWO_WAY" } = {},
): Promise<{ repo: RepoState; repositoryId: string }> {
  world = await World.start();
  await world.workspace();
  await world.project();
  await world.connectGhCli();
  const repo = world.github.addRepo({ owner: "acme", name: "api" });
  for (let i = 0; i < (options.count ?? 1); i++)
    world.github.addGitHubIssue(repo, {
      title: `Issue ${i + 1}`,
      body: `Body ${i + 1}`,
    });
  const repositoryId = await world.bind(repo, { syncMode: options.syncMode });
  await world.settle();
  return { repo, repositoryId };
}

async function poll(): Promise<void> {
  world.service.scheduler.noteActivity(WORKSPACE_ID);
  await world.advance(60_000);
}

const at = () => world.clock.iso();
const writes = () =>
  world.github.requests().filter((request) => request.method !== "GET");
const remoteOf = (id: string) =>
  JSON.parse(world.ticket(id).github!.conflict!.remote) as {
    title?: string;
    description?: string;
  };

describe("conflicts", () => {
  // AC 08-12
  it("holds a title changed on both sides, and Keep GitHub's, Keep mine and Merge each end with one title on both sides", async () => {
    const { repo } = await imported({ count: 3 });
    const mention = `[@Alice](mention:${ALICE})`;
    const wrapped = `<!-- ticket-landia:md=${encodeWrapped(mention)} -->Alice<!-- /ticket-landia --> please look`;
    for (const number of [1, 2, 3]) {
      const ticket = world.ticketOfGitHubIssue(number)!;
      await world.as(ALICE, ticket.id, [
        Ticket.actions.setTitle({ title: `Local ${number}`, at: at() }),
      ]);
      world.github.editGitHubIssue(repo, number, {
        title: `GitHub ${number}`,
        ...(number === 1 ? { body: wrapped } : {}),
      });
    }
    await world.as(ALICE, world.ticketOfGitHubIssue(1)!.id, [
      Ticket.actions.setDescription({
        description: "Local body",
        revisionId: generateId(),
        expectedRevisionId: world.ticketOfGitHubIssue(1)!.descriptionRevisionId,
        at: at(),
      }),
    ]);
    await poll();
    await world.advance(30_000, 5_000);

    for (const number of [1, 2, 3]) {
      const ticket = world.ticketOfGitHubIssue(number)!;
      expect(ticket.title).toBe(`Local ${number}`);
      expect(repo.issues[number - 1].title).toBe(`GitHub ${number}`);
      expect(ticket.github!.conflict!.fields).toContain("title");
    }
    const first = world.ticketOfGitHubIssue(1)!;
    expect(first.github!.conflict!.fields).toEqual(["title", "description"]);
    expect(remoteOf(first.id).description).toBe(`${mention} please look`);
    expect(remoteOf(first.id).description).not.toContain("<!--");

    const resolve = (number: number, input: object) =>
      world.as(ALICE, world.ticketOfGitHubIssue(number)!.id, [
        Ticket.actions.resolveConflict({
          revisionId: generateId(),
          at: at(),
          ...input,
        } as never),
      ]);
    await resolve(1, { keep: "REMOTE" });
    await resolve(2, { keep: "LOCAL" });
    await resolve(3, { keep: "MERGED", merged: { title: "Merged 3" } });
    await world.advance(15_000, 1_000);
    await poll();

    const expected = ["GitHub 1", "Local 2", "Merged 3"];
    for (const [index, title] of expected.entries()) {
      const ticket = world.ticketOfGitHubIssue(index + 1)!;
      expect(ticket.title).toBe(title);
      expect(repo.issues[index].title).toBe(title);
      expect(ticket.github!.conflict).toBeNull();
      expect(ticket.github!.base.title).toBe(title);
    }
    expect(world.ticketOfGitHubIssue(1)!.description).toBe(
      `${mention} please look`,
    );
  });
});

describe("comments", () => {
  // AC 08-21
  // AC 05-14
  it("posts a connected member's comment with the marker, propagates edit and delete, keeps internal and unconnected comments local", async () => {
    const { repo } = await imported();
    const ticket = world.ticketOfGitHubIssue(1)!;
    const comment = (id: string, body: string, internal = false) =>
      Ticket.actions.addComment({ id, body, internal, at: at() });
    await world.as(ALICE, ticket.id, [comment("c-public", "Public note")]);
    await world.as(ALICE, ticket.id, [comment("c-internal", "Secret", true)]);
    await world.as(BOB, ticket.id, [comment("c-bob", "From Bob")]);
    await world.advance(5_000, 1_000);

    expect(repo.comments).toHaveLength(1);
    const posted = repo.comments[0];
    expect(posted.user.login).toBe("alice-gh");
    expect(posted.body).toBe(
      `Public note\n\n<!-- ticket-landia:comment=${WORKSPACE_ID}/c-public -->`,
    );
    const local = world.ticket(ticket.id).comments;
    expect(local.find((c) => c.id === "c-public")!.github!.commentId).toBe(
      posted.id,
    );
    expect(local.find((c) => c.id === "c-internal")!.github).toBeNull();
    expect(local.find((c) => c.id === "c-bob")!.github).toBeNull();
    const state = (await world.route("GET", "github/tickets/:ticketId", ALICE, {
      params: { ticketId: ticket.id },
    })) as { body: { comments: { commentId: string; unposted: boolean }[] } };
    expect(state.body.comments).toEqual([
      expect.objectContaining({ commentId: "c-bob", unposted: true }),
    ]);

    await world.as(ALICE, ticket.id, [
      Ticket.actions.editComment({ id: "c-public", body: "Edited", at: at() }),
    ]);
    await world.advance(15_000, 1_000);
    expect(posted.body).toBe(
      `Edited\n\n<!-- ticket-landia:comment=${WORKSPACE_ID}/c-public -->`,
    );
    await world.as(ALICE, ticket.id, [
      Ticket.actions.deleteComment({ id: "c-public", at: at() }),
    ]);
    await world.advance(5_000, 1_000);
    expect(posted.deleted).toBe(true);
    expect(
      world.github
        .requests()
        .some((r) => r.body && JSON.stringify(r.body).includes("Secret")),
    ).toBe(false);
  });

  // AC 05-14
  it("applies a GitHub edit and delete of a synced comment as bot-signed operations", async () => {
    const { repo } = await imported();
    const ticket = world.ticketOfGitHubIssue(1)!;
    const remote = world.github.addComment(repo, 1, { body: "From GitHub" });
    await poll();
    world.clock.advance(1_000);
    world.github.editComment(repo, remote.id, "Edited on GitHub");
    await poll();
    world.github.deleteComment(repo, remote.id);
    await world.service.refreshTicket(ticket.id);
    const operations = (
      world.docs.get(ticket.id)!.operations as Record<
        string,
        {
          action: {
            type: string;
            context?: { signer?: { app?: { key?: string } } };
          };
        }[]
      >
    ).global.filter((op) => op.action.type.startsWith("APPLY_REMOTE_COMMENT"));
    expect(operations.map((op) => op.action.type)).toEqual([
      "APPLY_REMOTE_COMMENT_EDIT",
      "APPLY_REMOTE_COMMENT_DELETE",
    ]);
    for (const op of operations)
      expect(op.action.context?.signer?.app?.key).toBe(BOT_KEY);
  });

  // AC 08-22
  it("adopts a comment whose POST landed and whose answer was lost, and reads a remote edit back without its decorations", async () => {
    const { repo } = await imported();
    const ticket = world.ticketOfGitHubIssue(1)!;
    world.github.on("POST", /\/issues\/1\/comments$/, (request) => {
      world.github.addComment(repo, 1, {
        body: (request.body as { body: string }).body,
        user: request.login ?? "alice-gh",
      });
      return { status: 502, body: { message: "Bad gateway" } };
    });
    await world.as(ALICE, ticket.id, [
      Ticket.actions.addComment({
        id: "c-parent",
        body: "First line\nmore",
        internal: true,
        at: at(),
      }),
      Ticket.actions.addComment({
        id: "c-reply",
        parentId: "c-parent",
        body: "My reply",
        internal: false,
        at: at(),
      }),
    ]);
    await world.advance(5_000, 1_000);
    expect(repo.comments).toHaveLength(1);
    expect(world.ticket(ticket.id).comments[1].github).toBeNull();

    await world.advance(60_000, 5_000);
    expect(repo.comments).toHaveLength(1);
    expect(
      world.github.requests({ method: "POST", path: /\/comments$/ }),
    ).toHaveLength(1);
    const reply = world.ticket(ticket.id).comments[1];
    expect(reply.github!.commentId).toBe(repo.comments[0].id);
    expect(repo.comments[0].body).toBe(
      `> Replying to @alice: First line\n\nMy reply\n\n<!-- ticket-landia:comment=${WORKSPACE_ID}/c-reply -->`,
    );

    const count = () =>
      world
        .operations(ticket.id)
        .filter((op) => op.type === "APPLY_REMOTE_COMMENT_EDIT").length;
    await poll();
    await poll();
    expect(count()).toBe(0);

    world.clock.advance(1_000);
    world.github.editComment(
      repo,
      repo.comments[0].id,
      repo.comments[0].body.replace("My reply", "Edited on GitHub"),
    );
    await poll();
    expect(count()).toBe(1);
    expect(world.ticket(ticket.id).comments[1].body).toBe("Edited on GitHub");
    expect(
      parseComment(
        `**Alice Smith** wrote:\n\nHello\n\n*Posted by Claude Code for Alice*\n\n<!-- ticket-landia:comment=w/c -->`,
        emptyBodyContext,
      ),
    ).toBe("Hello");
  });
});

describe("requeues", () => {
  // AC 08-25
  it("pushes a renamed label's new name and a newly mapped login, and no description", async () => {
    const { repo } = await imported();
    await world.as(ALICE, world.projectId, [
      Project.actions.createLabel({
        id: "label-a",
        name: "Old name",
        color: "#123456",
        at: at(),
      }),
    ]);
    const ticket = world.ticketOfGitHubIssue(1)!;
    await world.as(ALICE, ticket.id, [
      Ticket.actions.addLabel({ labelId: "label-a", at: at() }),
      Ticket.actions.addAssignee({ address: BOB, at: at() }),
      Ticket.actions.setDescription({
        description: `Ask [@Bob](mention:${BOB})`,
        revisionId: generateId(),
        expectedRevisionId: ticket.descriptionRevisionId,
        at: at(),
      }),
    ]);
    await world.advance(15_000, 1_000);
    expect(repo.issues[0].labels.map((l) => l.name)).toEqual(["Old name"]);
    expect(repo.issues[0].assignees).toEqual([]);
    const hash = world.ticket(ticket.id).github!.base.bodyHash;
    const from = world.github.log.length;

    await world.as(ALICE, world.projectId, [
      Project.actions.updateLabel({
        id: "label-a",
        name: "New name",
        color: "#123456",
        at: at(),
      }),
    ]);
    await world.apply(
      WORKSPACE_ID,
      [
        Workspace.actions.setMemberGithub({
          address: BOB,
          githubLogin: "bob-gh",
          githubUserId: 77,
          at: at(),
        }),
      ],
      BOT,
      BOT_KEY,
    );
    await world.advance(15_000, 1_000);
    const sent = world.github.log
      .slice(from)
      .filter((r) => r.method === "PATCH");
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({
      labels: ["New name"],
      assignees: ["bob-gh"],
    });
    expect(repo.issues[0].labels.map((l) => l.name)).toEqual(["New name"]);
    expect(repo.labels.map((l) => l.name)).toContain("Old name");
    expect(world.ticket(ticket.id).github!.base.bodyHash).toBe(hash);
  });

  // AC 08-26
  it("switches IMPORT to TWO_WAY per the recorded answer, and pushes nothing without one", async () => {
    const run = async (keep: "LOCAL" | "REMOTE" | null) => {
      const { repo, repositoryId } = await imported({
        count: 2,
        syncMode: "IMPORT",
      });
      for (const number of [1, 2])
        await world.as(ALICE, world.ticketOfGitHubIssue(number)!.id, [
          Ticket.actions.setTitle({ title: `Local ${number}`, at: at() }),
        ]);
      if (keep)
        expect(
          (
            await world.route(
              "POST",
              "github/repositories/:repositoryId/mode-switch",
              ALICE,
              { params: { repositoryId }, body: { keep } },
            )
          ).status,
        ).toBe(200);
      await world.as(ALICE, world.projectId, [
        Project.actions.updateRepository({
          id: repositoryId,
          syncMode: "TWO_WAY",
          at: at(),
        }),
      ]);
      await world.settle();
      await world.advance(30_000, 5_000);
      const result = {
        patches: world.github.requests({ method: "PATCH" }).length,
        titles: repo.issues.map((githubIssue) => githubIssue.title),
        local: [1, 2].map((n) => world.ticketOfGitHubIssue(n)!.title),
        status: (await world.service.status(WORKSPACE_ID)).repositories[0]
          .modeSwitch,
      };
      await world.close();
      return result;
    };
    expect(await run("REMOTE")).toEqual({
      patches: 0,
      titles: ["Issue 1", "Issue 2"],
      local: ["Issue 1", "Issue 2"],
      status: null,
    });
    expect(await run("LOCAL")).toEqual({
      patches: 2,
      titles: ["Local 1", "Local 2"],
      local: ["Local 1", "Local 2"],
      status: null,
    });
    expect(await run(null)).toEqual({
      patches: 0,
      titles: ["Issue 1", "Issue 2"],
      local: ["Local 1", "Local 2"],
      status: "PENDING",
    });
  });
});

describe("publishing", () => {
  // AC 08-27
  it("publishes a native ticket once, even when the Switchboard dies between the POST and LINK_GITHUB_ISSUE", async () => {
    const { repo, repositoryId } = await imported({ count: 0 });
    await world.as(ALICE, world.projectId, [
      Project.actions.createLabel({
        id: "label-bug",
        name: "bug",
        color: "#d73a4a",
        at: at(),
      }),
    ]);
    await world.apply(
      WORKSPACE_ID,
      [
        Workspace.actions.setMemberGithub({
          address: ALICE,
          githubLogin: "alice-gh",
          githubUserId: 1,
          at: at(),
        }),
      ],
      BOT,
      BOT_KEY,
    );
    const ticketId = await world.nativeTicket({
      title: "Publish me",
      description: `Hello [@Alice](mention:${ALICE})`,
      labelIds: ["label-bug"],
      assignees: [{ address: ALICE }, { address: BOB }],
    });
    await world.as(ALICE, ticketId, [
      Ticket.actions.requestPublish({ repositoryId, at: at() }),
    ]);
    world.crashOn = (step, id) => step === "execute" && id === ticketId;
    await world.advance(35_000, 5_000);
    world.crashOn = null;
    expect(repo.issues).toHaveLength(1);
    expect(world.ticket(ticketId).github).toBeNull();

    // The restarted process takes the timer lock once the old one's lapses.
    await world.open();
    await world.advance(3 * 60_000, 5_000);
    expect(repo.issues).toHaveLength(1);
    expect(
      world.github.requests({ method: "POST", path: /\/issues$/ }),
    ).toHaveLength(1);
    const githubIssue = repo.issues[0];
    expect(githubIssue.title).toBe("Publish me");
    expect(githubIssue.body).toBe(
      `Hello <!-- ticket-landia:md=${encodeWrapped(`[@Alice](mention:${ALICE})`)} -->@alice-gh<!-- /ticket-landia -->\n\n<!-- ticket-landia:ticket=${WORKSPACE_ID}/${ticketId} -->`,
    );
    expect(githubIssue.labels.map((l) => l.name)).toEqual(["bug"]);
    expect(githubIssue.assignees.map((a) => a.login)).toEqual(["alice-gh"]);
    const github = world.ticket(ticketId).github!;
    expect(github.number).toBe(githubIssue.number);
    expect(world.ticket(ticketId).publishRequest).toBeNull();
    expect(world.ticket(ticketId).description).toBe(
      `Hello [@Alice](mention:${ALICE})`,
    );
    await world.advance(60_000, 5_000);
    expect(world.github.requests({ method: "PATCH" })).toEqual([]);
  });

  // AC 08-28
  it("lets a member link a GitHub issue whose label the project lacks; the bot creates the label", async () => {
    const { repo, repositoryId } = await imported({ count: 0 });
    world.github.addGitHubIssue(repo, {
      title: "Existing issue",
      body: "From GitHub",
      labels: [{ name: "needs-design", color: "aa00ff" }],
    });
    const ticketId = await world.nativeTicket({ title: "Mine" });
    const prepared = await world.route("POST", "github/issue/prepare", BOB, {
      body: { workspaceId: WORKSPACE_ID, repositoryId, number: 1 },
    });
    expect(prepared.status).toBe(200);
    const label = world
      .projectView()
      .labels.find((l) => l.name === "needs-design")!;
    expect(label.color).toBe("#aa00ff");
    const creator = (
      world.docs.get(world.projectId)!.operations as Record<
        string,
        {
          action: {
            type: string;
            input: { name?: string };
            context?: { signer?: { app?: { key?: string } } };
          };
        }[]
      >
    ).global.find(
      (op) =>
        op.action.type === "CREATE_LABEL" &&
        op.action.input.name === "needs-design",
    )!;
    expect(creator.action.context?.signer?.app?.key).toBe(BOT_KEY);
    await world.as(BOB, ticketId, [
      Ticket.actions.linkGithubIssue({
        ...(prepared.body as object),
        keep: "REMOTE",
        revisionId: generateId(),
        at: at(),
      } as never),
    ]);
    const ticket = world.ticket(ticketId);
    expect(ticket.labelIds).toContain(label.id);
    expect(ticket.title).toBe("Existing issue");
    expect(ticket.github!.tracking).toBe("TRACKED");
  });
});

describe("attachments", () => {
  const ref = `attachment://v1:${"ab".repeat(32)}`;

  // AC 08-29
  // AC 14-12
  // AC 08-47
  it("pushes an attachment as a stand-in with an opaque id and round-trips its ref through a GitHub edit", async () => {
    const { repo, repositoryId } = await imported({ count: 0 });
    const description = `See ![design.png](${ref}) for the layout.`;
    const ticketId = await world.nativeTicket({ description });
    await world.as(ALICE, ticketId, [
      Ticket.actions.requestPublish({ repositoryId, at: at() }),
    ]);
    await world.advance(35_000, 5_000);
    const body = repo.issues[0].body!;
    expect(body).not.toContain("attachment://");
    expect(body).not.toMatch(/[0-9a-f]{64}/i);
    const id = /ticket-landia:file=([A-Za-z0-9_-]+)/.exec(body)![1];
    expect(body).toContain(
      `<!-- ticket-landia:file=${id} -->design.png (attachment in ticket-landia)<!-- /ticket-landia -->`,
    );
    expect(body).not.toContain("](http");

    world.clock.advance(1_000);
    world.github.editGitHubIssue(repo, 1, { body: `Intro.\n\n${body}` });
    await poll();
    expect(world.ticket(ticketId).description).toBe(`Intro.\n\n${description}`);

    const anonymous = await world.route("GET", "github/files/:opaqueId", null, {
      params: { opaqueId: id },
    });
    expect(anonymous.status).toBe(401);
    const known = await world.route("GET", "github/files/:opaqueId", ALICE, {
      params: { opaqueId: id },
    });
    expect(known.status).toBe(200);
    expect(JSON.stringify(known.body)).not.toMatch(/[0-9a-f]{64}|attachment:/);
  });

  // AC 08-47
  it("answers 404 to a member who can't read the ticket's restricted project, and 200 once its roster holds them", async () => {
    world = await World.start();
    await world.workspace();
    await world.project("WEB", { readers: [] });
    await world.connectGhCli();
    const repo = world.github.addRepo({ owner: "acme", name: "api" });
    const repositoryId = await world.bind(repo);
    await world.settle();
    const ticketId = await world.nativeTicket({
      description: `[spec.pdf](${ref})`,
    });
    await world.as(ALICE, ticketId, [
      Ticket.actions.requestPublish({ repositoryId, at: at() }),
    ]);
    await world.advance(35_000, 5_000);
    const id = /ticket-landia:file=([A-Za-z0-9_-]+)/.exec(
      repo.issues[0].body!,
    )![1];
    const file = (caller: string) =>
      world.route("GET", "github/files/:opaqueId", caller, {
        params: { opaqueId: id },
      });
    const state = (caller: string) =>
      world.route("GET", "github/tickets/:ticketId", caller, {
        params: { ticketId },
      });

    expect((await file(ALICE)).status).toBe(200);
    expect((await file(BOB)).status).toBe(404);
    expect((await state(BOB)).status).toBe(404);

    (
      world.docs.get("roster-project-web")!.state.global as {
        members: string[];
      }
    ).members.push(BOB);
    const opened = await file(BOB);
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ ticketId, workspaceSlug: "acme" });
    expect((await state(BOB)).status).toBe(200);
  });

  // AC 14-12
  // AC 08-47
  it("links a stand-in to the hosted Connect by opaque id when the origin is set", async () => {
    process.env.TICKET_LANDIA_CONNECT_URL = "https://tl.acme.dev";
    const { repo, repositoryId } = await imported({ count: 0 });
    const ticketId = await world.nativeTicket({
      description: `[spec.pdf](${ref})`,
    });
    await world.as(ALICE, ticketId, [
      Ticket.actions.requestPublish({ repositoryId, at: at() }),
    ]);
    await world.advance(35_000, 5_000);
    const body = repo.issues[0].body!;
    expect(body).toMatch(
      /-->\[spec\.pdf\]\(https:\/\/tl\.acme\.dev\/file\/[A-Za-z0-9_-]{22}\)<!--/,
    );
    expect(body).not.toMatch(/[0-9a-f]{64}/i);
  });
});
