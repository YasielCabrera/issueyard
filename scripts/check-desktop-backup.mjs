// Run with Node's built-in type stripping. Never boot either backup as a peer.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkBackup } from "../hosts/desktop/plugins/restore.js";
import { backupSources, fileDigest } from "../hosts/desktop/plugins/backup.js";
import { inspectDesktopStores } from "./desktop-inventory.ts";

// The stores do not contain the local app key, account claim or attachment
// bytes. Compare their paths and contents on stopped profiles as well.
export function inspectDesktopFiles(root) {
  const records = {};
  const files = [...backupSources(root).files.keys()].sort();
  for (const [area, prefix] of [
    ["identity", ".keypair.json"],
    ["install", "issueyard/install.json"],
    ["attachments", "attachments"],
  ]) {
    const hash = createHash("sha256");
    let count = 0;
    for (const file of files) {
      const relative = file.replaceAll("\\", "/");
      if (relative === prefix || relative.startsWith(prefix + "/")) {
        hash.update(JSON.stringify([relative, fileDigest(root, file)]));
        count++;
      }
    }
    records[area] = { count, digest: hash.digest("hex") };
  }
  return records;
}

async function audit(source) {
  const manifest = JSON.parse(
    readFileSync(join(source, "backup.json"), "utf8"),
  );
  const root = join(source, ".ph");
  const install = JSON.parse(
    readFileSync(join(root, "issueyard/install.json"), "utf8"),
  );
  const check = checkBackup({
    source,
    phDir: join(tmpdir(), "issueyard-store-audit"),
    running: null,
    owner: install.address?.toLowerCase(),
  });
  if (!check.ok) throw new Error(check.code);
  const { records, report } = await inspectDesktopStores(source);
  Object.assign(records, inspectDesktopFiles(root));
  return {
    records,
    summary: {
      ...report,
      version: check.backup.storesVersion ?? check.backup.version,
      verification: manifest.sha256
        ? "SHA-256 for every file"
        : "legacy file sizes and counts",
      counts: Object.fromEntries(
        Object.entries(records).map(([table, { count }]) => [table, count]),
      ),
    },
  };
}

async function main(args) {
  if (![1, 2].includes(args.length)) {
    console.error(
      "Usage: node scripts/check-desktop-backup.mjs <backup> [other-backup]",
    );
    process.exitCode = 2;
  } else {
    try {
      const [before, after] = args.map((f) => resolve(f));
      const first = await audit(before);
      const second = after ? await audit(after) : undefined;
      const differences =
        second &&
        Object.keys(first.records).filter(
          (table) =>
            first.records[table].digest !== second.records[table]?.digest,
        );
      console.log(
        JSON.stringify(
          { first: first.summary, second: second?.summary, differences },
          null,
          2,
        ),
      );
      if (
        first.summary.needsReview ||
        second?.summary.needsReview ||
        differences?.length
      )
        process.exitCode = 1;
    } catch (error) {
      // Database errors can include data values. Report only named backup errors.
      console.error(
        error instanceof Error && /^[A-Z_]+$/.test(error.message)
          ? error.message
          : "Cannot inspect this backup. Check the path, format, permissions and space in the temporary directory.",
      );
      process.exitCode = 2;
    }
  }
}

if (import.meta.main) await main(process.argv.slice(2));
