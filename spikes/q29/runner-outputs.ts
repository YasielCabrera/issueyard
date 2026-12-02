import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshDataDir } from "../../tests/harness/switchboard/index.js";

type Runner = {
  hostSchema: { parse(host: unknown): unknown };
  run(
    host: unknown,
    ctx: unknown,
  ): Promise<{
    outputs: { drives: Record<string, { id: string; url: string }> };
    ready: Promise<unknown>;
    shutdown(): Promise<void>;
  }>;
};

/**
 * The output the desktop host's `$map` reads: `ph run switchboard`'s own
 * runner, started on a host shaped like hosts/switchboard/host.js (one
 * declared drive), in a fresh project folder with a PGlite store. A drive is
 * created at runtime over GraphQL, the runner stops and starts again on the
 * same store, and its `drives` output is read both times.
 */
export async function runnerOutputsAcrossRestart(port: number) {
  const projectRoot = freshDataDir("q29-runner");
  writeFileSync(join(projectRoot, "powerhouse.config.json"), "{}\n");
  writeFileSync(
    join(projectRoot, "package.json"),
    JSON.stringify({ name: "q29-runner-project", type: "module" }),
  );
  const runner =
    (await import("@powerhousedao/ph-cli/runners/switchboard")) as unknown as Runner;
  const host = runner.hostSchema.parse({
    name: "q29-switchboard",
    runner: {
      module: "@powerhousedao/ph-cli/runners/switchboard",
      port,
      strictPort: true,
      plugins: [],
    },
    reactor: {
      drives: [{ slug: "system", name: "system" }],
    },
  });
  const ctx = {
    projectRoot,
    verb: "run",
    env: {
      ...process.env,
      PH_CATCH_UP_PROGRESS: "false",
      PH_PGLITE_WORKERS: "false",
    },
    parent: true,
  };
  const result: Record<string, unknown> = {
    host: "one declared drive (`system`), no plugins, auth off, flags off",
  };
  const previousCwd = process.cwd();
  const previousWorkers = process.env.PH_PGLITE_WORKERS;
  // The test harness runs PGlite without workers too: a worker thread can't
  // load this process's TypeScript loader hook.
  process.env.PH_PGLITE_WORKERS = "false";
  process.chdir(projectRoot);
  try {
    let handle = await runner.run(host, ctx);
    await handle.ready;
    result.outputsAtFirstStart = handle.outputs.drives;
    const response = await fetch(`http://localhost:${port}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: `mutation { createEmptyDocument(documentType: "powerhouse/reactor-drive") { id documentType } }`,
      }),
    });
    const created = (await response.json()) as {
      data?: { createEmptyDocument?: { id: string; documentType: string } };
      errors?: { message: string }[];
    };
    result.runtimeDrive = created.data?.createEmptyDocument ?? created.errors;
    await handle.shutdown();

    handle = await runner.run(host, ctx);
    await handle.ready;
    result.outputsAfterRestart = handle.outputs.drives;
    const id = created.data?.createEmptyDocument?.id;
    if (id) {
      const served = await fetch(`http://localhost:${port}/d/${id}`);
      result.runtimeDriveServedAfterRestart = {
        status: served.status,
        body: (await served.text()).slice(0, 300),
      };
      result.runtimeDriveInOutputs = Object.values(handle.outputs.drives).some(
        (drive) => drive.id === id,
      );
    }
    await handle.shutdown();
  } catch (error) {
    result.error =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
  } finally {
    process.chdir(previousCwd);
    if (previousWorkers === undefined) {
      delete process.env.PH_PGLITE_WORKERS;
    } else {
      process.env.PH_PGLITE_WORKERS = previousWorkers;
    }
    rmSync(projectRoot, { recursive: true, force: true });
  }
  return result;
}
