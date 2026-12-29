/** @module-tag slow */
// Set ISSUEYARD_PG_BIN to a PostgreSQL bin directory. Only an isolated,
// socket-only cluster is used, even if a developer has PG* settings locally.
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { MemoryKeyStorage, RenownCryptoBuilder } from "@renown/sdk/node";
import { it, expect } from "vitest";

const bin = process.env.ISSUEYARD_PG_BIN;
it.skipIf(!bin)(
  "retains the last good snapshot and both live databases through faults, then restores all stores",
  async () => {
    const tmp = mkdtempSync(join(tmpdir(), "iy-restore-"));
    const data = join(tmp, "data"),
      ph = join(data, ".ph"),
      db = join(tmp, "pg"),
      backups = join(tmp, "backups");
    const fault = join(tmp, "fault");
    const env = {
      PATH: bin + ":" + process.env.PATH,
      PGHOST: tmp,
      PGUSER: "test",
      PGPORT: "27835",
      PGDATABASE: "postgres",
      LC_ALL: "C",
      HOME: tmp,
      PH_USER_DATA_DIR: data,
      BACKUP_ROOT: backups,
      BACKUP_ONCE: "1",
    };
    const run = (
      command: string,
      args: string[],
      fail = false,
      override: Record<string, string> = {},
    ) => {
      const result = spawnSync(command, args, {
        env: { ...env, ...override },
        timeout: 60000,
        encoding: "utf8",
      });
      if (result.error) throw result.error;
      if (!fail && result.status !== 0)
        throw new Error(
          command + " error " + result.stderr + " " + result.stdout,
        );
      if (fail) expect(result.status).not.toBe(0);
      return (result.stdout + " " + result.stderr).trim();
    };
    const sql = (name: string, query: string) =>
      run("psql", ["-XAt", "-v", "ON_ERROR_STOP=1", "-d", name, "-c", query]);
    const backup = (fail = false, extra: Record<string, string> = {}) =>
      run("sh", ["deploy/backup/backup.sh"], fail, extra);
    const restore = (fail = false, extra: Record<string, string> = {}) =>
      run("sh", ["deploy/backup/restore.sh", "latest"], fail, extra);
    const failWith = (command: string, script: string) => {
      writeFileSync(join(fault, command), "#!/bin/sh\n" + script + "\n", {
        mode: 0o700,
      });
      return { PATH: fault + ":" + env.PATH };
    };
    mkdirSync(fault);
    mkdirSync(ph, { recursive: true });
    const bytes = Buffer.from("preserve this file");
    const hash = createHash("sha256").update(bytes).digest("hex");
    const folder = join(ph, "attachments", hash.slice(0, 2), hash.slice(2, 4));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, hash), bytes);
    const storage = new MemoryKeyStorage();
    const { did } = await new RenownCryptoBuilder()
      .withKeyPairStorage(storage)
      .build();
    const key = JSON.stringify({ keyPair: await storage.loadKeyPair() });
    const keyFile = join(ph, ".keypair.json");
    const credential = join(ph, ".renown.json");
    writeFileSync(keyFile, key);
    writeFileSync(
      credential,
      JSON.stringify({
        user: {
          credential: {
            issuer: { ethereumAddress: "0x" + "ab".repeat(20) },
            credentialSubject: { id: did },
          },
        },
      }),
    );
    const ctl = (...args: string[]) => run("pg_ctl", ["-D", db, "-w", ...args]);
    let running = false;
    try {
      run("initdb", [
        "-D",
        db,
        "-U",
        "test",
        "--auth=trust",
        "--encoding=UTF8",
      ]);
      ctl("-l", join(tmp, "pg.log"), "-o", "-h '' -p 27835 -k " + tmp, "start");
      running = true;
      for (const name of ["reactor", "readmodel"]) {
        sql("postgres", "CREATE DATABASE " + name);
        sql(
          name,
          "CREATE TABLE history (name text); INSERT INTO history VALUES ('original')",
        );
      }
      sql(
        "reactor",
        "CREATE TABLE attachment (hash text,size_bytes bigint,status text); INSERT INTO attachment VALUES ('" +
          hash +
          "'," +
          bytes.length +
          ",'available')",
      );
      const first = backup().match(/backup: (20\d+T\d+Z)/)![1];
      // What a killed run and an unfinished upload leave.
      const stage = "reactor_stage_0123456789abcdef";
      sql("postgres", "CREATE DATABASE " + stage);
      sql("postgres", "CREATE DATABASE reactor_stage_mine");
      mkdirSync(join(backups, "20200101T000000000Z.partial"));
      mkdirSync(join(ph, "attachments", ".tmp"));
      writeFileSync(join(ph, "attachments", ".tmp", "upload"), "half");
      writeFileSync(join(folder, "0c1d.tmp"), "half");
      const stamp = backup().match(/backup: (20\d+T\d+Z)/)![1];
      const set = join(backups, stamp);
      expect(readdirSync(backups).sort()).toEqual([first, stamp]);
      expect(
        sql(
          "postgres",
          "SELECT datname FROM pg_database WHERE datname LIKE '%_stage_%'",
        ),
      ).toBe("reactor_stage_mine");
      sql("postgres", "DROP DATABASE reactor_stage_mine");
      // An attachment that both backups hold is on disk once.
      const file = (dir: string) =>
        statSync(join(backups, dir, "attachments", hash));
      expect(file(stamp).ino).toBe(file(first).ino);
      rmSync(join(backups, first), { recursive: true });
      renameSync(keyFile, keyFile + ".moved");
      expect(backup(true)).toContain("ENOENT");
      renameSync(keyFile + ".moved", keyFile);
      expect(
        backup(true, { ISSUEYARD_HOME_APP_KEY: "did:key:wrong" }),
      ).toContain("app key");
      expect(backup(true, failWith("pg_dump", "exit 17"))).toContain("failed");
      // An object created after inventory but before the second dump.
      const more = createHash("sha256").update("abc").digest("hex");
      const directory = join(
        ph,
        "attachments",
        more.slice(0, 2),
        more.slice(2, 4),
      );
      mkdirSync(directory, { recursive: true });
      const concurrent = failWith(
        "pg_dump",
        'printf abc > "' +
          join(directory, more) +
          '"\nexec "' +
          bin +
          '/pg_dump" "$@"',
      );
      expect(backup(true, concurrent)).toContain("Uploads changed");
      expect(readdirSync(backups)).toEqual([stamp]);

      for (const name of ["reactor", "readmodel"])
        sql(name, "INSERT INTO history VALUES ('newer')");
      const live = () =>
        ["reactor", "readmodel"].map((name) =>
          sql(name, "SELECT count(*) FROM history"),
        );
      const archive = join(set, "attachments", hash);
      writeFileSync(archive, Buffer.alloc(bytes.length));
      expect(restore(true)).toContain("verification failed");
      expect(live()).toEqual(["2", "2"]);
      writeFileSync(archive, bytes);
      expect(
        restore(
          true,
          failWith(
            "pg_restore",
            'case "$*" in *readmodel*) exit 1;; esac\nexec "' +
              bin +
              '/pg_restore" "$@"',
          ),
        ),
      ).toContain("failed");
      expect(live()).toEqual(["2", "2"]);
      expect(
        sql(
          "postgres",
          "SELECT count(*) FROM pg_database WHERE datname LIKE '%_stage_%'",
        ),
      ).toBe("0");
      rmSync(join(folder, hash));
      rmSync(keyFile);
      rmSync(credential);
      expect(restore()).toContain("previous databases retained");
      expect(live()).toEqual(["1", "1"]);
      const previous = sql(
        "postgres",
        "SELECT datname FROM pg_database WHERE datname LIKE '%_before_%'",
      ).split("\n");
      expect(previous).toHaveLength(2);
      for (const name of previous)
        expect(sql(name, "SELECT count(*) FROM history")).toBe("2");
      expect(readFileSync(keyFile, "utf8")).toBe(key);
      expect(readFileSync(join(folder, hash))).toEqual(bytes);
      expect(readFileSync(join(directory, more), "utf8")).toBe("abc");
    } finally {
      if (running) ctl("-m", "fast", "stop");
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  180000,
);
