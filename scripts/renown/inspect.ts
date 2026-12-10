// Q8 (and Q26, Q37): print what Renown holds for one app key, in the form the
// wallet checklist (docs/spikes/wallet-checklist.md) asks to paste.
//
//   node scripts/renown/inspect.ts --address 0x… --did did:key:… [--renown <url>]
//   node scripts/renown/inspect.ts --renown-json <path to .ph/.renown.json>
//
// The first form asks Renown's public credential lookup, the call every
// Switchboard and Connect makes (`GET /api/auth/credential`). The second reads
// the credential `ph login` stored, then asks Renown for the same key. Both
// print the credential's dates, its lifetime and whether Renown still answers
// for it, and append the result to docs/spikes/q08/observations.jsonl, so a
// second run after the expiry (Q37) has the key at hand.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Credential = {
  issuer: { id: string; ethereumAddress: string };
  credentialSubject: { id: string; app?: string };
  issuanceDate: string;
  expirationDate?: string;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name: string) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const renownUrl = arg("--renown") ?? "https://www.renown.id";

function describe(credential: Credential, source: string) {
  const issued = Date.parse(credential.issuanceDate);
  const expires = credential.expirationDate
    ? Date.parse(credential.expirationDate)
    : undefined;
  return {
    source,
    address: credential.issuer.ethereumAddress.toLowerCase(),
    appKey: credential.credentialSubject.id,
    app: credential.credentialSubject.app ?? null,
    issuanceDate: credential.issuanceDate,
    expirationDate: credential.expirationDate ?? null,
    lifetimeDays:
      expires === undefined
        ? null
        : Math.round(((expires - issued) / 86_400_000) * 100) / 100,
    expiredNow: expires !== undefined && expires <= Date.now(),
  };
}

async function lookup(address: string, did: string) {
  const url = new URL("/api/auth/credential", renownUrl);
  url.searchParams.set("address", address);
  url.searchParams.set("chainId", "1");
  url.searchParams.set("connectId", did);
  url.searchParams.set("appId", did);
  const response = await fetch(url);
  const body = (await response.json().catch(() => ({}))) as {
    credential?: Credential | null;
  };
  return {
    status: response.status,
    credential: body.credential
      ? describe(body.credential, `GET ${url.pathname} on ${renownUrl}`)
      : null,
  };
}

let address = arg("--address");
let did = arg("--did");
let stored: ReturnType<typeof describe> | null = null;
const renownJson = arg("--renown-json");
if (renownJson) {
  if (!existsSync(renownJson)) throw new Error(`${renownJson} doesn't exist`);
  const file = JSON.parse(readFileSync(renownJson, "utf8")) as {
    user?: { credential?: Credential };
    credential?: Credential;
  };
  const credential = file.user?.credential ?? file.credential;
  if (!credential) throw new Error(`${renownJson} holds no credential`);
  stored = describe(credential, renownJson);
  address = stored.address;
  did = stored.appKey;
}
if (!address || !did) {
  console.error(
    "Usage: node scripts/renown/inspect.ts --address 0x… --did did:key:… [--renown <url>]\n" +
      "   or: node scripts/renown/inspect.ts --renown-json <path>",
  );
  process.exit(2);
}

const answer = await lookup(address, did);
const result = {
  checkedAt: new Date().toISOString(),
  address: address.toLowerCase(),
  did,
  stored,
  renownAnswer: answer.status,
  renown: answer.credential,
};
appendFileSync(
  path.join(here, "../../docs/spikes/q08/observations.jsonl"),
  `${JSON.stringify(result)}\n`,
);
const shown = answer.credential ?? stored;
console.log(`Paste this into docs/spikes/wallet-checklist.md:

  checked at:        ${result.checkedAt}
  address:           ${result.address}
  app key:           ${did}
  Renown answered:   ${answer.status}${answer.credential ? "" : " (no credential)"}
  app name:          ${shown?.app ?? "-"}
  issued:            ${shown?.issuanceDate ?? "-"}
  expires:           ${shown?.expirationDate ?? "-"}
  lifetime (days):   ${shown?.lifetimeDays ?? "-"}
  expired now:       ${shown?.expiredNow ?? "-"}`);
