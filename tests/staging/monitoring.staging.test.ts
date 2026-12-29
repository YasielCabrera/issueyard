/** @module-tag slow */
// The alerts of 15 "Monitoring" (15-11, M9) and the sync-volume alert of 14 §10
// (14-22). `deploy/monitoring/check.sh` evaluates the rules; a test provokes a
// condition, runs the monitor once (ALERT_ONCE) or waits for the running
// service, and reads the alert it wrote. Most conditions are provoked by
// writing the state that the signal reads and removing it afterwards, which
// proves each rule's query and threshold; the alerts that no condition of ours
// can reach without breaking the deployment are named in
// deploy/monitoring/README.md ("What no signal covers yet").
import { beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.ts";
import { operatorCompose, rehearsal, stagingEnabled } from "./env.ts";
import { stagingWorld, type StagingWorld } from "./world.ts";

const compose = operatorCompose()!;

type Alert = { rule: string; at: string; detail: string };

const alertsIn = (output: string): Alert[] =>
  output
    .split("\n")
    .filter((line) => line.startsWith("ALERT "))
    .map((line) => JSON.parse(line.slice("ALERT ".length)) as Alert);

/** One evaluation of every rule, with `env` changing what it reads. */
async function firing(env: Record<string, string> = {}): Promise<string[]> {
  const result = await compose([
    "run",
    "--rm",
    "--no-deps",
    "-e",
    "ALERT_ONCE=1",
    "-e",
    "ALERT_REPEAT_SECONDS=0",
    ...Object.entries(env).flatMap(([name, value]) => [
      "-e",
      `${name}=${value}`,
    ]),
    "monitor",
  ]);
  expect(result.code, result.output).toBe(0);
  return alertsIn(result.output).map((alert) => alert.rule);
}

const searchPaths = new Map<string, string>();

/** The processors keep their tables in schemas named by a hash, so statements run with every schema on the search path. */
async function psql(database: string, statement: string): Promise<string> {
  const run = async (sql: string) => {
    const result = await compose([
      "run",
      "--rm",
      "--no-deps",
      "--entrypoint",
      "psql",
      "monitor",
      "-d",
      database,
      "-X",
      "-A",
      "-t",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      sql,
    ]);
    expect(result.code, result.output).toBe(0);
    return result.output.trim();
  };
  if (!searchPaths.has(database)) {
    searchPaths.set(
      database,
      await run(
        "select string_agg(quote_ident(nspname), ',') from pg_namespace where nspname not like 'pg_%' and nspname <> 'information_schema'",
      ),
    );
  }
  return run(`set search_path to ${searchPaths.get(database)}; ${statement}`);
}

/**
 * Writes `poke`, expects `rule` among the alerts of one evaluation, then runs
 * `undo` and expects the evaluation to be what it was before: a deployment
 * that already has the alert for another reason keeps it.
 */
async function provokes(
  rule: string,
  database: string,
  poke: string,
  undo: string,
  env: Record<string, string> = {},
) {
  const before = (await firing(env)).includes(rule);
  await psql(database, poke);
  try {
    expect(await firing(env)).toContain(rule);
  } finally {
    await psql(database, undo);
  }
  expect((await firing(env)).includes(rule)).toBe(before);
}

async function eventually<T>(
  what: string,
  read: () => Promise<T | undefined | false>,
  ms: number,
): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await read().catch(() => undefined);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`${what} did not happen in ${ms} ms`);
}

const SLOW = 300_000;
const OPERATIONS = 150;

