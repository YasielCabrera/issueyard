import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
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
  prepareUpgrade,
  recordReady,
  SECRETS,
} from "../../hosts/desktop/plugins/bootstrap.js";
import { compareVersions } from "../../packages/agent-client/src/version.ts";
import { claimInstall } from "../../subgraphs/issueyard/bootstrap-claim.ts";

/** @type {string} */
let root;
/** @type {string} */
let dir;

beforeEach(() => {
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "bootstrap-test-"));
  dir = path.join(root, ".ph", "issueyard");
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
    expect(env.ISSUEYARD_TOKEN_KEY).toBe(stored[SECRETS.tokenKey.item]);
    expect(env.ISSUEYARD_DESKTOP).toBe("1");
    expect(env.ISSUEYARD_RENOWN_URL).toBe("http://127.0.0.1:1/renown");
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
      env: { ISSUEYARD_SWITCHBOARD_PORT: "7999" },
      port: 7879,
    });
    expect(lines.join("\n")).toContain("PORT_OVERRIDE_NOT_APPLIED");
    expect(
      start({ env: { ISSUEYARD_SWITCHBOARD_PORT: "7879" } }).lines.join("\n"),
    ).not.toContain("PORT_OVERRIDE_NOT_APPLIED");
  });

  it("refuses a port override that is not a port", () => {
    expect(() =>
      start({ env: { ISSUEYARD_SWITCHBOARD_PORT: "seventy" } }),
    ).toThrow(/ISSUEYARD_SWITCHBOARD_PORT/);
  });

  describe("moving the secrets from the file to the keychain", () => {
    const secretsFile = () => path.join(dir, "secrets.json");
    /** @returns {Record<string, string>} */
    const fileItems = () => JSON.parse(readFileSync(secretsFile(), "utf8"));
    /** @param {string[]} lines @param {string} event */
    const events = (lines, event) =>
      lines.filter((line) => line.includes(`"event":"${event}"`));

    /** An install that kept its secrets in the file: a start without a keychain. */
    function startedOnFile() {
      const { result } = start();
      return { secrets: result.secrets, items: fileItems() };
    }

    // AC 15-17
    it("moves both secrets into the keychain, deletes the file, and logs no value", () => {
      const before = startedOnFile();
      const keychain = memoryKeychain();
      const { result, env, config, lines } = start({ keychain });
      expect(result.secrets).toEqual(before.secrets);
      expect(result.store).toBe("keychain");
      expect(keychain.items).toEqual(before.items);
      expect(existsSync(secretsFile())).toBe(false);
      expect(env.ISSUEYARD_TOKEN_KEY).toBe(before.secrets.tokenKey);
      expect(config.attachments.urlSigningSecret).toBe(
        before.secrets.attachmentSigning,
      );
      expect(events(lines, "secret_moved_to_keychain")).toHaveLength(2);
      const logged = lines.join("\n");
      for (const value of Object.values(before.items)) {
        expect(logged).not.toContain(value);
      }
    });

    // AC 15-17
    it("finishes a move that a crash interrupted after the keychain write", () => {
      const before = startedOnFile();
      // The crash came after the token key reached the keychain and before
      // the file lost it.
      const keychain = memoryKeychain({
        [SECRETS.tokenKey.item]: before.items[SECRETS.tokenKey.item],
      });
      const { result } = start({ keychain });
      expect(result.secrets).toEqual(before.secrets);
      expect(keychain.items).toEqual(before.items);
      expect(existsSync(secretsFile())).toBe(false);
    });

    // AC 15-17
    it("finishes a move that a crash interrupted after the first item left the file", () => {
      const before = startedOnFile();
      const signing = SECRETS.attachmentSigning.item;
      const keychain = memoryKeychain({ [signing]: before.items[signing] });
      writeFileSync(
        secretsFile(),
        JSON.stringify({
          [SECRETS.tokenKey.item]: before.items[SECRETS.tokenKey.item],
        }),
      );
      const { result } = start({ keychain });
      expect(result.secrets).toEqual(before.secrets);
      expect(keychain.items).toEqual(before.items);
      expect(existsSync(secretsFile())).toBe(false);
    });

    // AC 15-17
    it.each([
      [
        "the keychain write throws",
        () => {
          throw new Error("keychain locked");
        },
      ],
      [
        "the keychain reads back another value",
        /** @param {Record<string, string>} items @param {string} item */
        (items, item) => {
          items[item] = "mangled";
        },
      ],
    ])(
      "keeps the file's value when %s, and moves it at a later start",
      (_, failingSet) => {
        const before = startedOnFile();
        const broken = memoryKeychain();
        broken.set = (item) => failingSet(broken.items, item);
        const { result, lines } = start({ keychain: broken });
        expect(result.secrets).toEqual(before.secrets);
        expect(result.store).toBe("file");
        expect(fileItems()).toEqual(before.items);
        expect(events(lines, "secret_move_failed")).toHaveLength(2);

        const keychain = memoryKeychain();
        const later = start({ keychain });
        expect(later.result.secrets).toEqual(before.secrets);
        expect(keychain.items).toEqual(before.items);
        expect(existsSync(secretsFile())).toBe(false);
      },
    );

    // AC 15-17
    it("reads the keychain at a restart after the move, and moves nothing", () => {
      const before = startedOnFile();
      const keychain = memoryKeychain();
      start({ keychain });
      const { result, lines } = start({ keychain });
      expect(result.secrets).toEqual(before.secrets);
      expect(result.store).toBe("keychain");
      expect(events(lines, "secret_moved_to_keychain")).toHaveLength(0);
      expect(existsSync(secretsFile())).toBe(false);
    });

    // AC 15-17
    it("keeps the keychain's value and leaves the file's item when the two differ", () => {
      const before = startedOnFile();
      const token = SECRETS.tokenKey.item;
      const keychain = memoryKeychain({ [token]: "keychain-token-key" });
      const { result, lines } = start({ keychain });
      expect(result.secrets.tokenKey).toBe("keychain-token-key");
      expect(result.secrets.attachmentSigning).toBe(
        before.secrets.attachmentSigning,
      );
      expect(fileItems()).toEqual({ [token]: before.items[token] });
      const conflicts = events(lines, "secret_conflict");
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toContain(token);
      expect(lines.join("\n")).not.toContain(before.items[token]);
      expect(lines.join("\n")).not.toContain("keychain-token-key");
    });

    // AC 15-17
    it("creates new secrets in the keychain on a fresh install, and moves nothing", () => {
      const keychain = memoryKeychain();
      const { result, lines } = start({ keychain });
      expect(result.store).toBe("keychain");
      expect(keychain.items[SECRETS.tokenKey.item]).toBe(
        result.secrets.tokenKey,
      );
      expect(events(lines, "secret_moved_to_keychain")).toHaveLength(0);
      expect(existsSync(secretsFile())).toBe(false);
    });

    // AC 15-17
    it("keeps using the file while there is no keychain", () => {
      const before = startedOnFile();
      const { result, lines } = start();
      expect(result.secrets).toEqual(before.secrets);
      expect(result.store).toBe("file");
      expect(fileItems()).toEqual(before.items);
      expect(events(lines, "secret_moved_to_keychain")).toHaveLength(0);
    });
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

    it("keeps the runner copy if the independent checkpoint is damaged before cleanup", () => {
      startToReady("1.0.0");
      seedStores();
      startToReady("1.1.0");
      const recovery = path.join(root, "issueyard-recovery");
      const [checkpoint] = readdirSync(recovery);
      const file = path.join("reactor-storage", "base", "page");
      writeFileSync(
        path.join(recovery, checkpoint, ".ph", file),
        "changed-storage",
      );
      start({ version: "1.1.0" });
      const preserved = readdirSync(recovery).filter((name) =>
        name.startsWith("previous-"),
      );
      expect(preserved).toHaveLength(1);
      expect(
        readFileSync(path.join(recovery, preserved[0], "1.0.0", file), "utf8"),
      ).toBe("reactor-storage");
    });

    it("preserves a previous release's interrupted upgrade and the stores it left live", () => {
      startToReady("1.0.0");
      seedStores();
      // Older runners had only previous/<version>. The interrupted start
      // can have changed the live files, leaving the last clean copy there.
      for (const name of ["reactor-storage", "read-storage"])
        cpSync(path.join(phDir(), name), path.join(previous("1.0.0"), name), {
          recursive: true,
        });
      const file = path.join("reactor-storage", "base", "page");
      writeFileSync(path.join(phDir(), file), "interrupted");
      start({ version: "1.1.0" });
      startToReady("1.1.0");
      start({ version: "1.1.0" });
      const recovery = path.join(root, "issueyard-recovery");
      const folders = readdirSync(recovery);
      const full = folders.filter((name) =>
        name.startsWith("issueyard-backup"),
      );
      const preserved = folders.filter((name) => name.startsWith("previous-"));
      expect(full).toHaveLength(1);
      expect(preserved).toHaveLength(1);
      expect(
        readFileSync(path.join(recovery, full[0], ".ph", file), "utf8"),
      ).toBe("interrupted");
      expect(
        readFileSync(path.join(recovery, preserved[0], "1.0.0", file), "utf8"),
      ).toBe("reactor-storage");
      expect(existsSync(previous("1.0.0"))).toBe(false);
    });

    it("starts on a disk with no room for the recovery point, with the stores' copy", () => {
      startToReady("1.0.0");
      seedStores();
      // A file in the folder's place stops the recovery point, as a full disk does.
      const recovery = path.join(root, "issueyard-recovery");
      writeFileSync(recovery, "");
      const { lines } = startToReady("1.1.0");
      expect(lines.join("\n")).toContain("upgrade_checkpoint_skipped");
      expect(
        readFileSync(
          path.join(previous("1.0.0"), "reactor-storage", "base", "page"),
          "utf8",
        ),
      ).toBe("reactor-storage");
      start({ version: "1.1.0" });
      expect(existsSync(path.join(dir, "previous"))).toBe(false);
    });

    it("records the upgrade before it makes the recovery point", () => {
      startToReady("1.0.0");
      seedStores();
      /** @type {Record<string, unknown>} */
      const during = {};
      const note = (/** @type {string} */ line) => {
        for (const event of ["stores_copied", "upgrade_checkpoint_verified"])
          if (line.includes(event))
            during[event] = JSON.parse(
              readFileSync(path.join(dir, "version.json"), "utf8"),
            ).pendingUpgrade;
      };
      prepareUpgrade({
        dir,
        running: "1.1.0",
        logger: { info: note, warn: note },
      });
      const pending = { from: "1.0.0", to: "1.1.0" };
      expect(during).toEqual({
        stores_copied: pending,
        upgrade_checkpoint_verified: pending,
      });
    });

    it("keeps the two newest recovery points and every backup it didn't make", () => {
      startToReady("1.0.0");
      seedStores();
      const recovery = path.join(root, "issueyard-recovery");
      const own = path.join(recovery, "issueyard-backup-20200101-000000");
      mkdirSync(own, { recursive: true });
      const made = [];
      for (const version of ["1.1.0", "1.2.0", "1.3.0"]) {
        startToReady(version);
        made.push(
          readdirSync(recovery).find(
            (name) =>
              name.startsWith("issueyard-backup-2") &&
              name !== path.basename(own) &&
              !made.includes(name),
          ),
        );
        start({ version });
      }
      expect(
        readdirSync(recovery)
          .filter((name) => name.startsWith("issueyard-backup-"))
          .sort((a, b) => a.localeCompare(b)),
      ).toEqual(
        [path.basename(own), made[1], made[2]].sort((a, b) =>
          a.localeCompare(b),
        ),
      );
    });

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

    it.each(["", ".", ".."])(
      "refuses an invalid rollback directory %j before opening the stores",
      (version) => {
        startToReady("1.0.0");
        seedStores();
        writeFileSync(
          path.join(dir, "version.json"),
          JSON.stringify({ version }),
        );
        expect(() => start({ version: "1.1.0" })).toThrow(
          /invalid stored version/,
        );
        expect(existsSync(path.join(dir, "previous"))).toBe(false);
        expect(
          readFileSync(path.join(phDir(), "reactor-storage/base/page"), "utf8"),
        ).toBe("reactor-storage");
      },
    );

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
