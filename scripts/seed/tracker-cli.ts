/**
 * `pnpm seed --tickets <n> --projects <n> --seed <n>`: the tracker dataset
 * in an in-process Switchboard, or with `--desktop` in a desktop stack in
 * CI mode, first-run included: the owner claims the install and approves
 * the host key on the Renown double's console page.
 */
import { RenownDouble } from "../../tests/harness/renown/index.js";
import { startSeededTracker } from "../../tests/harness/seed/index.js";
import {
  buildDesktopStack,
  startDesktopStack,
} from "../../tests/desktop/stack.js";
import { hostKeyRoute } from "../../tests/desktop/switchboard-client.js";
import { seedTracker, type TrackerSeed } from "./tracker.js";

const log = (line: string) => process.stderr.write(`${line}\n`);

const port = () => 20_000 + Math.floor(Math.random() * 20_000);

export async function runTrackerSeed(
  options: TrackerSeed & { desktop: boolean; keep: boolean },
): Promise<void> {
  const started = Date.now();
  if (!options.desktop) {
    const tracker = await startSeededTracker(options.seed);
    try {
      const owner = await tracker.identity("alice");
      const result = await seedTracker(
        {
          url: tracker.switchboard.url,
          owner,
          renown: tracker.renown,
          inProcess: {
            client: tracker.switchboard.client,
            timeline: tracker.timeline,
          },
        },
        options,
        log,
      );
      console.log(
        JSON.stringify(
          { ...options, ...result, elapsedMs: Date.now() - started },
          null,
          2,
        ),
      );
    } finally {
      await tracker.stop();
    }
    return;
  }

  if (buildDesktopStack()) log("built the desktop stack");
  const renown = await RenownDouble.start();
  const owner = await renown.identity("owner", "user");
  renown.account("owner");
  const stack = await startDesktopStack({
    switchboardPort: port(),
    connectPort: port(),
    renownUrl: renown.url,
    secretStore: "file",
    keepDataDir: options.keep,
  });
  try {
    const claim = await fetch(
      `${stack.switchboardUrl}/api/ticket-landia/bootstrap/claim`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${await owner.bearerToken()}`,
          origin: stack.connectUrl,
        },
      },
    );
    if (claim.status !== 200)
      throw new Error(`claim: ${claim.status} ${await claim.text()}`);
    const hostKey = await hostKeyRoute(
      stack.switchboardUrl,
      await owner.bearerToken(),
      "start",
      stack.connectUrl,
    );
    await renown.approveConsole(hostKey.body.approveUrl ?? "", "owner");
    let state = hostKey.body.state;
    for (let i = 0; i < 60 && state === "pending"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      state = (
        await hostKeyRoute(
          stack.switchboardUrl,
          await owner.bearerToken(),
          "status",
        )
      ).body.state;
    }
    log(`desktop stack at ${stack.switchboardUrl}, host key ${state}`);
    const result = await seedTracker(
      { url: stack.switchboardUrl, owner, renown },
      options,
      log,
    );
    console.log(
      JSON.stringify(
        {
          ...options,
          ...result,
          switchboardUrl: stack.switchboardUrl,
          connectUrl: stack.connectUrl,
          dataDir: options.keep ? stack.dataDir : null,
          elapsedMs: Date.now() - started,
        },
        null,
        2,
      ),
    );
  } finally {
    await stack.stop();
    await renown.stop();
  }
}