describe.skipIf(!stagingEnabled || !operatorCompose())(
  "alerts (15 Monitoring, 14 §10)",
  () => {
    let world: StagingWorld;

    beforeAll(async () => {
      world = await stagingWorld();
    }, 900_000);

    // AC 15-11
    it("alerts when /ready has not answered for 2 minutes", async () => {
      const since = new Date().toISOString();
      await compose([
        "exec",
        "-T",
        "monitor",
        "sh",
        "-c",
        "rm -f /alerts/state/ready-not-200.fired /alerts/state/ready-not-200.since",
      ]);
      expect((await compose(["stop", "switchboard"])).code).toBe(0);
      try {
        const alert = await eventually(
          "the ready alert",
          async () => {
            const log = (
              await compose([
                "exec",
                "-T",
                "monitor",
                "cat",
                "/alerts/alerts.jsonl",
              ])
            ).output;
            return log
              .split("\n")
              .filter(Boolean)
              .map((line) => JSON.parse(line) as Alert)
              .find(
                (entry) => entry.rule === "ready-not-200" && entry.at >= since,
              );
          },
          SLOW,
        );
        expect(alert.detail).toContain("2 minutes");
        if (world.delivered) {
          await eventually(
            "the alert at the destination",
            () =>
              Promise.resolve(
                world.delivered!.some(
                  (entry) => entry.rule === "ready-not-200",
                ),
              ),
            60_000,
          );
        }
      } finally {
        expect((await compose(["start", "switchboard"])).code).toBe(0);
        await eventually(
          "ready",
          async () => (await fetch(`${world.homeUrl}/ready`)).ok,
          180_000,
        );
      }
    }, 600_000);

    // AC 15-11
    it(
      "alerts when a processor errored",
      async () => {
        const id = await psql(
          "reactor",
          `select min("processorId") from "ProcessorCursor"`,
        );
        expect(id).not.toBe("");
        const before = await psql(
          "reactor",
          `select status from "ProcessorCursor" where "processorId" = '${id}'`,
        );
        await provokes(
          "processor-errored",
          "reactor",
          `update "ProcessorCursor" set status = 'errored' where "processorId" = '${id}'`,
          `update "ProcessorCursor" set status = '${before}' where "processorId" = '${id}'`,
        );
      },
      SLOW,
    );

    // AC 15-11
    it(
      "alerts when a processor is more than 60 s behind the newest operation",
      async () => {
        const row = await psql(
          "reactor",
          `select "processorId" || '|' || "lastOrdinal" from "ProcessorCursor" order by "processorId" limit 1`,
        );
        expect(row, "a processor cursor").not.toBe("");
        const cut = row.lastIndexOf("|");
        const id = row.slice(0, cut);
        const ordinal = row.slice(cut + 1);
        await provokes(
          "processor-behind",
          "reactor",
          `update "ProcessorCursor" set "lastOrdinal" = 0 where "processorId" = '${id}'`,
          `update "ProcessorCursor" set "lastOrdinal" = ${ordinal} where "processorId" = '${id}'`,
        );
      },
      SLOW,
    );

    // AC 15-11
    it(
      "alerts on a dead letter older than 1 hour",
      async () => {
        await provokes(
          "dead-letter-old",
          "reactor",
          `insert into sync_remotes (name, collection_id, channel_type, channel_id, remote_name, channel_parameters, filter_document_ids, filter_scopes, filter_branch, push_state, push_failure_count, pull_state, pull_failure_count, created_at, updated_at)
           values ('poke-remote', 'poke', 'gql', 'poke', 'poke', '{}', '[]', '[]', 'main', 'idle', 0, 'idle', 0, now(), now());
         insert into sync_dead_letters (id, job_id, remote_name, document_id, branch, error_source, error_message, created_at)
           values ('poke-letter', 'poke-job', 'poke-remote', 'poke-doc', 'main', 'channel', 'poke', now() - interval '2 hours')`,
          `delete from sync_remotes where name = 'poke-remote'`,
        );
      },
      SLOW,
    );

    // AC 15-11
    it(
      "alerts when a GitHub repository stays in error, and on every Reconnect needed",
      async () => {
        const row = (error: string, syncedAgo: string) =>
          `insert into repository_runs (repository_id, workspace_id, project_id, last_error, last_synced_at, error_count)
           values ('poke-repo', 'poke-ws', 'poke-project', '${error}', now() - interval '${syncedAgo}', 1)`;
        const undo = `delete from repository_runs where repository_id = 'poke-repo'`;
        await provokes(
          "github-repository-error",
          "readmodel",
          row("boom", "1 hour"),
          undo,
        );
        await provokes(
          "github-reconnect-needed",
          "readmodel",
          row("Reconnect needed", "0 seconds"),
          undo,
        );
      },
      SLOW,
    );

    // AC 15-11
    it(
      "alerts when an agent key's operations are denied more than 20% of the time",
      async () => {
        await provokes(
          "agent-denied-rate",
          "reactor",
          `insert into "Operation" ("jobId", "opId", "prevOpId", "documentId", "documentType", "scope", "branch", "timestampUtcMs", "index", "action", "skip", "hash", "deniedReason")
           select 'poke-job-' || g, 'poke-op-' || g, 'prev', 'poke-doc', 'poke', 'global', 'main', now(), g,
                  jsonb_build_object('id', 'poke-' || g, 'context', jsonb_build_object('signer', jsonb_build_object('app', jsonb_build_object('key', 'did:key:poke')))), 0, 'h', case when g <= 5 then 'denied' end
           from generate_series(1, 10) g`,
          `delete from "Operation" where "documentId" = 'poke-doc'`,
        );
      },
      SLOW,
    );

    // AC 15-11
    it(
      "alerts 14 days and 3 days before the bot credential expires",
      async () => {
        const file = "/data/.ph/.renown.json";
        // A credential the test double issued lasts 7 days, so both alerts are
        // on before the drill and must be on again after it.
        const baseline = await firing();
        const shell = (script: string) =>
          compose([
            "run",
            "--rm",
            "--no-deps",
            "--user",
            "root",
            "--entrypoint",
            "sh",
            "restore",
            "-c",
            script,
          ]);
        expect((await shell(`cp ${file} ${file}.keep`)).code).toBe(0);
        try {
          for (const [days, fires, quiet] of [
            [16, [], ["credential-expires-14d", "credential-expires-3d"]],
            [13, ["credential-expires-14d"], ["credential-expires-3d"]],
            [2, ["credential-expires-14d", "credential-expires-3d"], []],
          ] as const) {
            const expires = new Date(
              Date.now() + days * 86_400_000 + 3_600_000,
            ).toISOString();
            expect(
              (
                await shell(
                  `sed -E 's/"expirationDate": *"[^"]*"/"expirationDate": "${expires}"/' ${file}.keep > ${file}`,
                )
              ).code,
            ).toBe(0);
            const rules = await firing();
            for (const rule of fires) expect(rules).toContain(rule);
            for (const rule of quiet) expect(rules).not.toContain(rule);
          }
        } finally {
          expect(
            (
              await shell(
                `mv ${file}.keep ${file} && chown 1000:1000 ${file} && chmod 600 ${file}`,
              )
            ).code,
          ).toBe(0);
        }
        expect(await firing()).toEqual(baseline);
      },
      SLOW,
    );

    // AC 15-11
    it(
      "alerts when a workspace names a bot key other than this Switchboard's",
      async () => {
        // This suite also runs on a fresh rehearsal with no prior deployment
        // tests. Only alter a disposable workspace created by this test.
        const owner = world.caller("allowed");
        await world.index(owner, "mutation { createAccount { address } }");
        const slug = `monitor-${Date.now().toString(36)}`;
        const created = await world.index<{
          createWorkspace: { workspaceId: string };
        }>(
          owner,
          "mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId } }",
          { slug },
        );
        expect(created.errors).toEqual([]);
        const id = created.data!.createWorkspace.workspaceId;
        const key = await eventually(
          "the test workspace's own bot key",
          () =>
            psql(
              "readmodel",
              `select bot_app_key from workspaces where id = '${id}'`,
            ),
          60000,
        );
        await provokes(
          "bot-key-mismatch",
          "readmodel",
          `update workspaces set bot_app_key = 'did:key:poke' where id = '${id}'`,
          `update workspaces set bot_app_key = '${key}' where id = '${id}'`,
        );
      },
      SLOW,
    );

    // AC 15-11
    it(
      "alerts when a device stays below the minimum client version for 14 days",
      async () => {
        await provokes(
          "device-below-minimum",
          "readmodel",
          `insert into devices (account_address, device_key, device_id, label, registered_at, client_version)
           values ('0xpoke', 'did:key:poke', 'poke-device', 'poke', now() - interval '15 days', '0.0.1')`,
          `delete from devices where account_address = '0xpoke'`,
          { MIN_CLIENT_VERSION: "999.0.0" },
        );
      },
      SLOW,
    );

    // AC 15-11
    it(
      "alerts when the databases outgrow their limit",
      async () => {
        expect(await firing({ DATABASE_BYTES_LIMIT: "1" })).toContain(
          "database-size",
        );
      },
      SLOW,
    );

    // AC 14-22, AC 15-11
    it.skipIf(!rehearsal)(
      "alerts when a signer syncs more operations in a minute than the limit, and on a daily total",
      async () => {
        const { startClientPeer } =
          await import("../harness/two-reactors/index.ts");
        const { reactorDriveDocumentModelModule } =
          await import("@powerhousedao/reactor-drive");
        const models = await import("../../document-models/index.ts");
        const { issueWriter } = await import("../topology/replica-steps.ts");
        const owner = world.caller("allowed");
        await world.index(owner, "mutation { createAccount { address } }");
        const slug = `volume-${Date.now().toString(36)}`;
        const created = await world.index<{
          createWorkspace: { workspaceId: string; driveId: string };
        }>(
          owner,
          "mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId driveId } }",
          { slug },
        );
        const project = await world.index<{
          createProject: { projectId: string };
        }>(
          owner,
          'mutation ($workspaceId: PHID!) { createProject(input: { workspaceId: $workspaceId, key: "VO", name: "VO" }) { projectId } }',
          { workspaceId: created.data!.createWorkspace.workspaceId },
        );
        const hosted = {
          ...created.data!.createWorkspace,
          projectId: project.data!.createProject.projectId,
        };
        const peer = await startClientPeer({
          name: "volume-connect",
          identity: owner.signer!,
          renown: world.renown!,
          switchboard: { graphqlUrl: `${world.homeUrl}/graphql` },
          documentModels: [
            reactorDriveDocumentModelModule,
            models.ReactorGroupV1,
            models.AccountV1,
            models.ProjectV1,
            models.IssueV1,
            models.IssueV2,
            models.ViewV1,
            models.WorkspaceV1,
          ],
        });
        try {
          const remote = await peer.attachDrive(hosted.driveId);
          const connected = {
            peer,
            pull: () => peer.syncManager.triggerPull(remote),
          };
          const issueId = await (
            await issueWriter(connected, hosted)
          )("busy issue");
          // In batches of 100, because one job of 601 operations aborts a client peer's
          // in-memory PGlite, and 601 of them take longer than a minute on a loaded
          // machine. So the run lowers the limits (the script's are 600 a minute and
          // 20,000 a day) and sends OPERATIONS.
          for (let sent = 0; sent < OPERATIONS; sent += 100) {
            const actions = Array.from(
              { length: Math.min(100, OPERATIONS - sent) },
              (_, n) =>
                Issue.actions.setTitle({
                  title: `edit ${sent + n}`,
                  at: new Date().toISOString(),
                }),
            );
            await (
              await peer.client.write.execute(issueId, "main", actions)
            ).readable;
          }
          await eventually(
            "the operations on the owner",
            async () => {
              const count = await psql(
                "reactor",
                `select count(*) from "Operation" where "documentId" = '${issueId}' and "writeTimestampUtcMs" > now() - interval '1 minute'`,
              );
              return Number(count) >= OPERATIONS ? count : undefined;
            },
            60_000,
          );
          const rules = await firing({
            SYNC_PER_MINUTE_LIMIT: String(OPERATIONS - 50),
            SYNC_PER_DAY_LIMIT: String(OPERATIONS - 25),
          });
          expect(rules).toContain("sync-volume-minute");
          expect(rules).toContain("sync-volume-day");
        } finally {
          await peer.stop();
        }
      },
      600_000,
    );

    // AC 15-11
    it("alerts when the index query p95 stays above the budget for 10 minutes", async () => {
      // The index subgraph writes each index query's p95 per finished minute
      // into index_query_latency. The test's own minutes replace listIssues'
      // rows and are swapped back after.
      const minutes = (count: number, p95: number) =>
        `insert into index_query_latency select date_trunc('minute', now()) - make_interval(mins => n), 'listIssues', 20, ${p95} from generate_series(1, ${count}) n`;
      const hold = `create table index_query_latency_held as select * from index_query_latency where query = 'listIssues'; delete from index_query_latency where query = 'listIssues';`;
      const restore = `delete from index_query_latency where query = 'listIssues'; insert into index_query_latency select * from index_query_latency_held on conflict do nothing; drop table index_query_latency_held;`;

      // At the budget, or over it for only 9 minutes, is no alert.
      await psql("readmodel", hold);
      try {
        await psql("readmodel", minutes(10, 100));
        expect(await firing()).not.toContain("index-query-p95");
        await psql(
          "readmodel",
          `delete from index_query_latency where query = 'listIssues'; ${minutes(9, 101)}`,
        );
        expect(await firing()).not.toContain("index-query-p95");
      } finally {
        await psql("readmodel", restore);
      }

      await provokes(
        "index-query-p95",
        "readmodel",
        `${hold} ${minutes(10, 101)}`,
        restore,
      );
    }, 300_000);
  },
);
