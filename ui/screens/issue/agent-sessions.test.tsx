// @vitest-environment happy-dom
// 05 "Agent sessions" in the UI: the card and row mark, the issue's Agents
// section, and the "Open…" chooser on this computer, another one, and in a
// browser.
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { Workspace } from "document-models/workspace";
import { toast } from "sonner";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { SessionsMark } from "../../components/agent-mark.js";
import type { AgentSessionRow, RowSession } from "../../lib/agent-sessions.js";
import { formatRelative, t } from "../../strings/index.js";
import { rowSessions } from "../views/model/workspace.js";
import { workspace as viewsWorkspace } from "../../../tests/views/fixture.js";
import {
  ALICE,
  BOT,
  apply,
  issue,
  project,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";

vi.mock("sonner", async (original) => ({
  ...(await original<object>()),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});

const writeText = vi.fn((_text: string) => Promise.resolve());
beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete (globalThis as { phDesktop?: unknown }).phDesktop;
  vi.mocked(toast).mockClear();
  vi.mocked(toast.error).mockClear();
  writeText.mockClear();
});

/** The agent's own signer: `signed` gives it the app key `did:key:a9e000`. */
const AGENT = "0xa9e0000000000000000000000000000000000003";
const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();
const CLAUDE_ID = "4b8e2c1a-9d6f-4e3b-a2c7-5f1e8d3b6a90";

const iy = project({ key: "IY" });
const ws = apply(
  Workspace,
  workspace({ members: [{ address: ALICE, handle: "alice" }] }),
  [
    Workspace.actions.registerAgent({
      entry: {
        id: "agent-1",
        label: "Claude Code on alice-laptop",
        appKey: "did:key:a9e000",
        onBehalfOf: ALICE,
        access: "ISSUES",
        mayPostToGitHub: false,
        client: "issueyard-mcp",
        createdAt: ago(600),
      },
      at: ago(600),
    }),
  ],
  BOT,
);

type Start = Partial<Parameters<typeof Issue.actions.setAgent>[0]>;
const start = (id: string, overrides: Start = {}) =>
  Issue.actions.setAgent({
    id,
    agentId: "agent-1",
    sessionId: CLAUDE_ID,
    tool: "claude-code",
    host: "alice-laptop",
    cwd: "/code/tracker",
    note: "Adding the archived check",
    at: ago(5),
    ...overrides,
  });
const finish = (overrides: Start = {}) =>
  start("unused", { state: "FINISHED", ...overrides });

function setup(
  actions: ReturnType<
    typeof Issue.actions.setAgent | typeof Issue.actions.addLink
  >[],
  options: { wide?: boolean; now?: Date | null } = {},
) {
  const subject = apply(
    Issue,
    issue({ projectId: iy.header.id, number: 1, title: "Subject" }),
    actions,
    AGENT,
  );
  return renderIssue({
    issue: subject,
    projects: [iy],
    workspace: ws,
    role: "member",
    container: "page",
    wide: options.wide,
    now: options.now === null ? undefined : (options.now ?? NOW),
  });
}

const section = () =>
  screen.findByRole("region", { name: t("agentSessions.section") });
const rows = (within_: HTMLElement) =>
  [...within_.querySelectorAll<HTMLElement>("[data-agent-session]")].map(
    (row) => row.dataset.agentSession,
  );

function desktop(host = "alice-laptop", open = vi.fn(() => Promise.resolve())) {
  (globalThis as { phDesktop?: unknown }).phDesktop = {
    thisHost: () => Promise.resolve(host),
    openAgentSession: open,
  };
  return open;
}

async function openChooser(rowId: string) {
  const row = (await section()).querySelector<HTMLElement>(
    `[data-agent-session="${rowId}"]`,
  )!;
  const button = within(row).getByRole("button", { name: /Open/ });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  await userEvent.click(button);
  return { button, dialog: await screen.findByRole("dialog") };
}

/** Fakes the clock and the minute tick, from NOW on, for one test. */
function fakeClock() {
  vi.useFakeTimers({
    toFake: ["Date", "setInterval", "clearInterval"],
    now: NOW,
  });
  return (minutes: number) =>
    act(() => {
      vi.advanceTimersByTime(minutes * 60_000);
    });
}
afterEach(() => {
  vi.useRealTimers();
});

