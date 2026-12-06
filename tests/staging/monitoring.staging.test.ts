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
import { Ticket } from "../../document-models/ticket/index.ts";
import { operatorCompose, rehearsal, stagingEnabled, type Run } from "./env.ts";
import { stagingWorld, type StagingWorld } from "./world.ts";

const compose = operatorCompose();

type Alert = { rule: string; at: string; detail: string };

const alertsIn = (output: string): Alert[] =>
  output
    .split("\n")
    .filter((line) => line.startsWith("ALERT "))
    .map((line) => JSON.parse(line.slice("ALERT ".length)) as Alert);

/** One evaluation of every rule, with `env` changing what it reads. */
function evaluateOnce(env: Record<string, string> = {}): Alert[] {
  const result = compose!([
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
  return alertsIn(result.output);
}

const psql = (database: string, statement: string): Run => {
  const result = compose!([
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
    statement,
  ]);
  expect(result.code, result.output).toBe(0);
  return result;
};

/** Writes `poke`, expects `rule` among the alerts of one evaluation, then runs `undo`. */
function provokes(
  rule: string,
  database: string,
  poke: string,
  undo: string,
  env: Record<string, string> = {},
) {
  psql(database, poke);
  try {
    expect(evaluateOnce(env).map((alert) => alert.rule)).toContain(rule);
  } finally {
    psql(database, undo);
  }
  expect(evaluateOnce(env).map((alert) => alert.rule)).not.toContain(rule);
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

describe.skipIf(!stagingEnabled || !compose)(
  "alerts (15 Monitoring, 14 §10)",
  () => {
    let world: StagingWorld;

    beforeAll(async () => {
      world = await stagingWorld();
    }, 900_000);

    // AC 15-11
    it("alerts when /ready has not answered for 2 minutes", async () => {
      expect(compose!(["stop", "switchboard"]).code).toBe(0);
      try {
        const alert = await eventually(
          "the ready alert",
          async () => {
            const log = compose!([
              "exec",
              "-T",
              "monitor",
              "cat",
              "/alerts/alerts.jsonl",
            ]).output;
            return log
              .split("\n")
              .filter(Boolean)
              .map((line) => JSON.parse(line) as Alert)
              .find((entry) => entry.rule === "ready-not-200");
          },
          300_000,
        );
        expect(alert.detail).toContain("2 minutes");
        if (world.delivered) {
          await eventually(
            "the alert at the destination",
            async () =>
              world.delivered!.some((entry) => entry.rule === "ready-not-200"),
            60_000,
          );
        }
      } finally {
        expect(compose!(["start", "switchboard"]).code).toBe(0);
        await eventually(
          "ready",
          async () => (await fetch(`${world.homeUrl}/ready`)).ok,
          180_000,
        );
      }
    }, 600_000);

    // AC 15-11
    it("alerts when a processor errored", () => {
      const id = psql(
        "reactor",
        `select min("processorId") from "ProcessorCursor"`,
      ).output.trim();
      expect(id).not.toBe("");
      const before = psql(
        "reactor",
        `select status from "ProcessorCursor" where "processorId" = '${id}'`,
      ).output.trim();
      provokes(
        "processor-errored",
        "reactor",
        `update "ProcessorCursor" set status = 'errored' where "processorId" = '${id}'`,
        `update "ProcessorCursor" set status = '${before}' where "processorId" = '${id}'`,
      );
    }, 300_000);

    // AC 15-11
    it("alerts when ticket-index is more than 60 s behind the newest operation", () => {
      const row = psql(
        "reactor",
        `select "processorId" || '|' || "lastOrdinal" from "ProcessorCursor" where "processorId" like '%ticket-index%' limit 1`,
      ).output.trim();
      expect(row, "a ticket-index cursor").not.toBe("");
      const [id, ordinal] = row.split("|");
      provokes(
        "ticket-index-behind",
        "reactor",
        `update "ProcessorCursor" set "lastOrdinal" = 0 where "processorId" = '${id}'`,
        `update "ProcessorCursor" set "lastOrdinal" = ${ordinal} where "processorId" = '${id}'`,
      );
    }, 300_000);

    // AC 15-11
    it("alerts on a dead letter older than 1 hour", () => {
      provokes(
        "dead-letter-old",
        "reactor",
        `insert into sync_remotes (name, collection_id, channel_type, channel_id, remote_name, channel_parameters, filter_document_ids, filter_scopes, filter_branch, push_state, push_failure_count, pull_state, pull_failure_count, created_at, updated_at)
         values ('poke-remote', 'poke', 'gql', 'poke', 'poke', '{}', '[]', '[]', 'main', 'idle', 0, 'idle', 0, now(), now());
       insert into sync_dead_letters (id, job_id, remote_name, document_id, branch, error_source, error_message, created_at)
         values ('poke-letter', 'poke-job', 'poke-remote', 'poke-doc', 'main', 'channel', 'poke', now() - interval '2 hours')`,
        `delete from sync_remotes where name = 'poke-remote'`,
      );
    }, 300_000);

    // AC 15-11
    it("alerts when a GitHub repository stays in error, and on every Reconnect needed", () => {
      provokes(
        "github-repository-error",
        "readmodel",
        `insert into repository_runs (repository_id, workspace_id, project_id, last_error, last_synced_at, error_count)
         values ('poke-repo', 'poke-ws', 'poke-project', 'boom', now() - interval '1 hour', 3)`,
        `delete from repository_runs where repository_id = 'poke-repo'`,
      );
      provokes(
        "github-reconnect-needed",
        "readmodel",
        `insert into repository_runs (repository_id, workspace_id, project_id, last_error, last_synced_at, error_count)
         values ('poke-repo', 'poke-ws', 'poke-project', 'Reconnect needed', now(), 1)`,
        `delete from repository_runs where repository_id = 'poke-repo'`,
      );
    }, 300_000);

    // AC 15-11
    it("alerts when an agent key's operations are denied more than 20% of the time", () => {
      provokes(
        "agent-denied-rate",
        "reactor",
        `insert into "Operation" ("jobId", "opId", "prevOpId", "documentId", "documentType", "scope", "branch", "timestampUtcMs", "index", "action", "skip", "hash", "deniedReason")
         select 'poke-job-' || g, 'poke-op-' || g, 'prev', 'poke-doc', 'poke', 'global', 'main', now(), g,
                '{"context":{"signer":{"app":{"key":"did:key:poke"}}}}'::jsonb, 0, 'h', case when g <= 5 then 'denied' end
         from generate_series(1, 10) g`,
        `delete from "Operation" where "documentId" = 'poke-doc'`,
      );
    }, 300_000);

    // AC 15-11
    it("alerts 14 days and 3 days before the bot credential expires", () => {
      const file = "/data/.ph/.renown.json";
      const shell = (script: string) =>
        compose!([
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
      expect(shell(`cp ${file} ${file}.keep`).code).toBe(0);
      try {
        for (const [days, expected] of [
          [13, ["credential-expires-14d"]],
          [2, ["credential-expires-14d", "credential-expires-3d"]],
        ] as const) {
          const expires = new Date(
            Date.now() + days * 86_400_000 + 3_600_000,
          ).toISOString();
          expect(
            shell(
              `sed -E 's/"expirationDate":"[^"]*"/"expirationDate":"${expires}"/' ${file}.keep > ${file}`,
            ).code,
          ).toBe(0);
          const rules = evaluateOnce().map((alert) => alert.rule);
          for (const rule of expected) expect(rules).toContain(rule);
        }
      } finally {
        expect(
          shell(
            `mv ${file}.keep ${file} && chown 1000:1000 ${file} && chmod 600 ${file}`,
          ).code,
        ).toBe(0);
      }
      expect(evaluateOnce().map((alert) => alert.rule)).not.toContain(
        "credential-expires-14d",
      );
    }, 300_000);

    // AC 15-11
    it("alerts when a workspace names a bot key other than this Switchboard's", () => {
      const row = psql(
        "readmodel",
        `select id || '|' || bot_app_key from workspaces limit 1`,
      ).output.trim();
      expect(row, "a workspace").not.toBe("");
      const [id, key] = row.split("|");
      provokes(
        "bot-key-mismatch",
        "readmodel",
        `update workspaces set bot_app_key = 'did:key:poke' where id = '${id}'`,
        `update workspaces set bot_app_key = '${key}' where id = '${id}'`,
      );
    }, 300_000);

    // AC 15-11
    it("alerts when a device stays below the minimum client version for 14 days", () => {
      provokes(
        "device-below-minimum",
        "readmodel",
        `insert into devices (account_address, device_key, device_id, label, registered_at, client_version)
         values ('0xpoke', 'did:key:poke', 'poke-device', 'poke', now() - interval '15 days', '0.0.1')`,
        `delete from devices where account_address = '0xpoke'`,
        { MIN_CLIENT_VERSION: "999.0.0" },
      );
    }, 300_000);

    // AC 15-11
    it("alerts when the databases outgrow their limit", () => {
      expect(
        evaluateOnce({ DATABASE_BYTES_LIMIT: "1" }).map((alert) => alert.rule),
      ).toContain("database-size");
    }, 300_000);

    // AC 14-22, AC 15-11
    it.skipIf(!rehearsal)(
      "alerts when a signer syncs 601 operations in a minute, and on a daily total",
      async () => {
        const { startClientPeer } =
          await import("../harness/two-reactors/index.ts");
        const { reactorDriveDocumentModelModule } =
          await import("@powerhousedao/reactor-drive");
        const models = await import("../../document-models/index.ts");
        const { ticketWriter } = await import("../topology/replica-steps.ts");
        const owner = world.caller("allowed");
        const signer = owner.signer!;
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
          identity: signer,
          renown: world.renown!,
          switchboard: { graphqlUrl: `${world.homeUrl}/graphql` },
          documentModels: [
            reactorDriveDocumentModelModule,
            models.ReactorGroupV1,
            models.AccountV1,
            models.ProjectV1,
            models.TicketV1,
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
          const ticketId = await (
            await ticketWriter(connected, hosted)
          )("busy ticket");
          const actions = Array.from({ length: 601 }, (_, n) =>
            Ticket.actions.setTitle({
              title: `edit ${n}`,
              at: new Date().toISOString(),
            } as never),
          );
          await (
            await peer.client.write.execute(ticketId, "main", actions)
          ).readable;
          await eventually(
            "the 601 operations on the owner",
            async () => {
              const count = psql(
                "reactor",
                `select count(*) from "Operation" where "documentId" = '${ticketId}' and "writeTimestampUtcMs" > now() - interval '1 minute'`,
              ).output.trim();
              return Number(count) >= 601 ? count : undefined;
            },
            60_000,
          );
          const rules = evaluateOnce({ SYNC_PER_DAY_LIMIT: "500" }).map(
            (alert) => alert.rule,
          );
          expect(rules).toContain("sync-volume-minute");
          expect(rules).toContain("sync-volume-day");
        } finally {
          await peer.stop();
        }
      },
      600_000,
    );

    // AC 15-11
    it.todo(
      "alerts when the index query p95 stays above the budget for 10 minutes: no signal exists yet",
    );
  },
);
