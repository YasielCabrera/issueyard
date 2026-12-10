import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  loadConnections,
  loadKeys,
  loadWorkspace,
  pairedWorkspaces,
  saveConnection,
  saveWorkspaces,
} from "./store.js";

const KEYS = { publicKey: { kty: "EC" }, privateKey: { kty: "EC", d: "x" } };
const acme = {
  id: "w1",
  name: "Acme",
  slug: "acme",
  access: "issues" as const,
  projects: [],
};
const beta = {
  id: "w2",
  name: "Beta",
  slug: "beta",
  access: "read-only" as const,
  projects: [],
};

let configDir: string;
afterEach(() => rmSync(configDir, { recursive: true, force: true }));

describe("the bridge's store", () => {
  it("keeps one key per server with every workspace it may work in, and stores the workspaces the server names later", async () => {
    configDir = mkdtempSync(join(tmpdir(), "iy-store-"));
    const saved = await saveConnection(
      { configDir },
      {
        serverUrl: "http://127.0.0.1:7879",
        agentId: "a1",
        address: "0xabc",
        workspaces: [acme],
        pairedAt: "2026-12-09T00:00:00.000Z",
      },
      KEYS,
    );
    expect(saved).toEqual({
      path: join(configDir, "servers", "127-0-0-1-7879.json"),
      keychain: false,
    });
    expect(statSync(saved.path).mode & 0o777).toBe(0o600);
    expect(pairedWorkspaces({ configDir })).toEqual(["acme"]);
    expect(loadWorkspace({ configDir }, "beta")).toBeUndefined();

    const [connection] = loadConnections({ configDir });
    saveWorkspaces(connection, [acme, beta]);
    expect(pairedWorkspaces({ configDir })).toEqual(["acme", "beta"]);
    const found = loadWorkspace({ configDir }, "beta");
    expect(found?.workspace.access).toBe("read-only");
    expect(await loadKeys({ configDir }, found!.connection)).toEqual(KEYS);
  });

  it("reads a per-workspace file an older bridge wrote, and leaves it as it was", async () => {
    configDir = mkdtempSync(join(tmpdir(), "iy-store-"));
    const legacy = join(configDir, "agents", "acme.json");
    mkdirSync(join(configDir, "agents"), { recursive: true });
    const written = JSON.stringify({
      serverUrl: "http://127.0.0.1:7879",
      workspace: { id: "w1", name: "Acme", slug: "acme" },
      agentId: "a0",
      address: "0xabc",
      access: "issues",
      projects: [{ key: "IY", name: "Tracker" }],
      pairedAt: "2026-12-01T00:00:00.000Z",
      key: KEYS,
    });
    writeFileSync(legacy, written);
    writeFileSync(join(configDir, "agents", "acme.tools.json"), "[]");

    expect(pairedWorkspaces({ configDir })).toEqual(["acme"]);
    const found = loadWorkspace({ configDir }, "acme");
    expect(found?.workspace).toEqual({
      id: "w1",
      name: "Acme",
      slug: "acme",
      access: "issues",
      projects: [{ key: "IY", name: "Tracker" }],
    });
    expect(found?.connection.keyAccount).toBe("http://127.0.0.1:7879#acme");
    expect(await loadKeys({ configDir }, found!.connection)).toEqual(KEYS);

    saveWorkspaces(found!.connection, [acme, beta]);
    expect(readFileSync(legacy, "utf8")).toBe(written);
  });
});
