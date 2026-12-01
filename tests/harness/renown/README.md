# Renown double

`RenownDouble` replaces the remote Renown service and nothing else. It serves the two REST calls the installed `@renown/sdk` makes, over HTTP on `127.0.0.1` with an OS-picked port:

- `GET /api/switchboard` answers 404, so callers fall back to the REST lookup.
- `GET /api/auth/credential?address&chainId&connectId&appId` answers the credential that binds that app key to that address, or 404.

Each credential is a real EIP-712 signature by a test wallet (a viem account whose key derives from its name). Connect's and Switchboard's trust policies (`createRenownTrustPolicy`) fetch it and verify it with their own code, so authorization runs unchanged.

```ts
const renown = await RenownDouble.start();
const alice = await renown.identity("alice", "user"); // also "device", "agent", "bot"
await client.write.execute(id, "main", actions); // a client built with alice.signer signs as alice
```

| Member                            | Does                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`                             | Base URL for Connect's `connect.renown.url` and Switchboard's `auth.renown.url`.                                                                  |
| `identity(name, kind, { issue })` | A wallet, a fresh app key (`did:key`), a `RenownCryptoSigner` for both, and `bearerToken(audience)`. Issues the credential unless `issue: false`. |
| `issue(wallet, appKey)`           | Binds another key to a wallet, such as a Switchboard's own key.                                                                                   |
| `revoke(address, appKey)`         | Forgets a credential, as a user who revokes the app. Trust policies cache verdicts, so a revoke shows on a new reactor.                           |
| `lookups`                         | Every credential lookup: address, app key, found, and `client` (`browser` for Connect, `node` otherwise).                                         |
| `testWallet(name)`                | The wallet for a name, without an app key.                                                                                                        |

## Where each side reads credentials

Checked in the installed source of 6.3.0-dev.17:

- **Connect** builds its trust policy from `connect.renown.url`, else `connect.renown.switchboardUrl` (`createConnectTrustPolicy` in `@powerhousedao/connect`). With `authEnforcement` on and neither set, its reactor fails to build. `ph run connect` also lets the `RENOWN_URL` and `SWITCHBOARD_URL` environment variables override them.
- **Switchboard** doesn't read `connect.renown.url`. It reads its own `auth.renown` block: `url`, `switchboardUrl` and `source` (`remote`, `self` or `kept`). The value comes from the top-level `auth.renown` of `powerhouse.config.json`, from `config.switchboard.auth.renown` in a host file, or, under `ph run switchboard`, from the `RENOWN_URL`, `SWITCHBOARD_URL` and `RENOWN_SOURCE` variables. Without one, its trust policy asks `https://www.renown.id` and its identity uses the same default.

So one setting doesn't point both sides at the double: the test sets `connect.renown.url` (or `PH_CONNECT_CONFIG_JSON`) for Connect and `auth.renown.url` for Switchboard. `RENOWN_URL` reaches both only when both run under `ph run`. 16 ("Shared harnesses") assumed the opposite; the lead should correct 16 and 15 (spec 16 is outside this lane).