describe("the card and row mark", () => {
  const at = ago(5);
  const session = (
    overrides: Partial<AgentSessionRow> = {},
  ): AgentSessionRow => ({
    id: "s1",
    agentId: "agent-1",
    sessionId: "abc",
    state: "WORKING",
    tool: "claude-code",
    startedAt: at,
    updatedAt: at,
    ...overrides,
  });
  const labels = (id: string) =>
    id === "agent-1" ? "Claude Code on alice-laptop" : null;
  const logos = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLElement>("[data-tool-logo]")].map(
      (logo) => logo.dataset.toolLogo,
    );
  const tooltip = async (el: HTMLElement) => {
    await userEvent.hover(el);
    const tip = await screen.findByRole("tooltip");
    return within(tip)
      .getAllByRole("listitem")
      .map((line) => line.textContent);
  };
  const mark = (sessions: RowSession[], closed = false) =>
    render(<SessionsMark sessions={sessions} label={labels} closed={closed} />)
      .container.firstElementChild as HTMLElement | null;

  it("shows the working tool's logo and its time, with the tooltip per session and words for screen readers", async () => {
    const el = mark([session({ note: "Adding the archived check" })])!;
    expect(el.dataset.agentMark).toBe("working");
    expect(logos(el)).toEqual(["claude-code"]);
    expect(el.textContent).toContain("Working");
    expect(el.textContent).toContain("5m");
    expect(within(el).getByText("Claude Code is working").className).toContain(
      "sr-only",
    );
    expect(await tooltip(el)).toEqual([
      "Claude Code on alice-laptop: Working 5mAdding the archived check",
    ]);
  });

  it("shows a robot for a tool it doesn't know or isn't told", () => {
    const el = mark([
      session({ tool: "acme-orchestrator" }),
      session({ id: "s2", tool: "constructor" }),
      session({ id: "s3", tool: null }),
    ])!;
    expect(logos(el)).toEqual(["none", "none", "none"]);
  });

  it("shows up to three logos and counts the sessions when more than one works", async () => {
    const el = mark([
      session(),
      session({ id: "s2", tool: "codex", agentId: "agent-2" }),
      session({ id: "s3", state: "FINISHED", finishedAt: at }),
    ])!;
    expect(logos(el)).toEqual(["claude-code", "codex"]);
    expect(el.textContent).toContain("2 working");
    expect(el.textContent).not.toContain("5m");
    expect(
      within(el).getByText("2 agents working: Claude Code, Codex"),
    ).toBeTruthy();
    expect(await tooltip(el)).toEqual([
      "Claude Code on alice-laptop: Working 5m",
      "Codex: Working 5m",
      "Claude Code on alice-laptop: Finished 5m ago",
    ]);
    cleanup();
    const four = mark(
      ["claude-code", "codex", "cursor", "t3-code"].map((tool) =>
        session({ id: tool, tool }),
      ),
    )!;
    expect(logos(four)).toEqual(["claude-code", "codex", "cursor"]);
    expect(four.textContent).toContain("4 working");
  });

  it("says Finished, muted, when only finished sessions remain", () => {
    const el = mark([session({ state: "FINISHED", finishedAt: at })])!;
    expect(el.dataset.agentMark).toBe("finished");
    expect(el.textContent).toContain(t("agentSessions.state.FINISHED"));
    expect(within(el).getByText("Agent finished")).toBeTruthy();
  });

  it("shows nothing without sessions", () => {
    expect(mark([])).toBeNull();
  });

  // AC 10-79
  it("says when an agent was last seen once its session had no report for over 30 minutes", async () => {
    expect(mark([session({ updatedAt: ago(29) })])!.dataset.agentMark).toBe(
      "working",
    );
    cleanup();
    const el = mark([
      session({ updatedAt: ago(31) }),
      session({ id: "s2", tool: "codex", updatedAt: ago(2) }),
    ])!;
    expect(logos(el)).toEqual(["codex"]);
    expect(within(el).getByText("Codex is working")).toBeTruthy();
    cleanup();
    const silent = mark([session({ updatedAt: ago(45) })])!;
    expect(silent.dataset.agentMark).toBe("silent");
    expect(logos(silent)).toEqual(["claude-code"]);
    expect(silent.textContent).not.toContain("Finished");
    expect(silent.textContent).toMatch(/^Last seen 45m ago/);
    expect(
      within(silent).getByText("Claude Code last seen 45m ago").className,
    ).toContain("sr-only");
    expect(await tooltip(silent)).toEqual([
      "Claude Code on alice-laptop: Last seen 45m ago",
    ]);
  });

  // AC 10-79
  it("shows what came last of a finish and a lost agent", () => {
    const finished = session({
      id: "s2",
      state: "FINISHED",
      updatedAt: ago(60),
      finishedAt: ago(60),
    });
    expect(
      mark([session({ updatedAt: ago(45) }), finished])!.dataset.agentMark,
    ).toBe("silent");
    cleanup();
    expect(
      mark([session({ updatedAt: ago(90) }), finished])!.dataset.agentMark,
    ).toBe("finished");
  });

  // AC 10-79
  it("drops a silent session after a day, on a closed issue, and when only the index knows it", () => {
    const hours = (n: number) => session({ updatedAt: ago(n * 60) });
    expect(mark([hours(23)])!.dataset.agentMark).toBe("silent");
    cleanup();
    expect(mark([hours(24)])).toBeNull();
    expect(mark([hours(2)], true)).toBeNull();
    expect(mark([{ ...hours(2), startedAt: null }])).toBeNull();
    // One that works or finished still shows on a closed issue.
    expect(mark([session()], true)!.dataset.agentMark).toBe("working");
  });

  it("turns to Last seen when 30 minutes pass without a report, with no new data", () => {
    const pass = fakeClock();
    mark([session({ updatedAt: ago(28) })]);
    const el = () => document.querySelector<HTMLElement>("[data-agent-mark]")!;
    expect(el().dataset.agentMark).toBe("working");
    pass(1);
    expect(el().dataset.agentMark).toBe("working");
    pass(2);
    expect(el().dataset.agentMark).toBe("silent");
  });

  it("reads this device's copy of the issue, else the index's working agent", () => {
    const held = { ...viewsWorkspace, sessions: new Map([["i1", []]]) };
    const row = { id: "i1", agentId: "agent-1", updatedAt: at };
    expect(rowSessions(held, row)).toEqual([]);
    expect(rowSessions(viewsWorkspace, row)).toMatchObject([
      { agentId: "agent-1", state: "WORKING" },
    ]);
    expect(rowSessions(viewsWorkspace, { ...row, agentId: null })).toEqual([]);
  });

  it("shows a robot and no time for an agent only the index knows", () => {
    const row = { id: "i1", agentId: "agent-1", updatedAt: ago(12) };
    const el = mark([...rowSessions(viewsWorkspace, row)])!;
    expect(logos(el)).toEqual(["none"]);
    expect(el.textContent).not.toContain("12m");
  });

  it("dates the index's agent by its last report, not the issue's last change", () => {
    const row = { id: "i1", agentId: "agent-1", updatedAt: ago(1) };
    const indexMark = (agentUpdatedAt?: string) =>
      mark([...rowSessions(viewsWorkspace, { ...row, agentUpdatedAt })])
        ?.dataset.agentMark;
    expect(indexMark(ago(31))).toBeUndefined();
    cleanup();
    expect(indexMark(ago(29))).toBe("working");
    cleanup();
    expect(indexMark()).toBe("working");
  });
});

