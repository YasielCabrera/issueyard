# Wallet checklist: the spike steps that need a person

**Optional since 2026-12-02.** The product owner decided that no dedicated sitting is needed: wallets and sign-in are Renown's part, and any wallet that Renown accepts works. No milestone waits on this file. The steps stay here as the way to record what the real service does when someone meets it in normal use ([open parts](open-parts.md)).

Some spike steps run against the real `https://www.renown.id` and need a browser wallet, which an agent can't approve. This checklist covers them in one sitting of about an hour. Each step says what to do, what to look for, and where to write it down: the **Record** block under the step, in this file. Commit the filled-in file; an agent then copies the results into the spike READMEs and [13](../specs/13-open-questions.md).

| Step | Spike                                                                                                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | [Q33](q33/README.md) redirect sign-in on the real service; [Q8](q08/README.md) Connect's lifetime; [Q37](q37/README.md) (1d, a week later)                                                                 |
| 2    | [Q8](q08/README.md): the CLI's and a Switchboard's lifetime (`ph login`)                                                                                                                                   |
| 3    | [Q23](q23/README.md): the offline restart                                                                                                                                                                  |
| 4    | [Q8](q08/README.md): delegating a key that isn't Connect's own, 90 days; [Q26](../specs/16-testing-and-verification.md#third-the-spikes-that-gate-their-own-milestone): the desktop Switchboard's key |

## 0. Before you start

You need: this repository at the branch with this file, Node and pnpm, a desktop browser with a wallet extension (MetaMask or similar) on Ethereum mainnet (chain 1; nothing is sent on chain), and a network you can switch off.

```sh
pnpm install
node tests/desktop/stack.ts --keep
```

The second command builds Connect and the package if needed (a few minutes the first time), then starts the desktop stack in CI mode against the real Renown and prints:

```text
switchboard http://127.0.0.1:17879
connect     http://127.0.0.1:16879
data dir    <path>
```

Copy the data dir path here. Leave the terminal open; Ctrl-C stops the stack.

**Record**

```text
data dir:
```

## 1. Sign in on the desktop stack

1a. Open `http://127.0.0.1:16879` in the wallet browser. Look for the first-run page: "This device only" and **Sign in with Renown**. Click it.

1b. On renown.id, connect the wallet and sign. Look for: the browser returns to `http://127.0.0.1:16879/onboarding`, and after a few seconds the page shows "Let this device act for you" with **Approve on Renown**. Do [step 4b](#4-delegating-a-key-that-isnt-connects-own) now, then come back: after the approval the page shows "No workspace yet". If it shows anything else ("This device couldn't be set up", the sign-in button again, an error), copy the text.

1c. Open the browser's developer console on that tab and run:

```js
[
  ph.renown.did,
  ph.renown.user.address,
  ph.renown.user.credential.expirationDate,
];
```

Then, in a second terminal:

```sh
node scripts/renown/inspect.ts --address <address> --did <did>
```

and paste its output below. Also check the install record: `cat <data dir>/.ph/issueyard/install.json` names your address in lowercase.

1d. **A week later, once "expires" has passed** (one minute): run the same `inspect.ts` command again. Look at "Renown answered": `200` with the credential means Renown still serves an expired credential (Q37's "serve"), `404` means it doesn't ("hide").

1e. Open a second tab at `http://127.0.0.1:16879`. Look for the banner "Waiting for another Connect tab" after about 10 seconds. Close the second tab.

**Record**

```text
1b returned to the onboarding page (yes/no):
1b page text after sign-in:
1c console output:
1c inspect.ts output:

1c install.json address matches (yes/no):
1d (later) inspect.ts output:

1e second tab waits (yes/no):
browser and version:
```

## 2. The CLI's credential (`ph login`)

`ph login` delegates a key that a Switchboard uses as its identity. Run it in an empty folder so it doesn't touch this repository's `.ph`:

```sh
mkdir -p ~/q8-login && cd ~/q8-login
<repository>/node_modules/.bin/ph-cli login
```

The browser opens renown.id's console page. Look at the URL in the address bar before you approve, and copy it. Approve with the wallet. Then:

```sh
node <repository>/scripts/renown/inspect.ts --renown-json ~/q8-login/.ph/.renown.json
```

**Record**

```text
console page URL (the part before the session id is enough):
any lifetime or expiry choice offered on the page:
inspect.ts output:

```

## 3. The offline restart

3a. In the stack's terminal, press Ctrl-C and wait for it to exit. Start it again on the same data dir:

```sh
node tests/desktop/stack.ts --no-build --keep --data-dir <data dir>
```

Wait for the URLs, then press Ctrl-C again, so the next start is the one without a network.

3b. Switch the network off (Wi-Fi and cable). Check that `curl -sI https://www.renown.id` fails.

3c. Start the stack again with the 3a command. Look for: it prints the URLs (it started), or an error. Time how long it takes.

3d. Reload the tab from step 1. Look for: "No workspace yet" (signed in), the sign-in page, "Sign-in needs a connection once", or an error.

3e. In another terminal, with the token from the browser console (`await ph.renown.getBearerToken({ expiresIn: 600 })`):

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:17879/graphql \
  -H 'content-type: application/json' -H "authorization: Bearer <token>" \
  -d '{"query":"{ __typename }"}'
```

`401` means the Switchboard can't verify the token without Renown, as the double run found.

3f. Switch the network on again.

**Record**

```text
3c started (yes/no), seconds:
3c error, if any:
3d page shows:
3e status:
```

## 4. Delegating a key that isn't Connect's own

4a. An agent's key, asking for 90 days. Print a fresh key and the two pages that could delegate it:

```sh
node scripts/renown/new-key.ts
```

Open the **console page** URL it prints. Look for: does renown.id accept a key that isn't the page's own caller; does it offer a lifetime or "90 days"? Approve if it lets you; choose the longest lifetime offered. Then run `inspect.ts` with your address and the printed app key. If the console page refuses, try the **redirect page** URL the same way; it returns to a page that doesn't exist, which is expected.

4b. The desktop Switchboard's key (Q26, bootstrap step 8), as the first run now delegates it. In the stack's output, find `Switchboard identity initialized: did:key:…` and copy the DID. On the first-run page from step 1b, click **Approve on Renown**. A new tab opens renown.id's console page. Copy its URL before you approve, and check that its `connect` parameter is that DID. Connect the same wallet you signed in with and authorize the DID; then close the tab. Look for, on the first tab within a few seconds: "No workspace yet". If the page shows "Approved with another wallet" or "The approval wasn't finished", copy the text. In the stack's terminal, look for a line with `"event":"host_key_delegated"` and your address. Then check the stored credential and Renown's copy:

```sh
head -c 400 <data dir>/.ph/.renown.json
node scripts/renown/inspect.ts --address <address> --did <that did:key>
```

`.renown.json` names your address under `user`, and `inspect.ts` shows Renown serving a credential for that DID.

**Record**

```text
4a console page accepted the key (yes/no), what it showed:
4a lifetime offered:
4a redirect page accepted the key (yes/no), if tried:
4a inspect.ts output:

4b console page URL (the part before the session id is enough):
4b page accepted the key (yes/no), what it showed:
4b first-run page after the approval:
4b .renown.json user.address matches (yes/no):
4b inspect.ts output:

```

## Afterwards

Stop the stack with Ctrl-C, and delete the data dir and `~/q8-login` if you like. `docs/spikes/q08/observations.jsonl` holds every `inspect.ts` result; commit it with this file.
