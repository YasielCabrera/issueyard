// Run the owner against native PostgreSQL with a separate operation and read
// store. The test never takes a database URL or touches a running cluster.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

export function scalePostgres(bin: string) {
  const dir = mkdtempSync(join(tmpdir(), "iy-pg-"));
  const port = "27836";
  const call = (command: string, ...args: string[]) =>
    execFileSync(join(bin, command), args, {
      encoding: "utf8",
      timeout: 65_000,
      env: {
        ...process.env,
        PGHOST: dir,
        PGPORT: port,
        PGUSER: "test",
        PGDATABASE: "postgres",
      },
    });
  const ctl = (...args: string[]) =>
    call("pg_ctl", "-D", dir, "-w", "-t", "60", ...args);
  const databases = ["reactor", "readmodel"];
  const url = (db: string) =>
    "postgresql://test@localhost:" +
    port +
    "/" +
    db +
    "?host=" +
    encodeURIComponent(dir);
  let started = false;
  function stop() {
    if (started || existsSync(join(dir, "postmaster.pid"))) {
      ctl("stop", "-m", "fast");
      started = false;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
  try {
    // The socket is visible only under this process's private directory.
    call(
      "initdb",
      "-D",
      dir,
      "-U",
      "test",
      "--auth-local=trust",
      "--auth-host=reject",
      "--encoding=UTF8",
    );
    ctl(
      "-l",
      join(dir, "postgres.log"),
      "-o",
      "-h '' -k . -p " + port,
      "start",
    );
    started = true;
    for (const db of databases)
      call("createdb", "-h", dir, "-p", port, "-U", "test", db);
    return {
      urls: { reactor: url("reactor"), readModel: url("readmodel") },
      verify() {
        for (const db of databases) {
          const count = call(
            "psql",
            "-XAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-h",
            dir,
            "-p",
            port,
            "-U",
            "test",
            "-d",
            db,
            "-c",
            "SELECT count(*) FROM pg_stat_user_tables WHERE n_live_tup > 0",
          );
          if (!(Number(count) > 0))
            throw new Error("No data found in the temporary " + db + " store");
        }
      },
      verifyLocks() {
        // The coordinator can catch up after a failed indexing transaction.
        // A full list alone would hide contention during concurrent writes.
        const conflicts = call(
          "psql",
          "-XAt",
          "-v",
          "ON_ERROR_STOP=1",
          "-c",
          "SELECT sum(deadlocks) FROM pg_stat_database WHERE datname IN ('reactor', 'readmodel')",
        );
        if (conflicts.trim() !== "0")
          throw new Error(`PostgreSQL reported ${conflicts.trim()} deadlocks`);
      },
      stop,
    };
  } catch (error) {
    stop();
    throw error;
  }
}