describe("the Agents section", () => {
  it("is hidden while the issue has no sessions", async () => {
    setup([]);
    await screen.findByRole("region", { name: t("issue.activity.title") });
    expect(
      screen.queryByRole("region", { name: t("agentSessions.section") }),
    ).toBeNull();
  });

  it("lists working sessions, then finished ones, each latest update first", async () => {
    setup([
      start("old", { sessionId: "s-old", at: ago(120) }),
      finish({ sessionId: "s-old", at: ago(100) }),
      start("w1", { sessionId: "s-w1", at: ago(25) }),
      start("new", { sessionId: "s-new", at: ago(20) }),
      finish({ sessionId: "s-new", at: ago(10) }),
      start("w2", { sessionId: "s-w2", tool: "codex", at: ago(5) }),
    ]);
    const el = await section();
    expect(rows(el)).toEqual(["w2", "w1", "new", "old"]);
    expect(within(el).getByRole("heading", { level: 2 }).textContent).toBe(
      `${t("agentSessions.section")}2 working`,
    );
    expect(within(el).getByRole("heading", { level: 3 }).textContent).toBe(
      "Finished2",
    );
    const working = el.querySelector<HTMLElement>('[data-agent-session="w1"]')!;
    expect(working.textContent).toContain("Claude Code");
    expect(working.textContent).toContain("for alice");
    expect(working.textContent).toContain("Adding the archived check");
    expect(working.textContent).toContain("Working");
  });

  it("follows Plans in the main column, and sits under the properties in the wide sidebar", async () => {
    setup([start("w1")]);
    const main = await section();
    expect(main.closest("aside")).toBeNull();
    const plans = screen.getByRole("region", { name: t("plan.section") });
    expect(
      plans.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    cleanup();
    setup([start("w1")], { wide: true });
    const side = await section();
    expect(side.closest("aside")?.dataset.slot).toBe("issue-properties");
  });

  it("lists a session with no report for over 30 minutes between the working and the finished ones", async () => {
    setup([
      start("quiet", { sessionId: "s-quiet", at: ago(31) }),
      start("fresh", { sessionId: "s-fresh", at: ago(29) }),
      start("done", { sessionId: "s-done", at: ago(20) }),
      finish({ sessionId: "s-done", at: ago(10) }),
    ]);
    const el = await section();
    expect(rows(el)).toEqual(["fresh", "quiet", "done"]);
    expect(within(el).getByRole("heading", { level: 2 }).textContent).toBe(
      `${t("agentSessions.section")}1 working`,
    );
    expect(within(el).getByRole("heading", { level: 3 }).textContent).toBe(
      "Finished1",
    );
    const quiet = el.querySelector<HTMLElement>(
      '[data-agent-session="quiet"]',
    )!;
    expect(quiet.dataset.state).toBe("SILENT");
    expect(
      quiet.querySelector("[data-session-state]")!.parentElement!.textContent,
    ).toContain("Last seen31m ago");
    expect(quiet.querySelector("time")!.textContent).toBe(
      formatRelative(new Date(ago(31)), NOW),
    );
    const fresh = el.querySelector<HTMLElement>(
      '[data-agent-session="fresh"]',
    )!;
    expect(fresh.querySelector("time")!.textContent).toMatch(/^updated /);
    for (const button of within(el).getAllByRole("button", {
      name: t("agentSessions.show"),
    }))
      await userEvent.click(button);
    expect(
      within(quiet).getByRole("button", { name: t("agentSessions.open") }),
    ).toBeTruthy();
    expect(
      within(fresh).getByRole("button", { name: t("agentSessions.clear") }),
    ).toBeTruthy();
  });

  it("moves a working session to Last seen when 30 minutes pass without a report", async () => {
    const pass = fakeClock();
    setup([start("w1", { at: ago(29) })], { now: null });
    const el = await section();
    const row = el.querySelector<HTMLElement>('[data-agent-session="w1"]')!;
    expect(row.dataset.state).toBe("WORKING");
    pass(2);
    await waitFor(() =>
      expect(
        el.querySelector<HTMLElement>('[data-agent-session="w1"]')!.dataset
          .state,
      ).toBe("SILENT"),
    );
    expect(within(el).getByRole("heading", { level: 2 }).textContent).toBe(
      `${t("agentSessions.section")}none working`,
    );
  });

  it("shows an added link by its short name in the trail and the activity, with the full link in a tooltip", async () => {
    const long =
      "https://ci.example.com/acme/pipelines/74b2ad936980787d16715bbf/jobs/8841?tab=logs";
    const link = (
      id: string,
      kind: "PULL_REQUEST" | "URL",
      key: string,
      url: string,
    ) =>
      Issue.actions.addLink({
        id,
        kind,
        key,
        url,
        source: "AGENT",
        at: ago(4),
      });
    setup([
      start("s1"),
      link(
        "l1",
        "PULL_REQUEST",
        "github.com/acme/api#30",
        "https://github.com/acme/api/pull/30",
      ),
      link("l2", "URL", long, long),
    ]);
    const row = await section();
    await userEvent.click(
      within(row).getByRole("button", { name: t("agentSessions.show") }),
    );
    const trail = within(row).getByRole("list", {
      name: t("agentSessions.trail"),
    });
    expect(trail.textContent).toContain("linked acme/api#30 ·");
    expect(trail.textContent).toContain("linked ci.example.com jobs/8841 ·");
    act(() => within(trail).getByText("ci.example.com").focus());
    expect((await screen.findByRole("tooltip")).textContent).toBe(long);

    const activity = screen.getByRole("region", {
      name: t("issue.activity.title"),
    });
    expect(activity.textContent).toContain("linked acme/api#30 ·");
    expect(activity.textContent).not.toContain("github.com/");
    expect(activity.textContent).not.toContain("https://");
  });

  it("expands with Enter on the chevron to the session's trail, place and actions", async () => {
    const harness = setup([
      start("w1"),
      finish({ sessionId: "done", at: ago(2) }),
    ]);
    await section();
    harness.remote(
      harness.issue().header.id,
      Issue.actions.addComment({
        id: "c1",
        body: "Found it: archiveRepo returns early",
        internal: false,
        at: ago(1),
      }),
      AGENT,
    );
    const chevron = screen.getAllByRole("button", {
      name: t("agentSessions.show"),
    })[0];
    chevron.focus();
    await userEvent.keyboard("{Enter}");
    expect(chevron.getAttribute("aria-expanded")).toBe("true");
    const row = (await section()).querySelector<HTMLElement>(
      '[data-agent-session="w1"]',
    )!;
    const trail = within(row).getByRole("list", {
      name: t("agentSessions.trail"),
    });
    expect(trail.textContent).toContain(
      `${t("issue.activity.agentStarted")} · 4b8e2c1a: Adding the archived check`,
    );
    expect(trail.textContent).toContain(
      "commented: “Found it: archiveRepo returns early”",
    );
    expect(within(row).getByText("tracker")).toBeTruthy();
    expect(within(row).getByText("alice-laptop")).toBeTruthy();
    expect(row.textContent).not.toContain("/code/tracker");
    await userEvent.click(
      within(row).getByRole("button", { name: t("agentSessions.copyCommand") }),
    );
    expect(writeText).toHaveBeenCalledWith(`claude --resume ${CLAUDE_ID}`);
    await userEvent.click(
      within(row).getByRole("button", {
        name: t("agentSessions.copySessionId"),
      }),
    );
    expect(writeText).toHaveBeenLastCalledWith(CLAUDE_ID);
  });

  it("clears a working session, and a finished one, with CLEAR_AGENT", async () => {
    const harness = setup([
      start("w1"),
      start("f1", { sessionId: "s-f1", at: ago(30) }),
      finish({ sessionId: "s-f1", at: ago(20) }),
    ]);
    const el = await section();
    for (const button of within(el).getAllByRole("button", {
      name: t("agentSessions.show"),
    }))
      await userEvent.click(button);
    const clear = (id: string) =>
      userEvent.click(
        within(
          el.querySelector<HTMLElement>(`[data-agent-session="${id}"]`)!,
        ).getByRole("button", { name: t("agentSessions.clear") }),
      );
    const before = harness.dispatched.length;
    await clear("w1");
    await waitFor(() => expect(rows(el)).toEqual(["f1"]));
    await clear("f1");
    expect(harness.dispatched.slice(before).map((d) => d.action)).toMatchObject(
      [
        { type: "CLEAR_AGENT", input: { id: "w1" } },
        { type: "CLEAR_AGENT", input: { id: "f1" } },
      ],
    );
  });

  it("shows the short session id and the note on the activity's agent lines", async () => {
    setup([start("w1"), finish({ note: "Fixed the redirect", at: ago(1) })]);
    const activity = await screen.findByRole("region", {
      name: t("issue.activity.title"),
    });
    await userEvent.click(
      await within(activity).findByRole("button", { expanded: false }),
    );
    expect(activity.textContent).toContain(
      `${t("issue.activity.agentStarted")} · 4b8e2c1a: Adding the archived check`,
    );
    expect(activity.textContent).toContain(
      `${t("issue.activity.agentFinished")} · 4b8e2c1a: Fixed the redirect`,
    );
  });
});

describe("the Open chooser", () => {
  it("opens a resume command on this computer in a terminal, with a toast", async () => {
    const open = desktop("Alice-Laptop.local");
    setup([start("w1")]);
    const { dialog } = await openChooser("w1");
    expect(
      within(dialog).getByRole("heading", {
        name: "Open Claude Code session",
      }),
    ).toBeTruthy();
    expect(dialog.textContent).toContain("Adding the archived check");
    expect(within(dialog).getByText("This computer")).toBeTruthy();
    expect(within(dialog).getByText("tracker")).toBeTruthy();
    const primary = within(dialog).getByRole("button", {
      name: new RegExp(t("agentSessions.dialog.terminal")),
    });
    await waitFor(() => expect(document.activeElement).toBe(primary));
    await userEvent.click(primary);
    expect(open).toHaveBeenCalledWith({
      tool: "claude-code",
      sessionId: CLAUDE_ID,
      cwd: "/code/tracker",
      url: null,
      host: "alice-laptop",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toast).toHaveBeenCalledWith("Opening Claude Code in a terminal…");
  });

  it("opens a link on this computer in its tool", async () => {
    const open = desktop();
    setup([
      start("w1", {
        tool: "vetra-code",
        sessionId: "thr_01",
        url: "vetra://threads/env/thr_01",
      }),
    ]);
    const { dialog } = await openChooser("w1");
    const primary = within(dialog).getByRole("button", {
      name: /Open in Vetra Code/,
    });
    await userEvent.click(primary);
    expect(open).toHaveBeenCalledWith({
      tool: "vetra-code",
      sessionId: null,
      cwd: null,
      url: "vetra://threads/env/thr_01",
      host: "alice-laptop",
    });
    expect(toast).toHaveBeenCalledWith("Opening Vetra Code…");
  });

  it("keeps every long value under Show details, in full and to copy", async () => {
    desktop();
    const url = `https://agents.example.com/sessions/${CLAUDE_ID}?workspace=tracker`;
    const cwd =
      "/Users/alice/.vetra-code/worktrees/tracker/fix-sync-7507c174ce3337fc";
    setup([start("w1", { host: "build-box-07.tailnet.example", cwd, url })]);
    const { dialog } = await openChooser("w1");
    const values = ["build-box-07.tailnet.example", cwd, url, CLAUDE_ID];
    for (const value of values) expect(dialog.textContent).not.toContain(value);
    expect(within(dialog).getByText("build-box-07")).toBeTruthy();
    expect(within(dialog).getByText("tracker / fix-sync")).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: t("common.showDetails"),
      }),
    );
    expect(
      within(dialog)
        .getAllByRole("definition")
        .map((el) => el.textContent),
    ).toEqual(values);
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Copy folder" }),
    );
    expect(writeText).toHaveBeenLastCalledWith(cwd);
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: t("common.hideDetails"),
      }),
    );
    expect(dialog.textContent).not.toContain(cwd);
  });

  it("says when a silent session was last seen, and nothing of one that works", async () => {
    desktop();
    setup([start("w1", { at: ago(45) }), start("w2", { sessionId: "s-2" })]);
    let { dialog } = await openChooser("w1");
    expect(within(dialog).getByText("Last seen 45m ago")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    ({ dialog } = await openChooser("w2"));
    expect(dialog.textContent).not.toContain("Last seen");
    expect(dialog.textContent).not.toContain("Working");
  });

  it("shows the shell's refusal as an error toast", async () => {
    desktop(
      "alice-laptop",
      vi.fn(() =>
        // oxlint-disable-next-line prefer-promise-reject-errors -- Tauri's invoke rejects with the command's error string.
        Promise.reject(
          "This session's folder doesn't exist on this computer: /code/tracker",
        ),
      ),
    );
    setup([start("w1")]);
    const { dialog } = await openChooser("w1");
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: new RegExp(t("agentSessions.dialog.terminal")),
      }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(t("agentSessions.openFailed"), {
        description: "This session's folder doesn't exist on this computer.",
      }),
    );
  });

  it("offers only copies for a session on another computer", async () => {
    const open = desktop("bob-desktop");
    setup([start("w1", { host: "build-box-07.tailnet.example" })]);
    const { dialog } = await openChooser("w1");
    expect(dialog.textContent).toContain(
      "This session runs on build-box-07. Copy the command and run it there to continue.",
    );
    expect(
      within(dialog).queryByRole("button", {
        name: new RegExp(t("agentSessions.dialog.terminal")),
      }),
    ).toBeNull();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: new RegExp(t("agentSessions.copyCommand")),
      }),
    );
    expect(writeText).toHaveBeenCalledWith(`claude --resume ${CLAUDE_ID}`);
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: new RegExp(t("agentSessions.copySessionId")),
      }),
    );
    expect(writeText).toHaveBeenLastCalledWith(CLAUDE_ID);
    expect(open).not.toHaveBeenCalled();
  });

  it("sends a browser to the desktop app, but opens an https link in a tab", async () => {
    setup([
      start("w1"),
      start("w2", {
        tool: "cursor",
        sessionId: "bc-1",
        url: "https://cursor.com/agents?id=bc-1",
      }),
    ]);
    let { dialog } = await openChooser("w1");
    expect(dialog.textContent).toContain(
      "Open it from the Issueyard desktop app on alice-laptop, or copy the command and run it there.",
    );
    await userEvent.keyboard("{Escape}");
    const tab = vi.spyOn(window, "open").mockReturnValue(null);
    ({ dialog } = await openChooser("w2"));
    expect(within(dialog).getByText("Goes to cursor.com")).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: new RegExp(t("agentSessions.dialog.browser")),
      }),
    );
    expect(tab).toHaveBeenCalledWith(
      "https://cursor.com/agents?id=bc-1",
      "_blank",
      "noopener,noreferrer",
    );
    tab.mockRestore();
  });

  it("explains a tool it can't reopen, and still copies the session id", async () => {
    desktop();
    setup([start("w1", { tool: "cursor", sessionId: "cu-1" })]);
    const { dialog } = await openChooser("w1");
    expect(dialog.textContent).toContain(
      "Cursor sessions can't be reopened from Issueyard.",
    );
    expect(
      within(dialog).getByRole("button", {
        name: new RegExp(t("agentSessions.copySessionId")),
      }),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", {
        name: new RegExp(t("agentSessions.copyCommand")),
      }),
    ).toBeNull();
  });

  it("remembers per tool and way to open without asking once it opens with the box ticked, until Always ask", async () => {
    const open = desktop();
    setup([start("w1"), start("w2", { sessionId: "s-codex", tool: "codex" })]);
    let { dialog } = await openChooser("w1");
    const remember = () =>
      within(dialog).getByRole("checkbox", {
        name: "Open Claude Code sessions this way without asking",
      });
    // Ticking alone saves nothing.
    await userEvent.click(remember());
    await userEvent.keyboard("{Escape}");
    const el = await section();
    const row = el.querySelector<HTMLElement>('[data-agent-session="w1"]')!;
    expect(
      within(row).getByRole("button", { name: t("agentSessions.open") }),
    ).toBeTruthy();
    ({ dialog } = await openChooser("w1"));
    expect(remember().getAttribute("aria-checked")).toBe("false");
    await userEvent.click(remember());
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: new RegExp(t("agentSessions.dialog.terminal")),
      }),
    );
    expect(open).toHaveBeenCalledTimes(1);
    const direct = within(row).getByRole("button", {
      name: "Open in Claude Code",
    });
    const codex = el.querySelector<HTMLElement>('[data-agent-session="w2"]')!;
    expect(
      within(codex).getByRole("button", { name: t("agentSessions.open") }),
    ).toBeTruthy();
    await userEvent.click(direct);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(open).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenCalledWith("Opening Claude Code in a terminal…");
    await userEvent.click(
      within(row).getByRole("button", { name: t("agentSessions.show") }),
    );
    await userEvent.click(
      within(row).getByRole("button", { name: t("agentSessions.alwaysAsk") }),
    );
    expect(
      within(row).getByRole("button", { name: t("agentSessions.open") }),
    ).toBeTruthy();
  });

  it("never opens an https link without asking, and opens it in the browser from the desktop app", async () => {
    const open = desktop();
    localStorage.setItem(
      "issueyard.agentSessions.openDirectly.byWay",
      JSON.stringify(["claude-code command", "claude-code link"]),
    );
    setup([start("w1", { url: "https://claude.ai/code/abc" })]);
    const { dialog } = await openChooser("w1");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: new RegExp(t("agentSessions.dialog.browser")),
      }),
    );
    expect(open).toHaveBeenCalledWith({
      tool: "claude-code",
      sessionId: null,
      cwd: null,
      url: "https://claude.ai/code/abc",
      host: "alice-laptop",
    });
    expect(toast).toHaveBeenCalledWith("Opening the link in your browser…");
  });

  it("opens an https link in the browser from the desktop app on another computer", async () => {
    const open = desktop("bob-desktop");
    setup([
      start("w1", {
        tool: "cursor",
        sessionId: "bc-1",
        url: "https://cursor.com/agents?id=bc-1",
      }),
    ]);
    const { dialog } = await openChooser("w1");
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: new RegExp(t("agentSessions.dialog.browser")),
      }),
    );
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://cursor.com/agents?id=bc-1",
        host: "alice-laptop",
      }),
    );
    expect(toast).toHaveBeenCalledWith("Opening the link in your browser…");
  });

  it("remembers a thread link apart from a command, and ignores the old setting", async () => {
    const open = desktop();
    localStorage.setItem(
      "issueyard.agentSessions.openDirectly",
      JSON.stringify(["claude-code", "vetra-code"]),
    );
    localStorage.setItem(
      "issueyard.agentSessions.openDirectly.byWay",
      JSON.stringify(["vetra-code command"]),
    );
    setup([
      start("w1"),
      start("w2", {
        tool: "vetra-code",
        sessionId: "thr_01",
        url: "vetra://threads/env/thr_01",
      }),
    ]);
    const el = await section();
    const vetra = el.querySelector<HTMLElement>('[data-agent-session="w2"]')!;
    await waitFor(() =>
      expect(
        within(vetra)
          .getByRole("button", { name: t("agentSessions.open") })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    expect(
      within(
        el.querySelector<HTMLElement>('[data-agent-session="w1"]')!,
      ).getByRole("button", { name: t("agentSessions.open") }),
    ).toBeTruthy();
    const { dialog } = await openChooser("w2");
    await userEvent.click(
      within(dialog).getByRole("checkbox", {
        name: "Open Vetra Code sessions this way without asking",
      }),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Open in Vetra Code/ }),
    );
    expect(open).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(
        localStorage.getItem("issueyard.agentSessions.openDirectly.byWay")!,
      ),
    ).toEqual(["vetra-code command", "vetra-code link"]);
    expect(
      within(vetra).getByRole("button", { name: "Open in Vetra Code" }),
    ).toBeTruthy();
  });

  it("reads an update of a working session as working on this in the activity", async () => {
    setup([start("w1"), start("x", { note: "Writing tests", at: ago(2) })]);
    const activity = await screen.findByRole("region", {
      name: t("issue.activity.title"),
    });
    for (const button of within(activity).queryAllByRole("button", {
      expanded: false,
    }))
      await userEvent.click(button);
    expect(activity.textContent).toContain(
      `${t("issue.activity.agentWorking")} · 4b8e2c1a: Writing tests`,
    );
    expect(
      activity.textContent.split(t("issue.activity.agentStarted")),
    ).toHaveLength(2);
  });

  it("closes on Escape and gives focus back to its button", async () => {
    desktop();
    setup([start("w1")]);
    const { button } = await openChooser("w1");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});
