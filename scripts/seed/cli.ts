// pnpm seed --issues 200 --projects 2 --seed 7 [--members 1] [--cycles] [--initiatives] [--burnup] [--desktop [--keep]]
// pnpm seed --dataset documents --count 10000 --seed 7 [--data-dir <dir>]
// pnpm seed --dataset registry --count 10000 --seed 7 [--data-dir <dir>]
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import {
  seedDocumentsInDrive,
  seedHeader,
  seedRegistryDocument,
} from "./datasets.js";

const { values } = parseArgs({
  options: {
    dataset: { type: "string", default: "documents" },
    seed: { type: "string", default: "7" },
    count: { type: "string" },
    "data-dir": { type: "string" },
    package: { type: "string", default: "tests/harness/spike-model/index.ts" },
    issues: { type: "string" },
    projects: { type: "string", default: "2" },
    members: { type: "string", default: "1" },
    desktop: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
    cycles: { type: "boolean", default: false },
    initiatives: { type: "boolean", default: false },
    burnup: { type: "boolean", default: false },
  },
});

if (values.issues !== undefined) {
  const { runTrackerSeed } = await import("./tracker-cli.js");
  await runTrackerSeed({
    seed: Number(values.seed),
    issues: Number(values.issues),
    projects: Number(values.projects),
    members: Number(values.members),
    cycles: values.cycles,
    initiatives: values.initiatives,
    burnup: values.burnup,
    desktop: values.desktop,
    keep: values.keep,
  });
  process.exit(0);
}

const seed = Number(values.seed);
const dataset = values.dataset;
if (dataset !== "documents" && dataset !== "registry") {
  throw new Error(
    `Unknown dataset "${dataset}": M0 has "documents" and "registry"`,
  );
}
const count = Number(
  values.count ?? (dataset === "documents" ? 10_000 : 10_000),
);
const dataDir = values["data-dir"] ? resolve(values["data-dir"]) : undefined;

const renown = await RenownDouble.start();
const switchboard = await startTestSwitchboard({
  renown,
  dataDir,
  keepData: Boolean(dataDir),
  package: { documentModels: join(REPO_ROOT, values.package) },
});
const started = Date.now();
try {
  const drive = await switchboard.client.write.create(
    seedHeader(
      await switchboard.client.read.newDocument("powerhouse/document-drive", {
        name: `seed ${seed} ${dataset}`,
      }),
      seed,
      -1,
    ),
  );
  await drive.readable;
  const driveId = drive.documentId;
  const progress = (n: number) => {
    if (n % 1000 === 0) process.stderr.write(`seeded ${n}/${count}\n`);
  };
  const result =
    dataset === "documents"
      ? await seedDocumentsInDrive(switchboard.client, {
          driveId,
          seed,
          count,
          onProgress: progress,
        }).then(({ ids: _ids, ...printed }) => printed)
      : await seedRegistryDocument(switchboard.client, {
          driveId,
          seed,
          count,
          onProgress: progress,
        });
  console.log(
    JSON.stringify(
      {
        dataset,
        seed,
        count,
        driveId,
        ...result,
        dataDir: dataDir ?? null,
        elapsedMs: Date.now() - started,
      },
      null,
      2,
    ),
  );
} finally {
  await switchboard.stop();
  await renown.stop();
}
process.exit(0);
