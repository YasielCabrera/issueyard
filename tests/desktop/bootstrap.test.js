import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bootstrap,
  keychainSecretStore,
  readInstallRecord,
  SECRETS,
} from "../../hosts/desktop/plugins/bootstrap.js";
import { claimInstall } from "../../subgraphs/ticket-landia/bootstrap-claim.ts";

/** @type {string} */
let root;
/** @type {string} */
let dir;

beforeEach(() => {
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "bootstrap-test-"));
  dir = path.join(root, ".ph", "ticket-landia");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/**
 * @param {{ keychain?: import("../../hosts/desktop/plugins/bootstrap.js").SecretStore | null, env?: NodeJS.ProcessEnv, port?: number }} options
 */
function start(options = {}) {
  /** @type {string[]} */
  const lines = [];
  const config = {
    auth: {
      admins: ["0xfromenv"],
      renown: { url: "http://127.0.0.1:1/renown" },
    },
    attachments: /** @type {{ urlSigningSecret?: string }} */ ({}),
    server: { port: options.port ?? 7879 },
  };
  /** @type {{ attachmentServiceUrl?: string }} */
  const serverOptions = {};
  const env = options.env ?? {};
  const result = bootstrap({
    dir,
    env,
    keychain: options.keychain ?? null,
    config,
    options: serverOptions,
    logger: {
      info: (line) => lines.push(line),
      warn: (line) => lines.push(line),
    },
  });
  return { result, config, env, serverOptions, lines };
}

/** @param {Record<string, string>} initial */
function memoryKeychain(initial = {}) {
  const items = { ...initial };
  return {
    kind: /** @type {const} */ ("keychain"),
    items,
    /** @param {string} item */
    get: (item) => items[item] ?? null,
    /** @param {string} item @param {string} value */
    set: (item, value) => {
      items[item] = value;
    },
  };
}

describe("desktop bootstrap plugin", () => {
  it("creates both secrets in a 0600 fallback file on a machine without a keychain", () => {
    const { config, env, result } = start();
    const file = path.join(dir, "secrets.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const stored = JSON.parse(readFileSync(file, "utf8"));
    expect(
      Buffer.from(stored[SECRETS.attachmentSigning.item], "base64"),
    ).toHaveLength(48);
    expect(Buffer.from(stored[SECRETS.tokenKey.item], "base64")).toHaveLength(
      32,
    );
    expect(result.store).toBe("file");
    expect(config.attachments.urlSigningSecret).toBe(
      stored[SECRETS.attachmentSigning.item],
    );
    expect(env.TICKET_LANDIA_TOKEN_KEY).toBe(stored[SECRETS.tokenKey.item]);
    expect(env.TICKET_LANDIA_DESKTOP).toBe("1");
    expect(env.TICKET_LANDIA_RENOWN_URL).toBe("http://127.0.0.1:1/renown");
  });

  it("makes the host keypair and its credential readable by their owner only", () => {
    const phDir = path.dirname(dir);
    mkdirSync(phDir, { recursive: true });
    for (const name of [".keypair.json", ".renown.json"]) {
      writeFileSync(path.join(phDir, name), "{}", { mode: 0o664 });
    }
    start();
    for (const name of [".keypair.json", ".renown.json"]) {
      expect(statSync(path.join(phDir, name)).mode & 0o777).toBe(0o600);
    }
  });

  it("reuses the secrets at the next start", () => {
    const first = start();
    const second = start();
    expect(second.result.secrets).toEqual(first.result.secrets);
  });

  it("keeps the secrets in the keychain when there is one, and writes no file", () => {
    const keychain = memoryKeychain();
    const { result } = start({ keychain });
    expect(result.store).toBe("keychain");
    expect(Object.keys(keychain.items).sort()).toEqual(
      [SECRETS.attachmentSigning.item, SECRETS.tokenKey.item].sort(),
    );
    expect(() => statSync(path.join(dir, "secrets.json"))).toThrow();
    expect(start({ keychain }).result.secrets).toEqual(result.secrets);
  });

  it("replaces orphaned keychain items when the user data dir was reset", () => {
    const keychain = memoryKeychain({
      [SECRETS.attachmentSigning.item]: "old-signing",
      [SECRETS.tokenKey.item]: "old-key",
    });
    const { result } = start({ keychain });
    expect(result.secrets.attachmentSigning).not.toBe("old-signing");
    expect(result.secrets.tokenKey).not.toBe("old-key");
  });

  it("starts with no admin before the install is claimed", () => {
    const { config, lines } = start();
    expect(config.auth.admins).toEqual([]);
    expect(lines.join("\n")).toContain('"event":"unclaimed"');
  });

  it("makes the install record's address the only admin, without logging it at info", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, "install.json"),
      JSON.stringify({
        address: "0xAbCdEf0000000000000000000000000000000001",
        claimedAt: "2026-12-01T00:00:00Z",
      }),
    );
    const { config, lines } = start();
    expect(config.auth.admins).toEqual([
      "0xabcdef0000000000000000000000000000000001",
    ]);
    expect(lines.join("\n")).not.toMatch(/0x[0-9a-f]{40}/i);
  });

  it("reads the record the claim route writes", () => {
    claimInstall(dir, "0x00000000000000000000000000000000000000AA", new Date());
    expect(readInstallRecord(dir)?.address).toBe(
      "0x00000000000000000000000000000000000000aa",
    );
    expect(start().config.auth.admins).toEqual([
      "0x00000000000000000000000000000000000000aa",
    ]);
  });

  it("points attachment URLs at the loopback address the Switchboard binds", () => {
    expect(start({ port: 17_879 }).serverOptions.attachmentServiceUrl).toBe(
      "http://127.0.0.1:17879",
    );
  });

  it("warns when a port override asks for a port the Switchboard is not starting on", () => {
    const { lines } = start({
      env: { TICKET_LANDIA_SWITCHBOARD_PORT: "7999" },
      port: 7879,
    });
    expect(lines.join("\n")).toContain("PORT_OVERRIDE_NOT_APPLIED");
    expect(
      start({ env: { TICKET_LANDIA_SWITCHBOARD_PORT: "7879" } }).lines.join(
        "\n",
      ),
    ).not.toContain("PORT_OVERRIDE_NOT_APPLIED");
  });

  it("refuses a port override that is not a port", () => {
    expect(() =>
      start({ env: { TICKET_LANDIA_SWITCHBOARD_PORT: "seventy" } }),
    ).toThrow(/TICKET_LANDIA_SWITCHBOARD_PORT/);
  });

  it.runIf(process.platform === "linux")(
    "treats a Linux machine without a Secret Service as having no keychain",
    async () => {
      const saved = process.env.DBUS_SESSION_BUS_ADDRESS;
      process.env.DBUS_SESSION_BUS_ADDRESS = "unix:path=/nonexistent";
      try {
        await expect(keychainSecretStore(dir)).resolves.toBeNull();
      } finally {
        if (saved === undefined) {
          delete process.env.DBUS_SESSION_BUS_ADDRESS;
        } else {
          process.env.DBUS_SESSION_BUS_ADDRESS = saved;
        }
      }
    },
  );
});
