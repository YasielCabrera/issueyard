// Q8 and Q26: a fresh app key (`did:key`) to delegate through Renown's pages,
// standing in for an agent's key. Prints the key and the two URLs a page
// would open for it (docs/spikes/q08/README.md, "A key that isn't Connect's own").
//
//   node scripts/renown/new-key.ts [--renown <url>] [--return <url>]
import { randomUUID } from "node:crypto";
import { MemoryKeyStorage, RenownCryptoBuilder } from "@renown/sdk/node";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const renown = arg("--renown") ?? "https://www.renown.id";
const returnUrl = arg("--return") ?? "http://127.0.0.1:16879/nowhere";
const did =
  arg("--did") ??
  (
    await new RenownCryptoBuilder()
      .withKeyPairStorage(new MemoryKeyStorage())
      .build()
  ).did;

const redirect = new URL(renown);
for (const [key, value] of Object.entries({
  app: did,
  connect: did,
  network: "eip155",
  chain: "1",
  returnUrl,
})) {
  redirect.searchParams.set(key, value);
}
const session = randomUUID();
const consolePage = new URL("/console", renown);
consolePage.searchParams.set("session", session);
consolePage.searchParams.set("connect", did);
consolePage.searchParams.set("app", did);

console.log(`app key:        ${did}
redirect page:  ${redirect}
console page:   ${consolePage}
console status: ${new URL(`/api/console/session/${session}`, renown)}`);
