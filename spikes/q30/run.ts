// Spike Q30: can a function exported by a processor factory's module insert a
// row into that processor's tables when a subgraph mutation and a
// `module.http` route call it, outside `onOperations`?
// Run: pnpm spike:q30   (see README.md)
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import type { TestIdentity } from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import { enforcedAuth, powerhouseVersion, shorten } from "../q02/enforced.js";
import { startPostgres, startPostgresSwitchboard } from "./postgres.js";

const PACKAGE = {
  processors: join(REPO_ROOT, "spikes/q30/processor.ts"),
  subgraphs: join(REPO_ROOT, "spikes/q30/subgraph.ts"),
};
const POSTGRES_PORT = 37_301;
const PACKAGE_NAME = "ticket-landia-test-package";

type Target = { url: string; graphqlUrl: string };

async function post(url: string, body: unknown, who: TestIdentity | null) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (who) {
    headers.authorization = `Bearer ${await who.bearerToken()}`;
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) as unknown };
  } catch {
    return { status: response.status, body: text.slice(0, 400) };
  }
}

const graphql = (target: Target, who: TestIdentity | null, query: string) =>
  post(target.graphqlUrl, { query }, who);

/** Two inserts from a mutation, two from the route, a duplicate of each, the control and a read back. */
async function exercise(target: Target, who: TestIdentity | null) {
  const route = `${target.url}/api/${PACKAGE_NAME}/q30/reservations`;
  const reserve = (key: string) =>
    graphql(
      target,
      who,
      `mutation { q30Reserve(key: "${key}") { ok key source error factoryOpened } }`,
    );
  const steps: Record<string, unknown> = {
    "mutation m-1": await reserve("m-1"),
    "mutation m-2": await reserve("m-2"),
    "route r-1": await post(route, { key: "r-1" }, who),
    "route r-2": await post(route, { key: "r-2" }, who),
    "mutation r-1 (taken by the route)": await reserve("r-1"),
    "route m-1 (taken by the mutation)": await post(route, { key: "m-1" }, who),
    "control: subgraph.relationalDb insert": await graphql(
      target,
      who,
      `
        mutation {
          q30DirectWrite(key: "direct-1") {
            hasInsertInto
            error
          }
        }
      `,
    ),
  };
  const rows = await graphql(
    target,
    who,
    `
      {
        q30Rows {
          key
          source
        }
      }
    `,
  );
  const list =
    (rows.body as { data?: { q30Rows?: { key: string; source: string }[] } })
      .data?.q30Rows ?? null;
  return {
    steps,
    rowsReadBack: rows,
    passed:
      Array.isArray(list) &&
      ["m-1", "m-2", "r-1", "r-2"].every((key) =>
        list.some((row) => row.key === key),
      ),
    rowCount: list?.length ?? null,
  };
}

const report: Record<string, unknown> = {
  question: "Q30",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
};

const renown = await RenownDouble.start();
try {
  // 1. PGlite, auth off, the four flags on.
  {
    const switchboard = await startTestSwitchboard({
      renown,
      signInAs: "q30-bot",
      package: PACKAGE,
    });
    try {
      report.pgliteAuthOff = {
        settings: "PGlite; auth.enabled false; four flags on; anonymous caller",
        ...(await exercise(switchboard, null)),
      };
    } finally {
      await switchboard.stop();
    }
  }

  // 2. PGlite under the settings of 14 §3, as the operator in ADMINS.
  {
    const operator = await renown.identity("q30-operator", "user");
    const switchboard = await startTestSwitchboard({
      renown,
      signInAs: "q30-bot",
      package: PACKAGE,
      auth: enforcedAuth(operator),
    });
    try {
      report.pgliteEnforced = {
        settings: {
          storage: "PGlite",
          auth: enforcedAuth(operator),
          caller: `${operator.address} (in ADMINS), bearer token on both calls`,
        },
        ...(await exercise(switchboard, operator)),
        anonymousRoute: await post(
          `${switchboard.url}/api/${PACKAGE_NAME}/q30/reservations`,
          { key: "anon-1" },
          null,
        ),
      };
    } finally {
      await switchboard.stop();
    }
  }

  // 3. Postgres, auth off, the four flags on.
  let postgres: Awaited<ReturnType<typeof startPostgres>> | undefined;
  try {
    postgres = await startPostgres(POSTGRES_PORT);
    const switchboard = await startPostgresSwitchboard({
      url: postgres.url,
      renownUrl: renown.url,
      package: PACKAGE,
    });
    try {
      report.postgres = {
        settings:
          "Postgres 16 (docker postgres:16-alpine) for both stores; auth.enabled false; four flags on; anonymous caller",
        ...(await exercise(switchboard, null)),
      };
    } finally {
      await switchboard.stop();
    }
  } catch (error) {
    report.postgres = {
      notRun: error instanceof Error ? error.message : String(error),
    };
  } finally {
    postgres?.stop();
  }
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q30/last-run.json"), `${text}\n`);
  console.log(text);
  await renown.stop().catch(() => undefined);
}
process.exit(0);
