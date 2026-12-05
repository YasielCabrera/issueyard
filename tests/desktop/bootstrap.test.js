import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bootstrap,
  isLowerVersion,
  keychainSecretStore,
  readInstallRecord,
  readReleaseRecord,
  recordReady,
  SECRETS,
} from "../../hosts/desktop/plugins/bootstrap.js";
import { compareVersions } from "../../packages/agent-client/src/version.ts";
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
afterEach(() => rmSync(root, { recursive: true, force: true }));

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
    version: options.version === undefined ? "1.0.0" : options.version,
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
    expect(start({ port: 17879 }).serverOptions.attachmentServiceUrl).toBe(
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

  describe("the stores across releases", () => {
    const phDir = () => path.dirname(dir);
    const previous = (/** @type {string} */ from) =>
      path.join(dir, "previous", from);

    /** A start that reaches ready, as `onDrivesReady` records it. */
    function startToReady(/** @type {string} */ version) {
      const started = start({ version });
      /** @type {string[]} */
      const lines = [];
      recordReady({
        dir,
        running: version,
        logger: {
          info: (line) => lines.push(line),
          warn: (line) => lines.push(line),
        },
      });
      return { ...started, lines: [...started.lines, ...lines] };
    }

    function seedStores() {
      for (const name of ["reactor-storage", "read-storage"]) {
        mkdirSync(path.join(phDir(), name, "base"), { recursive: true });
        writeFileSync(path.join(phDir(), name, "base", "page"), name);
      }
    }

    // AC 15-14
    it("copies nothing on a fresh install and records the release at ready", () => {
      const { lines } = startToReady("1.0.0");
      expect(lines.join("\n")).not.toContain("stores_copied");
      expect(existsSync(path.join(dir, "previous"))).toBe(false);
      expect(readReleaseRecord(dir)).toEqual({
        version: "1.0.0",
        lastGoodVersion: "1.0.0",
      });
    });

    // AC 15-14
    it("copies both stores before a newer release opens them, and keeps the copy through its first start", () => {
      startToReady("1.0.0");
      seedStores();
      const upgrade = start({ version: "1.1.0" });
      expect(upgrade.lines.join("\n")).toContain('"event":"stores_copied"');
      for (const name of ["reactor-storage", "read-storage"]) {
        expect(
          readFileSync(
            path.join(previous("1.0.0"), name, "base", "page"),
            "utf8",
          ),
        ).toBe(name);
      }
      expect(readReleaseRecord(dir)?.pendingUpgrade).toEqual({
        from: "1.0.0",
        to: "1.1.0",
      });
      const ready = startToReady("1.1.0");
      expect(ready.lines.join("\n")).toContain('"event":"upgrade_succeeded"');
      expect(existsSync(previous("1.0.0"))).toBe(true);
      expect(readReleaseRecord(dir)).toEqual({
        version: "1.1.0",
        lastGoodVersion: "1.1.0",
      });
    });

    // AC 15-14
    it("removes the copy at the start after the new release reached ready", () => {
      startToReady("1.0.0");
      seedStores();
      startToReady("1.1.0");
      const next = start({ version: "1.1.0" });
      expect(next.lines.join("\n")).toContain(
        '"event":"previous_stores_removed"',
      );
      expect(existsSync(path.join(dir, "previous"))).toBe(false);
      expect(existsSync(path.join(phDir(), "reactor-storage"))).toBe(true);
    });

    // AC 15-14
    it("keeps the first copy when the upgrade start crashed and starts again", () => {
      startToReady("1.0.0");
      seedStores();
      start({ version: "1.1.0" });
      writeFileSync(
        path.join(phDir(), "reactor-storage", "base", "page"),
        "half-migrated",
      );
      const again = start({ version: "1.1.0" });
      expect(again.lines.join("\n")).not.toContain("stores_copied");
      expect(
        readFileSync(
          path.join(previous("1.0.0"), "reactor-storage", "base", "page"),
          "utf8",
        ),
      ).toBe("reactor-storage");
    });

    // AC 15-14
    it("discards a copy a crash left half made and makes it again", () => {
      startToReady("1.0.0");
      seedStores();
      mkdirSync(path.join(`${previous("1.0.0")}.partial`, "reactor-storage"), {
        recursive: true,
      });
      const { lines } = start({ version: "1.1.0" });
      expect(lines.join("\n")).toContain('"event":"stores_copied"');
      expect(existsSync(`${previous("1.0.0")}.partial`)).toBe(false);
      expect(
        existsSync(
          path.join(previous("1.0.0"), "read-storage", "base", "page"),
        ),
      ).toBe(true);
    });

    // AC 15-14
    it("keeps the clean copy when the old release is reinstalled after a crashed upgrade", () => {
      startToReady("1.0.0");
      seedStores();
      start({ version: "1.1.0" });
      writeFileSync(
        path.join(phDir(), "reactor-storage", "base", "page"),
        "half-migrated",
      );

      const back = startToReady("1.0.0");
      expect(back.lines.join("\n")).toContain('"event":"upgrade_abandoned"');
      expect(back.lines.join("\n")).not.toContain("upgrade_succeeded");
      expect(readReleaseRecord(dir)?.pendingUpgrade).toEqual({
        from: "1.0.0",
        to: "1.1.0",
      });

      const next = start({ version: "1.0.0" });
      expect(next.lines.join("\n")).not.toContain("previous_stores_removed");
      expect(
        readFileSync(
          path.join(previous("1.0.0"), "reactor-storage", "base", "page"),
          "utf8",
        ),
      ).toBe("reactor-storage");
    });

    // AC 15-14
    it("keeps the clean copy when an even older release runs twice after a crashed upgrade", () => {
      startToReady("1.0.0");
      seedStores();
      start({ version: "2.0.0" });

      const first = startToReady("0.9.0");
      expect(first.lines.join("\n")).toContain('"event":"upgrade_abandoned"');
      const second = start({ version: "0.9.0" });
      expect(second.lines.join("\n")).not.toContain("previous_stores_removed");
      startToReady("0.9.0");
      start({ version: "0.9.0" });

      expect(readReleaseRecord(dir)?.pendingUpgrade).toEqual({
        from: "1.0.0",
        to: "2.0.0",
      });
      expect(
        readFileSync(
          path.join(previous("1.0.0"), "reactor-storage", "base", "page"),
          "utf8",
        ),
      ).toBe("reactor-storage");
    });

    // AC 15-14
    it("deletes the copy only after the upgrade it was made for reaches ready", () => {
      startToReady("1.0.0");
      seedStores();
      start({ version: "1.1.0" });
      startToReady("1.0.0");

      startToReady("1.1.0");
      expect(readReleaseRecord(dir)).toEqual({
        version: "1.1.0",
        lastGoodVersion: "1.1.0",
      });
      expect(existsSync(previous("1.0.0"))).toBe(true);
      start({ version: "1.1.0" });
      expect(existsSync(path.join(dir, "previous"))).toBe(false);
    });

    // AC 15-14
    it("copies the stores of an install that left no release record, as unknown", () => {
      seedStores();
      start({ version: "1.0.0" });
      expect(
        existsSync(path.join(previous("unknown"), "reactor-storage")),
      ).toBe(true);
    });

    it("copies nothing from store folders that hold no data yet", () => {
      for (const name of ["reactor-storage", "read-storage"]) {
        mkdirSync(path.join(phDir(), name), { recursive: true });
      }
      const { lines } = start({ version: "1.0.0" });
      expect(lines.join("\n")).not.toContain("stores_copied");
      expect(existsSync(path.join(dir, "previous"))).toBe(false);
    });

    it("warns and copies nothing when the running version can't be read", () => {
      seedStores();
      const { lines } = start({ version: null });
      expect(lines.join("\n")).toContain('"event":"version_unknown"');
      expect(existsSync(path.join(dir, "previous"))).toBe(false);
    });
  });

  it.runIf(process.platform === "linux")(
    "treats a Linux machine without a Secret Service as having no keychain",
    async () => {
      const saved = process.env.DBUS_SESSION_BUS_ADDRESS;
      process.env.DBUS_SESSION_BUS_ADDRESS = "unix:path=/nonexistent";
      try {
        expect(await keychainSecretStore(dir)).toBeNull();
      } finally {
        if (saved === undefined) delete process.env.DBUS_SESSION_BUS_ADDRESS;
        else process.env.DBUS_SESSION_BUS_ADDRESS = saved;
      }
    },
  );
});

describe("isLowerVersion", () => {
  // AC 15-14
  it("orders releases as the client version gate does", () => {
    const versions = [
      "0.9.0",
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-alpha.beta",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0-rc.1",
      "1.0.0",
      "1.0.0+build5",
      "1.9.9",
      "1.10.0",
      "2.0.0",
    ];
    for (const a of versions)
      for (const b of versions)
        expect(isLowerVersion(a, b), `${a} < ${b}`).toBe(
          compareVersions(a, b) < 0,
        );
  });

  // AC 15-14
  it("never calls a string that isn't a version lower", () => {
    expect(isLowerVersion("unknown", "1.0.0")).toBe(false);
    expect(isLowerVersion("1.0.0", "unknown")).toBe(false);
  });
});
