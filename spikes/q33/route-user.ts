// Q33: does `ctx.user` on a package route carry the caller's app key?
//
// Usage: node --import ./tests/harness/register-native-ts.mjs spikes/q33/route-user.ts
// An in-process Switchboard with auth on, the desktop's caller settings and
// the Renown double; spikes/q33/route-user-subgraph.ts as its package's
// subgraph. Calls the route with a double identity's bearer token and prints
// what the handler saw next to the identity's address and app key.
import path from "node:path";
import { RenownDouble } from "../../tests/harness/renown/index.ts";
import {
  REPO_ROOT,
  startTestSwitchboard,
} from "../../tests/harness/switchboard/index.ts";

const renown = await RenownDouble.start();
const alice = await renown.identity("q33-alice");
const switchboard = await startTestSwitchboard({
  renown,
  auth: {
    enabled: true,
    resolveIdentity: true,
    requireAuthenticatedCaller: true,
  } as object,
  package: {
    subgraphs: path.join(REPO_ROOT, "spikes/q33/route-user-subgraph.ts"),
  },
});
try {
  const url = `${switchboard.url}/api/ticket-landia-test-package/whoami`;
  const anonymous = await fetch(url);
  const signed = await fetch(url, {
    headers: { authorization: `Bearer ${await alice.bearerToken()}` },
  });
  const seen = (await signed.json()) as {
    user: { address?: string; appKey?: string } | null;
  };
  console.log(
    JSON.stringify(
      {
        route: url.replace(switchboard.url, ""),
        withoutToken: anonymous.status,
        withToken: signed.status,
        ctxUser: seen.user,
        expected: { address: alice.address, appKey: alice.appKey },
        appKeyMatches: seen.user?.appKey === alice.appKey,
      },
      null,
      2,
    ),
  );
} finally {
  await switchboard.stop();
  await renown.stop();
}
// The in-process Switchboard leaves a handle open after stop().
process.exit(0);
