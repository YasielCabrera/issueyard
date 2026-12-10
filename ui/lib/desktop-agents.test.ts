import { describe, expect, it, vi } from "vitest";
import {
  bridgeCommandLine,
  desktopAgents,
  listenForDeepLinks,
  myAgentsHref,
  pairArrivalFromDeepLink,
  pairArrivalFromSearch,
} from "./desktop-agents.js";

describe("desktop agents", () => {
  it("offers Connect Claude Code only when the shell has both functions", () => {
    const bridgeCommand = () => Promise.resolve(null);
    expect(desktopAgents({})).toBeUndefined();
    expect(desktopAgents({ phDesktop: {} })).toBeUndefined();
    expect(desktopAgents({ phDesktop: { bridgeCommand } })?.connector).toBe(
      undefined,
    );
    const phDesktop = {
      bridgeCommand,
      connectAgent: vi.fn(),
      connectAgentResult: vi.fn(),
    };
    expect(desktopAgents({ phDesktop })?.connector).toBe(phDesktop);
  });

  it("quotes the bridge's paths for the shell that runs them", () => {
    expect(bridgeCommandLine(null)).toBe("issueyard-mcp");
    expect(
      bridgeCommandLine({
        node: "/opt/Issueyard/node",
        script: "/home/o'neil/bridge/issueyard-mcp.mjs",
        hostname: "box",
      }),
    ).toBe(`/opt/Issueyard/node '/home/o'\\''neil/bridge/issueyard-mcp.mjs'`);
    expect(
      bridgeCommandLine({
        node: "C:\\Program Files\\Issueyard\\node.exe",
        script:
          "C:\\Issueyard\\stack\\hosts\\desktop\\bridge\\issueyard-mcp.mjs",
        hostname: "box",
      }),
    ).toBe(
      `"C:\\Program Files\\Issueyard\\node.exe" C:\\Issueyard\\stack\\hosts\\desktop\\bridge\\issueyard-mcp.mjs`,
    );
  });

  it("reads a pairing from the query and from issueyard://pair links only", () => {
    expect(
      pairArrivalFromSearch({ pairAgent: "wxyz2345ab", label: " Codex " }),
    ).toEqual({ code: "WXYZ2345AB", label: "Codex" });
    expect(pairArrivalFromSearch({ pairAgent: 2345678923 })).toEqual({
      code: "2345678923",
    });
    expect(pairArrivalFromSearch({ pairAgent: "ABC" })).toBeUndefined();
    expect(pairArrivalFromSearch({})).toBeUndefined();

    const server = "http://127.0.0.1:7879";
    expect(
      pairArrivalFromDeepLink(
        `issueyard://pair?server=${encodeURIComponent(server)}&code=WXYZ2345AB&label=Claude%20Code%20on%20box`,
      ),
    ).toEqual({ code: "WXYZ2345AB", label: "Claude Code on box", server });
    expect(
      pairArrivalFromDeepLink("issueyard://pair?code=WXYZ2345AB"),
    ).toBeUndefined();
    expect(
      pairArrivalFromDeepLink(
        `issueyard://open?server=${server}&code=WXYZ2345AB`,
      ),
    ).toBeUndefined();
    expect(
      pairArrivalFromDeepLink(`https://pair?server=${server}&code=WXYZ2345AB`),
    ).toBeUndefined();
    expect(
      myAgentsHref("acme", { code: "WXYZ2345AB", label: "A b", server }),
    ).toBe(
      `/acme/settings/my-agents?pairAgent=WXYZ2345AB&label=A+b&server=${encodeURIComponent(server)}`,
    );
  });

  it("registers with the shell once and keeps links that arrive before a handler", () => {
    let deliver: (url: string) => void = () => undefined;
    const onDeepLink = vi.fn((handler: (url: string) => void) => {
      deliver = handler;
    });
    const scope = { phDesktop: { onDeepLink } };
    const first = vi.fn();
    const stop = listenForDeepLinks(first, scope);
    deliver("issueyard://pair?one");
    stop();
    deliver("issueyard://pair?two");
    const second = vi.fn();
    listenForDeepLinks(second, scope);
    deliver("issueyard://pair?three");
    expect(onDeepLink).toHaveBeenCalledTimes(1);
    expect(first.mock.calls).toEqual([["issueyard://pair?one"]]);
    expect(second.mock.calls).toEqual([
      ["issueyard://pair?two"],
      ["issueyard://pair?three"],
    ]);
  });
});
